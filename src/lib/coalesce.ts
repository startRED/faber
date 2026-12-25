import type { Clock } from './clock.ts';

/**
 * Saves that come close together become one. The first `mark` of a key starts a wait of `ms`; `save` then runs once, with
 * whatever is current by then. A key saves one at a time: a mark that comes during its save makes one more after it.
 */
export interface Coalesced {
  /** `wait`: this one may wait longer than `ms`. The earliest hour of its marks is the one that counts. */
  mark(key: string, wait?: number): void;
  /** Saves `key` now if it is marked, and waits for the save under way. Rejects with the save's own error. */
  flush(key: string): Promise<void>;
  /** The same for every key, at shutdown. All are tried; then the first error is thrown. */
  flushAll(): Promise<void>;
  /** Forgets a mark: the thing itself is gone. A save under way still ends. */
  drop(key: string): Promise<void>;
  pending(key: string): boolean;
}

interface Entry {
  marked: boolean;
  cancel: (() => void) | undefined;
  /** The hour of the wait, while there is a `cancel`. */
  due: number;
  running: Promise<void> | undefined;
  /** The one save that comes after the running one, for everybody who asks meanwhile. */
  next: Promise<void> | undefined;
}

/** `failed` hears the error of a save nobody waits for. The key stays marked, so the next mark or flush tries again. */
export const coalesced = (clock: Clock, ms: number, save: (key: string) => Promise<void>, failed: (key: string, error: unknown) => void): Coalesced => {
  const entries = new Map<string, Entry>();
  const start = async (key: string, entry: Entry): Promise<void> => {
    entry.cancel?.();
    entry.cancel = undefined;
    if (!entry.marked) return;
    entry.marked = false;
    // Started in a microtask, so a `save` that throws at once still settles this promise.
    const running = Promise.resolve().then(() => save(key));
    entry.running = running;
    try {
      await running;
    } catch (e) {
      entry.marked = true;
      throw e;
    } finally {
      entry.running = undefined;
      if (!entry.marked && entries.get(key) === entry) entries.delete(key);
    }
  };
  /** However many ask while a save is slow, the last of them waits for that save and one more, never for a line of them. */
  const run = (key: string, entry: Entry): Promise<void> => {
    if (entry.next) return entry.next;
    if (!entry.running) return start(key, entry);
    entry.next = entry.running.catch(() => {}).then(() => {
      entry.next = undefined;
      return start(key, entry);
    });
    return entry.next;
  };
  const flush = async (key: string): Promise<void> => {
    const entry = entries.get(key);
    if (entry) await run(key, entry);
  };
  return {
    mark(key, wait = ms) {
      const entry = entries.get(key) ?? { marked: false, cancel: undefined, due: 0, running: undefined, next: undefined };
      entries.set(key, entry);
      entry.marked = true;
      const due = clock.steady() + wait;
      if (entry.cancel && entry.due <= due) return;
      entry.cancel?.();
      entry.due = due;
      entry.cancel = clock.after(wait, () => {
        entry.cancel = undefined;
        run(key, entry).catch((e: unknown) => failed(key, e));
      });
    },
    flush,
    async flushAll() {
      const done = await Promise.allSettled([...entries.keys()].map(flush));
      const broken = done.find((d) => d.status === 'rejected');
      if (broken) throw broken.reason;
    },
    async drop(key) {
      const entry = entries.get(key);
      if (!entry) return;
      entries.delete(key);
      entry.cancel?.();
      entry.marked = false;
      await entry.running?.catch(() => {});
    },
    pending: (key) => entries.has(key),
  };
};
