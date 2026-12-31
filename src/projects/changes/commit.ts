// Saving chosen files as one local commit on the copy's own branch, for the person on the screen. Nothing the screen sends is
// trusted: every path must be in the list of changed files computed here, and the message is only text for git. Each refusal
// is a `Fail` with an `error.commit.*` key and, when git said something useful, its own last words.
import { isAbsolute, join } from '../../store/permissions/path.ts';
import { exists } from '../../store/permissions/disk.ts';
import { byteOrder } from '../../shared/codec/codec.ts';
import { Fail } from '../../shared/failure.ts';
import type { WorkCopy } from '../../shared/model.ts';
import type { CommitSaved } from '../../shared/projects.ts';
import { inBatches } from '../../lib/batch.ts';
import { byteLength, charCount, lastChars, lines, takeChars, trim } from '../../lib/text.ts';
import { GitError, exactly, personInvocation, type Executor, type Output } from '../project/git.ts';
import { plainSize, safe } from './files.ts';
import { records, textOf } from './records.ts';
import { LIST_BYTES, MAX_FILES, PATH_ARGS, inWorkTree, reading, requestFor, whole, type Request } from './request.ts';

const MESSAGE_BYTES = 8 * 1024;
/** A hook may run the project's tests; this is the longest a save waits for git. */
export const SAVE_TIME = 180_000;
/** Putting the staging back after a failed save gets a limit of its own: the save's may be spent, and git would be killed
 * before it started. */
export const UNSTAGE_TIME = 20_000;
const DIFF_BYTES = 6 * 1024;

export const refused = (key: string, detail = ''): Fail => new Fail(key, detail);
export const few = (paths: readonly string[]): string => takeChars(printable(paths.slice(0, 5).join(', ')), 300);
const printable = (text: string): string => text.replace(/\p{Cc}/gu, '');
/** At most `limit` bytes as text, trimmed. */
export const said = (bytes: Buffer | null, limit: number): string => trim(bytes?.subarray(0, limit).toString() ?? '');

/** A list of the person's for every repository, which Faber's own calls do not read: the switch that names it to one of them,
 * in the words git itself reads it from this folder. Null when git could not say which it is. */
async function personsList({ git, deadline }: Request, root: string, key: 'excludesFile' | 'attributesFile', usual: string): Promise<string[] | null> {
  const home = process.env['XDG_CONFIG_HOME'] || '~/.config';
  const ask = ['config', '--type=path', '-z', '--default', `${home}/git/${usual}`, '--get', `core.${key}`];
  const out = await git.executePerson(inWorkTree(root, personInvocation(root, ask, deadline))).catch(() => null);
  const file = out?.success ? /^([^\0]*)\0$/.exec(out.stdout.toString())?.[1] : undefined;
  return file === undefined ? null : ['-c', `core.${key}=${file}`];
}
/** The files the person has git ignore everywhere: one of these on offer would be refused by their `git add`, and the whole
 * save with it. */
const ignoredEverywhere = async (request: Request, root: string): Promise<string[]> => (await personsList(request, root, 'excludesFile', 'ignore')) ?? [];

/** `conflict`: not yet merged, never a choice. `partial`: staged changes and others not staged. `gone`: a deletion or the old name of a rename already staged, which
 * `git add` no longer finds. */
type Staging = 'conflict' | 'partial' | 'gone' | 'whole';
/** The paths that differ from `HEAD`, as git says it now. Null when git could not say in time or the list does not fit: a
 * save is refused rather than guessed. */
