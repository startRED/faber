// The lock a move and its recovery need: the addon's file lock on `start.lock`, the same the first engine takes with
// `File::try_lock`, so the two never work on one folder at once. Child processes do not inherit it, and it is let go when the
// process ends however it ends.
import { lockFile } from '../../native/index.ts';

/** Undefined when another process did not let go within `withinMs`. */
export type Hold = (file: string, withinMs: number, stop?: AbortSignal) => Promise<{ close(): void } | undefined>;

export type Lock = (file: string) => Promise<{ close(): void } | null>;
const RETRY = 100;

export const holdWith = (lock: Lock): Hold => async (file, withinMs, stop) => {
  for (const until = performance.now() + withinMs; ; ) {
    const held = await lock(file);
    if (held) return held;
    if (performance.now() >= until || stop?.aborted) return undefined;
    await new Promise((next) => setTimeout(next, RETRY));
  }
};
export const storageHold: Hold = holdWith(lockFile);

/** How often an engine that started without the lock asks for it again. */
const LATER = 1_000;
/**
 * For a start that found the lock held: it goes on, and takes the lock once the other lets go, so that no later start moves
 * while this engine lives. The answer lets it go, or stops asking.
 */
export const holdLater = (hold: Hold, file: string, every = LATER): { close(): void } => {
  let held: { close(): void } | undefined;
  let closed = false;
  let timer: NodeJS.Timeout | undefined;
  const ask = async (): Promise<void> => {
    const got = await hold(file, 0).catch(() => undefined);
    if (got && closed) got.close();
    else if (got) held = got;
    else if (!closed) timer = setTimeout(() => void ask(), every).unref();
  };
  timer = setTimeout(() => void ask(), every).unref();
  return {
    close() {
      closed = true;
      clearTimeout(timer);
      held?.close();
      held = undefined;
    },
  };
};
