// Deleting a folder of Faber's own without ever going through a link in it: a link is removed, what it leads to stays.
import { lstat, readdir, rmdir, stat, unlink } from 'node:fs/promises';
import { missing } from '../../../lib/files.ts';
import { join } from '../../../store/permissions/path.ts';
import { leadsAway } from '../lease.ts';

const AT_ONCE = 32;
/** Does `work` for each item, a few at a time. The first failure is thrown once the batch it is in has ended. */
export async function inBatches<T>(items: readonly T[], work: (item: T) => Promise<void>): Promise<void> {
  for (let at = 0; at < items.length; at += AT_ONCE) {
    const batch = await Promise.allSettled(items.slice(at, at + AT_ONCE).map(work));
    const failed = batch.find((result) => result.status === 'rejected');
    if (failed) throw failed.reason;
  }
}
/** Something else may have removed it first. */
const quietly = async (work: Promise<void>): Promise<void> => work.catch((e: unknown) => { if (!missing(e)) throw e; });

/** Whether the folder is one of its own, not a link and not another volume (which Node takes for a folder). */
export const ownFolder = async (path: string): Promise<boolean> => {
  const own = await lstat(path);
  return own.isDirectory() && !leadsAway(own, await stat(path));
};

/** Removes a folder and all in it. Throws what the disk says about the first thing that would not go. */
export async function removeTree(path: string): Promise<void> {
  if (!(await ownFolder(path))) {
    const own = await lstat(path);
    return quietly(own.isDirectory() ? rmdir(path) : unlink(path));
  }
  const entries = await readdir(path, { withFileTypes: true });
  await inBatches(entries.filter((entry) => !entry.isDirectory()), (entry) => quietly(unlink(join(path, entry.name))));
  for (const entry of entries) if (entry.isDirectory()) await removeTree(join(path, entry.name)).catch((e: unknown) => { if (!missing(e)) throw e; });
  await quietly(rmdir(path));
}
