// A new copy starts its own build folders as real copies of the project's: `target` beside the top `Cargo.toml` and
// `node_modules` beside the top `package.json`, so its first build reuses the dependencies the project already built. Each
// copy keeps folders of its own: two copies never share one, so neither can pick up the other's program.
//
// In a copied `target`, everything the project's own crates left is removed in every profile folder, so they always build
// again from the copy's files; only downloaded dependencies are reused, with their file times kept. `node_modules` is copied
// only when the copy's lockfiles are the project's, byte for byte, so the copy never runs other tool versions.
//
// Only the top of the copy is seeded, so the folder a copy lands in is the copy itself, never one inside it the agent could
// swap for a link. Nothing staged holds a link but npm's `.bin` links on macOS and Linux, each checked word by word to stay
// inside. The copy is made in a staging folder beside the copies and moved into place with a move that never replaces
// anything: a build the agent started first keeps its own. One seeding runs at a time in every Faber that shares the data
// folder, under a lock file the leftover sweep needs too. No git call and no process.
//
// Where the drive can, each file is shared with the project's instead of copied (copy-on-write: APFS, ReFS and Dev Drive,
// btrfs, XFS), so a seeded folder takes almost no room until a build changes it.
//
// What stays open: a folder of the project swapped for a link in the instant between its check and its reading is followed,
// so plain files it leads to can be copied into the copy (never written outside it).
//
// It touches a file at a time for minutes: `seedCopy` runs in a worker (src/engine/projects/seeds.ts).
import type { Stats } from 'node:fs';
import { chmod, lstat, mkdir, readdir, readFile, readlink, stat, symlink, unlink } from 'node:fs/promises';
import { setTimeout as later } from 'node:timers/promises';
import { missing } from '../../lib/files.ts';
import * as native from '../../native/index.ts';
import { utf8 } from '../../store/fault.ts';
import { isTable, parseToml } from '../../store/project_rules/toml.ts';
import { canonicalizeLater } from '../../store/permissions/disk.ts';
import { fileName, join, parent, relative, samePath, WINDOWS } from '../../store/permissions/path.ts';
import { home, validConversation } from './copy/names.ts';
import { removeTree } from './copy/tree.ts';
import { isReal, leadsAway } from './lease.ts';

/** How far seeding goes, in bytes: never a folder above `largest`, never below `keepFree` left on the drive. */
export interface Limits {
  readonly largest: number;
  readonly keepFree: number;
}
/** A large Rust build is a few GB; the drive keeps room for the copy's own builds and everything else. */
export const LIMITS: Limits = { largest: 8 * 1024 ** 3, keepFree: 10 * 1024 ** 3 };
/** What a file takes on the drive beyond its bytes, counted for the room check (one cluster). */
const PER_FILE = 4096;
/** At most this many folders are read to find a checkout's `Cargo.toml` files. */
const MANIFEST_SEARCH = 5_000;
/** Beside the copies: held by the one seeding running in any Faber on this data folder, and by the leftover sweep. */
const LOCK = '.seed.lock';
const LOCK_AGAIN = 500;
const STAGING = '.seed-';
/** The lockfiles npm, pnpm, Yarn and Bun keep. */
const NODE_LOCKS = ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb'];
/** What a profile folder keeps besides the dependencies' entries in them. */
const PROFILE_KEEP = ['.fingerprint', 'build', 'deps', 'incremental'];
/** The folders whose files and folders cargo makes targets of without a manifest naming them. */
const FOUND_TARGETS = ['src/bin', 'tests', 'benches', 'examples'];

/** Each lockfile's bytes, or null for one that is not there. */
type Locks = readonly (Buffer | null)[];
interface Item {
  readonly from: string;
  readonly to: string;
  readonly cargo: boolean;
}
/** What a new copy can start from. */
export interface Plan {
  readonly root: string;
  /** The project's lockfiles when the plan was made: `node_modules` moves in only while both sides still hold these. */
  readonly locks: Locks | null;
  readonly copy: string;
  readonly copies: string;
  readonly staging: string;
  readonly items: readonly Item[];
  /** The names of the project's own packages and their targets, in both spellings. */
  readonly own: ReadonlySet<string>;
}
/**
 * What happened to one folder. A number: copied and moved into place, with the room it took (a file shared with the project's
 * counts one cluster). `inUse`: a build started first and keeps its own. `links`: it holds a link or a special file, and a link
 * could lead a copy of it into the project. `failed`: something could not be read or written, or the copy changed under it.
 */
