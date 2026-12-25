// Puts the files of an install where they belong, all of them or none. A copy takes seconds and may be cut at any moment (Faber
// closes, the disk fills), so it goes under a name of its own beside its place and only a rename gives it the real one. The
// renames may be cut too: a note written before the first one says how to undo them, whoever comes next.
import { constants } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { copyFile, lstat, mkdir, open, readFile, readdir, rm } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { realDisk, replaceFile, retryBusy } from '../../lib/files.ts';
import { isRecord } from '../../lib/json.ts';
import { lockFile, renameNew } from '../../native/index.ts';
import { digestOf } from './download.ts';

export interface Placed {
  readonly from: string;
  readonly to: string;
}
export interface PlaceOptions {
  /** The folder all of them go to. */
  readonly root: string;
  /** What is there moves aside first; without it, a place already taken is an error and stays as it is. */
  readonly replace: boolean;
  /** For a test: called after each rename. */
  readonly moved?: () => void;
}

const drop = (file: string): Promise<void> => rm(file, { force: true }).catch(() => {});
const there = (path: string): Promise<boolean> => lstat(path).then(() => true, () => false);
/** A scanner may hold a program it has just seen for a second or more: tries for about 2 s. */
const PATIENT = 12;
const patiently = <T>(work: () => Promise<T>, waits = PATIENT): Promise<T> => retryBusy(work, { waits });
const move = (from: string, to: string, waits?: number): Promise<void> => patiently(() => renameNew(from, to), waits);
const freshOf = (to: string, id: string): string => `${to}.${id}.faber-new`;
const asideOf = (to: string, id: string): string => `${to}.${id}.faber-old`;

// ---- A swap that was cut ----

const NOTE = '.faber-swap.json';
/** The files of one install, by their names under its folder, and whether something was in each place. */
interface Swap {
  readonly id: string;
  readonly files: readonly { readonly name: string; readonly had: boolean }[];
}
const isSwap = (value: unknown): value is Swap =>
  isRecord(value) && typeof value.id === 'string' && /^[0-9a-f]{12}$/.test(value.id) && Array.isArray(value.files)
  && value.files.every((file: unknown) => isRecord(file) && typeof file.name === 'string' && typeof file.had === 'boolean' && !isAbsolute(file.name) && !file.name.split(/[\\/]/).includes('..'));
async function noted(root: string): Promise<Swap | undefined> {
  try {
    const swap: unknown = JSON.parse(await readFile(join(root, NOTE), 'utf8'));
    return isSwap(swap) ? swap : undefined;
  } catch {
    return undefined;
  }
}

/** Puts back what a swap moved, from what the disk shows of it: after a failure and after a kill alike. Throws while a file
 * cannot go back; the note and the copies stay then, for the next one to go on. */
async function undo(root: string, { id, files }: Swap, waits?: number): Promise<void> {
  const seen = await Promise.all(files.map(async ({ name, had }) => {
    const to = join(root, name);
    const [fresh, aside] = [freshOf(to, id), asideOf(to, id)];
    return { to, fresh, aside, had, placed: await there(to), copied: await there(fresh), kept: await there(aside) };
  }));
  // One program put aside, its copy never placed and yet something there: another installer came since, and what it put stays.
  const foreign = seen.some(({ placed, copied, kept }) => placed && copied && kept);
  let failed: { readonly error: unknown } | undefined;
  for (const { to, fresh, aside, had, placed, copied, kept } of foreign ? [] : seen.reverse()) {
    try {
      if (placed && !copied && (kept || !had)) await move(to, fresh, waits);
      if (kept) await move(aside, to, waits);
    } catch (error) {
      // One that cannot go back must not keep the others from it.
      failed = { error };
    }
  }
  if (failed) throw failed.error;
  await rm(join(root, NOTE), { force: true });
  for (const { fresh } of seen) await drop(fresh);
}

const LOCK = '.faber-install.lock';
/** Runs `work` while no other Faber installs to this folder; undefined when one still does after `wait`. */
async function alone<T>(root: string, wait: number, work: () => Promise<T>): Promise<{ readonly done: T } | undefined> {
  const file = join(root, LOCK);
  const until = performance.now() + wait;
  // Refused for an instant while whoever had it takes the file away.
  const ask = (): ReturnType<typeof lockFile> => retryBusy(() => lockFile(file));
  let lock = await ask();
  while (!lock) {
    if (performance.now() >= until) return undefined;
    await sleep(100);
    lock = await ask();
  }
  try {
    return { done: await work() };
  } finally {
    // Before it is let go: whoever comes next makes a new one.
    await drop(file);
    lock.close();
  }
}

/** Undoes the swap an earlier Faber was killed in, so the program it moved aside is found again. Costs one look when there was
 * none, waits for no install that is running, and leaves what is held for the next look. */
export async function putBackCut(root: string): Promise<void> {
  if (!(await noted(root))) return;
  await alone(root, 0, async () => {
    const swap = await noted(root);
    if (swap) await undo(root, swap, 1);
  }).catch(() => {});
}

// ---- Placing ----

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

/** Another Faber's install copies hundreds of megabytes at most. */
const OTHER_INSTALL = 60_000;
/**
 * Gives every file its place. What was there comes back if anything fails: Windows lets a running program be renamed, never
 * written over or deleted, and a link moves by itself.
 */
export async function place(files: readonly Placed[], options: PlaceOptions): Promise<void> {
  await mkdir(options.root, { recursive: true });
  if (!(await alone(options.root, OTHER_INSTALL, () => placeAlone(files, options)))) throw new Error('another Faber is installing there');
}
async function placeAlone(files: readonly Placed[], { root, replace, moved }: PlaceOptions): Promise<void> {
  const cut = await noted(root);
  if (cut) await undo(root, cut);
  const id = randomBytes(6).toString('hex');
  const had: boolean[] = [];
  try {
    for (const { from, to } of files) {
      const old = replace ? await lstat(to).catch(() => null) : null;
      if (old?.isDirectory()) throw new Error(`${to} is a folder`);
      had.push(old !== null);
      await mkdir(dirname(to), { recursive: true });
      await sweep(to, 'new');
      await copyWhole(from, freshOf(to, id));
    }
  } catch (error) {
    for (const { to } of files) await drop(freshOf(to, id));
    throw error;
  }
  const swap: Swap = { id, files: files.map(({ to }, i) => ({ name: relative(root, to), had: had[i]! })) };
  try {
    await replaceFile(realDisk, join(root, NOTE), JSON.stringify(swap));
    for (const [i, { to }] of files.entries()) {
      if (had[i]) {
        await move(to, asideOf(to, id));
        moved?.();
      }
      await move(freshOf(to, id), to);
      moved?.();
    }
    await rm(join(root, NOTE), { force: true });
  } catch (error) {
    await undo(root, swap).catch(() => {});
    throw error;
  }
  // One still running stays under its other name until the next install.
  if (replace) for (const { to } of files) await sweep(to, 'old');
}
