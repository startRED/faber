// Deleting a folder of Faber's own that an AI, or a program it started, could write in. Node's `rm` is not for those: where
// Windows refuses to delete a link it goes through it and deletes what is behind, and its retries are counted again at each
// level of the tree, so one file in use holds it for minutes.
import { realpath, unlink } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { codeOf, missing } from '../lib/files.ts';
import { type MemoryDirectory, openMemoryDirectory, removeTree } from '../native/index.ts';

/** How long one folder is tried for, all of it together: a file in use for longer than that is not let go in a moment. */
const LIMIT = 3_000;
const AGAIN = 100;

type Refused = { readonly why: unknown } | undefined;
const refusal = (why: unknown): Refused => (missing(why) ? undefined : { why });
/** One try at a folder with all in it, a link itself or a file. */
const taken = (path: string): Promise<Refused> =>
  removeTree(path)
    .catch((why: unknown) => {
      if (codeOf(why) !== 'NotADirectory') throw why;
      return unlink(path);
    })
    .then(() => undefined, refusal);

/**
 * Deletes what can be deleted, each thing once, and gives the first refusal. The native call never goes through a link, but it
 * stops at the first thing that will not go: then the rest goes piece by piece, while the folder it is in is held open so that
 * nobody can put a link in its place.
 */
const once = async (path: string, until: number): Promise<Refused> => {
  const all = await taken(path);
  if (!all || process.platform !== 'win32') return all;
  let held: MemoryDirectory;
  try {
    // A link, or a file: nothing of it is ours to go into.
    held = await openMemoryDirectory(path);
  } catch {
    return all;
  }
  let first: Refused;
  try {
    for (const name of await held.names(1_000_000)) {
      if (performance.now() >= until) return first ?? all;
      const left = await once(join(path, name), until);
      first ??= left;
    }
  } catch (why) {
    first ??= { why };
  } finally {
    held.close();
  }
  return first ?? taken(path);
};

/**
 * Removes a folder and all in it; one that is gone already is fine. A link in it, or in its place, goes itself, and what it
 * leads to stays. What is in use is tried again until `limit`, one time for the whole folder; then it throws the refusal, with
 * everything else gone.
 */
export const removeFolder = async (path: string, limit = LIMIT): Promise<void> => {
  const until = performance.now() + limit;
  // Links above it are the person's (a data folder on another drive). The folder itself is not looked through.
  const above = await realpath(dirname(path)).catch((error: unknown) => {
    if (missing(error)) return undefined;
    throw error;
  });
  if (above === undefined) return;
  const place = join(above, basename(path));
  for (;;) {
    const left = await once(place, until);
    if (!left) return;
    if (performance.now() + AGAIN >= until) throw left.why;
    await new Promise((resolve) => setTimeout(resolve, AGAIN));
  }
};
