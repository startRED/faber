// Faber 2.0 opens the same data folder and, finding this Faber's `budget.lock`, only closes Projects: it goes on writing
// conversations over this one's. It cannot be changed any more, but it looks for an open Faber by a mutex and a hidden window,
// so this Faber holds both for as long as it may write, and a 2.0 opened then hands over and ends before it reads anything.
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { folderHeld, holdInstance, programsNamed } from '../native/index.ts';
import type { Closable } from '../native/types.ts';

/** For a start that was only handing over, and a 2.0 just closing: it gives its mutex back first and saves after (`olderGone`). */
const PATIENCE_MS = 3_000;
const AGAIN_MS = 100;

/** Whether 2.0, started by a person, would open this same data folder. A 2.0 with `FABER_DATA_DIR` looks for no other Faber. */
export function sharedWith2(platform: NodeJS.Platform, dataDir: string, standard: string): boolean {
  if (platform !== 'win32') return false;
  return path.win32.relative(real(standard), real(dataDir)) === '';
}
/** The folder a link or a short name leads to; the name itself while nothing is there. */
function real(folder: string): string {
  try { return realpathSync.native(folder); } catch { return folder; }
}

export interface Place {
  readonly id: string;
  /** A second start wants to see Faber. It brings nothing else along. */
  readonly front: () => void;
  /** From when `hold` can answer: Electron hears nothing before Chromium is ready, however long that takes. */
  readonly hears: Promise<unknown>;
  readonly hold?: typeof holdInstance;
  readonly patienceMs?: number;
}

/** The place 2.0 looks for, or null while a 2.0 has it: this Faber must then not open the data. */
export async function holdPlace({ id, front, hears, hold = holdInstance, patienceMs = PATIENCE_MS }: Place): Promise<Closable | null> {
  // The patience is for a 2.0 that is closing, so none of it goes while nothing can be asked.
  let until = Infinity;
  void hears.then(() => { until = performance.now() + patienceMs; });
  for (;;) {
    const held = await hold(id, front);
    if (held || performance.now() >= until) return held;
    await new Promise((resolve) => setTimeout(resolve, AGAIN_MS));
  }
}

export interface Closing {
  readonly dataDir: string;
  /** This Faber's own program: what runs under it is no 2.0. */
  readonly exe: string;
  /** Called once, when the wait is long enough to be told. */
  readonly waiting: () => void;
  readonly stop?: AbortSignal;
  readonly held?: typeof folderHeld;
  readonly named?: typeof programsNamed;
  readonly tellAfterMs?: number;
}

/** Whether 2.0's app, not its command line in `bin`, is among these programs. One Windows says nothing about may be it. */
function olderAmong(programs: readonly string[], exe: string): boolean {
  return programs.some((file) => !file || (path.win32.relative(exe, file) !== '' && path.win32.basename(path.win32.dirname(file)).toLowerCase() !== 'bin'));
}

/**
 * Resolves once no 2.0 can write to the data any more. Quitting, a 2.0 gives its mutex and window back first and saves after,
 * so having the place says nothing about that. Its process holds the data folder until it ends, and so does a terminal that
 * stands there: both signs together are a 2.0. There is no time limit, because opening over it loses messages.
 */
export async function olderGone({ dataDir, exe, waiting, stop, held = folderHeld, named = programsNamed, tellAfterMs = 1500 }: Closing): Promise<void> {
  const tellAt = performance.now() + tellAfterMs;
  let told = false;
  while (!stop?.aborted && (await held(dataDir).catch(() => true)) && olderAmong(await named('faber.exe').catch(() => []), exe)) {
    if (!told && performance.now() >= tellAt) {
      told = true;
      waiting();
    }
    await new Promise((resolve) => setTimeout(resolve, AGAIN_MS));
  }
}
