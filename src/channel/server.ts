// Faber's side of the channel. Each connection says `hello` first, then sends commands from the command table; a `subscribe`
// starts the events on it. The answers run at once and come back as they finish, in any order.
//
// Nothing a client does holds the engine: a line, a queue, the wait for a `hello` and the wait for a reader all have an end,
// and past any of them only that client's connection closes.
import type { Duplex } from 'node:stream';
import type { Clock } from '../lib/clock.ts';
import { isRecord } from '../lib/json.ts';
import { listenUserPipe } from '../native/index.ts';
import { Fail } from '../shared/failure.ts';
import { type Guard, turnGuard } from './guard.ts';
import { pipeOf } from './place.ts';
import { type Leaving, PERSON, placesFor, type Room, roomFor } from './room.ts';
import { type AgentSession, type Secret, writeSecret } from './secret.ts';
import { eventLine, idPastLimits, MAX_REQUEST, parseRequest, PAST_LIMITS, PROTOCOL, readLines, replyLine, type Request, type WireError } from './wire.ts';

/** Who a connection speaks for. `depth` counts the AI turns above it and is only for the limits on starting more. */
export type Who = { readonly kind: 'person' } | { readonly kind: 'agent'; readonly conversation: string | null; readonly depth: number };
/** An event for the subscribers. Its text is made once, for the first who takes it. */
export interface Heard {
  readonly type: string;
  text(): string;
}
/** Whatever hosts Faber's commands: the same table, names and arguments the screen uses. */
export interface Backend {
  /** Faber's version, as the screen shows it. */
  readonly version: string;
  /** The command table, for `hello`. */
  commands(): unknown;
  startsTurn(command: string): boolean;
  /** Runs a command. It throws `Fail`. `revoked` ends with the caller's right to ask. */
  dispatch(who: Who, command: string, args: unknown, revoked?: AbortSignal): Promise<unknown>;
  /** The events from now on, or only those that say a state changed. The answer stops them. An AI hears of no private chat. */
  subscribe(heard: (event: Heard) => void, stateOnly: boolean, who: Who): () => void;
  /** Somebody missed events: what goes in parts goes whole once more. */
  missed(): void;
  /** The conversations that run, each time that changes. The answer stops it. */
  watchRunning(heard: (ids: readonly string[]) => void): () => void;
}

/** From this depth up, a client may read but starts no new turn. */
export const MAX_AGENT_DEPTH = 2;
/** Requests one connection may have in flight; the next waits for one to be answered before it is read. */
export const MAX_IN_FLIGHT = 16;
/**
 * Requests of one connection that may wait for a place, and as many characters as one may hold. Past either nothing more is read,
 * and if none starts for a while, what still comes is refused.
 */
export const MAX_WAITING = 64;
export const MAX_CONNECTIONS = 16;
/** Events kept for a client that reads slowly. Past either, newer ones are dropped and it is told how many. */
export const EVENTS_KEPT = 256;
/** How long a client may take for its `hello`, a line may wait for its reader, and answers may still come after the last request. */
const PATIENCE = 5000;
/** How long a command may still take after its client left, or a turn after the token of its AI was revoked, before its place is free. */
const HUNG = 600_000;

const failureOf = (e: unknown): WireError => {
  if (!(e instanceof Fail)) return { key: 'error.host.badReply' };
  const { key, detail, data } = e;
  return { key, ...(detail === undefined ? {} : { detail }), ...(data === undefined ? {} : { data }) };
};

/** What a client says first. One that cannot be read says nothing, so its secret is wrong. */
interface Hello {
  readonly secret: string;
  readonly token?: string;
  readonly agentDepth: number;
}
const NOTHING: Hello = { secret: '', agentDepth: 0 };
const readHello = (args: unknown): Hello => {
  if (!isRecord(args)) return NOTHING;
  const { client = '', secret = '', token = null, agentDepth = 0 } = args;
  if (typeof client !== 'string' || typeof secret !== 'string' || (token !== null && typeof token !== 'string')) return NOTHING;
  if (!Number.isInteger(agentDepth) || (agentDepth as number) < 0 || (agentDepth as number) > 0xffff_ffff) return NOTHING;
  return { secret, agentDepth: agentDepth as number, ...(token === null ? {} : { token }) };
};

