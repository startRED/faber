// Deleting a folder of Faber's own that an AI, or a program it started, could write in. Node's `rm` is not for those: where
// Windows refuses to delete a link it goes through it and deletes what is behind, and its retries are counted again at each
// level of the tree, so one file in use holds it for minutes.
import { realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { codeOf, missing } from '../lib/files.ts';
import { openMemoryDirectory, openRemoval } from '../native/index.ts';
import type { NativeFailure, Removal } from '../native/types.ts';

/** How long one folder is tried for, all of it together: a file in use for longer than that is not let go in a moment. */
const LIMIT = 3_000;
const AGAIN = 100;
const SHARING_VIOLATION = 32;

/**
 * Removes a folder and all in it; one that is gone already is fine. A link in it, or in its place, goes itself, and what it
 * leads to stays, also when a program puts it there meanwhile. What is in use is tried again until `limit`, one time for the
 * whole folder; then it throws the first refusal, or `TimedOut` when it was refused nothing and the folder was only too big.
 */
export const removeFolder = (path: string, limit = LIMIT): Promise<void> => removed(() => openRemoval(path), limit);

/**
 * `removeFolder` for `inside` (with `/`) of a folder that others may write in: a link anywhere below `root`, also one put there
 * meanwhile, is refused, and nothing is removed. Links in `root` itself are followed. Every folder on the way is held while the
 * removal is opened, the one to remove too: so none can be renamed, and none is empty, which it must be to be made a link where
 * it stands. Only a local drive of Windows can be held so. Elsewhere the caller's own check is all there is.
 */
export const removeWithin = (root: string, inside: string, limit = LIMIT): Promise<void> =>
  removed(async () => {
    const real = await realpath(root);
    const path = join(real, inside);
    if (process.platform !== 'win32' || !/^(?:\\\\\?\\)?[a-z]:/i.test(real)) return openRemoval(path);
    using _held = await openMemoryDirectory(real, { relative: inside });
    return await openRemoval(path);
  }, limit);

const removed = async (open: () => Promise<Removal>, limit: number): Promise<void> => {
  const until = performance.now() + limit;
  const left = (): number => Math.max(1, Math.ceil(until - performance.now()));
  const tried = async <T>(work: () => Promise<T>, again: (error: unknown) => boolean): Promise<T> => {
    for (;;) {
      try {
        return await work();
      } catch (error) {
        if (missing(error) || !again(error) || performance.now() + AGAIN >= until) throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, AGAIN));
    }
  };
  try {
    using tree = await tried(open, (error) => (error as Partial<NativeFailure>).osCode === SHARING_VIOLATION);
    // A file in the folder's place never becomes a folder.
    await tried(() => tree.attempt(left()), (error) => codeOf(error) !== 'NotADirectory');
  } catch (error) {
    if (!missing(error)) throw error;
  }
};
