// What only a copy holds: the question asked before any copy goes. A question git cannot answer counts as unsaved.
import { lstat, open, readdir, readFile, stat } from 'node:fs/promises';
import type { WorkCopy } from '../../../shared/model.ts';
import { inBatches } from '../../../lib/batch.ts';
import { missing } from '../../../lib/files.ts';
import { equalsIgnoringAsciiCase, lines } from '../../../lib/text.ts';
import { exists } from '../../../store/permissions/disk.ts';
import { join } from '../../../store/permissions/path.ts';
import { ask, sameFolder, validOid, type Executor } from '../git.ts';
import { isLeaving } from './leaving.ts';

/** The build folder names a cleanup reclaims, at a copy's top or beside a manifest one or two folders down. */
export const BUILD_FOLDERS: readonly string[] = ['target', 'node_modules', '.next', 'dist', '__pycache__'];
/** What a cleanup puts before a build folder's name while it deletes it. */
export const CLEANED = '.faber-clean-';

export const isFolder = async (path: string): Promise<boolean> => stat(path).then((found) => found.isDirectory(), () => false);

/** What deleting a copy would lose, because it exists nowhere else. */
export interface Unsaved {
  /** Files changed or added and not committed. */
  readonly changed: readonly string[];
  /** Files and folders git ignores (a folder ends in `/`) that nothing rebuilds and the project does not have. */
  readonly ignored: readonly string[];
  /** Commits no other branch holds, or a question git could not answer. */
  readonly other: boolean;
}
/** Work on the project itself, leaving out the files git ignores. */
export const hasWork = ({ changed, other }: Unsaved): boolean => other || changed.length > 0;
export const hasAny = (found: Unsaved): boolean => hasWork(found) || found.ignored.length > 0;
/** Names for the question to the person: a changed file, then the ones git ignores (no other place ever listed them), then
 * the other changed ones. */
export const namesOf = ({ changed, ignored }: Unsaved, limit: number): string[] => [...changed.slice(0, 1), ...ignored, ...changed.slice(1)].slice(0, limit);

/** Whether an ignored entry is a folder a build makes again, one a cleanup set aside, or Faber's own logs and scratch. */
export function rebuilt(entry: string): boolean {
  const names = entry.split('/');
  // What follows the last slash: a file's own name, or nothing for a folder.
  const folder = names.pop() === '';
  // Faber's own sit in the project's folder, which may be inside the repository.
  if (['/.faber/verify/', '/.faber/tmp/'].some((own) => `/${entry}`.includes(own))) return true;
  if (folder && BUILD_FOLDERS.includes(names.at(-1) ?? '')) return true;
  // Python's cache is often ignored file by file (`*.pyc`).
  return names.some((name) => name === '__pycache__' || (name.startsWith(CLEANED) && BUILD_FOLDERS.includes(name.slice(CLEANED.length))));
}

/** Whether the folder is, or holds at any depth, a repository or a work tree of its own: a `dist` that is the checkout of the
 * published pages, a package cloned to be worked on. No build makes that again. What cannot be read counts as one. Links are
 * not followed: deleting leaves what they lead to. `node_modules/.cache` is where tools keep what they throw away, such as the
 * repositories a test made: looking there kept copies and packages for good. */
export async function holdsRepository(folder: string): Promise<boolean> {
  if (await lstat(folder).then((found) => found.isSymbolicLink(), () => false)) return false;
  for (const left = [folder]; left.length > 0; ) {
    const some = left.splice(-32);
    const read = await Promise.all(some.map((at) => readdir(at, { withFileTypes: true }).catch((e: unknown) => (missing(e) ? [] : null))));
    for (const [i, inside] of read.entries()) {
      if (!inside || inside.some(({ name }) => equalsIgnoringAsciiCase(name, '.git'))) return true;
      const at = some[i] ?? '';
      for (const entry of inside) if (entry.isDirectory() && !(entry.name === '.cache' && at.split(/[\\/]/).at(-1) === 'node_modules')) left.push(join(at, entry.name));
    }
  }
  return false;
}

const CACHE_SIGN = 'Signature: 8a477f597d28d172789f06886806bc55';
/** Whether the tool that made the folder says it can make it again, by the standard mark (bford.info/cachedir): Cargo, uv, pytest,
 * Ruff and others leave it. */
const saysCache = async (folder: string): Promise<boolean> => readFile(join(folder, 'CACHEDIR.TAG'), 'latin1').then((text) => text.startsWith(CACHE_SIGN), () => false);