/** Writes whole lines in order. One the client does not take in time closes the connection. */
const writerOf = (stream: Duplex, clock: Clock) => {
  const waiting = new Set<() => void>();
  let stop = (): void => {};
  const watch = (): void => {
    stop();
    stop = waiting.size > 0 ? clock.after(PATIENCE, () => stream.destroy()) : () => {};
  };
  stream.once('close', () => {
    stop();
    for (const done of [...waiting]) done();
  });
  /** Answers when the system took the line, or the connection is gone. */
  return (line: string): Promise<void> =>
    new Promise((resolve) => {
      if (stream.destroyed || stream.writableEnded) return resolve();
      const done = (): void => {
        if (!waiting.delete(done)) return;
        if (!stream.destroyed) watch();
        resolve();
      };
      waiting.add(done);
      if (waiting.size === 1) watch();
      stream.write(`${line}\n`, done);
    });
};

export interface Channel {
  readonly backend: Backend;
  readonly guard: Guard;
  readonly room: Room;
  readonly secret: Secret;
  readonly clock: Clock;
  readonly log: (line: string) => void;
}

/** Serves one client until it leaves. Its agent depth is at least `atLeast`, whatever its hello says. */
export const serveConnection = async (stream: Duplex, { backend, guard, room, secret, clock, log }: Channel, atLeast = 0): Promise<void> => {
  // Closing is ordinary: the end of the reading says so.
  stream.on('error', () => {});
  const leaving: Leaving = new Set();
  const gone = new Promise<void>((resolve) => (stream.destroyed ? resolve() : void stream.once('close', () => resolve())));
  stream.once('close', () => [...leaving].forEach((leave) => leave()));
  const send = writerOf(stream, clock);
  const mine = placesFor(MAX_IN_FLIGHT);
  const underWay = new Set<Promise<void>>();
  const waiting: { readonly request: Request; readonly size: number; readonly stop: boolean }[] = [];
  let waitingSize = 0;
  const starting = new Map<boolean, Promise<void>>();
  /** When the first one waiting came to be the first. */
  let since = 0;
  let oneLess = (): void => {};
  let who: Who | undefined;
  let session: AgentSession | undefined;
  let unsubscribe: (() => void) | undefined;
  const cutOff = (): void => void stream.destroy();
  const cancelHello = clock.after(PATIENCE, cutOff);

  const refuse = (id: Request['id'], key: string, detail?: string): Promise<void> => send(replyLine(id, { error: { key, ...(detail === undefined ? {} : { detail }) } }));

  /** Why a caller that says this gets nothing, not even the name of a command. */
  const whyUnknown = ({ secret: said, token }: Hello): string | undefined => {
    if (!secret.saidBy(said)) return 'error.channel.secret';
    if (token === undefined || secret.sessionOf(token)) return undefined;
    return secret.made(token) ? 'error.channel.revoked' : 'error.channel.token';
  };
  const greet = async (id: Request['id'], args: unknown): Promise<boolean> => {
    const said = readHello(args);
    const why = whyUnknown(said);
    if (why !== undefined) {
      await refuse(id, why);
      return false;
    }
    session = said.token === undefined ? undefined : secret.sessionOf(said.token);
    session?.revoked.addEventListener('abort', cutOff, { once: true });
    cancelHello();
    const depth = Math.max(said.agentDepth, atLeast);
    const conversation = session?.conversation ?? null;
    who = conversation !== null || depth > 0 ? { kind: 'agent', conversation, depth } : { kind: 'person' };
    const caller = who.kind === 'agent' ? { kind: who.kind, conversation } : who;
    await send(replyLine(id, { ok: { version: backend.version, protocol: PROTOCOL, caller, commands: backend.commands() } }));
    return true;
  };

  /** Each event as it comes; a client that falls behind hears how many it missed once it caught up. */
  const forward = (): ((event: Heard) => void) => {
    let lines = 0;
    let chars = 0;
    let skipped = 0;
    const push = (line: string): void => {
      lines++;
      chars += line.length;
      room.kept(line.length);
      void send(line).then(() => {
        lines--;
        chars -= line.length;
        room.kept(-line.length);
        if (skipped === 0 || lines > 0 || stream.destroyed) return;
        const missed = JSON.stringify({ type: 'lagged', skipped });
        skipped = 0;
        backend.missed();
        push(eventLine(missed));
      });
    };
    return (event) => {
      if (skipped > 0 || lines >= EVENTS_KEPT || !room.mayKeep(chars)) skipped++;
      else push(eventLine(event.text()));
    };
  };

  /**
   * Nothing here can cut a command short, so its places stay taken until it ends, also when nobody waits for it any more. One
   * that hangs gives them back in the end, or a few would keep everybody out until Faber restarts.
   */
  const run = async (caller: Who, { id, cmd, args }: Request, giveBack: () => void): Promise<string> => {
    const limited = caller.kind === 'agent' && backend.startsTurn(cmd);
    const ticket = limited ? guard.admit(clock.steady()) : undefined;
    if (limited && !ticket) return replyLine(id, { error: { key: 'error.channel.agentTurns' } });
    let held = ticket;
    const settle = (answer?: unknown): void => {
      if (held) guard.answered(held, cmd, args, answer);
      held = undefined;
    };
    const cancels: (() => void)[] = [];
    const freeLater = (free: () => void, since: string) => (): void =>
      void cancels.push(
        clock.after(HUNG, () => {
          free();
          log(`the channel freed the place of ${cmd}, which has not ended ${HUNG / 60_000} minutes after ${since}`);
        }),
      );
    const left = freeLater(giveBack, 'its client left');
    leaving.add(left);
    const revoked = ticket && session?.revoked;
    const lost = freeLater(settle, 'its AI was gone');
    revoked?.addEventListener('abort', lost, { once: true });
    try {
      const ok = (await backend.dispatch(caller, cmd, args, session?.revoked)) ?? null;
      settle(ok);
      return replyLine(id, { ok });
    } catch (e) {
      const error = failureOf(e);
      if (held && (error.key.startsWith('error.reach.') || error.key === 'error.host.badArgs' || error.key === 'error.channel.busy')) guard.refund(held);
      settle();
      return replyLine(id, { error });
    } finally {
      leaving.delete(left);
      revoked?.removeEventListener('abort', lost);
      for (const cancel of cancels) cancel();
    }
  };

  /** Each line keeps its order. A stop can arrive after a command is already waiting for a place. */
  const startWaiting = async (caller: Who, stop: boolean): Promise<void> => {
    const name = caller.kind === 'person' ? PERSON : `agent ${caller.conversation ?? ''}`;
    const places = stop ? room.interrupts : room.commands;
    try {
      while (waiting.some((item) => item.stop === stop) && !stream.destroyed) {
        const ended = await places.take(name, leaving);
        if (!ended) return;
        const answered = await mine.take('', leaving);
        if (!answered) return ended();
        await room.round();
        const index = waiting.findIndex((item) => item.stop === stop);
        const next = stream.destroyed || index < 0 ? undefined : waiting.splice(index, 1)[0];
        if (!next) return ended();
        waitingSize -= next.size;
        since = clock.steady();
        oneLess();
        const work = run(caller, next.request, ended)
          .finally(ended)
          .then(send)
          .finally(() => {
            answered();
            underWay.delete(work);
          });
        underWay.add(work);
      }
    } finally {
      starting.delete(stop);
    }
  };
  /** Whether one more may wait: at once, or as soon as one of them starts. */
  const mayWait = async (): Promise<boolean> => {
    while (waiting.length >= MAX_WAITING || waitingSize >= MAX_REQUEST) {
      const left = since + PATIENCE - clock.steady();
      if (left <= 0 || stream.destroyed) return false;
      await new Promise<void>((go) => {
        const on = (): void => {
          cancel();
          leaving.delete(on);
          oneLess = () => {};
          go();
        };
        const cancel = clock.after(left, on);
        leaving.add(on);
        oneLess = on;
      });
    }
    return true;
  };

  /** Answers one request, or puts it with those that wait to start. False ends the connection. */
  const hear = async (request: Request, size: number): Promise<boolean> => {
    const { id, cmd, args } = request;
    if (!who) {
      if (cmd === 'hello') return greet(id, args);
      await refuse(id, 'error.channel.hello');
      return false;
    }
    if (cmd === 'hello') await refuse(id, 'error.channel.hello');
    else if (cmd === 'subscribe') {
      unsubscribe ??= backend.subscribe(forward(), isRecord(args) && args.stateOnly === true, who);
      await send(replyLine(id, { ok: true }));
    } else if (who.kind === 'agent' && who.depth >= MAX_AGENT_DEPTH && backend.startsTurn(cmd)) await refuse(id, 'error.channel.agentDepth');
    else {
      // It waits here and not in the stream: the system says that a client left only once all it sent was read.
      if (!(await mayWait())) return refuse(id, 'error.channel.busy').then(() => !stream.destroyed);
      // Nothing starts for a client that left, and `starting` counts on waiting at least once.
      if (stream.destroyed) return false;
      if (waiting.length === 0) since = clock.steady();
      const stop = who.kind === 'person' && cmd === 'interrupt';
      waiting.push({ request, size, stop });
      waitingSize += size;
      if (!starting.has(stop)) starting.set(stop, startWaiting(who, stop));
    }
    return true;
  };

  try {
    // A connection that was cut off throws here, and so does a line that is too long or no text.
    for await (const line of readLines(stream.iterator({ destroyOnReturn: false }), MAX_REQUEST)) {
      await room.round();
      const request = parseRequest(line);
      if (request) {
        // Every answer goes through the system before the next line is taken, so no flood of lines keeps the loop.
        if (!(await hear(request, line.length))) break;
        continue;
      }
      // A line that is not a request has no id to answer: the client broke the wire, so the connection ends.
      const id = who && idPastLimits(line);
      if (id === undefined) break;
      await refuse(id, PAST_LIMITS.key, PAST_LIMITS.detail);
    }
  } catch {}
  cancelHello();
  unsubscribe?.();
  // What was asked has a moment to finish. The client may only have closed its own half.
  const finished = async (): Promise<void> => {
    while (starting.size || underWay.size) await Promise.allSettled([...starting.values(), ...underWay]);
  };
  let cancelLate = (): void => {};
  await Promise.race([finished(), new Promise<void>((over) => (cancelLate = clock.after(PATIENCE, over))), gone]);
  cancelLate();
  waiting.length = 0;
  await hangUp(stream, clock);
  session?.revoked.removeEventListener('abort', cutOff);
};