export type Outcome = number | 'inUse' | 'tooBig' | 'noRoom' | 'links' | 'failed';
/** The room left on the drive that holds a folder; null when nobody can say. */
export type Free = (folder: string) => Promise<number | null>;

/** Stops a copy under way with what it means for the folder. */
class Stopped extends Error {
  readonly outcome: Outcome;
  constructor(outcome: Outcome) {
    super(String(outcome));
    this.outcome = outcome;
  }
}
const availableSpaceOf: Free = async (folder) => {
  try {
    using root = await native.openRoot(folder);
    return await root.availableSpace();
  } catch {
    return null;
  }
};
const outcomeOf = (error: unknown): Outcome => (error instanceof Stopped ? error.outcome : 'failed');

// ----- What is on the disk -----

/** What the name itself is, and whether it leads elsewhere: a link, a junction or a mounted volume. */
async function seen(path: string): Promise<{ readonly own: Stats; readonly link: boolean }> {
  const own = await lstat(path);
  return { own, link: leadsAway(own, own.isDirectory() ? await stat(path) : null) };
}
const plainDir = (path: string): Promise<boolean> => seen(path).then(({ own, link }) => !link && own.isDirectory(), () => false);
const plainFile = (path: string): Promise<boolean> => seen(path).then(({ own, link }) => !link && own.isFile(), () => false);
const there = (path: string): Promise<boolean> => lstat(path).then(() => true, () => false);
const realOf = async (path: string): Promise<string | null> => {
  const found = await canonicalizeLater(path);
  return found.ok ? found.value : null;
};
/** Whether `name` came whole from the disk: one that is no text cannot be told from the project's own. */
const isText = (name: string): boolean => name.isWellFormed() && !name.includes('\ufffd');
/** A folder that is not a link and whose real place is still inside `top`: checked right before each folder is read, so one
 * swapped for a link since is not followed. */
const stillPlain = async (dir: string, top: string): Promise<boolean> => {
  const real = (await plainDir(dir)) ? await realOf(dir) : null;
  return real !== null && relative(real, top) !== null;
};

// ----- The plan -----

/**
 * Every name a checkout's own crates can leave in a `target`: each package's name and its library, program, test, bench and
 * example names, named in the manifest or found by cargo, with dashes and with underscores. Null when a manifest or a name
 * cannot be read or the search ran out: a crate left unfound would keep the project's build of it.
 */
async function ownNames(top: string): Promise<Set<string> | null> {
  const names = new Set<string>();
  const add = (name: string): void => void names.add(name).add(name.replaceAll('-', '_'));
  const named = (value: unknown): void => {
    const name = isTable(value) ? value.get('name') : undefined;
    if (typeof name === 'string') add(name);
  };
  const manifests: string[] = [];
  const folders = [top];
  try {
    for (let read = 1; folders.length > 0; read += 1) {
      if (read > MANIFEST_SEARCH) return null;
      const dir = folders.pop() as string;
      for (const name of await readdir(dir)) {
        if (name === '.git' || name === 'target' || name === 'node_modules') continue;
        const path = join(dir, name);
        if (await plainDir(path)) folders.push(path);
        else if (name === 'Cargo.toml' && (await plainFile(path))) manifests.push(path);
      }
    }
    for (const manifest of manifests) {
      const table = parseToml(utf8(await readFile(manifest)));
      named(table.get('package'));
      named(table.get('lib'));
      for (const kind of ['bin', 'test', 'bench', 'example']) {
        const targets = table.get(kind);
        if (Array.isArray(targets)) targets.forEach(named);
      }
      for (const found of FOUND_TARGETS) {
        for (const file of await readdir(join(parent(manifest) ?? top, found)).catch(() => [])) {
          if (!isText(file)) return null;
          add(file.replace(/\.rs$/, ''));
        }
      }
    }
    return names;
  } catch {
    return null;
  }
}
/** The top lockfiles of a checkout; null when one is there but is not a plain, readable file. */
async function locksOf(top: string): Promise<Locks | null> {
  const all: (Buffer | null)[] = [];
  for (const name of NODE_LOCKS) {
    const path = join(top, name);
    try {
      if ((await there(path)) && !(await plainFile(path))) return null;
      all.push(await readFile(path));
    } catch (e) {
      if (!missing(e)) return null;
      all.push(null);
    }
  }
  return all;
}
const sameLocks = (a: Locks | null, b: Locks | null): boolean =>
  a !== null && b !== null && a.every((bytes, i) => (bytes === null ? b[i] === null : (b[i]?.equals(bytes) ?? false)));

