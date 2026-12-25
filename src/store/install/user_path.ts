// The person's own PATH, in the system's registry: one more folder, and every other entry as it was.
import { win32 } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { asciiLower, withoutLast } from '../../lib/text.ts';

/** The value as it is kept. `expand` is the kind whose `%USERPROFILE%` and the like are read when it is used. */
export interface PathValue {
  text: string;
  kind: 'plain' | 'expand';
}
/** `readUserPath` and `changeUserPath` of src/native, over the person's own key. */
export interface UserPath {
  /** Null when there is none. Rejects for one that cannot be read, is of another kind or is not valid text. */
  read(): Promise<PathValue | null>;
  /** Writes `value` over `seen` alone, both in one step; false when the PATH is another one by now. */
  change(seen: PathValue | null, value: PathValue): Promise<boolean>;
  /** The one lock every Faber of this person takes before it changes the PATH; null while somebody has it. Rejects where none can
   * be made: the PATH is changed without it then, since `change` alone already writes over nothing it did not see. */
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

/** How long another Faber may keep the lock, and how often it is asked for. */
const LOCK_LIMIT = 5000;
const LOCK_WAIT = 20;
/** A PATH that changes under every one of these looks is not being changed by a person or an installer. */
const LOOKS = 20;

/**
 * Adds a folder to the person's PATH. The value keeps its kind, or entries like `%USERPROFILE%\...` would stop working; one
 * that cannot be read is an error, never an empty PATH to write over.
 *
 * Other installers write the same value and know no lock of ours. So it is written only over the very value it was made from,
 * and read once more after it: a folder another program wrote over is added again.
 * The registry itself compares nothing, so another program still fits between the look and the write of that one call: less than
 * 0.1 ms, measured on a loaded PC.
 */
export async function registerPath(dir: string, path: UserPath): Promise<void> {
  if (!dir.isWellFormed()) throw new Error('the folder name is not valid text');
  // The PATH would take it for two folders, the second one relative to wherever a program runs.
  if (dir.includes(';') || !win32.isAbsolute(dir)) throw new Error('the PATH cannot hold this folder name');
  /** What to write over, and what; null when the folder is there. */
  const missing = async (): Promise<{ readonly seen: PathValue | null; readonly next: PathValue } | null> => {
    const seen = await path.read();
    const from: PathValue = seen ?? { text: '', kind: 'expand' };
    const text = pathWith(from, dir);
    return text === null ? null : { seen, next: { ...from, text } };
  };
  // Before the lock: an install whose folder is there already needs nothing from whoever has it.
  if (!(await missing())) return;
  const until = performance.now() + LOCK_LIMIT;
  const ask = (): ReturnType<UserPath['lock']> => path.lock().catch(() => ({ close: () => {} }));
  let lock = await ask();
  while (!lock) {
    if (performance.now() >= until) throw new Error('another Faber is changing the PATH');
    await sleep(LOCK_WAIT);
    lock = await ask();
  }
  try {
    for (let looks = 0; looks < LOOKS; looks++) {
      const change = await missing();
      if (!change) return;
      await path.change(change.seen, change.next);
    }
    throw new Error('the PATH keeps changing');
  } finally {
    lock.close();
  }
}
