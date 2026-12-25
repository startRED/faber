// A project conversation's own copy (R201): a git worktree of the project's repository on a branch of its own,
// `faber/<slug>`, made from the head the person has checked out when the conversation sends its first message. The agent
// works there, so two conversations and the person's own checkout never touch the same files. Faber only makes and removes
// copies; bringing the work back is the agent's, and nothing merges by itself.
//
// A copy lives in Faber's data folder, `copies/<conversation id>`: the project's own tools never find a second checkout
// inside it, and the name says whose it is without reading any record. It goes when its conversation is deleted, or when an
// idle sweep confirms its work landed and nothing is left that only the copy has.
import { existsSync, renameSync } from 'node:fs';
import { mkdir, readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import { byteOrder } from '../../shared/codec/codec.ts';
import { decode, encode } from '../../shared/codec/json.ts';
import { workCopy } from '../../shared/codec/model.ts';
import { Fail } from '../../shared/failure.ts';
import type { WorkCopy } from '../../shared/model.ts';
import { lines, trim } from '../../lib/text.ts';
import { canonicalizeLater, exists } from '../../store/permissions/disk.ts';
import { WINDOWS, join, parent, relative, samePath } from '../../store/permissions/path.ts';
import { externalRootName } from './copy/external.ts';
import { inUse, leaving } from './copy/leaving.ts';
import { copyFolder, home, ownBranch, validConversation } from './copy/names.ts';
import { removeTree } from './copy/tree.ts';
import { isFolder } from './copy/unsaved.ts';
import { ask, nativePath, sameFolder, validOid, type Executor } from './git.ts';
import { realPath, realPathNow } from './lease.ts';

export type { WorkCopy };
export { deletionsBegun, leaving } from './copy/leaving.ts';
export { branchFor, copyFolder, home } from './copy/names.ts';
export { hasAny, hasWork, merged, namesOf, unsaved, type Unsaved } from './copy/unsaved.ts';
export { BUILD_KEEP, cleanup, type Cleaning, type Freed } from './copy/cleanup.ts';

const failed = (): Fail => new Fail('error.copy.failed');
const busy = (): Fail => new Fail('error.copy.busy');
/** The path it was given, or `error.copy.failed` when it leads through a link. */
const plain = async (path: string): Promise<string> => realPath(path).catch(() => { throw failed(); });

// A turn that makes a copy again waits here until the old one, set aside, is gone with its branch.
const retiring = new Map<string, Promise<void>>();
const retired = async (path: string): Promise<void> => {
  for (let going = retiring.get(path); going; going = retiring.get(path)) await going;
};

/** The launch folder, when it truly belongs to this conversation's copy: only then may a sandbox be opened for it. */
export async function sandboxFolder(data: string, id: string, copy: WorkCopy, cwd: string): Promise<string | null> {
  const expected = join(home(data), id);
  if (!validConversation(id) || !ownBranch(copy.branch) || !copy.root || !samePath(copy.path, expected)) return null;
  const folder = copyFolder(copy);
  if (!(await realPath(expected).then(() => realPath(folder)).catch(() => null))) return null;
  const [root, real, started] = await Promise.all([expected, folder, cwd].map(canonicalizeLater));
  if (!root?.ok || !real?.ok || !started?.ok || relative(real.value, root.value) === null || !samePath(real.value, started.value)) return null;
  return (await isFolder(real.value)) ? real.value : null;
}

/** The full id of the commit a build names (a crash line's `commit`: 7 to 40 hexadecimal digits) in the repository of
 * `folder`, or null when it is no such name or the repository has no such commit. Checked before git sees it. */
export async function resolveCommit(git: Executor, folder: string, name: string): Promise<string | null> {
  if (!/^[0-9a-f]{7,40}$/i.test(name)) return null;
  // Such text can also be a branch or tag name, which git prefers to an abbreviated id: only an id that begins with it counts.
  const id = name.toLowerCase();
  const found = await ask(git, folder, ['rev-parse', '--verify', '--quiet', `${id}^{commit}`]);
  return found !== null && validOid(found) && found.startsWith(id) ? found : null;
}

/** The commit a copy is at now. */
export async function headOf(git: Executor, copy: string): Promise<string | null> {
  const found = await ask(git, copy, ['rev-parse', '--verify', '--quiet', 'HEAD']);
  return found !== null && validOid(found) ? found : null;
}

const LONG_CWD = 260;
/** Git for Windows cannot start in a long folder, even with core.longpaths: it starts in the nearest short one above. */
function shortFolder(folder: string): string {
  let cwd = folder;
  while (WINDOWS && nativePath(cwd).length >= LONG_CWD) {
    // Never cross into an outer repository when the repository itself has a long root.
    const above = existsSync(join(cwd, '.git')) ? null : parent(cwd);
    if (above === null) throw failed();
    cwd = above;
  }
  return cwd;
}

/** What the person's checkout is now. Null: the folder is in no repository with a commit, or its repository does not keep it. */
async function checkoutOf(git: Executor, folder: string): Promise<{ root: string; sub: string; head: string; base: string | null } | null> {
  const cwd = shortFolder(folder);
  const top = await ask(git, cwd, ['rev-parse', '--show-toplevel', '--show-prefix']);
  if (top === null) return null;
  const [root = '', prefix = ''] = lines(top).map(trim);
  const rest = relative(folder, cwd);
  if (rest === null) throw failed();
  const sub = `${prefix}${rest.replaceAll('\\', '/')}`.replace(/\/+$/, '');
  const head = await ask(git, cwd, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']);
  if (head === null || !validOid(head)) return null;
  if (root === '' || sub.split('/').some((name) => name === '..' || name === '.git')) throw failed();
  // A folder the repository does not hold (an untracked folder inside a home folder kept in git) would be missing from the
  // copy: it works in the folder itself.
  if (sub !== '' && (await ask(git, cwd, ['rev-parse', '--verify', '--quiet', `HEAD:${sub}`])) === null) return null;
  const branch = await ask(git, cwd, ['symbolic-ref', '--quiet', 'HEAD']);
  return { root, sub, head, base: branch?.startsWith('refs/heads/') ? branch : null };
}

export interface Making {
  /** The project's folder. */
  readonly folder: string;
  readonly data: string;
  readonly id: string;
  readonly branch: string;
  /** Another copy's branch, for a conversation branched from it. */
  readonly from?: string | undefined;
  /** A commit's full id, such as the build that crashed; one the repository does not have is left out. */
  readonly at?: string | undefined;
}
/**
 * Makes the copy of conversation `id`. One already in place for this conversation is used as it is, and one removed earlier
 * comes back at the same folder, so the CLI resumes its session. Null: the folder is in no git repository with a commit, and
 * the conversation works in the folder itself. Throws `error.copy.failed`.
 */
export async function make(git: Executor, { folder, data, id, branch, from, at }: Making): Promise<WorkCopy | null> {
  if (!validConversation(id) || !ownBranch(branch) || (from !== undefined && !ownBranch(from)) || (at !== undefined && !validOid(at))) throw failed();
  const checkout = await checkoutOf(git, folder);
  if (!checkout) return null;
  const { root, sub, head, base } = checkout;
  const path = join(home(data), id);
  await retired(path);
  const copy: WorkCopy = { path, branch, root, ...(sub && { sub }), ...(base !== null && { base }) };
  // No folder on the way may be a link: the copy is made, and later deleted, only inside Faber's own folder.
  await plain(path);
  if (exists(path)) {
    // The same conversation's copy, already made: git must see it as a work tree of its own on this branch.
    if ((await ask(git, path, ['symbolic-ref', '--quiet', 'HEAD'])) !== `refs/heads/${branch}`) throw failed();
    return copy;
  }
  await mkdir(home(data), { recursive: true }).catch(() => { throw failed(); });
  // A copy on a chosen drive is locked: while that drive is away, making or removing another copy of the project must not
  // make git forget it. One interrupted while it was going is still locked under this path, so it is let go first.
  const chosen = externalRootName(data);
  if (chosen) await ask(git, root, ['worktree', 'unlock', '--', path]);
  await ask(git, root, ['worktree', 'prune']);
  const has = async (name: string): Promise<boolean> => (await ask(git, root, ['rev-parse', '--verify', '--quiet', `refs/heads/${name}`])) !== null;
  const add = ['worktree', 'add', ...(chosen ? ['--lock'] : [])];
  let made: string | null;
  if (await has(branch)) made = await ask(git, root, [...add, '--', path, branch]);
  else {
    const held = at !== undefined && (await ask(git, root, ['rev-parse', '--verify', '--quiet', `${at}^{commit}`])) === at ? at : head;
    // A source branch removed since (its work merged) leaves the head the person has.
    const start = from !== undefined && (await has(from)) ? from : held;
    made = await ask(git, root, [...add, '-b', branch, '--', path, start]);
  }
  if (made === null) throw failed();
  inUse(branch);
  return copy;
}

const REMOVING = '.removing-';
const GONE = '.gone-';
/** Where a removal under way is written down, and where a copy goes while it is retired: names no conversation has. */
const removing = (data: string, id: string): string => join(home(data), `${REMOVING}${id}`);
const aside = (data: string, id: string): string => join(home(data), `${GONE}${id}`);

/** Whatever git says: the folder goes first, and git forgets it at its next prune anyway. */
const forget = async (git: Executor, root: string, branch: string): Promise<void> => {
  await ask(git, root, ['worktree', 'prune']);
  await ask(git, root, ['branch', '-D', branch]);
};

/**
 * Removes conversation `id`'s copy and its branch. Only the folder `copies/<id>` of Faber's own data folder is ever deleted,
 * whatever the record says; links on the way stop it. Callers decide first that nothing unsaved is lost. That decision is
 * written beside the copy until the removal ends: git lets go of a folder before deleting it, so one a program still uses
 * would be left with nothing that says whose it was (`accepted`). Throws `error.copy.failed` or `error.copy.busy`.
 */
export async function remove(git: Executor, data: string, id: string, copy: WorkCopy): Promise<void> {
  const path = join(home(data), id);
  if (!validConversation(id) || !sameFolder(copy.path, path) || !ownBranch(copy.branch)) throw failed();
  leaving(copy.branch);
  await plain(path);
  const note = removing(data, id);
  await writeFile(note, encode(workCopy, copy)).catch(() => {});
  const root = copy.root ?? '';
  const readable = await isFolder(root);
  if (externalRootName(data) && readable) await ask(git, root, ['worktree', 'unlock', '--', copy.path]);
  if (exists(path) && readable) await ask(git, root, ['worktree', 'remove', '--force', '--', copy.path]);
  // The repository is gone or git refused: the folder is Faber's own, and goes as files.
  if (exists(path)) await removeTree(path).catch(() => { throw busy(); });
  if (readable) await forget(git, root, copy.branch);
  await unlink(note).catch(() => {});
}

/** The removals written down under `data` that never ended, also those of an earlier run: their branches keep nothing. */
export async function recallRemovals(data: string): Promise<void> {
  for (const name of await readdir(home(data)).catch(() => [])) {
    const copy = name.startsWith(REMOVING) ? await accepted(data, name.slice(REMOVING.length)) : null;
    if (copy) leaving(copy.branch);
  }
}

/** The copy of a removal that was accepted and did not end, for the next sweep to finish. */
export async function accepted(data: string, id: string): Promise<WorkCopy | null> {
  try {
    const copy = decode(workCopy, await readFile(await realPath(removing(data, id)), 'utf8'));
    // The data folder may have moved since.
    return { ...copy, path: join(home(data), id) };
  } catch {
    return null;
  }
}

export interface Retirement {
  /** Deletes the folder and what git keeps about it. A turn that makes the copy again waits for the end, good or bad. */
  finish(git: Executor): Promise<void>;
}
/**
 * Moves an idle copy away. The caller decides that it is idle and calls this in the same breath: from here on a new turn
 * waits for `finish`, which must be called. A folder a process still holds open cannot be renamed on Windows, and stays: null.
 */
export function setAside(data: string, id: string, copy: WorkCopy): Retirement | null {
  const [from, to] = [join(home(data), id), aside(data, id)];
  // A record saved with other Windows casing still names this folder.
  if (!validConversation(id) || !ownBranch(copy.branch) || existsSync(to) || !sameFolder(copy.path, from)) return null;
  try {
    realPathNow(from);
    realPathNow(to);
    renameSync(from, to);
  } catch {
    return null;
  }
  const { promise, resolve } = Promise.withResolvers<void>();
  retiring.set(from, promise);
  leaving(copy.branch);
  const locked = externalRootName(data);
  const work = async (git: Executor): Promise<void> => {
    await plain(to);
    if (exists(to)) await removeTree(to).catch(() => { throw busy(); });
    const root = copy.root ?? '';
    if (!(await isFolder(root))) return;
    if (locked) await ask(git, root, ['worktree', 'unlock', '--', from]);
    await forget(git, root, copy.branch);
  };
  return {
    finish: (git) => work(git).finally(() => {
      retiring.delete(from);
      resolve();
    }),
  };
}

/** The conversations that have a folder under `copies/`, or a removal to finish there, by id. A copy set aside by an earlier
 * sweep and never finished goes now, while `allowed` says so: it was clean and merged then. */
export async function found(data: string, allowed: () => boolean): Promise<string[]> {
  const names = new Set<string>();
  for (const entry of await readdir(home(data), { withFileTypes: true }).catch(() => [])) {
    if (entry.isDirectory()) names.add(entry.name);
    else if (entry.name.startsWith(REMOVING)) names.add(entry.name.slice(REMOVING.length));
  }
  const sorted = [...names].sort(byteOrder);
  for (const id of sorted.flatMap((name) => (name.startsWith(GONE) ? [name.slice(GONE.length)] : [])).filter(validConversation)) {
    // One that is going now is `finish`'s.
    if (retiring.has(join(home(data), id)) || !(await realPath(aside(data, id)).catch(() => null))) continue;
    if (!allowed()) break;
    await removeTree(aside(data, id)).catch(() => {});
  }
  return sorted.filter(validConversation);
}

/** What git says about a copy folder whose conversation is gone: its branch and its repository, enough to remove it. */
export async function orphan(git: Executor, data: string, id: string): Promise<WorkCopy | null> {
  const path = join(home(data), id);
  const branch = await ask(git, path, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
  if (branch === null || !ownBranch(branch)) return null;
  const common = await ask(git, path, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  const root = common === null ? null : parent(common);
  return root === null ? null : { path, branch, root };
}