/** What the new copy of conversation `id`, at `copy` and made from the checkout at `root`, can start from. Null when the
 * project has no build folder to start from. */
export async function plan(data: string, id: string, root: string, copy: string): Promise<Plan | null> {
  if (!validConversation(id) || !(await plainDir(root)) || !(await plainDir(copy))) return null;
  // Only a copy in Faber's own folder of copies, never the project itself or a folder that holds it.
  const mine = join(home(data), id);
  const [source, target, own] = [await realOf(root), await realOf(copy), (await isReal(mine)) ? await realOf(mine) : null];
  if (source === null || target === null || own === null || !samePath(target, own) || relative(source, target) !== null) return null;
  const locks = await locksOf(source);
  const items: Item[] = [];
  let names: Set<string> | null = null;
  for (const [name, manifest, cargo] of [['target', 'Cargo.toml', true], ['node_modules', 'package.json', false]] as const) {
    const item = { from: join(source, name), to: join(own, name), cargo };
    // A folder git checked out into the copy is tracked: it is never replaced or added to.
    if (!(await plainFile(join(own, manifest))) || !(await plainDir(item.from)) || (await there(item.to))) continue;
    if (cargo) {
      // A package the project has and the copy's commit lacks left its build in the project's `target` too.
      const [here, theirs] = [await ownNames(own), await ownNames(source)];
      names = here && theirs && here.union(theirs);
      if (!names) continue;
    } else if (!sameLocks(locks, await locksOf(own)) || !locks?.some((bytes) => bytes !== null)) continue;
    items.push(item);
  }
  if (items.length === 0) return null;
  return { root: source, locks, copy: own, copies: home(data), staging: join(home(data), `${STAGING}${id}`), items, own: names ?? new Set() };
}

// ----- The copy of one folder -----

/**
 * Whether a link in the folder `at` (its names from the copied folder's top) reading `to` is one of npm's `.bin` links that
 * stays inside: relative, in a `.bin` folder, and resolving only through plain folders, since it never steps into a `.bin`
 * folder, where the only links are. Judged on the words of the link alone.
 */
export function binLink(at: readonly string[], to: string, windows = WINDOWS): boolean {
  // Spelled any way: on a volume that ignores case, `.BIN` is the same folder. A name that is not text is taken for one on
  // the way, never as the folder the link sits in.
  const named = (name: string | undefined): boolean => name !== undefined && isText(name) && name.toLowerCase() === '.bin';
  const bin = (name: string): boolean => !isText(name) || named(name);
  if (windows || !named(at.at(-1)) || to.startsWith('/')) return false;
  const place = [...at];
  for (const part of to.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (place.pop() === undefined) return false;
      continue;
    }
    const last = place.at(-1);
    if (bin(part) || (last !== undefined && bin(last))) return false;
    place.push(part);
  }
  return true;
}

/** The room `root` takes. A link or a special file stops it, but npm's `.bin` links outside a cargo folder. */
async function measure(root: string, largest: number, cargo: boolean): Promise<number> {
  const top = await realOf(root);
  if (top === null) throw new Stopped('failed');
  let total = 0;
  const folders: string[][] = [[]];
  for (let at = folders.pop(); at; at = folders.pop()) {
    const dir = at.reduce(join, root);
    if (!(await stillPlain(dir, top))) throw new Stopped('links');
    for (const name of await readdir(dir)) {
      const path = join(dir, name);
      const { own, link } = await seen(path);
      if (link) {
        if (cargo || !binLink(at, await readlink(path).catch(() => '/'))) throw new Stopped('links');
      } else if (own.isDirectory()) folders.push([...at, name]);
      else if (!own.isFile()) throw new Stopped('links');
      else if ((total += own.size + PER_FILE) > largest) throw new Stopped('tooBig');
    }
  }
  return total;
}

