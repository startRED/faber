// One heavy read at a time: a screen that asks again before it had its answer never piles up git processes.
import { Fail } from '../../shared/failure.ts';

/** Runs `work` alone, after what came before. A newer request with the same `key` replaces one that still waits. */
export type OneAtATime = <T>(key: string, work: () => Promise<T>) => Promise<T>;

export const oneAtATime = (): OneAtATime => {
  const waiting = new Map<string, () => void>();
  let last: Promise<unknown> = Promise.resolve();
  return async (key, work) => {
    waiting.get(key)?.();
    const turn = Promise.withResolvers<void>();
    const over = Promise.withResolvers<void>();
    const replace = (): void => turn.reject(new Fail('error.changes.read', 'A newer request replaced this read.'));
    waiting.set(key, replace);
    void last.then(() => turn.resolve());
    last = last.then(() => over.promise);
    try {
      await turn.promise;
      if (waiting.get(key) === replace) waiting.delete(key);
      return await work();
    } finally {
      over.resolve();
    }
  };
};
