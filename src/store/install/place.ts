// Puts the files of an install where they belong, all of them or none. A copy takes seconds and may be cut at any moment (Faber
// closes, the disk fills), so it goes under a name of its own beside its place and only a rename gives it the real one. The
// renames may be cut too: a note written before anything else says what to undo and take away, whoever comes next.
import { constants } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { copyFile, lstat, mkdir, open, readFile, readdir, rm } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { missing, realDisk, replaceFile, retryBusy } from '../../lib/files.ts';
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
  /** For a test: called after each copy and each rename. */
  readonly step?: () => void;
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
/** The files of one install, by their names under its folder: whether something was in each place, and what the new one is. */
interface Swap {
  readonly id: string;
  readonly files: readonly { readonly name: string; readonly had: boolean; readonly sha256: string }[];
}
/** The path of a file under the folder, as `relative` gives it: no other drive, no way up, no stream and none of Faber's own. */
const isName = (name: unknown): name is string =>
  typeof name === 'string' && !isAbsolute(name) && name.split(sep).every((part) => /^[^\\/:]*[^\\/:. ]$/.test(part) && !part.startsWith('.faber-'));
const isSwap = (value: unknown): value is Swap =>
  isRecord(value) && typeof value.id === 'string' && /^[0-9a-f]{12}$/.test(value.id) && Array.isArray(value.files)
  && value.files.every((file: unknown) => isRecord(file) && isName(file.name) && typeof file.had === 'boolean' && typeof file.sha256 === 'string' && /^[0-9a-f]{64}$/.test(file.sha256));
/** Whether every folder on the way is the folder's own: through a link, the file would be somewhere else. */
async function isWithin(root: string, name: string): Promise<boolean> {
  for (let at = dirname(name); at !== '.'; at = dirname(at)) {
    const own = await lstat(join(root, at)).catch(() => null);
    if (own && !own.isDirectory()) return false;
  }
  return true;
}
/** Undefined only when there is none. Rejects for one that cannot be read now: what it says must not be lost. */
async function noted(root: string, waits?: number): Promise<Swap | 'damaged' | undefined> {
  const text = await patiently(() => readFile(join(root, NOTE), 'utf8'), waits).catch((error: unknown) => {
    if (missing(error)) return undefined;
    throw error;
  });
  if (text === undefined) return undefined;
  let swap: unknown;
  try {
    swap = JSON.parse(text);
  } catch {
    return 'damaged';
  }
  if (!isSwap(swap)) return 'damaged';
  for (const { name } of swap.files) if (!(await isWithin(root, name))) return 'damaged';
  return swap;
}

const forget = (root: string, waits?: number): Promise<void> => patiently(() => rm(join(root, NOTE), { force: true }), waits);

/** Whether the very file an install made stands there, and not one of the same name. */
async function isMade(to: string, sha256: string, waits?: number): Promise<boolean> {
  const own = await lstat(to).catch(() => null);
  return own !== null && own.isFile() && (await patiently(() => digestOf(to), waits)) === sha256;
}
/** Puts right what a swap left, from what the disk shows of it: after a failure and after a kill alike. The old files go back,
 * unless every new one is in its place already, or another installer has been there since: what it put is never touched.
 * Throws while a file cannot be read or moved; the note and the copies stay then, for the next one to go on. */
async function undo(root: string, { id, files }: Swap, waits?: number): Promise<void> {
  const seen = await Promise.all(files.map(async ({ name, had, sha256 }) => {
    const to = join(root, name);
    const [fresh, aside] = [freshOf(to, id), asideOf(to, id)];
    return { to, fresh, aside, had, placed: await there(to), made: await isMade(to, sha256, waits), copied: await there(fresh), kept: await there(aside) };
  }));
  const finished = seen.every(({ made }) => made);
  // What this swap never touched has its copy still waiting; what it placed is the copy, which then waits no more.
  const others = seen.some(({ placed, made, had, copied, kept }) => placed && (kept ? !made || copied : !made && !(had && copied)));
  // Renames begin when every copy is made: one still missing, and nothing put aside, says that none began. What stands there now
  // is the person's, were it the same version.
  const copying = seen.every(({ kept }) => !kept) && seen.some(({ made, copied }) => !made && !copied);
  const settled = finished || others || copying;
  let failed: { readonly error: unknown } | undefined;
  for (const { to, fresh, aside, had, placed, made, copied, kept } of seen.toReversed()) {
    try {
      if (!settled && made && !copied && (kept || !had)) await move(to, fresh, waits);
      if (kept && !(settled && placed)) await move(aside, to, waits);
    } catch (error) {
      // One that cannot go back must not keep the others from it.
      failed = { error };
    }
  }
  if (failed) throw failed.error;
  // A new program that is running cannot be deleted, under any name: the next install takes it away.
  for (const { fresh } of seen) await patiently(() => rm(fresh, { force: true }), waits).catch(() => {});
  if (settled) for (const { aside } of seen) await drop(aside);
  await forget(root, waits);
}

/** Undoes a swap whose note says nothing. An empty place tells that one was cut: the newest program put aside from an empty place
 * is of that swap, and all it put aside goes back, so no old program is left with new helpers. One put aside before the note was
 * written is an earlier install's, and never goes over what stands there. Any other empty place takes the newest of its own. What the swap added where nothing was is not known, and stays. */
