// The reads the screen fires faster than they finish (host/src/queues.rs): one scan runs and only the newest waits, and a
// prompt history read can be cancelled before or after it starts.

/** `empty` answers the calls that a newer one replaced. `stop`: a newer call also tells the one that runs to give up. */
export const latestOnly = (stop: boolean) => {
  let tail: Promise<unknown> = Promise.resolve();
  let waiting: (() => void) | undefined;
  let running: AbortController | undefined;
  return <T>(empty: T, work: (signal: AbortSignal) => Promise<T>): Promise<T> => {
    const mine = new AbortController();
    waiting?.();
    if (stop) running?.abort();
    let replaced = false;
    const gone = new Promise<T>((done) => {
      waiting = () => {
        replaced = true;
        done(empty);
      };
    });
    const drop = waiting;
    const turn = tail.then(async () => {
      if (replaced) return empty;
      if (waiting === drop) waiting = undefined;
      running = mine;
      return work(mine.signal);
    });
    tail = turn.catch(() => {});
    return Promise.race([turn, gone]);
  };
};

const REMEMBERED = 32;

/** Only the newest read runs; a blur may arrive before its read starts, so recent cancels are remembered by request. */
export const promptReads = () => {
  let active: { id: string; stop: AbortController } | undefined;
  const cancelled: string[] = [];
  return {
    cancel(id: string): void {
      if (active?.id === id) {
        active.stop.abort();
        active = undefined;
      }
      cancelled.push(id);
      if (cancelled.length > REMEMBERED) cancelled.shift();
    },
    /** Undefined: this request was cancelled already. */
    start(id: string): AbortSignal | undefined {
      if (cancelled.includes(id)) return undefined;
      active?.stop.abort();
      active = { id, stop: new AbortController() };
      return active.stop.signal;
    },
    finish(id: string): void {
      if (active?.id === id) active = undefined;
    },
  };
};
