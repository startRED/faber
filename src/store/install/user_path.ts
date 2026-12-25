// The person's own PATH, in the system's registry: one more folder, and every other entry as it was.
import { withoutLast } from '../../lib/text.ts';

/** The value as it is kept. `expand` is the kind whose `%USERPROFILE%` and the like are read when it is used. */
export interface PathValue {
  text: string;
  kind: 'plain' | 'expand';
}
/** contract-request: `src/native` should offer these two over `HKEY_CURRENT_USER\Environment`, value `Path` (the `winreg` calls
 * of `default_register_path`). Node reaches the registry only by starting another program. */
export interface UserPath {
  /** Null when there is none. Rejects for one that cannot be read, is of another kind or is not valid text. */
  read(): Promise<PathValue | null>;
  write(value: PathValue): Promise<void>;
}

const same = (a: string, b: string): boolean => {
  const plain = (path: string): string => withoutLast(path, '\\').replace(/[A-Z]/g, (letter) => letter.toLowerCase());
  return plain(a) === plain(b);
};
/** The PATH with `dir` at its end, or null when it is already there. */
export function pathWith(current: string, dir: string): string | null {
  if (current.split(';').some((one) => same(one, dir))) return null;
  const kept = withoutLast(current, ';');
  return kept === '' ? dir : `${kept};${dir}`;
}

/** Adds a folder to the person's PATH. The value keeps its kind, or entries like `%USERPROFILE%\...` would stop working; one
 * that cannot be read is an error, never an empty PATH to write over. */
export async function registerPath(dir: string, path: UserPath): Promise<void> {
  if (!dir.isWellFormed()) throw new Error('the folder name is not valid text');
  const current = (await path.read()) ?? { text: '', kind: 'expand' };
  const text = pathWith(current.text, dir);
  if (text !== null) await path.write({ ...current, text });
}
