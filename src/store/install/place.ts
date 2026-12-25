// Puts the files of an install where they belong, all of them or none. A copy takes seconds and may be cut at any moment (Faber
// closes, the disk fills), so it goes under a name of its own beside its place and only a rename gives it the real one.
import { constants } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { copyFile, lstat, mkdir, open, readdir, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { retryBusy } from '../../lib/files.ts';
import { renameNew } from '../../native/index.ts';
import { digestOf } from './download.ts';

export interface Placed {
  readonly from: string;
  readonly to: string;
}

const drop = (file: string): Promise<void> => rm(file, { force: true }).catch(() => {});
/** A scanner may hold a program it has just seen for a second or more: tries for about 2 s. */
const patiently = <T>(work: () => Promise<T>): Promise<T> => retryBusy(work, { waits: 12 });
const move = (from: string, to: string): Promise<void> => patiently(() => renameNew(from, to));
/** Takes away what an earlier install left beside `to`: a copy cut half way, or a program that was still running then. */
async function sweep(to: string, kind: 'new' | 'old'): Promise<void> {
  const [folder, start] = [dirname(to), `${basename(to)}.`];
  const ours = (name: string): boolean => name.startsWith(start) && new RegExp(`^[0-9a-f]{12}\\.faber-${kind}$`).test(name.slice(start.length));
  for (const name of await readdir(folder).catch(() => [])) if (ours(name)) await drop(join(folder, name));
}

/** Copies `from` whole to a new file, on the disk and read back before it counts. */
async function copyWhole(from: string, copy: string): Promise<void> {
  await copyFile(from, copy, constants.COPYFILE_EXCL);
  const file = await patiently(() => open(copy, 'r+'));
  await file.sync().finally(() => file.close());
  if ((await patiently(() => digestOf(copy))) !== (await digestOf(from))) throw new Error(`${basename(copy)} was not copied whole`);
}

/**
 * Gives every file its place. With `replace`, what is there moves aside first and comes back if anything fails: Windows lets a
 * running program be renamed, never written over or deleted, and a link moves by itself. Without it, a place already taken is
 * an error and stays as it is.
 */
export async function place(files: readonly Placed[], { replace }: { replace: boolean }): Promise<void> {
  const id = randomBytes(6).toString('hex');
  const [fresh, aside] = [(to: string) => `${to}.${id}.faber-new`, (to: string) => `${to}.${id}.faber-old`];
  const undo: (() => Promise<void>)[] = [];
  try {
    for (const { from, to } of files) {
      await mkdir(dirname(to), { recursive: true });
      await sweep(to, 'new');
      await copyWhole(from, fresh(to));
    }
    for (const { to } of files) {
      const there = replace ? await lstat(to).catch(() => null) : null;
      if (there?.isDirectory()) throw new Error(`${to} is a folder`);
      if (there) {
        await move(to, aside(to));
        undo.push(() => move(aside(to), to));
      }
      await move(fresh(to), to);
      undo.push(() => move(to, fresh(to)));
    }
  } catch (error) {
    // One that cannot go back must not keep the others from it.
    for (const back of undo.reverse()) await back().catch(() => {});
    for (const { to } of files) await drop(fresh(to));
    throw error;
  }
  // One still running stays under its other name until the next install.
  if (replace) for (const { to } of files) await sweep(to, 'old');
}
