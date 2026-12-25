// Time, passed in so a test can hold it still. Nothing in src/core reads the system clock.
import { named, timerName } from './slow.ts';

export interface Clock {
  /** Unix milliseconds. */
  now(): number;
  /** Milliseconds that only go forward: for spans, never for a date. */
  steady(): number;
  /** Runs `then` once after `ms`; the answer cancels it. A pending timer never keeps the process alive. */
  after(ms: number, then: () => void): () => void;
}

/** Longer waits overflow Node's timer, which would then fire at once. */
const MAX_TIMER = 2_147_483_647;

export const systemClock: Clock = {
  now: () => Date.now(),
  steady: () => performance.now(),
  after: (ms, then) => {
    let timer: NodeJS.Timeout;
    const wait = (left: number): void => {
      const part = Math.min(Math.max(left, 0), MAX_TIMER);
      timer = setTimeout(() => (left > part ? wait(left - part) : named(timerName(then), then)), part);
      timer.unref();
    };
    wait(ms);
    return () => clearTimeout(timer);
  },
};

export interface TestClock extends Clock {
  /** Moves time forward and runs what falls due, in order. */
  tick(ms: number): void;
}
export const testClock = (start = 0): TestClock => {
  let at = start;
  let order = 0;
  const waiting = new Map<number, { due: number; run: () => void }>();
  return {
    now: () => at,
    steady: () => at,
    after: (ms, then) => {
      const key = order++;
      waiting.set(key, { due: at + Math.max(ms, 0), run: then });
      return () => void waiting.delete(key);
    },
    tick: (ms) => {
      const end = at + ms;
      for (;;) {
        const next = [...waiting].filter(([, w]) => w.due <= end).sort(([a, x], [b, y]) => x.due - y.due || a - b)[0];
        if (!next) break;
        waiting.delete(next[0]);
        at = Math.max(at, next[1].due);
        next[1].run();
      }
      at = end;
    },
  };
};