async function changed(request: Request, root: string): Promise<Map<string, Staging> | null> {
  // Never into a submodule: it is not offered here, and git would start the filters its own settings name.
  const out = await whole(request, root, [...(await ignoredEverywhere(request, root)), 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames', '--ignore-submodules=dirty']);
  if (!out) return null;
  const offered = await inBatches(records(out), async (record) => {
    const text = record.length > 3 ? textOf(record) : null;
    if (text === null) return null;
    const [code, path] = [text.slice(0, 2), text.slice(3)];
    // Unmerged entries (a conflict in progress) are never offered: they are not a choice of files.
    if (code.includes('U') || code === 'AA' || code === 'DD') return { code: 'UU', path };
    return (await plainSize(root, path)) === null ? null : { code, path };
  });
  const found = new Map<string, Staging>();
  // Taken out of git and left on the disk, a file has two records, staged as gone and new, or only the first when it is
  // ignored: a commit of that path would put it back.
  for (const one of offered) {
    if (!one) continue;
    const staged = found.has(one.path) || !/^[ ?!]| $/.test(one.code) ? 'partial' : one.code !== 'D ' ? 'whole' : exists(join(root, one.path)) ? 'partial' : 'gone';
    found.set(one.path, one.code === 'UU' ? 'conflict' : staged);
  }
  return found;
}

/** The changed files the person may choose from, sorted. A list that could not be read is an error, not an empty one: the
 * screen must not say there is nothing to save. */
export async function pending(git: Executor, copy: WorkCopy): Promise<string[]> {
  const found = await changed(requestFor(git), copy.path);
  if (!found) throw refused('error.commit.read');
  const paths = [...found.keys()].sort(byteOrder);
  // Git saves nothing while a file is unmerged: said here, so the screen never calls what is left saved.
  const conflicted = paths.filter((path) => found.get(path) === 'conflict');
  if (conflicted.length) throw refused('error.commit.conflict', few(conflicted));
  return paths;
}

/** Whether a remote of the copy is on GitHub: a host that names it, or an SSH alias (no dot), which can stand for it. A
 * folder on this PC and another service are not, and a remote that cannot be read is not offered. */
export async function onGitHub(git: Executor, copy: WorkCopy): Promise<boolean> {
  const out = await whole(requestFor(git), copy.path, ['remote', '-v']);
  return lines(out?.toString() ?? '').some((line) => {
    const url = line.split(/\s+/)[1] ?? '';
    const web = /^[a-z+]+:\/\/(?:[^@/]*@)?([^/:]*)/i.exec(url)?.[1];
    // Two letters at least, so a drive letter is not a host.
    const host = web ?? /^(?:[^@/\\]+@)?([^@/\\:]{2,}):/.exec(url)?.[1] ?? '';
    return /github/i.test(host) || (host !== '' && !host.includes('.'));
  });
}

/** `paths` once each and sorted, every one in the changed list, with how each is staged. A path the engine did not list
 * refuses them all: the list moved. */
async function chosen(request: Request, root: string, paths: readonly string[]): Promise<{ wanted: string[]; staging: Map<string, Staging> }> {
  const wanted = [...new Set(paths)].sort(byteOrder);
  if (wanted.length === 0 || wanted.length > MAX_FILES) throw refused('error.commit.pick');
  if (wanted.reduce((sum, path) => sum + byteLength(path) + 1, 0) > PATH_ARGS || !wanted.every(safe)) throw refused('error.commit.changed');
  const now = await changed(request, root);
  if (!now) throw refused('error.commit.read');
  if (!wanted.every((path) => now.has(path) && now.get(path) !== 'conflict')) throw refused('error.commit.changed');
  return { wanted, staging: now };
}

/** What the one cheap call that drafts a message may read: names and counts, a bounded piece of the diff and the last
 * subjects. Only files that passed `safe` get here, so nothing the project keeps out of reach does. */
export interface DraftInput {
  readonly stat: string;
  readonly diff: string;
  readonly recent: string;
}
export async function draftInput(git: Executor, copy: WorkCopy, paths: readonly string[]): Promise<DraftInput> {
  const request = requestFor(git);
  const root = copy.path;
  const { wanted } = await chosen(request, root, paths);
  const diffOf = (...how: string[]): string[] => ['diff', ...how, '--no-renames', '--no-textconv', '--no-ext-diff', 'HEAD', '--', ...wanted];
  const stat = said(await reading(request, root, diffOf('--numstat'), 16 * 1024), 16 * 1024);
  // A new file is not in the diff of HEAD: its name still tells the drafter what is added.
  const known = new Set(lines(stat).map((line) => line.split('\t').slice(2).join('\t')));
  const added = wanted.filter((path) => !known.has(path)).map((path) => `(new or untracked)\t${path}`);
  const diff = said(await reading(request, root, diffOf('-U1'), DIFF_BYTES), DIFF_BYTES);
  const recent = said(await reading(request, root, ['log', '-n', '8', '--format=%s'], 2048), 2048);
  return { stat: [stat, ...added].filter(Boolean).join('\n'), diff, recent };
}

const REASONS: readonly (readonly [RegExp, string])[] = [
  [/nothing to commit|no changes added/, 'error.commit.nothing'], [/tell me who you are|unable to auto-detect|identity unknown/, 'error.commit.identity'],
  [/hook/, 'error.commit.hook'],
];
/** The last of what git or a hook printed. */
export function lastWords(output: Buffer): string {
  const detail = printable(lines(output.toString()).map(trim).filter(Boolean).slice(-4).join(' '));
  return charCount(detail) > 400 ? lastChars(detail, 400) : detail;
}
/** Git's own words say why a commit stopped: a key the screen explains, with the last of them. */
function whyItStopped(output: Buffer): Fail {
  const text = output.toString().toLowerCase();
  return refused(REASONS.find(([words]) => words.test(text))?.[1] ?? 'error.commit.failed', lastWords(output));
}
const whyItFailed = (error: GitError): Fail => refused(error.why === 'timeout' ? 'error.commit.time' : 'error.commit.failed');

/** The index lock of the copy's repository when one is there: another git holds it, or a hook a killed git started left it.
 * Faber never removes it (it may be the person's own git); its path is named to the person. */
export async function lockInTheWay(git: Executor, root: string): Promise<string | null> {
  const place = said(await reading(requestFor(git), root, ['rev-parse', '--git-path', 'index.lock'], 1024), 1024);
  if (place === '') return null;
  const lock = isAbsolute(place) ? place : join(root, place);
  return exists(lock) ? printable(lock) : null;
}

/** The files whose content git should pass through a program first (one that encrypts, say), when the repository's own
 * settings name that program: Faber never starts those, and would store the content as it is. A filter of the person's own
 * settings runs as always. Null when git could not say. */
export async function unfiltered(request: Request, root: string, wanted: readonly string[]): Promise<string[] | null> {
  // A deleted file has no content to pass.
  const files = wanted.filter((path) => exists(join(root, path)));
  if (files.length === 0) return [];
  const everywhere = await personsList(request, root, 'attributesFile', 'attributes');
  if (!everywhere) return null;
  const [attributes, settings] = await Promise.all([
    whole(request, root, [...everywhere, 'check-attr', '-z', 'filter', '--', ...files]),
    whole(request, root, ['config', '--includes', '--name-only', '-z', '--list']),
  ]);
  if (!attributes || !settings) return null;
  const off = new Set(settings.toString().split('\0').flatMap((key) => /^filter\.(.+)\.(?:clean|process)$/s.exec(key)?.[1] ?? []));
  // Path, attribute, value, again and again.
  const said = attributes.toString().split('\0');
  return files.filter((_, i) => off.has(said[i * 3 + 2] ?? ''));
}

/** What `HEAD` is now. Null in a repository with no commit yet, or when git could not say. */
async function headNow(git: Executor, root: string, short: boolean): Promise<string | null> {
  const args = short ? ['rev-parse', '--short', 'HEAD'] : ['rev-parse', '--verify', '-q', 'HEAD'];
  return said(await reading(requestFor(git), root, args, 128), 128) || null;
}

const names = (listing: Buffer): Set<string> => new Set(records(listing).map((record) => record.toString()));
/** Whether the commit at `HEAD` holds exactly these files. Null when git could not say. */
async function headHolds(git: Executor, root: string, wanted: readonly string[]): Promise<boolean | null> {
  const out = await reading(requestFor(git), root, ['show', '--name-only', '--format=', '-z', '--no-renames', 'HEAD'], LIST_BYTES);
  return out && new Set(wanted).symmetricDifference(names(out)).size === 0;
}

/** One save on its way: what it may do and undo. */
export interface Saving {
  readonly git: Executor;
  readonly root: string;
  readonly wanted: readonly string[];
  /** When the save must be over. */
  readonly deadline: number;
}
/** A call of the person's: their identity and settings, and the repository's hooks. */
export function asPerson({ git, root }: Saving, args: readonly string[], deadline: number, paths?: readonly string[]): Promise<Output> {
  const call = inWorkTree(root, personInvocation(root, args, deadline));
  if (!paths) return git.executePerson(call);
  const specs = paths.map(exactly);
  if (specs.reduce((sum, spec) => sum + byteLength(spec) + 3, 0) <= PATH_ARGS)
    return git.executePerson({ ...call, args: [...call.args, '--', ...specs] });
  return git.executePerson({ ...call, args: [...call.args, '--pathspec-from-file=-', '--pathspec-file-nul'], stdin: specs.join('\0') + '\0' });
}

/** The person's name and address, without which git would stop after everything was staged. */
export async function needIdentity(saving: Saving): Promise<void> {
  for (const key of ['user.name', 'user.email']) {
    const out = await asPerson(saving, ['config', '--get', key], saving.deadline).catch((e: unknown) => {
      throw e instanceof GitError ? refused('error.commit.failed') : e;
    });
    if (!out.success || /^[\t\n\f\r ]*$/.test(out.stdout.toString())) throw refused('error.commit.identity');
  }
}

/** Takes back what this save staged, and answers what the person reads: `why`, or that the staging stayed, or that a lock git
 * could not work under is in the way. What they had staged themselves (`before`) stays. */
async function putBack(saving: Saving, before: ReadonlySet<string>, why: Fail, killed: boolean): Promise<Fail> {
  const lock = killed ? await lockInTheWay(saving.git, saving.root) : null;
  if (lock !== null) return refused('error.commit.lock', lock);
  const fresh = saving.wanted.filter((path) => !before.has(path));
  if (fresh.length === 0) return why;
  try {
    if ((await asPerson(saving, ['reset', '--quiet'], performance.now() + UNSTAGE_TIME, fresh)).success) return why;
  } catch (e) {
    if (!(e instanceof GitError)) throw e;
  }
  return refused('error.commit.staged', why.detail);
}

/** A commit stopped at its deadline may still have been made (a slow post-commit hook): it counts only when `HEAD` moved and
 * the new commit holds exactly the chosen files. When git cannot say, nothing is put back and the person is told. */
async function madeAnyway({ git, root, wanted }: Saving, headBefore: string | null): Promise<boolean> {
  const now = await headNow(git, root, false);
  if (now === null && headBefore !== null) throw refused('error.commit.unsure');
  if (now === null || now === headBefore) return false;
  const holds = await headHolds(git, root, wanted);
  if (holds === null) throw refused('error.commit.unsure');
  return holds;
}

/**
 * Stages exactly `paths` and commits them on the copy's branch with the person's own git identity. The repository's hooks run
 * as they do for the person; `--no-verify`, `--amend` and any push are never used. The person's other staged files stay out
 * (`--only`), and a file staged in part, or one a filter Faber does not run should change first, is refused. A lock file in the way is named, never removed.
 * When the save fails, what it staged is put back.
 */
export async function save(git: Executor, copy: WorkCopy, paths: readonly string[], message: string): Promise<CommitSaved> {
  const text = trim(message);
  if (text === '' || byteLength(text) > MESSAGE_BYTES || text.includes('\0')) throw refused('error.commit.message');
  const deadline = performance.now() + SAVE_TIME;
  const root = copy.path;
  const { wanted, staging } = await chosen(requestFor(git), root, paths);
  const partial = wanted.filter((path) => staging.get(path) === 'partial');
  if (partial.length) throw refused('error.commit.partial', few(partial));
  const lock = await lockInTheWay(git, root);
  if (lock !== null) throw refused('error.commit.lock', lock);
  // A rebase or a checkout of the agent's left no branch: only git's own log would have the commit after the next one.
  if (said(await reading(requestFor(git), root, ['symbolic-ref', '--quiet', 'HEAD'], 1024), 1024) === '') throw refused('error.commit.branch');
  const bare = await unfiltered(requestFor(git), root, wanted);
  if (!bare) throw refused('error.commit.read');
  if (bare.length > 0) throw refused('error.commit.filter', few(bare));
  const headBefore = await headNow(git, root, false);
  const saving: Saving = { git, root, wanted, deadline };
  await needIdentity(saving);
  // What the person had staged already stays staged if this save fails; everything this save staged goes back.
  const staged = await reading(requestFor(git), root, ['diff', '--cached', '--name-only', '-z', '--no-renames', '--', ...wanted], LIST_BYTES);
  if (!staged) throw refused('error.commit.read');
  const before = names(staged);
  // Without a path `add` does nothing, and git says so as a success.
  const toAdd = wanted.filter((path) => staging.get(path) !== 'gone');
  for (const [args, of] of [[['add'], toAdd], [['commit', '--quiet', '--only', '-m', text], wanted]] as const) {
    let out: Output;
    try {
      out = await asPerson(saving, args, deadline, of);
    } catch (e) {
      if (!(e instanceof GitError)) throw e;
      const killed = e.why === 'timeout';
      if (killed && args[0] === 'commit' && (await madeAnyway(saving, headBefore))) break;
      throw await putBack(saving, before, whyItFailed(e), killed);
    }
    if (!out.success) throw await putBack(saving, before, whyItStopped(out.stdout), false);
  }
  return { commit: (await headNow(git, root, true)) ?? '', files: wanted.length };
}
