// Which files of a copy the screen may name and read: plain files inside it, never through a link, never a protected one.
import { lstat, stat } from 'node:fs/promises';
import { missing } from '../../lib/files.ts';
import { NativeError, openPlainFile } from '../../native/index.ts';
import { equalsIgnoringAsciiCase } from '../../lib/text.ts';
import { secret } from '../../store/permissions.ts';
import { join } from '../../store/permissions/path.ts';
import { leadsAway } from '../project/lease.ts';

/** Faber's own check logs, which are no change of the person's. */
export const ownLog = (path: string): boolean => path.startsWith('.faber/verify/') || path.includes('/.faber/verify/');

/** A path inside a folder that may be named on the screen, Faber's own check logs and pictures included. */
export const readable = (path: string): boolean =>
  path !== '' && !path.startsWith('/') && !/[\\:\0]/.test(path) &&
  path.split('/').every((part) => part !== '' && part !== '.' && part !== '..' && !equalsIgnoringAsciiCase(part, '.git')) &&
  !secret(path, true);
/** A path inside a repository, as git spells it, that may also be given to git. */
export const safe = (path: string): boolean => readable(path) && !ownLog(path);

/** A tracked path may have been replaced by a link to a folder: git must not read through it either. */
async function plainParents(root: string, path: string): Promise<boolean> {
  let full = root;
  for (const part of path.split('/').slice(0, -1)) {
    full = join(full, part);
    try {
      const own = await lstat(full);
      if (!own.isDirectory() || leadsAway(own, await stat(full))) return false;
    } catch (e) {
      return missing(e);
    }
  }
  return true;
}
/** The size of the plain file there, 0 when nothing is, and null when it is something else or cannot be told. */
export async function plainSize(root: string, path: string, allowed: (path: string) => boolean = safe): Promise<number | null> {
  if (!allowed(path) || !(await plainParents(root, path))) return null;
  try {
    const own = await lstat(join(root, path));
    return own.isFile() ? own.size : null;
  } catch (e) {
    return missing(e) ? 0 : null;
  }
}

const PIECE = 1024 * 1024;
/** Up to `limit + 1` bytes of a plain file inside the copy: the handle itself is checked, so nothing swapped in meanwhile is
 * read. Throws what the disk says. */
export async function read(root: string, path: string, limit: number, allowed: (path: string) => boolean = safe): Promise<Buffer> {
  if (!allowed(path)) throw new NativeError('InvalidInput', 'the path is refused');
  const file = await openPlainFile(root, path);
  try {
    const pieces: Buffer[] = [];
    for (let got = 0; got <= limit; ) {
      const want = Math.min(PIECE, limit + 1 - got);
      const piece = await file.read(got, want);
      if (piece.length === 0) break;
      pieces.push(piece);
      got += piece.length;
      if (piece.length < want) break;
    }
    return Buffer.concat(pieces);
  } finally {
    file.close();
  }
}
