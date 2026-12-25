// Faber 2.0 opens the same data folder and, finding this Faber's `budget.lock`, only closes Projects: it goes on writing
// conversations over this one's. It cannot be changed any more, but it looks for an open Faber by a mutex and a hidden window,
// so this Faber holds both for as long as it may write, and a 2.0 opened then hands over and ends before it reads anything.
import path from 'node:path';
import { holdInstance } from '../native/index.ts';
import type { Closable } from '../native/types.ts';

/** How long a 2.0 that is closing gets. The mutex of one that was only handing over is also gone well within it. */
const PATIENCE_MS = 3_000;
const AGAIN_MS = 100;

/** Whether 2.0, started by a person, would open this same data folder. A 2.0 with `FABER_DATA_DIR` looks for no other Faber. */
export function sharedWith2(platform: NodeJS.Platform, dataDir: string, standard: string): boolean {
  if (platform !== 'win32') return false;
  return path.win32.relative(standard, dataDir) === '';
}

export interface Place {
  readonly id: string;
  /** A second start wants to see Faber. It brings nothing else along. */
  readonly front: () => void;
  readonly hold?: typeof holdInstance;
  readonly patienceMs?: number;
}

/** The place 2.0 looks for, or null while a 2.0 has it: this Faber must then not open the data. */
export async function holdPlace({ id, front, hold = holdInstance, patienceMs = PATIENCE_MS }: Place): Promise<Closable | null> {
  const until = performance.now() + patienceMs;
  for (;;) {
    const held = await hold(id, front);
    if (held || performance.now() >= until) return held;
    await new Promise((resolve) => setTimeout(resolve, AGAIN_MS));
  }
}