const PIECE = 64 * 1024;
/** Whether both are plain files with the same bytes. One that cannot be read is not the same. */
export async function sameFile(a: string, b: string): Promise<boolean> {
  const files: Awaited<ReturnType<typeof open>>[] = [];
  try {
    const [left, right] = await Promise.all([lstat(a), lstat(b)]);
    if (!left.isFile() || !right.isFile() || left.size !== right.size) return false;
    for (const path of [a, b]) files.push(await open(path, 'r'));
    const pieces = [Buffer.alloc(PIECE), Buffer.alloc(PIECE)];
    for (let at = 0; ; ) {
      const [mine = 0, other = 0] = await Promise.all(files.map(async (file, i) => (await file.read(pieces[i] as Buffer, 0, PIECE, at)).bytesRead));
      if (mine !== other || !pieces[0]?.subarray(0, mine).equals(pieces[1]?.subarray(0, mine) as Buffer)) return false;
      if (mine === 0) return true;
      at += mine;
    }
  } catch {
    return false;
  } finally {
    for (const file of files) await file.close().catch(() => {});
  }
}

/** Files git was told not to look at (`skip-worktree`, `assume-unchanged`): `status` never says whether one changed, so each
 * that is on the disk counts as changed. Those a partial checkout leaves out are not there. Null: git does not answer. */
async function unwatched(git: Executor, copy: WorkCopy): Promise<string[] | null> {
  const list = await ask(git, copy.path, ['ls-files', '-v', '-z']);
  const marked = list?.split('\0').filter((entry) => /^[Sa-z] /.test(entry)).map((entry) => entry.slice(2));
  if (!marked) return null;
  const there = await inBatches(marked, (name) => lstat(join(copy.path, name)).then(() => true, (e: unknown) => !missing(e)));
  return marked.filter((_, i) => there[i]);
}

const STATUS = ['status', '--porcelain', '-z', '--untracked-files=all', '--ignored=matching'];
/**
 * The copy's files that exist nowhere else: the ones changed or added, then the ones git ignores, without what a build makes
 * again and without a file the project has byte for byte. Null when git does not answer. The switches are said in full
 * because the repository's own settings can hide new files and submodule changes. `moved`: the copy was looked at just now
 * and moved since. A submodule knows its folder by the old place, and only whether its commit changed can still be told.
 */
export async function onlyHere(git: Executor, copy: WorkCopy, moved = false): Promise<Pick<Unsaved, 'changed' | 'ignored'> | null> {
  const list = await ask(git, copy.path, [...STATUS, `--ignore-submodules=${moved ? 'dirty' : 'none'}`]);
  const hidden = list === null ? null : await unwatched(git, copy);
  if (list === null || hidden === null) return null;
  const [changed, ignored]: [string[], string[]] = [[], []];
  const entries = list.split('\0').filter(Boolean);
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i] ?? '';
    if (entry.length < 3) return null;
    const [state, name] = [entry.slice(0, 2), entry.slice(3)];
    if (state !== '!!') {
      changed.push(name);
      // A rename's old name follows as an entry of its own.
      if (/[RC]/.test(state)) i++;
      continue;
    }
    const cache = name.endsWith('/') && (await saysCache(join(copy.path, name.slice(0, -1))));
    if (cache || rebuilt(name)) {
      // A build folder may still hold a repository nobody else has. Faber's own logs and scratch are not asked.
      const build = cache || (name.endsWith('/') && BUILD_FOLDERS.includes(name.split('/').at(-2) ?? ''));
      if (build && (await holdsRepository(join(copy.path, name.slice(0, -1))))) ignored.push(name);
    } else if (!(await sameFile(join(copy.path, name), join(copy.root ?? '', name)))) ignored.push(name);
  }
  return { changed: [...changed, ...hidden.filter((name) => !changed.includes(name))], ignored };
}

export const commitOf = (git: Executor, cwd: string, ref: string): Promise<string | null> => ask(git, cwd, ['rev-parse', '--verify', '--quiet', ref]);

export interface WorkTree {
  readonly path: string;
  readonly head: string | null;
  /** The full name of its branch, or null when it is on none. */
  readonly branch: string | null;
}
/** The work trees git knows besides the repository's own folder, there or not. Null when it does not answer. */
export async function workTrees(git: Executor, root: string): Promise<WorkTree[] | null> {
  const list = await ask(git, root, ['worktree', 'list', '--porcelain', '-z']);
  if (list === null) return null;
  return list.split('\0\0').slice(1).flatMap((entry) => {
    const said = (name: string): string | null => entry.split('\0').find((line) => line.startsWith(name))?.slice(name.length) ?? null;
    const path = said('worktree ');
    return path === null ? [] : [{ path, head: said('HEAD '), branch: said('branch ') }];
  });
}

