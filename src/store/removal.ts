// Deleting a folder of Faber's own that an AI, or a program it started, could write in. Node's `rm` is not for those: where
// Windows refuses to delete a link it goes through it and deletes what is behind, and its retries are counted again at each
// level of the tree, so one file in use holds it for minutes.
import { readdir, realpath, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { codeOf, missing, retryBusy } from '../lib/files.ts';
import { keyedMutex } from '../lib/mutex.ts';
import { openMemoryDirectory, openRemoval } from '../native/index.ts';
import type { NativeFailure, Removal } from '../native/types.ts';

/** How long a folder that is in use is tried for: one held for longer than that is not let go in a moment. */
const LIMIT = 3_000;
const AGAIN = 100;
const SHARING_VIOLATION = 32;
/** A removal works in parts this long: one cannot be cut. */
const PART = 250;
/** The longest one removal goes on, also while it gets on: a tree deeper than one part reaches would never end. */
const WHOLE = 2 * 60_000;
/** How long a removal still goes on once Faber closes, or begun after that. */
const ENDING = 1_000;

/** When Faber began to close. */
let closing: number | undefined;
/** Faber closes: every removal stops soon where it is, and throws. Who asked for it knows how the next start finds the rest. */
export const endRemovals = (): void => {
  closing ??= performance.now();
  for (const hurry of underWay) hurry();
};
export const allowRemovals = (): void => void (closing = undefined);
/** One part at a time, whoever asked: the disk is for what the person does. Quiet ones among themselves, so that none holds a
 * removal somebody waits for. */
const parts = keyedMutex();
/** What the parts under way do when Faber closes. */
const underWay = new Set<() => void>();
const closes = (): Error => Object.assign(new Error('Faber closes'), { code: 'TimedOut' });
/** A part goes on past its time on a slow disk, and a quiet one may stand still while others keep every processor busy: `left`
 * milliseconds after Faber closes nobody waits for it any more. Its end comes with the process at the latest, which takes
 * Windows seconds when it has to end a quiet one: so that one too gets the time to end by itself. */
const unlessClosing = (part: Promise<void>, left: () => number): Promise<void> =>
  new Promise((done, fail) => {
    let timer: NodeJS.Timeout | undefined;
    const hurry = (): void => void (timer = setTimeout(() => fail(closes()), Math.max(0, left())));
    if (closing === undefined) underWay.add(hurry);
    else hurry();
    void part.then(done, fail).finally(() => {
      underWay.delete(hurry);
      clearTimeout(timer);
    });
  });

/** Whether the folder holds nothing but files of these names. The temporary folder is everybody's, and a name alone does not
 * say who made what is in it. */
export const holdsOnly = async (folder: string, names: readonly string[]): Promise<boolean> =>
  (await readdir(folder, { withFileTypes: true }).catch(() => null))?.every((entry) => entry.isFile() && names.includes(entry.name)) ?? false;

/**
 * Removes a folder and all in it; one that is gone already is fine. A link in it, or in its place, goes itself, and what it
 * leads to stays, also when a program puts it there meanwhile. What is in use is tried again until `limit`, one time for the
 * whole folder; then it throws the first refusal. Time in which nothing refuses to go does not count: a large folder only takes
 * longer, and throws `TimedOut` when it takes too long. `quiet`: behind everything else for the processor and the disk, for what
 * nobody waits for. `before` is asked right before each part: what it throws ends the removal there, and is thrown as it is.
 */
export const removeFolder = (path: string, limit = LIMIT, quiet = false, before?: () => Promise<void>): Promise<void> =>
  removing(() => openRemoval(path), limit, quiet, before);

/** `removeFolder` for a name that may be a file as well, which `removeFolder` refuses. A file is only unlinked: should a
 * folder or a link stand there by then, a folder stays, and of a link only the link goes. */
export const removeEntry = async (path: string, limit = LIMIT): Promise<void> => {
  try {
    await removeFolder(path, limit);
  } catch (error) {
    if (codeOf(error) !== 'NotADirectory') throw error;
    const pause = (): Promise<void> => new Promise((done) => setTimeout(done, AGAIN));
    await retryBusy(() => unlink(path), { waits: Math.ceil(limit / AGAIN), wait: pause }).catch((refusal: unknown) => {
      if (!missing(refusal)) throw refusal;
    });
  }
};

/**
 * `removeFolder` for `inside` (with `/`) of a folder that others may write in: a link anywhere below `root`, also one put there
 * meanwhile, is refused, and nothing is removed. Links in `root` itself are followed. Every folder on the way is held while the
 * removal is opened, the one to remove too: so none can be renamed, and none is empty, which it must be to be made a link where
 * it stands. Only a local drive of Windows can be held so. Elsewhere the caller's own check is all there is.
 */
export const removeWithin = (root: string, inside: string, limit = LIMIT, quiet = false): Promise<void> =>
  removing(async () => {
    const real = await realpath(root);
    const path = join(real, inside);
    if (process.platform !== 'win32' || !/^(?:\\\\\?\\)?[a-z]:/i.test(real)) return openRemoval(path);
    using _held = await openMemoryDirectory(real, { relative: inside });
    return await openRemoval(path);
  }, limit, quiet);

/** The steps of both, on what `open` gives. */
export const removing = async (open: () => Promise<Removal>, limit: number, quiet = false, before?: () => Promise<void>): Promise<void> => {
  const began = performance.now();
  let until = began + limit;
  const end = (): number => Math.min(began + WHOLE, closing === undefined ? Infinity : Math.max(closing, began) + ENDING);
  const tried = async <T>(work: () => Promise<T>, again: (error: unknown) => boolean): Promise<T> => {
    for (let wait = AGAIN; ; ) {
      try {
        return await work();
      } catch (error) {
        if (missing(error) || !again(error)) throw error;
        const [now, goes] = [performance.now(), codeOf(error) === 'TimedOut'];
        if (goes) until = now + limit;
        wait = goes ? 0 : AGAIN;
        if (now + wait >= (goes ? end() : Math.min(until, end()))) throw error;
      }
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    }
  };
  let part = PART;
  let ended: { readonly by: unknown } | undefined;
  const some = async (tree: Removal): Promise<void> => {
    if (quiet && closing !== undefined) throw closes();
    await before?.().catch((by: unknown) => {
      ended = { by };
      throw by;
    });
    const from = performance.now();
    const most = Math.max(1, Math.ceil(Math.min(part, end() - from)));
    try {
      await unlessClosing(tree.attempt(most, { quiet }), () => end() - performance.now());
    } finally {
      // Reading the names of a very large folder can take the whole part: the next one has time for more than that.
      part = Math.min(LIMIT, PART + 2 * Math.max(0, performance.now() - from - most));
    }
  };
  try {
    using tree = await tried(open, (error) => (error as Partial<NativeFailure>).osCode === SHARING_VIOLATION);
    // A file in the folder's place never becomes a folder.
    await tried(() => parts.run(quiet ? 'quiet' : '', () => some(tree)), (error) => !ended && codeOf(error) !== 'NotADirectory' && !(quiet && closing !== undefined));
  } catch (error) {
    if (ended || !missing(error)) throw error;
  }
};
