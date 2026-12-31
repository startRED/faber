// A project conversation's own copy (R201): a git worktree of the project's repository on a branch of its own,
// `faber/<slug>`, made from the head the person has checked out, or the newer one its branch follows (`newestOf`), when the
// conversation sends its first message. The agent works there, so two conversations and the person's own checkout never touch the same files. Faber only makes and removes
// copies; bringing the work back is the agent's, and nothing merges by itself.
//
// A copy lives in Faber's data folder, `copies/<conversation id>`: the project's own tools never find a second checkout
// inside it, and the name says whose it is without reading any record. It goes when its conversation is deleted, or when an
// idle sweep confirms its work landed and nothing is left that only the copy has.
import { existsSync, renameSync } from 'node:fs';
import { mkdir, open, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { byteOrder } from '../../shared/codec/codec.ts';
import { decode, encode } from '../../shared/codec/json.ts';
import { workCopy } from '../../shared/codec/model.ts';
import { Fail } from '../../shared/failure.ts';
import type { WorkCopy } from '../../shared/model.ts';
import { movedApart } from '../../lib/place.ts';
import { lines, trim } from '../../lib/text.ts';
import { canonicalizeLater, exists } from '../../store/permissions/disk.ts';
import { WINDOWS, ancestors, join, parent, relative, samePath } from '../../store/permissions/path.ts';
import { externalRootName } from './copy/external.ts';
import { inUse, leaving } from './copy/leaving.ts';
import { copyFolder, home, ownBranch, readyBranch, validConversation } from './copy/names.ts';
import { type Erase, removeTree } from './copy/tree.ts';
import { commitOf, isFolder, merged, workTrees } from './copy/unsaved.ts';
import { ask, nativePath, sameFolder, validOid, type Executor } from './git.ts';
import { realPath, realPathNow } from './lease.ts';

export type { WorkCopy };
export { deletionsBegun, inUse, leaving, notYet } from './copy/leaving.ts';
export { branchFor, copyFolder, home, readyBranch } from './copy/names.ts';
export { hasAny, hasWork, merged, namesOf, unsaved, type Unsaved } from './copy/unsaved.ts';
export { BUILD_KEEP, cleanup, type Cleaning } from './copy/cleanup.ts';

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

/** Written by eight at once: the files of a big project were most of the wait before a first answer (3,159 files: 2.3 s, now 0.7). */
const EIGHT: readonly string[] = ['-c', 'checkout.workers=8'];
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

/** Whether a commit holds this folder; null when git does not say. */
const keeps = async (git: Executor, cwd: string, commit: string, sub: string): Promise<boolean | null> => {
  const kept = await ask(git, cwd, ['ls-tree', '--full-tree', '--name-only', commit, '--', sub]);
  return kept === null ? null : kept !== '';
};
/** What the person's checkout is now. Null: the folder is in no repository with a commit, or its repository does not keep it,
 * and the conversation works in the folder itself. Any other silence of git's (a setting it refuses, a folder of another
 * owner, no answer in time) is a failure: the agent must not work on the person's own files because git could not say. */
async function checkoutOf(git: Executor, folder: string): Promise<{ root: string; sub: string; head: string; base: string | null } | null> {
  const cwd = shortFolder(folder);
  const top = await ask(git, cwd, ['rev-parse', '--show-toplevel', '--show-prefix']);
  if (top === null) {
    if (ancestors(folder).some((above) => exists(join(above, '.git')))) throw failed();
    return null;
  }
  const [root = '', prefix = ''] = lines(top).map(trim);
  const rest = relative(folder, cwd);
  if (rest === null) throw failed();
  const sub = `${prefix}${rest.replaceAll('\\', '/')}`.split('/').filter(Boolean).join('/');
  const branch = await ask(git, cwd, ['symbolic-ref', '--quiet', 'HEAD']);
  const head = await ask(git, cwd, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']);
  if (head === null || !validOid(head)) {
    // A branch that does not exist yet is a repository without a commit.
    if (branch !== null && (await ask(git, cwd, ['for-each-ref', '--format=%(refname)', branch])) === '') return null;
    throw failed();
  }
  if (root === '' || sub.split('/').some((name) => name === '..' || name === '.git')) throw failed();
  // A folder the repository does not hold (an untracked folder inside a home folder kept in git) would be missing from the
  // copy: it works in the folder itself.
  if (sub !== '') {
    const kept = await keeps(git, cwd, 'HEAD', sub);
    if (kept === null) throw failed();
    if (!kept) return null;
  }
  return { root, sub, head, base: branch?.startsWith('refs/heads/') ? branch : null };
}

/** Where a new copy starts when nothing else names a place: the person's commit, or the newest known one of the branch theirs
 * follows when it only adds to theirs. Others land there while nobody pulls in the person's folder, and work begun on an old
 * commit is done again. Nothing is fetched, and commits only the person has are never left out. Only the place `forkPoints`
 * compares with: a branch that follows another name would show the commits of others as this conversation's. */
async function newestOf(git: Executor, { root, sub, head, base }: { root: string; sub: string; head: string; base: string | null }): Promise<string> {
  const upstream = base && (await ask(git, root, ['for-each-ref', '--format=%(upstream)', base]));
  if (!upstream || upstream !== base.replace('refs/heads/', 'refs/remotes/origin/')) return head;
  const tip = await commitOf(git, root, upstream);
  if (tip === null || !validOid(tip) || tip === head) return head;
  if ((await ask(git, root, ['merge-base', '--is-ancestor', head, tip])) === null) return head;
  // The project's folder may be gone from the newer commit: the conversation would have nowhere to open.
  return sub === '' || (await keeps(git, root, tip, sub)) ? tip : head;
}

/** A copy git was stopped in the middle of (Faber closed, the PC went off) looks like one whose files were all deleted, and
 * saving there would commit that. Git writes the index last, so without one the files never all arrived. `make` meets such a
 * folder only when no turn ever ran in it. */
export async function cutShort(path: string): Promise<boolean> {
  const link = await readFile(join(path, '.git'), 'utf8').catch(() => null);
  if (link === null) return (await readdir(path).catch(() => ['?'])).length === 0;
  const own = /^gitdir: (.*[\\/]worktrees[\\/][^\\/\r\n]+)\r?\n?$/.exec(link)?.[1];
  return own !== undefined && (await isFolder(own)) && !exists(join(own, 'index'));
}

/**
 * Makes git forget this copy, whose folder is gone, and any older place of its branch that is gone too (the data folder may
 * have moved). Never `worktree prune`: that forgets every folder missing now, also the person's own on a drive that is away.
 * Force twice: a copy cut short, or one on a chosen drive, is locked.
 */
async function letGo(git: Executor, root: string, path: string, branch: string): Promise<void> {
  for (const { path: at, branch: on } of (await workTrees(git, root)) ?? []) {
    if (exists(at) || !(sameFolder(at, path) || on === `refs/heads/${branch}`)) continue;
    await ask(git, root, ['worktree', 'remove', '--force', '--force', '--', at]);
  }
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
  const { root, sub, base } = checkout;
  const path = join(home(data), id);
  await retired(path);
  const copy: WorkCopy = { path, branch, root, ...(sub && { sub }), ...(base !== null && { base }) };
  // No folder on the way may be a link: the copy is made, and later deleted, only inside Faber's own folder.
  await plain(path);
  // Faber ended while it retired this copy.
  await restore(data, id).catch(() => { throw failed(); });
  await forgetGone(git, data, id);
  const has = async (name: string): Promise<boolean> => (await ask(git, root, ['rev-parse', '--verify', '--quiet', `refs/heads/${name}`])) !== null;
  const start = async (): Promise<string> => {
    // A source branch removed since (its work merged) leaves the project's own start.
    if (from !== undefined && (await has(from))) return from;
    const held = at !== undefined && (await ask(git, root, ['rev-parse', '--verify', '--quiet', `${at}^{commit}`])) === at ? at : null;
    return held ?? (await newestOf(git, checkout));
  };
  const on = exists(path) ? await ask(git, path, ['symbolic-ref', '--quiet', 'HEAD']) : null;
  // Made while the first message was being typed: it only gets its name, and what the project gained since. The name comes last,
  // so one Faber ended in the middle of is met here again.
  const early = on === `refs/heads/${readyBranch(id)}` && branch !== readyBranch(id);
  const half = exists(path) && (await cutShort(path));
  if (early && !half && !(await has(branch))) {
    const place = await start();
    // `--keep` never writes over a file somebody changed there.
    const there = (await headOf(git, path)) === place || (await ask(git, path, [...EIGHT, 'reset', '--keep', place])) !== null;
    if (there && (await ask(git, path, ['branch', '-m', readyBranch(id), branch])) !== null) return copy;
  }
  if (early || half) {
    // Out of the way in one go, under a name a sweep clears: a removal cut short in its turn leaves nothing half here.
    const away = beside(data, REST, id);
    await plain(away);
    await removeTree(away).then(() => rename(path, away)).catch(() => { throw failed(); });
    await removeTree(away).catch(() => {});
  }
  if (exists(path)) {
    // The same conversation's copy, already made: git must see it as a work tree of its own on this branch.
    if (on !== `refs/heads/${branch}`) throw failed();
    return copy;
  }
  await mkdir(home(data), { recursive: true }).catch(() => { throw failed(); });
  await letGo(git, root, path, branch);
  if (early) await ask(git, root, ['branch', '-D', readyBranch(id)]);
  // Locked on a chosen drive: while that drive is away, no housekeeping of git's makes it forget the copy.
  const add = [...EIGHT, 'worktree', 'add', ...(externalRootName(data) || movedApart(data) ? ['--lock'] : [])];
  const made = (await has(branch)) ? await ask(git, root, [...add, '--', path, branch]) : await ask(git, root, [...add, '-b', branch, '--', path, await start()]);
  if (made === null) throw failed();
  return copy;
}

const OPENED_MOST = 20_000;
/** Opens each file of a new copy once. Windows' antivirus looks through a file the first time anything opens it (5 to 10 ms
 * each, one after the other): this way it does so while the person types, and not when the first undo point reads them all.
 * Two at a time leave the rest of the engine its share of the disk; it ends as soon as `wanted` says no. */
export async function openOnce(git: Executor, copy: WorkCopy, wanted: () => boolean): Promise<void> {
  const listed = await ask(git, copy.path, ['ls-files', '--stage', '-z']);
  // Plain files only: a link may lead anywhere, also to another computer.
  const files = (listed ?? '').split('\0').flatMap((line) => /^100\d{3} \S+ 0\t([^]+)$/.exec(line)?.[1] ?? []).slice(0, OPENED_MOST).values();
  const some = async (): Promise<void> => {
    for (const name of files) {
      if (!wanted()) return;
      await open(join(copy.path, name)).then((file) => file.close(), () => {});
    }
  };
  await Promise.all([some(), some()]);
}

/** A removal under way, written down. */
const REMOVING = '.removing-';
/** A copy that is being retired: out of anyone's reach for one more look. One left there goes back. */
const GOING = '.going-';
/** One that look found clean: what is left there goes. */
const GONE = '.gone-';
/** Files alone, of a copy nobody needs: a sweep clears them. Its branch may hold work. */
const REST = '.rest-';
/** Names beside the copies that no conversation has. */
const beside = (data: string, what: string, id: string): string => join(home(data), `${what}${id}`);

/** Makes git forget a copy whose folder is gone, then its branch, unless a commit reached it after the look at `tip`. */
async function forget(git: Executor, root: string, path: string, branch: string, tip: string | null): Promise<void> {
  await letGo(git, root, path, branch);
  if (tip !== null && (await commitOf(git, root, `refs/heads/${branch}`)) === tip) await ask(git, root, ['branch', '-D', branch]);
}
/** Puts back a copy that was set aside and is not to go after all. */
async function restore(data: string, id: string): Promise<void> {
  const [away, path] = [beside(data, GOING, id), join(home(data), id)];
  if (!exists(away) || exists(path)) return;
  await plain(away);
  await rename(away, path);
}
/** What is left of a retirement Faber ended in: the branch goes too, or the next copy would start from its old commit and not
 * from where the person is. Then the files change their name: no git may run there again, since a new copy gets the same place
 * in the repository. */
async function forgetGone(git: Executor, data: string, id: string): Promise<void> {
  const [gone, path] = [beside(data, GONE, id), join(home(data), id)];
  if (!exists(gone) || !(await realPath(gone).catch(() => null))) return;
  const copy = exists(path) ? null : await orphan(git, data, `${GONE}${id}`);
  const tip = copy && (await commitOf(git, copy.root ?? '', `refs/heads/${copy.branch}`));
  const moved = await rename(gone, beside(data, REST, id)).then(() => true, () => false);
  if (copy && moved) await forget(git, copy.root ?? '', path, copy.branch, tip);
}

/**
 * Removes conversation `id`'s copy and its branch. Only the folder `copies/<id>` of Faber's own data folder is ever deleted,
 * whatever the record says; links on the way stop it. Callers decide first that nothing unsaved is lost. That decision is
 * written beside the copy until the removal ends: a program may still use a part of it, and what is left would say nothing
 * of whose it was (`accepted`). `held`: something of Faber's still reads the folder. Throws `error.copy.failed` or
 * `error.copy.busy`.
 */
export async function remove(git: Executor, data: string, id: string, copy: WorkCopy, held: () => boolean = () => false, erase: Erase = removeTree): Promise<void> {
  const path = join(home(data), id);
  if (!validConversation(id) || !sameFolder(copy.path, path) || !ownBranch(copy.branch)) throw failed();
  await retired(path);
  leaving(copy.branch);
  await plain(path);
  await restore(data, id).catch(() => { throw busy(); });
  const root = copy.root ?? '';
  const tip = await commitOf(git, root, `refs/heads/${copy.branch}`);
  const note = beside(data, REMOVING, id);
  await writeFile(note, encode(workCopy, copy)).catch(() => {});
  if (held()) throw busy();
  // As files, never by git: git would follow a folder that something changes for a link meanwhile.
  await erase(path).catch(() => { throw busy(); });
  if (await isFolder(root)) await forget(git, root, path, copy.branch, tip);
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
    const copy = decode(workCopy, await readFile(await realPath(beside(data, REMOVING, id)), 'utf8'));
    // The data folder may have moved since.
    return { ...copy, path: join(home(data), id) };
  } catch {
    return null;
  }
}

export interface Retirement {
  /** Looks once more, now that nobody can write there, and deletes the folder and what git keeps about it. What arrived since
   * the look before puts the copy back: `error.copy.busy`. A turn that needs the copy waits for the end, good or bad. */
  finish(git: Executor, erase?: Erase): Promise<void>;
}
/**
 * Moves an idle copy away. The caller decides that it is idle and calls this in the same breath: from here on a new turn
 * waits for `finish`, which must be called. A folder a process still holds open cannot be renamed on Windows, and stays: null.
 */
export function setAside(data: string, id: string, copy: WorkCopy): Retirement | null {
  const [from, to, gone] = [join(home(data), id), beside(data, GOING, id), beside(data, GONE, id)];
  // A record saved with other Windows casing still names this folder.
  if (!validConversation(id) || !ownBranch(copy.branch) || existsSync(to) || existsSync(gone) || !sameFolder(copy.path, from)) return null;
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
  const work = async (git: Executor, erase: Erase): Promise<void> => {
    await plain(to);
    const tip = await merged(git, { ...copy, path: to }, true).catch(() => null);
    if (tip === null) {
      await restore(data, id).catch(() => { throw busy(); });
      inUse(copy.branch);
      throw busy();
    }
    await rename(to, gone).catch(() => { throw busy(); });
    // The slow part comes last: Faber ending in it leaves only files.
    await forget(git, copy.root ?? '', from, copy.branch, tip);
    await erase(gone).catch(() => { throw busy(); });
  };
  return {
    finish: (git, erase = removeTree) => work(git, erase).finally(() => {
      retiring.delete(from);
      resolve();
    }),
  };
}

/** The conversations that have a folder under `copies/`, or a removal to finish there, by id. What an earlier retirement left
 * beside them is put right while `allowed` says so: a copy not looked at again goes back, and one found clean goes for good. */
export async function found(git: Executor, data: string, allowed: () => boolean, erase: Erase = removeTree): Promise<string[]> {
  const names = new Set<string>();
  for (const entry of await readdir(home(data), { withFileTypes: true }).catch(() => [])) {
    if (entry.isDirectory()) names.add(entry.name);
    else if (entry.name.startsWith(REMOVING)) names.add(entry.name.slice(REMOVING.length));
  }
  const left = (what: string): string[] => [...names].sort(byteOrder).flatMap((name) => (name.startsWith(what) ? [name.slice(what.length)] : [])).filter(validConversation);
  // One that is going now is `finish`'s.
  const nobodys = (id: string): boolean => !retiring.has(join(home(data), id));
  for (const id of left(GOING).filter(nobodys)) {
    if (!allowed()) break;
    if (await restore(data, id).then(() => true, () => false)) names.add(id);
  }
  for (const what of [GONE, REST]) {
    for (const id of left(what)) {
      if (!nobodys(id) || !(await realPath(beside(data, what, id)).catch(() => null))) continue;
      if (!allowed()) break;
      if (what === GONE) await forgetGone(git, data, id);
      for (const name of [what, REST]) await erase(beside(data, name, id)).catch(() => {});
    }
  }
  return [...names].sort(byteOrder).filter(validConversation);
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