/** Whether everything `tip` holds is also on a ref other than `own`: another local branch that stays, or a remote one. The
 * branch of a copy being deleted holds nothing for anybody: with two related copies deleted in a row, both would go. */
async function held(git: Executor, root: string, tip: string, own: string): Promise<boolean> {
  const holders = await ask(git, root, ['for-each-ref', '--contains', tip, '--format=%(refname)', 'refs/heads/', 'refs/remotes/']);
  return holders !== null && lines(holders).some((ref) => ref !== '' && ref !== own && !isLeaving(ref));
}

/** The git folders at or under `dir`: a submodule's name may have slashes, and it may have submodules of its own. */
async function repositoriesIn(dir: string): Promise<string[]> {
  if (exists(join(dir, 'HEAD'))) return [dir, ...(await repositoriesIn(join(dir, 'modules')))];
  const inside = (await readdir(dir, { withFileTypes: true }).catch(() => [])).filter((entry) => entry.isDirectory());
  return (await Promise.all(inside.map((entry) => repositoriesIn(join(dir, entry.name))))).flat();
}
/** Whether a submodule of the copy has commits that none of its remotes had when last asked. They live in the copy's own part
 * of the repository and go with it, also when the project's branch already points at them. No answer counts as yes. */
async function submodulesHold(git: Executor, copy: WorkCopy): Promise<boolean> {
  const own = await ask(git, copy.path, ['rev-parse', '--absolute-git-dir']);
  const listed = await ask(git, copy.path, ['ls-files', '--stage', '-z']);
  if (own === null || listed === null) return true;
  // One cloned in place keeps its git folder in the copy's files.
  const places = listed.split('\0').flatMap((entry) => (entry.startsWith('160000 ') ? [[...entry.slice(entry.indexOf('\t') + 1).split('/'), '.git'].reduce(join, copy.path)] : []));
  const nested = await Promise.all(places.map(async (place) => ((await isFolder(place)) ? repositoriesIn(place) : [])));
  for (const repository of [...(await repositoriesIn(join(own, 'modules'))), ...nested.flat()]) {
    // The work tree is said because its own settings may name one that is gone. Its HEAD, its branches and what was stashed in it (the pattern, since `--all` would also bring every tag).
    const only = await ask(git, copy.path, [`--git-dir=${repository}`, `--work-tree=${copy.path}`, 'rev-list', '--max-count=1', 'HEAD', '--branches', '--glob=refs/stas[h]', '--not', '--remotes']);
    if (only !== '') return true;
  }
  return false;
}

/** What only the copy holds: its files, and commits that no other branch, local or remote, holds, on its branch or wherever
 * its HEAD is now (the agent may have detached it or moved to a branch of its own). */
export async function unsaved(git: Executor, copy: WorkCopy): Promise<Unsaved> {
  const root = copy.root ?? '';
  let files: Pick<Unsaved, 'changed' | 'ignored'> | null = { changed: [], ignored: [] };
  let head: string | null = null;
  let other = false;
  if (await isFolder(copy.path)) {
    files = await onlyHere(git, copy);
    head = await commitOf(git, copy.path, 'HEAD');
    other = files === null || head === null || (await submodulesHold(git, copy));
  } else if (await isFolder(root)) {
    // Deleted by hand: git still knows the commit it was at, which may be on no branch.
    const known = await workTrees(git, root);
    other = known === null;
    head = known?.find(({ path }) => sameFolder(path, copy.path))?.head ?? null;
  }
  const own = `refs/heads/${copy.branch}`;
  const tip = await commitOf(git, root, own);
  // No branch and no copy: nothing was committed that could be lost, unless the repository itself cannot be read.
  other ||= tip === null && !(await isFolder(root));
  for (const commit of new Set([head, tip])) other ||= commit !== null && !(await held(git, root, commit, own));
  return { changed: files?.changed ?? [], ignored: files?.ignored ?? [], other };
}

