// Leaving out large files nobody touched, by what git itself remembers of them: their contents are not read.
import { lstat, stat } from 'node:fs/promises';
import type { BigIntStats } from 'node:fs';
import { words } from '../../lib/text.ts';
import { WINDOWS, join } from '../../store/permissions/path.ts';
import { validOid } from '../project/git.ts';
import { records, textOf } from './records.ts';
import { whole, type Request } from './request.ts';

interface Cached {
  /** Nanoseconds since 1970. */
  readonly ctime: bigint;
  readonly mtime: bigint;
  readonly dev: bigint;
  readonly ino: bigint;
  readonly uid: bigint;
  readonly gid: bigint;
  readonly size: bigint;
}
/** The mode and the id of a file's contents. */
export type Identity = readonly [mode: string, oid: string];
const same = (a: Identity | null, b: Identity | null): boolean => a !== null && b !== null && a[0] === b[0] && a[1] === b[1];

const nanoseconds = (text: string): bigint | null => {
  const [, seconds, rest] = /^(\d+):(\d{1,9})$/.exec(text) ?? [];
  return seconds === undefined || rest === undefined ? null : BigInt(seconds) * 1_000_000_000n + BigInt(rest);
};

/** The one regular file of that name in the listing. Two of them, or anything else, is no identity. */
export function identity(listing: Buffer, path: string, tree: boolean): Identity | null {
  let found: Identity | null = null;
  for (const record of records(listing)) {
    const text = textOf(record);
    const tab = text?.indexOf('\t') ?? -1;
    if (text === null || tab < 0) return null;
    if (text.slice(tab + 1) !== path) continue;
    const [mode = '', second = '', third = '', ...more] = words(text.slice(0, tab));
    const shaped = tree ? second === 'blob' && more.length === 1 : third === '0' && more.length === 0;
    const oid = tree ? third : second;
    if (found || !shaped || !['100644', '100755'].includes(mode) || !validOid(oid)) return null;
    found = [mode, oid];
  }
  return found;
}

const NAMES = 'ctime: mtime: dev: ino: uid: gid: size: flags:';
/** What `ls-files --debug` prints is explicitly unstable: an unfamiliar field or shape keeps the file on the list. */
export function cached(debug: Buffer, path: string, expected: Identity): Cached | null {
  const end = debug.indexOf(0);
  if (end < 0 || !same(identity(debug.subarray(0, end + 1), path, false), expected)) return null;
  const text = textOf(debug.subarray(end + 1));
  const fields = words(text ?? '');
  const values = fields.filter((_, i) => i % 2 === 1);
  if (fields.length !== 16 || fields.filter((_, i) => i % 2 === 0).join(' ') !== NAMES || !/^0+$/.test(values[7] ?? '')) return null;
  const [ctime, mtime] = [nanoseconds(values[0] ?? ''), nanoseconds(values[1] ?? '')];
  const numbers = values.slice(2, 7);
  if (ctime === null || mtime === null || !numbers.every((value) => /^\d+$/.test(value))) return null;
  const [dev = 0n, ino = 0n, uid = 0n, gid = 0n, size = 0n] = numbers.map(BigInt);
  return { ctime, mtime, dev, ino, uid, gid, size };
}

/** Whether the file on the disk is the very one git remembers, and was written before the index: one written in the same
 * moment may have changed since. */
export function matchesDisk(cache: Cached, file: BigIntStats, mode: string, indexTime: bigint): boolean {
  if (!file.isFile() || cache.size !== file.size || cache.mtime !== file.mtimeNs || cache.mtime >= indexTime) return false;
  if (WINDOWS) return cache.ctime === file.birthtimeNs && cache.dev === 0n && cache.ino === 0n && cache.uid === 0n && cache.gid === 0n;
  const low = (value: bigint): bigint => BigInt.asUintN(32, value);
  return cache.ctime === file.ctimeNs && cache.ino === low(file.ino) && cache.uid === file.uid && cache.gid === file.gid &&
    cache.dev === low(file.dev) && (mode === '100755') === ((file.mode & 0o100n) !== 0n);
}

const ANSWER = 32 * 1024;
export async function unchanged(request: Request, root: string, path: string, index: Buffer, tree: Buffer): Promise<boolean> {
  const expected = identity(index, path, false);
  if (expected === null || !same(identity(tree, path, true), expected)) return false;
  const place = textOf((await whole(request, root, ['rev-parse', '--git-path', 'index'], ANSWER)) ?? Buffer.alloc(0))?.replace(/(?<![\r\n])[\r\n]+$/, '');
  if (!place) return false;
  try {
    const indexPath = join(root, place);
    const before = await stat(indexPath, { bigint: true });
    if (!before.isFile()) return false;
    const debug = await whole(request, root, ['ls-files', '--stage', '--debug', '-z', '--full-name', '--', path], ANSWER);
    const cache = debug && cached(debug, path, expected);
    if (!cache) return false;
    const file = await lstat(join(root, path), { bigint: true });
    const after = await stat(indexPath, { bigint: true });
    return before.size === after.size && before.mtimeNs === after.mtimeNs && matchesDisk(cache, file, expected[0], before.mtimeNs);
  } catch {
    return false;
  }
}
