// Reading and making files where a link must never be followed: what stands in the data folder may have been put there by a
// project's command.
import { type BigIntStats, constants } from 'node:fs';
import { type FileHandle, lstat, mkdir, open } from 'node:fs/promises';
import { missing, writeFault } from '../lib/files.ts';
import { fault, isFault, unlessMissing } from './fault.ts';

/** A file's length and last change in nanoseconds: the same pair means the file was not written since. */
export type Stamp = `${number}:${bigint}`;
export const stampFrom = ({ size, mtimeNs }: BigIntStats): Stamp => `${Number(size)}:${mtimeNs}`;

/** What stands at `path` itself; undefined when nothing does. */
export const look = async (path: string): Promise<BigIntStats | undefined> => {
  try {
    return await unlessMissing(lstat(path, { bigint: true }));
  } catch {
    throw fault('read');
  }
};
export const folderThere = async (path: string): Promise<boolean> => {
  const found = await look(path);
  if (!found) return false;
  if (!found.isDirectory()) throw fault('corrupt');
  return true;
};
export const ensureFolder = async (path: string): Promise<void> => {
  if (await folderThere(path)) return;
  await mkdir(path, { recursive: true }).catch((e: unknown) => {
    throw writeFault(e);
  });
  if (!(await folderThere(path))) throw fault('corrupt');
};
export const refuseLink = async (path: string): Promise<void> => {
  if ((await look(path))?.isSymbolicLink()) throw fault('corrupt');
};

/**
 * Reads a file only when it is plain and has one name: a second name outside the data folder would let a project's command
 * write what is read here. The open file itself is asked, so nothing can take its place in between.
 */
export const readPlain = async (path: string, max?: number): Promise<{ bytes: Buffer; stamp: Stamp } | undefined> => {
  const found = await look(path);
  if (!found) return undefined;
  if (!found.isFile() || (max !== undefined && found.size > max)) throw fault('corrupt');
  let file: FileHandle;
  try {
    file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  } catch (e) {
    if (missing(e)) return undefined;
    throw fault('read');
  }
  try {
    const held = await file.stat({ bigint: true });
    if (!held.isFile() || held.nlink !== 1n || held.ino !== found.ino || held.dev !== found.dev) throw fault('corrupt');
    const bytes = await file.readFile();
    if (max !== undefined && bytes.length > max) throw fault('corrupt');
    return { bytes, stamp: stampFrom(held) };
  } catch (e) {
    throw isFault(e, 'corrupt') ? e : fault('read');
  } finally {
    await file.close();
  }
};
