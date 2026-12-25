// Bounded, read-only discovery of skill folders and plugin installation manifests, never CLI configuration or credentials.
import { lstat, open, realpath, stat } from 'node:fs/promises';
import type { Stats } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { missing } from '../lib/files.ts';
import { pathWithin } from './project/git.ts';
import { leadsAway } from './project/lease.ts';

/** Whether a name is a link: a symbolic one, a junction or a folder where another volume is mounted. */
export const linked = async (path: string, own: Stats): Promise<boolean> =>
  own.isSymbolicLink() || (own.isDirectory() && leadsAway(own, await stat(path)));
/** The same for a name that may be absent or unreadable: null then. */
export const plain = async (path: string): Promise<Stats | null> => {
  try {
    const own = await lstat(path);
    return (await linked(path, own)) ? null : own;
  } catch {
    return null;
  }
};
export const plainFolder = async (path: string): Promise<boolean> => (await plain(path))?.isDirectory() === true;
export const plainFile = async (path: string): Promise<boolean> => (await plain(path))?.isFile() === true;

/** A place under a folder that Faber does not read: a link, or a name that leaves it. */
export class Refused extends Error {}

/** Checks every part: a junction inside an otherwise safe root must never reach another CLI's setup. Answers null when it is
 * not there and throws `Refused` or the system's error for the rest. */
export async function scoped(root: string, relative: string): Promise<string | null> {
  const parts = relative.split(/[\\/]/).filter((part) => part !== '' && part !== '.');
  if (isAbsolute(relative) || parts.some((part) => part === '..' || part.includes(':'))) throw new Refused();
  try {
    const top = await realpath(root);
    let path = top;
    for (const part of parts) {
      path = join(path, part);
      if (await linked(path, await lstat(path))) throw new Refused();
    }
    const real = await realpath(path);
    if (!pathWithin(real, top)) throw new Refused();
    return real;
  } catch (e) {
    if (missing(e)) return null;
    throw e;
  }
}

/** At most `limit` bytes of a file and one more, which says there was more. */
export async function startOf(path: string, limit: number): Promise<Buffer> {
  const file = await open(path, 'r');
  try {
    const pieces: Buffer[] = [];
    let size = 0;
    for (;;) {
      const piece = Buffer.allocUnsafe(Math.min(64 * 1024, limit + 1 - size));
      const { bytesRead } = piece.length === 0 ? { bytesRead: 0 } : await file.read(piece, 0, piece.length);
      if (bytesRead === 0) return Buffer.concat(pieces, size);
      pieces.push(piece.subarray(0, bytesRead));
      size += bytesRead;
    }
  } finally {
    await file.close();
  }
}