const MOST_FILES = 200;
/** Said in full: the repository's settings may start a program to compare files, trust what it says, or hide a submodule. */
const COMPARE = ['--no-renames', '--no-ext-diff', '--no-textconv', '--ignore-submodules=none'];
const validId = (id: string): boolean => /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(id);
interface FileChange {
  readonly name: string;
  /** Mode and content on each side; all zeros where there is no file. */
  readonly from: string;
  readonly to: string;
}
interface Step {
  /** Empty for what `diff` lists. */
  readonly commit: string;
  readonly changes: FileChange[];
}
/** What `--raw -z` lists, one step for each commit `log` names before its files. Null for anything else. */
function stepsOf(list: string | null): Step[] | null {
  if (list === null) return null;
  const steps: Step[] = [{ commit: '', changes: [] }];
  const parts = list.split('\0');
  for (let i = 0; i < parts.length; i++) {
    // A line ends between a commit's name and its first file.
    const part = (parts[i] ?? '').replace(/^\n/, '');
    if (part === '') continue;
    if (validId(part)) {
      steps.push({ commit: part, changes: [] });
      continue;
    }
    const [, before, after, from, to] = /^:(\d+) (\d+) (\S+) (\S+) [AMDT]$/.exec(part) ?? [];
    const name = parts[++i];
    if (!from || !to || !validId(from) || !validId(to) || !name) return null;
    steps.at(-1)?.changes.push({ name, from: `${before} ${from}`, to: `${after} ${to}` });
  }
  return steps;
}
const RAW = ['--raw', '--no-abbrev', '-z', ...COMPARE];

/** Whether every file the branch changed is the same in `target` as on the branch, or was once and none was taken back since:
 * so after a merge, a fast-forward and a squash alike, and still so once others changed those files further. */
async function landedIn(git: Executor, root: string, tip: string, target: string): Promise<boolean> {
  if ((await ask(git, root, ['merge-base', '--is-ancestor', tip, target])) !== null) return true;
  const fork = await ask(git, root, ['merge-base', tip, target]);
  if (fork === null) return false;
  const own = stepsOf(await ask(git, root, ['diff', ...RAW, fork, tip]))?.[0]?.changes;
  // Commits that undo one another change no file, and are nowhere else.
  if (!own || own.length === 0 || own.length > MOST_FILES) return false;
  const files = own.map(({ name }) => name);
  if ((await ask(git, root, ['diff', '--quiet', ...COMPARE, target, tip, '--', ...files])) !== null) return true;
  // The commits `target` itself went through: what a merge brought beside them may have been left out by it.
  const passed = stepsOf(await ask(git, root, ['log', '--first-parent', '--diff-merges=first-parent', '--reverse', '--no-follow', '--format=%H', ...RAW, `${fork}..${target}`, '--', ...files]));
  if (!passed) return false;
  const now = new Map(own.map(({ name, from }) => [name, from]));
  let landed: string | null = null;
  for (const { commit, changes } of passed) {
    for (const { name, to } of changes) now.set(name, to);
    if (own.every(({ name, to }) => now.get(name) === to)) landed = commit;
    // Its author has to land it again.
    else if (own.some(({ name, from }) => now.get(name) === from)) landed = null;
  }
  // Taken back once others had written over it, no file is as it was: the revert names the commit.
  return landed !== null && (await ask(git, root, ['log', '-n', '1', '--format=%H', '--fixed-strings', `--grep=This reverts commit ${landed}`, `${landed}..${target}`])) === '';
}

/** The copy can go by itself: its HEAD is still on its own branch, that branch's work is in the person's branch or its
 * upstream, and no file exists only here. Answers the commit this was seen of, and null when the copy has to stay.
 * `moved` as in `onlyHere`. */
export async function merged(git: Executor, copy: WorkCopy, moved = false): Promise<string | null> {
  const own = `refs/heads/${copy.branch}`;
  if (!(await isFolder(copy.path)) || (await ask(git, copy.path, ['symbolic-ref', '--quiet', 'HEAD'])) !== own) return null;
  const root = copy.root ?? '';
  if (copy.base === undefined) return null;
  const tip = await commitOf(git, root, own);
  if (tip === null) return null;
  const upstream = await ask(git, root, ['for-each-ref', '--format=%(upstream)', copy.base]);
  const landed = (await landedIn(git, root, tip, copy.base)) || (!!upstream && (await landedIn(git, root, tip, upstream)));
  // Last, since it walks the whole copy: a sweep asks this of every idle copy, and most have not landed.
  const files = landed ? await onlyHere(git, copy, moved) : null;
  return files !== null && files.changed.length === 0 && files.ignored.length === 0 && !(await submodulesHold(git, copy)) ? tip : null;
}
