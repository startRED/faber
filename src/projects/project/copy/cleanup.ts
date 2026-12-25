// Making room: a stopped copy's build folders go, and only those git both ignores and does not track.
import { lstatSync, mkdirSync, renameSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { lstat, readdir, rmdir, unlink } from 'node:fs/promises';
import type { WorkCopy } from '../../../shared/model.ts';
import { equalsIgnoringAsciiCase } from '../../../lib/text.ts';
import { canonicalize, canonicalizeLater } from '../../../store/permissions/disk.ts';
import { ancestors, fileName, join, parent, parts, relative, samePath } from '../../../store/permissions/path.ts';
import { ask, sameFolder, type Executor } from '../git.ts';
import { leadsAway } from '../lease.ts';
import { home, ownBranch, validConversation } from './names.ts';
import { inBatches, ownFolder } from './tree.ts';
import { BUILD_FOLDERS, CLEANED } from './unsaved.ts';

/** How long a stopped copy keeps its build folders while nothing presses for room. */
export const BUILD_KEEP: number = 7 * 24 * 60 * 60 * 1000;
export interface Freed {
  bytes: number;
  /** Entries looked at. */
  inspected: number;
}

/** Whether a cleanup could find anything: a build folder's name at the copy's top or one or two folders down. A few folder
 * reads and no git, so a copy already cleaned costs a sweep nothing more. */
export async function hasBuildFolder(path: string): Promise<boolean> {
  let level = [path];
  for (let depth = 0; depth < 3; depth++) {
    const next: string[] = [];
    for (const dir of level) {
      for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
        // Windows and macOS find `Target` as `target`, and so does the cleanup: a name in any case counts.
        if (BUILD_FOLDERS.some((name) => equalsIgnoringAsciiCase(name, entry.name))) return true;
        if (entry.name !== '.git' && entry.isDirectory()) next.push(join(dir, entry.name));
      }
    }
    level = next;
  }
  return false;
}

/** No part of the path, up to the volume's root, is a link, and all of them are there. */
function plainPath(path: string): boolean {
  try {
    return ancestors(path).every((part) => {
      if (parent(part) === null) return true;
      const own = lstatSync(part);
      return !leadsAway(own, own.isDirectory() ? statSync(part) : null);
    });
  } catch {
    return false;
  }
}
/** What is at `path`, when it is truly inside `root` and reached through no link. In one go: the rename that follows acts on
 * what was seen. */
function safeKind(path: string, root: string): 'folder' | 'file' | 'other' | null {
  if (!plainPath(path)) return null;
  const real = canonicalize(path);
  if (!real.ok || samePath(real.value, root) || relative(real.value, root) === null) return null;
  const own = lstatSync(path, { throwIfNoEntry: false });
  return !own ? null : own.isDirectory() ? 'folder' : own.isFile() ? 'file' : 'other';
}

const MANIFESTS = ['Cargo.toml', 'package.json', 'pyproject.toml', 'setup.py', 'requirements.txt'];
/** The copy's top, and each folder one or two down where git keeps a manifest. */
const projectsOf = (tracked: readonly string[]): string[] => {
  const found = new Set(['']);
  for (const file of tracked) {
    const folder = parent(file) ?? '';
    const names = parts(folder);
    if (MANIFESTS.includes(fileName(file) ?? '') && names.length >= 1 && names.length <= 2 && names.every((part) => part.kind === 'name')) found.add(folder);
  }
  return [...found];
};

const quietly = (work: () => void): void => {
  try {
    work();
  } catch {
    // What would not go stays ignored by the note beside it.
  }
};
function dropScratch(trash: string, root: string): void {
  quietly(() => { if (safeKind(join(trash, '.gitignore'), root) === 'file') unlinkSync(join(trash, '.gitignore')); });
  quietly(() => { if (safeKind(trash, root) === 'folder') rmdirSync(trash); });
}
/** Moves the folder into a scratch folder that ignores itself, so a new reply cannot commit build output while it is being
 * deleted. All at once: nothing may start in the copy halfway. */
