// Bringing what a conversation committed on its own branch into the project's folder, when the person asks: a merge into the
// branch open there, as they would do by hand. Whether the two fit is known before any file of theirs is touched, and a merge
// something stops half way is taken back. Each refusal is a `Fail` with an `error.bring.*` or `error.commit.*` key.
import { lstatSync } from 'node:fs';
import { byteLength, trim } from '../../lib/text.ts';
import type { WorkCopy } from '../../shared/model.ts';
import type { WorkHome } from '../../shared/projects.ts';
import { GitError, invocation, personInvocation, validOid, type Executor, type Output } from '../project/git.ts';
import { join } from '../../store/permissions/path.ts';
import { few, lastWords, lockInTheWay, needIdentity, pending, refused, said, SAVE_TIME, unfiltered, UNSTAGE_TIME } from './commit.ts';
import { records } from './records.ts';
import { inWorkTree, LIST_BYTES, reading, requestFor, whole } from './request.ts';

const line = async (git: Executor, root: string, args: readonly string[]): Promise<string> => said(await reading(requestFor(git), root, args, 1024), 1024);
const headOf = (git: Executor, root: string): Promise<string> => line(git, root, ['rev-parse', '--verify', '-q', 'HEAD']);
const holds = async (git: Executor, root: string, commit: string): Promise<boolean> =>
  (await reading(requestFor(git), root, ['merge-base', '--is-ancestor', commit, 'HEAD'], 64)) !== null;

/** The branch open in the project's folder and how many commits of the copy it lacks. Null: nothing to bring, no branch open
 * there, the copy's own one is, or git could not say. */
export async function toBring(git: Executor, copy: WorkCopy): Promise<WorkHome | null> {
  const { root } = copy;
  if (!root) return null;
  const [branch, tip] = await Promise.all([line(git, root, ['symbolic-ref', '--quiet', '--short', 'HEAD']), headOf(git, copy.path)]);
  if (branch === '' || tip === '' || branch === copy.branch) return null;
  const commits = Number(await line(git, root, ['rev-list', '--count', `HEAD..${tip}`]));
  return commits > 0 ? { branch, commits } : null;
}

/** The switches that make a program the repository's own settings name for joining files answer "these conflict": Faber never
 * starts those, and the person is then told which files need them. */
async function noDrivers(git: Executor, root: string): Promise<string[]> {
  const settings = await whole(requestFor(git), root, ['config', '--includes', '--name-only', '-z', '--list']);
  const keys = settings?.toString().split('\0').filter((key) => /^merge\..+\.driver$/s.test(key));
  if (!keys || keys.some((key) => /[=\p{Cc}]/u.test(key))) throw refused('error.bring.failed');
  return [...new Set(keys)].flatMap((key) => ['-c', `${key}=false`]);
}