/** Closes the connection once the client has what was written, or has had its time. */
const hangUp = (stream: Duplex, clock: Clock): Promise<void> =>
  new Promise((closed) => {
    if (stream.destroyed) return closed();
    const cancel = clock.after(PATIENCE, () => stream.destroy());
    stream.once('close', () => {
      cancel();
      closed();
    });
    stream.end(() => stream.destroy());
  });

export type ServeOptions = Omit<Channel, 'guard' | 'room'>;
/** Serves the channel of the Faber whose data is in `data`. It rejects when another Faber serves it, whose secret stays. */
export const serveChannel = async (data: string, { backend, secret, clock, log }: ServeOptions): Promise<{ close(): void }> => {
  const guard = turnGuard();
  const channel: Channel = { backend, guard, room: roomFor(), secret, clock, log };
  const open = new Set<Duplex>();
  let refused = 0;
  let closed = false;
  const server = await listenUserPipe(pipeOf(data), ({ socket, inOwnTree }) => {
    // One that Windows let in before the pipe closed, and that is only heard of now.
    if (closed) return void socket.on('error', () => {}).destroy();
    if (open.size >= MAX_CONNECTIONS) {
      socket.on('error', () => {});
      // Past as many again, not even the reason is said: a flood of clients keeps nothing here.
      if (refused >= MAX_CONNECTIONS) return void socket.destroy();
      refused++;
      socket.write(`${replyLine(0, { error: { key: 'error.channel.busy' } })}\n`);
      return void hangUp(socket, clock).then(() => refused--);
    }
    open.add(socket);
    // A program an AI started is held to an AI's limits whatever its hello says: its environment may have lost the mark.
    void serveConnection(socket, channel, inOwnTree ? 1 : 0).finally(() => open.delete(socket));
  });
  const stopWatching = backend.watchRunning(guard.running);
  const close = (): void => {
    closed = true;
    server.close();
    stopWatching();
    for (const socket of open) socket.destroy();
  };
  try {
    await writeSecret(data, secret);
  } catch (e) {
    close();
    throw e;
  }
  return { close };
};
