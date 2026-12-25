// Waiting in the pane: one user at a time, a value others wait on, and an end for anything that takes too long. Every wait
// takes the pane's clock, so a test decides how time passes, and an agent's wait ends with the call that made it.
import type { Clock } from '../../lib/clock.ts';

/** What a wait that ran out of time answers. */
export const LATE = Symbol('late');

/** The answer of `work`, or a rejection as soon as `stop` fires. `work` itself goes on; nobody hears how it ends. */
export function orStop<T>(work: Promise<T>, stop?: AbortSignal): Promise<T> {
  if (!stop) return work;
  if (stop.aborted) {
    void work.catch(() => {});
    return Promise.reject(stop.reason as Error);
  }
  return new Promise((resolve, reject) => {
    const ended = () => reject(stop.reason as Error);
    stop.addEventListener('abort', ended, { once: true });
    void work.then(resolve, reject).finally(() => stop.removeEventListener('abort', ended));
  });
}

/** The answer of `work`, or `LATE` after `ms`. */
export function within<T>(clock: Clock, ms: number, work: Promise<T>, stop?: AbortSignal): Promise<T | typeof LATE> {
  const timed = new Promise<T | typeof LATE>((resolve, reject) => {
    const cancel = clock.after(ms, () => resolve(LATE));
    void work.then(resolve, reject).finally(cancel);
  });
  return orStop(timed, stop);
}

export function sleep(clock: Clock, ms: number, stop?: AbortSignal): Promise<void> {
  return orStop(new Promise<void>((resolve) => void clock.after(ms, resolve)), stop);
}

/** One user at a time, in the order they asked. */
export class Lock {
  private last: Promise<void> = Promise.resolve();

  /** Answers how to let go, once it is this caller's turn. A caller that stops waiting gives its turn to the next. */
  async hold(stop?: AbortSignal): Promise<() => void> {
    const { promise, resolve } = Promise.withResolvers<void>();
    const turn = this.last;
    this.last = turn.then(() => promise);
    try {
      await orStop(turn, stop);
    } catch (error) {
      resolve();
      throw error;
    }
    return resolve;
  }

  async run<T>(work: () => Promise<T> | T, stop?: AbortSignal): Promise<T> {
    const release = await this.hold(stop);
    try {
      return await work();
    } finally {
      release();
    }
  }
}

/** A value and the waits for what it becomes. */
export class Watched<T> {
  private readonly waits = new Set<() => void>();
  private now: T;
  constructor(first: T) {
    this.now = first;
  }

  get value(): T {
    return this.now;
  }
  set value(next: T) {
    this.now = next;
    for (const look of [...this.waits]) look();
  }

  /** Whether `wanted` held within `ms`: at once when it holds already. */
  async until(clock: Clock, wanted: (value: T) => boolean, ms: number, stop?: AbortSignal): Promise<boolean> {
    if (wanted(this.now)) return true;
    const { promise, resolve } = Promise.withResolvers<true>();
    const look = () => {
      if (wanted(this.now)) resolve(true);
    };
    this.waits.add(look);
    try {
      return (await within(clock, ms, promise, stop)) !== LATE;
    } finally {
      this.waits.delete(look);
    }
  }
}