/** What the two together would be, as a tree nobody has checked out: neither folder is touched. A conflict is refused by name. */
async function joined(git: Executor, root: string, tip: string, drivers: readonly string[]): Promise<string> {
  const request = requestFor(git, 60_000);
  let out: Output;
  try {
    const call = inWorkTree(root, invocation(root, ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', 'HEAD', tip], request.deadline));
    out = await git.executeWindow({ ...call, args: [...drivers, ...call.args] }, 0, LIST_BYTES);
  } catch (e) {
    throw e instanceof GitError ? refused('error.bring.failed') : e;
  }
  // The tree comes first, then the files in conflict; an older git, which has no such command, says nothing here.
  const [tree = '', ...files] = records(out.stdout).map((name) => name.toString());
  if (files.length > 0) throw refused('error.bring.conflict', few(files));
  if (!out.success || !validOid(tree)) throw refused('error.bring.failed');
  return tree;
}

/** Files of theirs that git does not know, where the merge would write a new one: git replaces one it ignores without a word. */
async function inTheWay(git: Executor, root: string, tree: string): Promise<string[]> {
  const listed = async (kind: string): Promise<string[]> => {
    const out = await whole(requestFor(git), root, ['diff', '--name-only', `--diff-filter=${kind}`, '-z', '--no-renames', 'HEAD', tree]);
    if (!out) throw refused('error.bring.failed');
    return records(out).map((name) => name.toString());
  };
  const [added, removed] = await Promise.all([listed('A'), listed('D')]);
  // One the merge takes away first, which Windows also finds under a name in other case.
  const goes = new Set(removed.map((path) => path.toLowerCase()));
  const folders = new Set(added.flatMap((path) => [...path.matchAll(/\//g)].map((slash) => path.slice(0, slash.index))));
  const theirs = (path: string, folderToo: boolean): boolean => {
    if (goes.has(path.toLowerCase())) return false;
    const there = lstatSync(join(root, path), { throwIfNoEntry: false });
    return there !== undefined && (folderToo || !there.isDirectory());
  };
  return [...added.filter((path) => theirs(path, true)), ...[...folders].filter((path) => theirs(path, false))];
}

/**
 * Merges the copy's newest commit into `branch`, the one the person read, only while it is still open in the project's folder. The person's hooks and settings run as in a
 * merge of theirs. Their own unsaved changes stay: git refuses when the merge would write over one, before it writes anything.
 */
export async function bring(git: Executor, copy: WorkCopy, branch: string): Promise<WorkHome> {
  const { root } = copy;
  if (!root) throw refused('error.commit.unavailable');
  if ((await pending(git, copy)).length > 0) throw refused('error.bring.unsaved');
  const home = await toBring(git, copy);
  if (!home) throw refused('error.bring.nothing');
  if (home.branch !== branch) throw refused('error.bring.moved', home.branch);
  const lock = await lockInTheWay(git, root);
  if (lock !== null) throw refused('error.commit.lock', lock);
  if ((await line(git, root, ['rev-parse', '--verify', '-q', 'MERGE_HEAD'])) !== '') throw refused('error.bring.merging');
  const tip = await headOf(git, copy.path);
  const drivers = await noDrivers(git, root);
  const theirs = await inTheWay(git, root, await joined(git, root, tip, drivers));
  if (theirs.length > 0) throw refused('error.bring.dirty', few(theirs));
  // Read in the copy, where the files are: a program Faber does not start would leave them in the folder as git stores them.
  const changed = await whole(requestFor(git), root, ['diff', '--name-only', '-z', '--no-renames', `HEAD...${tip}`]);
  const bare = changed && (await unfiltered(requestFor(git), copy.path, records(changed).map((name) => name.toString()).filter((name) => byteLength(name) > 0)));
  if (!bare) throw refused('error.commit.read');
  if (bare.length > 0) throw refused('error.bring.filter', few(bare));
  const deadline = performance.now() + SAVE_TIME;
  await needIdentity({ git, root, wanted: [], deadline });
  const merge = (args: readonly string[], until: number): Promise<Output> => {
    const call = inWorkTree(root, personInvocation(root, ['merge', ...args], until));
    return git.executePerson({ ...call, args: [...drivers, ...call.args] });
  };
  // The checks took a moment: the branch is read once more, right before it is written.
  const open = await line(git, root, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
  if (open !== branch) throw refused('error.bring.moved', open);
  let why = '';
  let stopped = false;
  try {
    const how = ['--ff', '--commit', '--no-squash', '--no-edit', '--no-autostash', '--no-verify-signatures', '--no-overwrite-ignore', '--quiet'];
    const out = await merge([...how, '-m', `Merge branch '${copy.branch}'`, tip], deadline);
    if (!out.success) why = lastWords(out.stdout);
  } catch (e) {
    if (!(e instanceof GitError)) throw e;
    stopped = true;
  }
  // The branch itself says how it ended, also when git was stopped or a hook after the merge failed.
  if (await holds(git, root, tip)) return home;
  // Only the merge this started is taken back, never one of theirs begun meanwhile.
  if ((await line(git, root, ['rev-parse', '--verify', '-q', 'MERGE_HEAD'])) === tip) {
    const undone = await merge(['--abort'], performance.now() + UNSTAGE_TIME).then((out) => out.success, () => false);
    if (!undone) throw refused('error.bring.half', why);
  }
  // Git killed while it wrote the files leaves its lock, and some of them already changed; one that says nothing now cannot
  // say that nothing changed.
  if ((stopped && (await lockInTheWay(git, root)) !== null) || (await headOf(git, root)) === '') throw refused('error.bring.half', why);
  throw refused(/would be overwritten|uncommitted changes/i.test(why) ? 'error.bring.dirty' : 'error.bring.failed', trim(why));
}
