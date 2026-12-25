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
import { type AgentSession, type Secret, writeSecret } from './secret.ts';
import { eventLine, MAX_REQUEST, parseRequest, PROTOCOL, readLines, replyLine, type Request, type WireError } from './wire.ts';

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
  /** The events from now on, or only those that say a state changed. The answer stops them. */
  subscribe(heard: (event: Heard) => void, stateOnly: boolean): () => void;
  /** Somebody missed events: what goes in parts goes whole once more. */
  missed(): void;
  /** The conversations that run, each time that changes. The answer stops it. */
  watchRunning(heard: (ids: readonly string[]) => void): () => void;
}

/** From this depth up, a client may read but starts no new turn. */
export const MAX_AGENT_DEPTH = 2;
/** Requests one connection may have in flight; the next waits for one to be answered before it is read. */
export const MAX_IN_FLIGHT = 16;
export const MAX_CONNECTIONS = 16;
/** Events kept for a client that reads slowly. Past either, newer ones are dropped and it is told how many. */
export const EVENTS_KEPT = 256;
const EVENT_CHARS_KEPT = 16 * 1024 * 1024;
/** How long a client may take for its `hello`, a line may wait for its reader, and answers may still come after the last request. */
const PATIENCE = 5000;
/** How long a turn may still take to answer after the token of its AI was revoked. */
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

/** A few places, given in the order they are asked for. */
const placesFor = (count: number) => {
  const asking: (() => void)[] = [];
  let free = count;
  return {
    take: (): Promise<void> => new Promise((given) => void (free > 0 ? (free--, given()) : asking.push(given))),
    give(): void {
      const next = asking.shift();
      if (next) next();
      else free++;
    },
  };
};

export interface Channel {
  readonly backend: Backend;
  readonly guard: Guard;
  readonly secret: Secret;
  readonly clock: Clock;
  readonly log: (line: string) => void;
}

/** Serves one client until it leaves. Its agent depth is at least `atLeast`, whatever its hello says. */
export const serveConnection = async (stream: Duplex, { backend, guard, secret, clock, log }: Channel, atLeast = 0): Promise<void> => {
  // Closing is ordinary: the end of the reading says so.
  stream.on('error', () => {});
  const gone = new Promise<void>((resolve) => (stream.destroyed ? resolve() : void stream.once('close', () => resolve())));
  const send = writerOf(stream, clock);
  const places = placesFor(MAX_IN_FLIGHT);
  const underWay = new Set<Promise<void>>();
  let who: Who | undefined;
  let session: AgentSession | undefined;
  let unsubscribe: (() => void) | undefined;
  const cutOff = (): void => void stream.destroy();
  const cancelHello = clock.after(PATIENCE, cutOff);

  const refuse = (id: number, key: string): Promise<void> => send(replyLine(id, { error: { key } }));

  /** Why a caller that says this gets nothing, not even the name of a command. */
  const whyUnknown = ({ secret: said, token }: Hello): string | undefined => {
    if (!secret.saidBy(said)) return 'error.channel.secret';
    if (token === undefined || secret.sessionOf(token)) return undefined;
    return secret.made(token) ? 'error.channel.revoked' : 'error.channel.token';
  };
  const greet = async (id: number, args: unknown): Promise<boolean> => {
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
      void send(line).then(() => {
        lines--;
        chars -= line.length;
        if (skipped === 0 || lines > 0 || stream.destroyed) return;
        const missed = JSON.stringify({ type: 'lagged', skipped });
        skipped = 0;
        backend.missed();
        push(eventLine(missed));
      });
    };
    return (event) => {
      if (skipped > 0 || lines >= EVENTS_KEPT || chars >= EVENT_CHARS_KEPT) skipped++;
      else push(eventLine(event.text()));
    };
  };

  const run = async (caller: Who, { id, cmd, args }: Request): Promise<void> => {
    const limited = caller.kind === 'agent' && backend.startsTurn(cmd);
    const ticket = limited ? guard.admit(clock.steady()) : undefined;
    if (limited && !ticket) return refuse(id, 'error.channel.agentTurns');
    let held = ticket;
    const settle = (answer?: unknown): void => {
      if (held) guard.answered(held, args, answer);
      held = undefined;
    };
    // Nothing here can cut it short, and it may still start its turn after its caller lost the right to ask: it keeps its place
    // until it ends. One that hangs gives it back in the end, or two of them would keep every AI out until Faber restarts.
    if (ticket) {
      const free = (): void => {
        if (!held) return;
        settle();
        log(`the channel freed the place of ${cmd}, which has not ended ${HUNG / 60_000} minutes after its AI was gone`);
      };
      session?.revoked.addEventListener('abort', () => void clock.after(HUNG, free), { once: true });
    }
    let line: string;
    try {
      const ok = (await backend.dispatch(caller, cmd, args, session?.revoked)) ?? null;
      settle(ok);
      line = replyLine(id, { ok });
    } catch (e) {
      const error = failureOf(e);
      if (held && (error.key.startsWith('error.reach.') || error.key === 'error.host.badArgs')) guard.refund(held);
      settle();
      line = replyLine(id, { error });
    }
    await send(line);
  };

  /** Answers one request, or starts it. False ends the connection. */
  const hear = async (request: Request): Promise<boolean> => {
    const { id, cmd, args } = request;
    if (!who) {
      if (cmd === 'hello') return greet(id, args);
      await refuse(id, 'error.channel.hello');
      return false;
    }
    if (cmd === 'hello') await refuse(id, 'error.channel.hello');
    else if (cmd === 'subscribe') {
      unsubscribe ??= backend.subscribe(forward(), isRecord(args) && args.stateOnly === true);
      await send(replyLine(id, { ok: true }));
    } else if (who.kind === 'agent' && who.depth >= MAX_AGENT_DEPTH && backend.startsTurn(cmd)) await refuse(id, 'error.channel.agentDepth');
    else {
      await Promise.race([places.take(), gone]);
      if (stream.destroyed) return false;
      const work = run(who, request).finally(() => {
        places.give();
        underWay.delete(work);
      });
      underWay.add(work);
    }
    return true;
  };

  try {
    // A connection that was cut off throws here, and so does a line that is too long or no text.
    for await (const line of readLines(stream.iterator({ destroyOnReturn: false }), MAX_REQUEST)) {
      const request = parseRequest(line);
      // A line that is not a request has no id to answer: the client broke the wire, so the connection ends.
      // Every answer goes through the system before the next line is taken, so no flood of lines keeps the loop.
      if (!request || !(await hear(request))) break;
    }
  } catch {}
  cancelHello();
  unsubscribe?.();
  // What is still being answered has a moment to finish. The client may only have closed its own half.
  const late = new Promise<void>((resolve) => void (underWay.size > 0 ? clock.after(PATIENCE, resolve) : resolve()));
  await Promise.race([Promise.allSettled(underWay), late, gone]);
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

export type ServeOptions = Omit<Channel, 'guard'>;
/** Serves the channel of the Faber whose data is in `data`. It rejects when another Faber serves it, whose secret stays. */
export const serveChannel = async (data: string, { backend, secret, clock, log }: ServeOptions): Promise<{ close(): void }> => {
  const guard = turnGuard();
  const channel: Channel = { backend, guard, secret, clock, log };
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
