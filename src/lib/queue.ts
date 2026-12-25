/**
 * A queue between one that produces and one that reads, never longer than `limit`. When it is full the oldest go and the
 * reader is told how many (`lagged`), so a slow reader costs neither memory nor the producer's time.
 */
export interface BoundedQueue<T> extends AsyncIterable<T | Lagged> {
  push(item: T): void;
  /** What waits is still read; after it the reader ends. */
  close(): void;
  readonly size: number;
}
export class Lagged {
  readonly missed: number;
  constructor(missed: number) {
    this.missed = missed;
  }
}

export const boundedQueue = <T>(limit: number): BoundedQueue<T> => {
  const items: T[] = [];
  let missed = 0;
  let closed = false;
  let wake: (() => void) | undefined;
  const stir = (): void => {
    wake?.();
    wake = undefined;
  };
  return {
    push(item) {
      if (closed) return;
      if (items.length >= limit) {
        items.shift();
        missed++;
      }
      items.push(item);
      stir();
    },
    close() {
      closed = true;
      stir();
    },
    get size() {
      return items.length;
    },
    async *[Symbol.asyncIterator]() {
      for (;;) {
        if (missed) {
          const lag = new Lagged(missed);
          missed = 0;
          yield lag;
        } else if (items.length) yield items.shift()!;
        else if (closed) return;
        else await new Promise<void>((go) => (wake = go));
      }
    },
  };
};