async function undoDamaged(root: string, waits?: number): Promise<void> {
  const olds: { from: string; to: string; id: string; at: number; empty: boolean; folder: boolean }[] = [];
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    const [, name, id, kind] = /^(.+)\.([0-9a-f]{12})\.faber-(new|old)$/.exec(entry.name) ?? [];
    if (name === undefined || id === undefined) continue;
    const [from, to] = [join(entry.parentPath, entry.name), join(entry.parentPath, name)];
    if (kind === 'new') await drop(from);
    else {
      const own = await lstat(to).catch(() => null);
      // A rename changes `ctime` and nothing else: it is when the file was put aside.
      olds.push({ from, to, id, at: (await lstat(from)).ctimeMs, empty: own === null, folder: own?.isDirectory() ?? false });
    }
  }
  olds.sort((a, b) => b.at - a.at);
  const cut = olds.find(({ empty }) => empty)?.id;
  // Not `ctime`: whatever damaged the note may have changed it.
  const since = (await lstat(join(root, NOTE))).birthtimeMs;
  // The empty places last: while one is, the next look still sees the cut.
  for (const { from, to, id, at, empty, folder } of olds) {
    if (id !== cut || empty || folder || at < since) continue;
    await move(to, freshOf(to, id), waits);
    await move(from, to, waits);
    await drop(freshOf(to, id));
  }
  for (const { from, to, empty } of olds) if (empty && !(await there(to))) await move(from, to, waits);
  await forget(root, waits);
}
/** Puts right what a cut install left, if there was one. */
async function undoCut(root: string, waits?: number): Promise<void> {
  const cut = await noted(root, waits);
  if (cut === 'damaged') await undoDamaged(root, waits);
  else if (cut) await undo(root, cut, waits);
}

/** Stays there, empty: once deleted, a Faber that had just opened it would hold a lock nobody else sees. */
const LOCK = '.faber-install.lock';
/** Runs `work` while no other Faber installs to this folder; undefined when one still does after `wait`. */
async function alone<T>(root: string, wait: number, work: () => Promise<T>): Promise<{ readonly done: T } | undefined> {
  const file = join(root, LOCK);
  const until = performance.now() + wait;
  // A scanner may hold the lock's file too, for a moment.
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
    lock.close();
  }
}

/** Undoes the swap an earlier Faber was killed in, so the program it moved aside is found again. Costs one look when there was
 * none, waits for no install that is running, and leaves what is held for the next look. */
export async function putBackCut(root: string): Promise<void> {
  if (await there(join(root, NOTE))) await alone(root, 0, () => undoCut(root, 1)).catch(() => {});
}

// ---- Placing ----

/** Takes away what earlier installs left beside `to`: mostly a program that was still running when it was moved aside. */
async function sweep(to: string): Promise<void> {
  const [folder, start] = [dirname(to), `${basename(to)}.`];
  const ours = (name: string): boolean => name.startsWith(start) && /^[0-9a-f]{12}\.faber-(?:new|old)$/.test(name.slice(start.length));
  for (const name of await readdir(folder).catch(() => [])) if (ours(name)) await drop(join(folder, name));
}

/** Copies `from` whole to a new file, on the disk and read back before it counts. */
async function copyWhole(from: string, copy: string, sha256: string): Promise<void> {
  await copyFile(from, copy, constants.COPYFILE_EXCL);
  const file = await patiently(() => open(copy, 'r+'));
  await file.sync().finally(() => file.close());
  if ((await patiently(() => digestOf(copy))) !== sha256) throw new Error(`${basename(copy)} was not copied whole`);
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
async function placeAlone(files: readonly Placed[], { root, replace, step }: PlaceOptions): Promise<void> {
  // Never a note over one that still says how to undo another swap.
  await undoCut(root);
  const id = randomBytes(6).toString('hex');
  const made: Swap['files'][number][] = [];
  for (const { from, to } of files) {
    const old = replace ? await lstat(to).catch(() => null) : null;
    if (old?.isDirectory()) throw new Error(`${to} is a folder`);
    const name = relative(root, to);
    if (!isName(name) || !(await isWithin(root, name))) throw new Error(`${to} is outside the folder of the install`);
    await mkdir(dirname(to), { recursive: true });
    made.push({ name, had: old !== null, sha256: await digestOf(from) });
  }
  const swap: Swap = { id, files: made };
  try {
    // Before the copies too: cut there, they are found by it and taken away.
    await replaceFile(realDisk, join(root, NOTE), JSON.stringify(swap));
    for (const [i, { from, to }] of files.entries()) {
      await copyWhole(from, freshOf(to, id), made[i]!.sha256);
      step?.();
    }
    for (const [i, { to }] of files.entries()) {
      if (made[i]!.had) {
        await move(to, asideOf(to, id));
        step?.();
      }
      await move(freshOf(to, id), to);
      step?.();
    }
  } catch (error) {
    await undo(root, swap).catch(() => {});
    throw error;
  }
  // Every file is in its place: one that keeps the note open does not change that, and the next look finds the install finished.
  await forget(root).catch(() => {});
  // One still running stays under its other name until the next install. As in 2.0, nobody looks whether a scanner took a new one
  // away since its rename: the old one goes all the same, and the next look for the program says it is not there.
  for (const { to } of files) await sweep(to);
}
