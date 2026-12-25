import { lstat, readdir, rename } from 'node:fs/promises';
import { missing, retryBusy } from '../../lib/files.ts';
import { linked, plain } from '../tool_inventory.ts';
import { temporaryCopy } from './kits/files.ts';

/** Throws unless the name itself is a folder or a file of the store, never a link of any kind. */
export async function mustBePlain(path: string, kind: 'folder' | 'file'): Promise<void> {
  const own = await lstat(path);
  if ((await linked(path, own)) || !(kind === 'folder' ? own.isDirectory() : own.isFile())) throw new Error('The stored copy contains a linked or invalid path');
}
/** Whether something other than a plain folder stands at one of these names. A name that is free is fine. */
export async function anyMisplaced(paths: readonly string[]): Promise<boolean> {
  for (const path of paths) if ((await lstat(path).then(() => true, () => false)) && !(await plain(path))?.isDirectory()) return true;
  return false;
}
/** The names in a folder: none when it is not there, nothing when it cannot be read whole. */
export const listed = (folder: string): Promise<string[] | undefined> => readdir(folder).catch((e: unknown) => (missing(e) ? [] : undefined));

/** Moves a folder (or whatever has its name) out of the store in one step, then deletes it as far as it can. A file held open
 * stays in the trash, where no session looks, until a later sweep. */
export async function discard(root: string, path: string): Promise<void> {
  if (await lstat(path).then(() => false, (e: unknown) => {
    if (missing(e)) return true;
    throw e;
  })) return;
  const trash = await temporaryCopy(root, '.trash-');
  try {
    await retryBusy(() => rename(path, trash.path));
  } catch (e) {
    if (!missing(e)) throw e;
  } finally {
    await trash.done();
  }
}
/** Moves a folder within the store, waiting out a virus scanner that holds it. */
export const move = (from: string, to: string): Promise<void> => retryBusy(() => rename(from, to));
