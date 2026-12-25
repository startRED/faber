// The command line's side of the channel: one connection, many requests in flight, events on request.
import { readFile } from 'node:fs/promises';
import type { Duplex } from 'node:stream';
import { pipeOf, secretFile } from './place.ts';
import { type Answer, MAX_LINE, parseFromFaber, readLines, requestLine } from './wire.ts';

/** Why Faber was not reached. `NotFound`: no Faber serves that folder. `Refused`: the message is the key it refused with. */
export type ChannelCode = 'NotFound' | 'Refused' | 'TimedOut' | 'Closed' | 'Broken';
export class ChannelError extends Error {
  readonly code: ChannelCode;
  constructor(code: ChannelCode, message: string = code, options?: ErrorOptions) {
    super(message, options);
    this.name = 'ChannelError';
    this.code = code;
  }
}

export interface Greeting {
  /** Who is asking (`faber 0.4.0`, `faber mcp`), for the log only. */
  readonly client: string;
  /** 0 for a person, 1 for an AI that Faber started (`FABER_AGENT_DEPTH`). */
  readonly agentDepth?: number;
  /** The secret of the Faber asked, when the caller has it; else it is read from the data folder. */
  readonly secret?: string;
  readonly token?: string;
}
/** The events of a connection, in order. */
export interface Events {
  /** The next one, or undefined once Faber closed the channel. */
  next(): Promise<unknown>;
  /** Takes what already came. */
  drain(): unknown[];
}
export interface Client {
  /** What Faber answered to `hello`: its version, protocol, the caller and the command table. */
  readonly offer: unknown;
  /** Sends one command and waits for its answer. It rejects only when the channel breaks. */
  call(command: string, args?: unknown): Promise<Answer>;
  /** Starts the events, or only the notices that a state changed (an older Faber may still send all). Once for each client. */
  subscribe(stateOnly?: boolean): Promise<Events>;
  close(): void;
}

/**
 * Events kept for a slow reader. Past this many, newer ones are dropped and the reader is told it lagged, as Faber tells a
 * slow connection.
 */
export const EVENTS_KEPT = 256;
const HELLO_WAIT = 5000;
const closed = (): ChannelError => new ChannelError('Closed', 'Faber closed the channel');

const eventQueue = () => {
  let kept: unknown[] = [];
  let wake: (() => void) | undefined;
  let over = false;
  let lagging = false;
  const stir = (): void => {
    wake?.();
    wake = undefined;
  };
  return {
    push(event: unknown): void {
      // The last place goes to the notice at once, so the reader learns what it missed even when no event follows. Until it
      // reads further, newer events are dropped: the notice makes it read the state again.
      if (lagging && EVENTS_KEPT - kept.length >= 2) lagging = false;
      if (lagging) return;
      lagging = EVENTS_KEPT - kept.length < 2;
      kept.push(lagging ? { type: 'lagged' } : event);
      stir();
    },
    end(): void {
      over = true;
      stir();
    },
    async next(): Promise<unknown> {
      while (kept.length === 0 && !over) await new Promise<void>((resolve) => (wake = resolve));
      return kept.shift();
    },
    drain(): unknown[] {
      const taken = kept;
      kept = [];
      return taken;
    },
  };
};

/** Talks over any connected stream, and says `hello` first. */
export const clientOver = async (stream: Duplex, { client, agentDepth = 0, secret = '', token }: Greeting): Promise<Client> => {
  const asked = new Map<number | bigint, { answered(answer: Answer): void; failed(why: Error): void }>();
  const events = eventQueue();
  let over = false;
  let subscribed = false;
  let next = 1;
  stream.on('error', () => {});
  const read = async (): Promise<void> => {
    try {
      for await (const line of readLines(stream, MAX_LINE)) {
        const said = parseFromFaber(line);
        if (!said) continue;
        if ('event' in said) events.push(said.event);
        else {
          asked.get(said.id)?.answered(said.answer);
          asked.delete(said.id);
        }
      }
    } catch {}
    // Every request still waiting, and every one sent from now on, learns that Faber is gone.
    over = true;
    stream.destroy();
    events.end();
    for (const { failed } of asked.values()) failed(closed());
    asked.clear();
  };
  void read();

  const call = (command: string, args?: unknown): Promise<Answer> =>
    new Promise((answered, failed) => {
      if (over) return failed(closed());
      const id = next++;
      asked.set(id, { answered, failed });
      stream.write(`${requestLine(id, command, args)}\n`);
    });
  const done = async (command: string, args: unknown): Promise<unknown> => {
    const answer = await call(command, args);
    if ('error' in answer) throw new ChannelError('Refused', answer.error.key);
    return answer.ok;
  };

  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, failed) => {
    timer = setTimeout(() => failed(new ChannelError('TimedOut')), HELLO_WAIT);
  });
  try {
    const offer = await Promise.race([done('hello', { client, agentDepth, secret, token: token ?? null }), late]);
    return {
      offer,
      call,
      async subscribe(stateOnly = false) {
        if (subscribed) throw new ChannelError('Broken', 'already subscribed');
        subscribed = true;
        await done('subscribe', stateOnly ? { stateOnly } : null);
        return { next: events.next, drain: events.drain };
      },
      close: () => void stream.destroy(),
    };
  } catch (e) {
    stream.destroy();
    throw e;
  } finally {
    clearTimeout(timer);
  }
};

/** Only a pipe of this very user is used: one another account made under Faber's name would read everything sent to it. */
const openPipe = async (name: string): Promise<Duplex> => {
  const { connectUserPipe } = await import('../native/index.ts');
  try {
    return await connectUserPipe(name);
  } catch (cause) {
    throw new ChannelError((cause as { code?: unknown }).code === 'NotFound' ? 'NotFound' : 'Broken', 'the pipe did not open', { cause });
  }
};

const readSecret = async (data: string): Promise<string> => {
  try {
    const text = (await readFile(secretFile(data), 'utf8')).trim();
    if (/^[0-9a-f]{64}$/i.test(text)) return text;
  } catch {}
  throw new ChannelError('NotFound', 'no Faber ever ran there');
};

/** Connects to the Faber whose data is in `data`, as the AI this process belongs to when it belongs to one. */
export const connect = async (data: string, greeting: Greeting, env: Readonly<Record<string, string | undefined>> = process.env): Promise<Client> => {
  const secret = greeting.secret ?? (await readSecret(data));
  const token = greeting.token ?? env.FABER_AGENT_AUTH ?? env.FABER_AGENT_TOKEN;
  return clientOver(await openPipe(pipeOf(data)), { ...greeting, secret, ...(token === undefined ? {} : { token }) });
};
