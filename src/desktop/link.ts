// Calls both ways over one message channel: the desktop's main process and the engine's process ask each other things
// (src/contract/events.ts lists them). Nothing here knows Electron, so a plain test can join two ends.

export type Failure = unknown;
type Frame =
  | { k: 'call'; id: number; name: string; args: unknown }
  | { k: 'done'; id: number; ok?: unknown; err?: Failure }
  | { k: 'note'; name: string; args: unknown };

/** What one side answers or hears, by name. A handler that throws refuses the call with the thrown message. */
export type Handlers = { readonly [name: string]: (args: never) => unknown };

/** The handlers for every call of a list, typed. */
export type HandlersOf<C extends Calls> = { readonly [N in keyof C]: (args: C[N]['args']) => C[N]['answer'] | Promise<C[N]['answer']> };

/** The calls a side may make: a name, what it takes and what it answers. */
export type Calls = { readonly [name: string]: { args: unknown; answer: unknown } };

export interface Link<Out extends Calls> {
  call<N extends keyof Out & string>(name: N, args: Out[N]['args']): Promise<Out[N]['answer']>;
  /** The same names, with no answer waited for. */
  note<N extends keyof Out & string>(name: N, args: Out[N]['args']): void;
  /** Gives the link a message that arrived. Anything that is not one of its frames is ignored and answered `false`. */
  heard(message: unknown): boolean;
  /** The other side is gone: every waiting call fails, and so does every later one. */
  closed(reason: string): void;
}

/** What crosses for a failure: a refusal object (`{key, detail}`) as it is, an error by its message. */
export function refusalOf(error: unknown): Failure {
  if (error instanceof Error) return error.message;
  return error ?? 'error.host.stopped';
}

export function createLink<Out extends Calls>(send: (frame: unknown) => void, handlers: Handlers): Link<Out> {
  const waiting = new Map<number, { resolve: (value: never) => void; reject: (error: unknown) => void }>();
  let next = 1;
  let ended: string | null = null;
  const run = (name: string, args: unknown): unknown => {
    if (!Object.hasOwn(handlers, name)) throw new Error('error.host.badRequest');
    return (handlers[name] as (args: unknown) => unknown)(args);
  };
  return {
    call(name, args) {
      if (ended !== null) return Promise.reject(new Error(ended));
      const id = next++;
      return new Promise((resolve, reject) => {
        waiting.set(id, { resolve, reject });
        try {
          send({ k: 'call', id, name, args } satisfies Frame);
        } catch (error) {
          waiting.delete(id);
          reject(error);
        }
      });
    },
    note(name, args) {
      if (ended === null) send({ k: 'note', name, args } satisfies Frame);
    },
    heard(message) {
      const frame = message as Partial<Frame> | null;
      if (frame === null || typeof frame !== 'object') return false;
      if (frame.k === 'done' && typeof frame.id === 'number') {
        const asked = waiting.get(frame.id);
        waiting.delete(frame.id);
        if (asked && 'err' in frame) asked.reject(typeof frame.err === 'string' ? new Error(frame.err) : frame.err);
        else asked?.resolve(frame.ok as never);
        return true;
      }
      if (typeof (frame as { name?: unknown }).name !== 'string') return false;
      if (frame.k === 'note') {
        const { name, args } = frame as Extract<Frame, { k: 'note' }>;
        void (async () => run(name, args))().catch((error: unknown) => console.error(`faber: ${name} failed:`, refusalOf(error)));
        return true;
      }
      if (frame.k === 'call' && typeof frame.id === 'number') {
        const { id, name, args } = frame as Extract<Frame, { k: 'call' }>;
        const answer = (rest: { ok: unknown } | { err: Failure }) => {
          if (ended === null) send({ k: 'done', id, ...rest } satisfies Frame);
        };
        void (async () => run(name, args))().then((ok) => answer({ ok }), (error: unknown) => answer({ err: refusalOf(error) }));
        return true;
      }
      return false;
    },
    closed(reason) {
      ended ??= reason;
      for (const { reject } of waiting.values()) reject(new Error(ended));
      waiting.clear();
    },
  };
}