export interface Copying {
  /** The real place of the copied folder. */
  readonly top: string;
  /** npm's `.bin` links are made again; any other link stops the copy. */
  readonly links: boolean;
  /** The drive has no room for the bytes: a file it cannot share stops the copy. */
  readonly sharedOnly: boolean;
  /** What it may still take. */
  left: number;
}
/** Copies one file, keeping its time. Opened as a regular file, never through a link, and made new, never over something. */
async function copyFile(from: string, to: string, job: Copying): Promise<void> {
  using input = await native.openRegular(from);
  const { modifiedNs } = await input.metadata();
  const { file, cloned } = await native.createCloned(input, to);
  using output = file;
  if (!cloned && job.sharedOnly) throw new Stopped('noRoom');
  // A shared file's blocks stay the project's until one side changes. A copied one never takes more than is left, even when
  // it grows while it is read.
  const taken = (cloned ? 0 : await input.copyTo(output, job.left + 1)) + PER_FILE;
  if (taken > job.left) throw new Stopped(job.sharedOnly ? 'noRoom' : 'tooBig');
  job.left -= taken;
  // Cargo orders a build's pieces by their file times: fresh times would build the dependencies again.
  await output.setModified(modifiedNs);
}
/** Copies `from` into the new folder `to`; `at` is where that is, by names from the top. */
export async function copyTree(from: string, to: string, job: Copying, at: readonly string[] = []): Promise<void> {
  // Checked again here: the folder, or one above it, may have become a link since it was measured.
  if (!(await stillPlain(from, job.top))) throw new Stopped('failed');
  await mkdir(to);
  for (const name of await readdir(from)) {
    const [source, dest] = [join(from, name), join(to, name)];
    const { own, link } = await seen(source);
    if (link) {
      const words = await readlink(source);
      if (!job.links || !binLink(at, words)) throw new Stopped('failed');
      await symlink(words, dest);
    } else if (own.isDirectory()) await copyTree(source, dest, job, [...at, name]);
    else {
      await copyFile(source, dest, job);
      // On Windows the only permission is read-only, which would keep the staging folder from being removed.
      if (!WINDOWS) await chmod(dest, own.mode & 0o7777);
    }
  }
}

// ----- What the project's own crates left -----

/** Whether `name` (a fingerprint, build, incremental or compiled entry) belongs to one of the project's own crates:
 * `<name>-<hash>`, with an optional `lib` in front and anything after a dot. */
function owned(name: string, own: ReadonlySet<string>): boolean {
  const [, stem = ''] = /^(.*)-[0-9A-Za-z]+$/s.exec(name.split('.', 1)[0] ?? '') ?? [];
  return stem !== '' && (own.has(stem) || (stem.startsWith('lib') && own.has(stem.slice(3))));
}
const removed = async (path: string): Promise<void> => ((await plainDir(path)) ? removeTree(path) : unlink(path));
/**
 * Removes from a copied `target` what the project's own crates left in each profile folder: at its top everything but the four
 * folders that hold the dependencies' pieces, and in those the entries of its own crates. A profile is any folder that holds a
 * `.fingerprint`, found in the staged copy itself, so one a build made while the project's folder was copied is cleaned too.
 */
export async function scrub(target: string, own: ReadonlySet<string>): Promise<void> {
  const profiles: string[] = [];
  const folders = [target];
  for (let dir = folders.pop(); dir !== undefined; dir = folders.pop()) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (entry.name === '.fingerprint') profiles.push(dir);
      folders.push(join(dir, entry.name));
    }
  }
  for (const profile of profiles) {
    // One inside a folder an earlier profile removed (cargo run by a build script of the project's own) is gone.
    if (!(await there(profile))) continue;
    if (!(await plainDir(profile))) throw new Stopped('failed');
    for (const name of await readdir(profile)) {
      const path = join(profile, name);
      if (!PROFILE_KEEP.includes(name) || !(await plainDir(path))) await removed(path);
      else for (const inner of await readdir(path)) if (!isText(inner) || owned(inner, own)) await removed(join(path, inner));
    }
  }
}

// ----- The run -----