function moveAway(candidate: string, trash: string, aside: string, root: string): boolean {
  if (safeKind(candidate, root) !== 'folder') return false;
  try {
    mkdirSync(trash);
  } catch {
    return false;
  }
  try {
    if (safeKind(trash, root) === null) return false;
    writeFileSync(join(trash, '.gitignore'), '*\n', { flag: 'wx' });
    renameSync(candidate, aside);
    return true;
  } catch {
    dropScratch(trash, root);
    return false;
  }
}

/** Deletes what is in `dir` and `dir` itself. Links and what cannot be read stay. */
async function empty(dir: string, freed: Freed): Promise<void> {
  freed.inspected++;
  if (!(await ownFolder(dir).catch(() => false))) return;
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  await inBatches(entries.filter((entry) => !entry.isDirectory()), async (entry) => {
    freed.inspected++;
    const path = join(dir, entry.name);
    try {
      const own = await lstat(path);
      if (!own.isFile()) return;
      await unlink(path);
      freed.bytes += own.size;
    } catch {
      // It stays, ignored.
    }
  });
  for (const entry of entries) if (entry.isDirectory()) await empty(join(dir, entry.name), freed);
  await rmdir(dir).catch(() => {});
}

export interface Cleaning {
  readonly data: string;
  readonly id: string;
  readonly copy: WorkCopy;
  /** How long nothing has run in the copy, and how long that must have been. */
  readonly idle: number;
  readonly wait?: number;
  readonly running: boolean;
  /** Runs the act now when the copy is still idle, else not at all. */
  readonly whileIdle: (act: () => void) => void;
}

/** Frees the ignored, untracked build folders of a copy stopped for long enough. */
export async function cleanup(git: Executor, { data, id, copy, idle, wait = BUILD_KEEP, running, whileIdle }: Cleaning): Promise<Freed> {
  const freed: Freed = { bytes: 0, inspected: 0 };
  if (running || idle < wait) return freed;
  const path = join(home(data), id);
  if (!validConversation(id) || !sameFolder(copy.path, path) || !ownBranch(copy.branch) || !plainPath(path)) return freed;
  if (!(await hasBuildFolder(path))) return freed;
  const [top, source] = await Promise.all([canonicalizeLater(path), canonicalizeLater(copy.root ?? '')]);
  if (!top.ok || !source.ok || relative(source.value, top.value) !== null) return freed;
  const root = top.value;
  const listed = await ask(git, path, ['ls-files', '--cached', '-z']);
  if (listed === null) return freed;
  const tracked = listed.split('\0').filter(Boolean);
  for (const project of projectsOf(tracked)) {
    for (const name of BUILD_FOLDERS) {
      const inside = (project === '' ? name : `${project}/${name}`).replaceAll('\\', '/');
      const candidate = join(path, inside);
      if (!(await lstat(candidate).catch(() => null))) continue;
      const holds = tracked.some((file) => equalsIgnoringAsciiCase(file, inside) || equalsIgnoringAsciiCase(file.slice(0, inside.length + 1), `${inside}/`));
      if (holds || safeKind(candidate, root) !== 'folder') continue;
      if ((await ask(git, path, ['check-ignore', '--quiet', '--', `${inside}/`])) === null) continue;
      const trash = join(parent(candidate) ?? path, `${CLEANED}${name}`);
      const aside = join(trash, name);
      let moved = false;
      whileIdle(() => { moved = moveAway(candidate, trash, aside, root); });
      if (!moved) continue;
      await empty(aside, freed);
      // Skipped links and unreadable files stay ignored: a partly cleaned build folder is never put back.
      if (lstatSync(aside, { throwIfNoEntry: false })) console.error(`faber: copy ${id} cleanup retained ${inside}`);
      else dropScratch(trash, root);
    }
  }
  console.error(`faber: copy ${id} cleanup freed ${freed.bytes} logical bytes, inspected ${freed.inspected} entries`);
  return freed;
}
