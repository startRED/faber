import { setImmediate as nextTurn } from 'node:timers/promises';

/** The longest one piece of work keeps the engine's loop before others get their turn. */
const SLICE_MS = 8;

/** Call the answer between the pieces of long work: it lets the loop go on once this work has held it for a while. */
export type Rest = () => Promise<void> | undefined;
export const paced = (): Rest => {
  let since = performance.now();
  return () => {
    if (performance.now() - since < SLICE_MS) return undefined;
    return nextTurn().then(() => {
      since = performance.now();
    });
  };
};
