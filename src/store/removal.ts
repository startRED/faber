// Deleting a folder of Faber's own that an AI, or a program it started, could write in. Node's `rm` is not for those: where
// Windows refuses to delete a link it goes through it and deletes what is behind, and its retries are counted again at each
// level of the tree, so one file in use holds it for minutes.
import { missing } from '../lib/files.ts';
import { openRemoval } from '../native/index.ts';

/** How long one folder is tried for, all of it together: a file in use for longer than that is not let go in a moment. */
const LIMIT = 3_000;
const AGAIN = 100;

/**
 * Removes a folder and all in it; one that is gone already is fine. A link in it, or in its place, goes itself, and what it
 * leads to stays, also when a program puts it there meanwhile. What is in use is tried again until `limit`, one time for the
 * whole folder; then it throws the refusal, with everything else gone.
 */
export const removeFolder = async (path: string, limit = LIMIT): Promise<void> => {
  const until = performance.now() + limit;
  const left = (): number => Math.max(1, Math.ceil(until - performance.now()));
  try {
    using tree = await openRemoval(path);
    for (;;) {
      try {
        return await tree.attempt(left());
      } catch (error) {
        if (missing(error) || performance.now() + AGAIN >= until) throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, AGAIN));
    }
  } catch (error) {
    if (!missing(error)) throw error;
  }
};
