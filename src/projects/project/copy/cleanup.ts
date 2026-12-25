// Making room: a stopped copy's build folders go, and only those git both ignores and does not track.
import { lstatSync, mkdirSync, renameSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { setImmediate } from 'node:timers/promises';
import type { WorkCopy } from '../../../shared/model.ts';
import { asciiLower, equalsIgnoringAsciiCase } from '../../../lib/text.ts';
import { canonicalize, canonicalizeLater } from '../../../store/permissions/disk.ts';
import { ancestors, fileName, join, parent, parts, relative, samePath } from '../../../store/permissions/path.ts';
import { ask, sameFolder, type Executor } from '../git.ts';
import { leadsAway } from '../lease.ts';
import { home, ownBranch, validConversation } from './names.ts';
import { type EraseWithin, removeTreeWithin } from './tree.ts';
import { BUILD_FOLDERS, CLEANED } from './unsaved.ts';

/** How long a stopped copy keeps its build folders while nothing presses for room. */
export const BUILD_KEEP: number = 7 * 24 * 60 * 60 * 1000;

interface Place {
  /** Where it is in the copy, with `/`; empty for its top. */
  readonly folder: string;
  readonly name: string;
}
const insideOf = ({ folder, name }: Place): string => (folder === '' ? name : `${folder}/${name}`).replaceAll('\\', '/');
/** What a cleanup could be about: a build folder's name, or what an earlier one set aside, at the copy's top or one or two
 * folders down. A few folder reads and no git, so a copy already cleaned costs a sweep nothing more. */
async function* buildFolders(path: string): AsyncGenerator<Place> {
  let level = [''];
  for (let depth = 0; depth < 3; depth++) {
    const next: string[] = [];
    for (const folder of level) {
      for (const entry of await readdir(folder === '' ? path : join(path, folder), { withFileTypes: true }).catch(() => [])) {
        const place = { folder, name: entry.name };
        // Windows and macOS find `Target` as `target`, and so does the cleanup: a name in any case counts.
        if (entry.name.startsWith(CLEANED) || BUILD_FOLDERS.some((name) => equalsIgnoringAsciiCase(name, entry.name))) yield place;
        else if (entry.name !== '.git' && entry.isDirectory()) next.push(insideOf(place));
      }
    }
    level = next;
  }
}
export async function hasBuildFolder(path: string): Promise<boolean> {
  for await (const _place of buildFolders(path)) return true;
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
/** The folders of tracked files that are called like a build's, in lower case: at the top, or one or two folders down. */
async function trackedBuilds(tracked: readonly string[]): Promise<Set<string>> {
  const found = new Set<string>();
  for (const [i, file] of tracked.entries()) {
    if (i % 2_000 === 1_999) await setImmediate();
    const names = asciiLower(file).split('/', 3);
    for (const [at, name] of names.entries()) if (BUILD_FOLDERS.includes(name)) found.add(names.slice(0, at + 1).join('/'));
  }
  return found;
}
/** The copy's top, and each folder one or two down where git keeps a manifest. */
const projectsOf = (tracked: readonly string[]): string[] => {
  const found = new Set(['']);
  for (const file of tracked) {
    // By its text first: taking apart every path of a large repository held everything else.
    if (!MANIFESTS.some((name) => file.endsWith(name))) continue;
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

/** Whether the folder, or one right inside it, is a repository or a work tree of its own: a `dist` that is the checkout of the
 * published pages, a package cloned to be worked on. No build makes that again. */
async function holdsRepository(folder: string): Promise<boolean> {
  const inside = await readdir(folder, { withFileTypes: true }).catch(() => null);
  if (!inside || inside.some(({ name }) => equalsIgnoringAsciiCase(name, '.git'))) return true;
  const found = await Promise.all(inside.map((entry) => entry.isDirectory() && lstat(join(join(folder, entry.name), '.git')).then(() => true, () => false)));
  return found.includes(true);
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
  readonly erase?: EraseWithin;
}

/** Frees the ignored, untracked build folders of a copy stopped for long enough. Answers the ones that went. */
export async function cleanup(git: Executor, { data, id, copy, idle, wait = BUILD_KEEP, running, whileIdle, erase = removeTreeWithin }: Cleaning): Promise<string[]> {
  const freed: string[] = [];
  if (running || idle < wait) return freed;
  const path = join(home(data), id);
  if (!validConversation(id) || !sameFolder(copy.path, path) || !ownBranch(copy.branch) || !plainPath(path)) return freed;
  const there: Place[] = [];
  for await (const place of buildFolders(path)) there.push(place);
  if (there.length === 0) return freed;
  const [top, source] = await Promise.all([canonicalizeLater(path), canonicalizeLater(copy.root ?? '')]);
  if (!top.ok || !source.ok || relative(source.value, top.value) !== null) return freed;
  const root = top.value;
  const listed = await ask(git, path, ['ls-files', '--cached', '-z']);
  if (listed === null) return freed;
  const tracked = listed.split('\0').filter(Boolean);
  const kept = await trackedBuilds(tracked);
  const rebuildable = async (inside: string): Promise<boolean> => {
    if (kept.has(asciiLower(inside)) || safeKind(join(path, inside), root) !== 'folder') return false;
    // `check-ignore` refuses the literal paths every call of Faber asks for. Without them only a colon at the start means
    // something to it, so the path starts with a dot.
    if ((await ask(git, path, ['--no-literal-pathspecs', 'check-ignore', '--quiet', '--', `./${inside}/`])) === null) return false;
    return !(await holdsRepository(join(path, inside)));
  };
  const known = projectsOf(tracked).flatMap((folder) => BUILD_FOLDERS.map((name) => ({ folder, name })));
  const asked = new Set(known.map(insideOf));
  // What was set aside goes also where git keeps no manifest any more. A build folder there stays.
  const orphans = there
    .flatMap(({ folder, name }) => (name.startsWith(CLEANED) ? [{ folder, name: name.slice(CLEANED.length) }] : []))
    .filter((place) => BUILD_FOLDERS.includes(place.name) && !asked.has(insideOf(place)));
  for (const { folder, name } of [...known, ...orphans]) {
    const inside = insideOf({ folder, name });
    const candidate = join(path, inside);
    const scratch = insideOf({ folder, name: `${CLEANED}${name}` });
    const left = `${scratch}/${name}`;
    const trash = join(path, scratch);
    const aside = join(trash, name);
    const empties = async (): Promise<boolean> => {
      const gone = await erase(root, left).then(() => true, () => false);
      if (gone) dropScratch(trash, root);
      return gone;
    };
    const held = await readdir(trash).catch(() => null);
    if (held && tracked.some((file) => file.startsWith(`${scratch}/`))) continue;
    // What an earlier cleanup set aside and could not finish: it was in use, or Faber closed.
    if (held?.includes(name)) {
      if (!(await rebuildable(left)) || !(await empties())) continue;
    } else if (held?.every((entry) => entry === '.gitignore')) {
      // Faber ended right before the folder was moved in, or once it was deleted: the next one needs the place.
      dropScratch(trash, root);
    }
    if (!asked.has(inside) || !(await lstat(candidate).catch(() => null)) || !(await rebuildable(inside))) continue;
    let moved = false;
    whileIdle(() => { moved = moveAway(candidate, trash, aside, root); });
    if (!moved) continue;
    // What would not go stays ignored: a partly cleaned build folder is never put back.
    if (await empties()) freed.push(inside);
    else console.error(`faber: copy ${id} cleanup retained ${inside}`);
  }
  if (freed.length > 0) console.error(`faber: copy ${id} cleanup freed ${freed.join(', ')}`);
  return freed;
}
