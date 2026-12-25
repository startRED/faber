/** Runs work one at a time for each key, in the order it was asked. Different keys never wait for each other. */
export interface KeyedMutex {
  run<T>(key: string, work: () => Promise<T> | T): Promise<T>;
  /** Whether something runs or waits under `key`. */
  busy(key: string): boolean;
}

export const keyedMutex = (): KeyedMutex => {
  const last = new Map<string, Promise<unknown>>();
  return {
    run(key, work) {
      // One that failed does not stop the next: only its own caller hears of it.
      const mine = (last.get(key) ?? Promise.resolve()).then(work, work);
      const settled = mine.then(
        () => {},
        () => {},
      );
      last.set(key, settled);
      void settled.then(() => {
        if (last.get(key) === settled) last.delete(key);
      });
      return mine;
    },
    busy: (key) => last.has(key),
  };
};
