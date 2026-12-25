// The person's own PATH, in the system's registry: one more folder, and every other entry as it was.
import { win32 } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { asciiLower, withoutLast } from '../../lib/text.ts';

/** The value as it is kept. `expand` is the kind whose `%USERPROFILE%` and the like are read when it is used. */
export interface PathValue {
  text: string;
  kind: 'plain' | 'expand';
}
/** `readUserPath` and `writeUserPath` of src/native, over the person's own key. */
export interface UserPath {
  /** Null when there is none. Rejects for one that cannot be read, is of another kind or is not valid text. */
  read(): Promise<PathValue | null>;
  write(value: PathValue): Promise<void>;
  /** The one lock every Faber of this person takes before it changes the PATH; null while somebody has it. */
  lock(): Promise<{ close(): void } | null>;
}

type Env = (name: string) => string | undefined;
const own: Env = (name) => process.env[name];
const plain = (path: string): string => withoutLast(asciiLower(path), '\\');
const expanded = (text: string, env: Env): string => text.replace(/%([^%;]+)%/g, (whole, name: string) => env(name) ?? whole);

/** The PATH with `dir` at its end, or null when it is already there, by its full name or through a variable Windows reads. */
export function pathWith({ text, kind }: PathValue, dir: string, env: Env = own): string | null {
  const there = (one: string): boolean => plain(one) === plain(dir) || (kind === 'expand' && plain(expanded(one, env)) === plain(dir));
  if (text.split(';').some(there)) return null;
  const kept = withoutLast(text, ';');
  return kept === '' ? dir : `${kept};${dir}`;
}

const LOCK_WAIT = 20;
const LOCK_TRIES = 250;
/** A PATH that changes under every one of these looks is not being changed by a person or an installer. */
const LOOKS = 20;
const alike = (a: PathValue | null, b: PathValue | null): boolean => a?.text === b?.text && a?.kind === b?.kind;

/**
 * Adds a folder to the person's PATH. The value keeps its kind, or entries like `%USERPROFILE%\...` would stop working; one
 * that cannot be read is an error, never an empty PATH to write over.
 *
 * Other installers write the same value and know no lock of ours. So it is read again right before the write, which goes ahead
 * only over the very value it was made from, and once more after it: a folder another program wrote over is added again.
 * Another program still fits between the last look and the write, about 0.1 ms, as in 2.0: accepted.
 */
export async function registerPath(dir: string, path: UserPath): Promise<void> {
  if (!dir.isWellFormed()) throw new Error('the folder name is not valid text');
  // The PATH would take it for two folders, the second one relative to wherever a program runs.
  if (dir.includes(';') || !win32.isAbsolute(dir)) throw new Error('the PATH cannot hold this folder name');
  let lock = await path.lock();
  for (let tries = 1; !lock; tries++) {
    if (tries === LOCK_TRIES) throw new Error('another Faber is changing the PATH');
    await sleep(LOCK_WAIT);
    lock = await path.lock();
  }
  try {
    let seen = await path.read();
    for (let looks = 0; looks < LOOKS; looks++) {
      const from: PathValue = seen ?? { text: '', kind: 'expand' };
      const text = pathWith(from, dir);
      if (text === null) return;
      const now = await path.read();
      if (alike(now, seen)) await path.write({ ...from, text });
      seen = await path.read();
    }
    throw new Error('the PATH keeps changing');
  } finally {
    lock.close();
  }
}