/** The lock beside the copies, never through a link; null while somebody holds it, undefined where there can be none. */
async function lockIn(copies: string, make: boolean): Promise<native.Closable | null | undefined> {
  const path = join(copies, LOCK);
  if (!(await isReal(copies)) || !(await plainDir(copies))) return undefined;
  if (await there(path) ? !(await plainFile(path)) : !make) return undefined;
  return native.lockFile(path).catch(() => undefined);
}
/** Right before a folder is moved in: the copy is still where it was, reached without a link, and for `node_modules` its
 * lockfiles are still the project's (the agent may have changed them meanwhile). */
async function stillFits({ copy, root, locks }: Plan, { cargo }: Item): Promise<boolean> {
  if (!(await isReal(copy)) || (await realOf(copy)) !== copy) return false;
  return cargo || (sameLocks(locks, await locksOf(root)) && sameLocks(locks, await locksOf(copy)));
}
async function moveIn(staged: string, to: string): Promise<boolean> {
  try {
    await native.renameNew(staged, to);
    return true;
  } catch (e) {
    // A build the agent started first keeps its own folder, even an empty one.
    if (await there(to)) return false;
    throw e;
  }
}
async function seedOne(whole: Plan, item: Item, staged: string, { largest, keepFree }: Limits, free: Free): Promise<Outcome> {
  const size = await measure(item.from, largest, item.cargo);
  const room = await free(whole.copies);
  if (room === null || room <= keepFree) return 'noRoom';
  const top = await realOf(item.from);
  if (top === null) return 'failed';
  const start = Math.min(largest, room - keepFree);
  // Without room for the bytes a drive that shares blocks still seeds, since a shared file takes almost none.
  const job: Copying = { top, links: !item.cargo, sharedOnly: room < size + keepFree, left: start };
  await copyTree(item.from, staged, job);
  if (item.cargo) await scrub(staged, whole.own);
  // Small files can take more room than counted (a volume with large clusters): what is left after the copy decides.
  const after = await free(whole.copies);
  if (after === null || after < keepFree) return 'noRoom';
  if (!(await stillFits(whole, item))) return 'failed';
  return (await moveIn(staged, item.to)) ? start - job.left : 'inUse';
}
/** Copies each folder of the plan into place. It waits while another Faber on the same data folder seeds. */
export async function run(whole: Plan, limits: Limits, free: Free): Promise<[folder: string, outcome: Outcome][]> {
  const failed = whole.items.map(({ to }): [string, Outcome] => [to, 'failed']);
  let lock = await lockIn(whole.copies, true);
  for (; lock === null; lock = await lockIn(whole.copies, true)) await later(LOCK_AGAIN);
  if (!lock) return failed;
  // Held until the staging folder is gone: a sweep leaves the folder alone.
  using _held = lock;
  const { staging } = whole;
  try {
    if (await there(staging)) {
      if (!(await plainDir(staging))) return failed;
      await removeTree(staging);
    }
    await mkdir(staging);
  } catch {
    return failed;
  }
  const results: [string, Outcome][] = [];
  for (const [index, item] of whole.items.entries()) {
    const staged = join(staging, String(index));
    results.push([item.to, await seedOne(whole, item, staged, limits, free).catch(outcomeOf)]);
    // A folder that did not move in gives its room back before the next one is counted.
    await removeTree(staged).catch(() => {});
  }
  await removeTree(staging).catch(() => {});
  return results;
}

/** The whole of it, for a worker: each folder by its name and what happened to it. */
export async function seedCopy(data: string, id: string, root: string, copy: string, limits: Limits): Promise<[name: string, outcome: Outcome][]> {
  const found = await plan(data, id, root, copy);
  if (!found) return [];
  return (await run(found, limits, availableSpaceOf)).map(([folder, outcome]) => [fileName(folder) ?? '', outcome]);
}

/**
 * Removes staging folders a seeding cut by a crash or a quit left beside the copies. While a seeding holds the lock, in this
 * Faber or another, nothing is removed; with no lock file no seeding ever ran, so nothing was left.
 */
export async function sweepLeftovers(data: string, erase: (path: string) => Promise<void> = removeTree): Promise<void> {
  const copies = home(data);
  const lock = await lockIn(copies, false);
  if (!lock) return;
  using _held = lock;
  for (const name of await readdir(copies).catch(() => [])) {
    const path = join(copies, name);
    if (name.startsWith(STAGING) && validConversation(name.slice(STAGING.length)) && (await plainDir(path))) await erase(path).catch(() => {});
  }
}
