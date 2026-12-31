// Git's NUL-separated listings. A name that is not UTF-8 is left out: the screen could not name it back.
import { isUtf8 } from 'node:buffer';
import type { FileChange } from '../../shared/projects.ts';
import { trim, words } from '../../lib/text.ts';
import { safe } from './files.ts';
import { MAX_FILES } from './request.ts';

const NUL = 0;
/** The records between NULs, without the empty ones. */
export function records(bytes: Buffer): Buffer[] {
  const found: Buffer[] = [];
  for (let at = 0; at < bytes.length; ) {
    const end = bytes.indexOf(NUL, at);
    const stop = end < 0 ? bytes.length : end;
    if (stop > at) found.push(bytes.subarray(at, stop));
    at = stop + 1;
  }
  return found;
}
export const textOf = (bytes: Buffer): string | null => (isUtf8(bytes) ? bytes.toString() : null);

/** Only complete records become a page: a cut one is read again with the next. `used` counts their bytes, NULs included. */
export function page(bytes: Buffer, cap: number): { found: { record: Buffer; end: number }[]; used: number } {
  const found: { record: Buffer; end: number }[] = [];
  let used = 0;
  while (found.length < cap) {
    const end = bytes.indexOf(NUL, used);
    if (end < 0) break;
    found.push({ record: bytes.subarray(used, end), end: end + 1 });
    used = end + 1;
  }
  return { found, used };
}

/** Where a record comes from: the index, the tree of a commit, or the files git does not track. */
export type Source = 'index' | 'tree' | 'untracked';
export interface Entry {
  readonly path: string;
  /** A tree says the size of each file without reading it. */
  readonly size: number | null;
}
const numberOf = (text: string): number | null => (/^\+?\d+$/.test(text) && Number.isSafeInteger(Number(text)) ? Number(text) : null);

/** A regular file of the listing; null for a link, a folder and a submodule. A file in conflict is one, in each of its stages:
 * the copy's own file, markers and all, is what changed. */
export function entry(record: Buffer, source: Source): Entry | null {
  const text = textOf(record);
  if (text === null) return null;
  if (source === 'untracked') return { path: text, size: null };
  const tab = text.indexOf('\t');
  if (tab < 0) return null;
  const fields = words(text.slice(0, tab));
  const path = text.slice(tab + 1);
  if (fields[0] !== '100644' && fields[0] !== '100755') return null;
  if (source === 'index') return fields.length === 3 ? { path, size: null } : null;
  const size = numberOf(fields[3] ?? '');
  return fields.length === 4 && fields[1] === 'blob' && size !== null ? { path, size } : null;
}

/** Whether the listing holds `path` itself or nothing of it: a literal path still selects what is below a folder. */
export function exactFile(listing: Buffer, path: string, source: Source): boolean {
  const [name, below] = [Buffer.from(path), Buffer.from(`${path}/`)];
  return records(listing).every((record) => {
    const tab = record.indexOf(9);
    if (tab < 0) return false;
    const found = record.subarray(tab + 1);
    if (found.subarray(0, below.length).equals(below)) return false;
    return !found.equals(name) || entry(record, source)?.path === path;
  });
}

const STATUS: Readonly<Record<string, FileChange['status']>> = { A: 'added', D: 'deleted' };
/** `--raw --numstat -z --no-renames`: raw records carry the status, numstat records carry counts and unquoted paths. */
export function numstat(listing: Buffer): FileChange[] {
  const statuses = new Map<string, FileChange['status']>();
  const files: FileChange[] = [];
  const all = records(listing).map(textOf);
  for (let i = 0; i < all.length && files.length < MAX_FILES; i++) {
    const record = all[i];
    if (record?.startsWith(':')) {
      const path = all[++i];
      if (path === null || path === undefined) break;
      statuses.set(path, STATUS[record.at(-1) ?? ''] ?? 'modified');
      continue;
    }
    const [, added = '', removed = '', path = ''] = /^([^\t]*)\t([^\t]*)\t([^]*)$/.exec(record ?? '') ?? [];
    if (!safe(path)) continue;
    const binary = added === '-' || removed === '-';
    const [plus, minus] = binary ? [0, 0] : [numberOf(trim(added)), numberOf(trim(removed))];
    if (plus === null || minus === null) continue;
    files.push({ path, added: plus, removed: minus, binary, countsKnown: !binary, tooLarge: false, status: statuses.get(path) ?? 'modified' });
  }
  return files;
}

export function countLines(bytes: Buffer): number {
  let count = 0;
  for (let at = bytes.indexOf(10); at >= 0; at = bytes.indexOf(10, at + 1)) count++;
  return bytes.length > 0 && bytes.at(-1) !== 10 ? count + 1 : count;
}
