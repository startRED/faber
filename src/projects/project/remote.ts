// Reading a pull request with the person's own gh, for the conversation that follows it (src/core/follow.ts) and for its tab.
//
// gh is started as a program with the person's own login; Faber never reads a token or a credential file. It only reads,
// except `merge`, which only the person's own click reaches (`pr_merge`). Nothing here pushes or opens anything.
//
// A repository is not trusted: its settings can reroute a connection or run a command. So every call runs outside every
// repository, in a folder of Faber's own (`privatePath`), and names the repository it reads. The errors are `Fail`s with a
// `reason.*` key.
import { lstat, mkdir, realpath, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import type { Programs } from '../../contract/ports.ts';
import type { Ci, CiState, Failure, Look, PrState } from '../../core/follow.ts';
import { byteLength, charCount, takeChars, trim, words } from '../../lib/text.ts';
import { Fail } from '../../shared/failure.ts';
import type { PrBlocked, PrCheck, PrComment, PrView } from '../../shared/projects.ts';
import { findCli, type Cli } from '../../store/cli.ts';
import { WINDOWS, ancestors, isAbsolute, join, parent, samePath } from '../../store/permissions/path.ts';
import { validOid } from './git.ts';

export interface Reply {
  /** 125: more output than can be read whole. 126: refused before it started. */
  readonly code: number;
  readonly stdout: string;
  /** What the tool said on failure, kept only to show it. */
  readonly stderr: string;
}
/** Runs the person's gh. Throws `reason.remote.ghMissing`, or `reason.remote.unreachable` when it gave no answer. */
export type Gh = (args: readonly string[]) => Promise<Reply>;

const ghMissing = (): Fail => new Fail('reason.remote.ghMissing');
/** A repository or a number that could name something other than one pull request. */
const badTarget = (): Fail => new Fail('reason.remote.target');
const unreachable = (): Fail => new Fail('reason.remote.unreachable');
/** An answer that is not what gh prints. */
const garbled = (): Fail => new Fail('reason.git.command');

const slugOk = (repo: string): boolean => /^(?!\.{1,2}\/)[\w.-]{1,100}\/(?!\.{1,2}$)[\w.-]{1,100}$/.test(repo);
const targetOk = (repo: string, number: number): boolean => slugOk(repo) && Number.isSafeInteger(number) && number > 0;

type Value = Readonly<Record<string, unknown>>;
const isValue = (value: unknown): value is Value => typeof value === 'object' && value !== null && !Array.isArray(value);
const textAt = (value: Value, key: string): string | undefined => (typeof value[key] === 'string' ? value[key] : undefined);
const countAt = (value: Value, key: string): number | undefined => (Number.isSafeInteger(value[key]) && (value[key] as number) >= 0 ? (value[key] as number) : undefined);
const listAt = (value: Value, key: string): Value[] => (Array.isArray(value[key]) ? value[key].map((item: unknown) => (isValue(item) ? item : {})) : []);

function parsed(reply: Reply): Value {
  // gh ends with 4 when nobody is signed in; a sign-in that went stale says how to renew it.
  if (reply.code === 4 || (reply.code !== 0 && reply.stderr.includes('gh auth login'))) throw new Fail('reason.remote.ghLoggedOut');
  if (reply.code !== 0) throw unreachable();
  try {
    const value: unknown = JSON.parse(reply.stdout);
    return isValue(value) ? value : {};
  } catch {
    throw garbled();
  }
}

interface Pr {
  readonly number: number;
  readonly state: PrState;
  /** The commit the pull request's branch points at. */
  readonly head: string;
}
const STATES: ReadonlyMap<string, PrState> = new Map([['OPEN', 'open'], ['MERGED', 'merged'], ['CLOSED', 'closed']]);
function prOf(value: Value): Pr {
  const state = STATES.get(textAt(value, 'state') ?? '');
  const [number, head] = [countAt(value, 'number'), textAt(value, 'headRefOid')];
  if (state === undefined || number === undefined || head === undefined || !validOid(head)) throw garbled();
  return { number, state, head };
}

// ---- Checks ----

type Seen = Exclude<CiState, 'none'>;
const PASSED = ['SUCCESS', 'NEUTRAL', 'SKIPPED'];
function stateOf(check: Value): Seen {
  const kind = textAt(check, '__typename');
  if (kind === 'CheckRun') {
    if (textAt(check, 'status') !== 'COMPLETED') return 'pending';
    return PASSED.includes(textAt(check, 'conclusion') ?? '') ? 'passing' : 'failing';
  }
  if (kind !== 'StatusContext') return 'pending';
  const state = textAt(check, 'state') ?? '';
  return state === 'SUCCESS' ? 'passing' : ['PENDING', 'EXPECTED'].includes(state) ? 'pending' : 'failing';
}
const nameOf = (check: Value): string => textAt(check, 'name') ?? textAt(check, 'context') ?? 'check';

export function summarize(checks: readonly Value[], head: string): Ci {
  const states = checks.map(stateOf);
  const failed = checks.filter((_, i) => states[i] === 'failing').map(nameOf);
  const state = failed.length ? 'failing' : states.includes('pending') ? 'pending' : states.length ? 'passing' : 'none';
  return { state, head, failed, total: checks.length };
}

const capped = (text: string, cap: number): string => (charCount(text) > cap ? `${takeChars(text, cap)}…` : text);
/** One short printable line: what a check said about itself, never a block of its log. */
export function oneLine(text: string | undefined, cap: number): string | undefined {
  const line = words(text ?? '').join(' ').replace(/\p{Cc}/gu, '');
  return line === '' ? undefined : capped(line, cap);
}
/** Text a person reads as written: line breaks kept, other control marks gone. */
const asText = (text: string | undefined, cap: number): string => capped(trim((text ?? '').replace(/[^\P{Cc}\n\t]/gu, '')), cap);

function failureOf(check: Value): Failure | null {
  if (stateOf(check) !== 'failing') return null;
  const link = textAt(check, 'detailsUrl') ?? textAt(check, 'targetUrl');
  const linked = link !== undefined && link.startsWith('https://') && byteLength(link) <= 300 && !/[\s\p{White_Space}\p{Cc}]/u.test(link);
  const said = oneLine(textAt(check, 'description') ?? textAt(check, 'title'), 160);
  return { name: oneLine(nameOf(check), 80) ?? 'check', ...(linked && { link }), ...(said !== undefined && { said }) };
}

// ---- Following ----

/** What following reads at each poll: small, so a poll stays cheap. */
export const LOOK_FIELDS = 'number,url,isDraft,state,headRefName,headRefOid,baseRefName,isCrossRepository,statusCheckRollup,mergeable';
/** What the tab shows, read only while the person has it open or merges. */
export const VIEW_FIELDS = 'number,isDraft,state,headRefName,headRefOid,baseRefName,statusCheckRollup,mergeable,mergeStateStatus,title,body,commits,changedFiles,additions,deletions,comments,reviews';

async function fetchPr(gh: Gh, repo: string, number: number, fields: string): Promise<{ value: Value; pr: Pr; checks: Value[] }> {
  if (!targetOk(repo, number)) throw badTarget();
  const value = parsed(await gh(['pr', 'view', String(number), '--repo', repo, '--json', fields]));
  const pr = prOf(value);
  if (pr.number !== number) throw garbled();
  return { value, pr, checks: listAt(value, 'statusCheckRollup') };
}

const FAILURES_TOLD = 8;
/** One pull request and its checks: what following it needs. */
export async function look(gh: Gh, repo: string, number: number): Promise<Look> {
  const { value, pr, checks } = await fetchPr(gh, repo, number, LOOK_FIELDS);
  const failures = checks.map(failureOf).filter((failure) => failure !== null).slice(0, FAILURES_TOLD);
  return { state: pr.state, head: pr.head, ci: summarize(checks, pr.head), conflict: value.mergeable === 'CONFLICTING', failures };
}

// ---- The tab. Every text in it is GitHub's, so untrusted: plain text, capped, never HTML. ----

const BODY_CAP = 8000;
const COMMENT_CAP = 2000;
const CHECKS_SHOWN = 50;
const COMMENTS_SHOWN = 20;

function millis(value: Value, key: string): number | undefined {
  const text = textAt(value, key) ?? '';
  const at = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/i.test(text) ? Date.parse(text) : Number.NaN;
  return Number.isNaN(at) ? undefined : at;
}
function checkOf(check: Value): PrCheck {
  const state = stateOf(check);
  const { said, link } = failureOf(check) ?? {};
  const [start, end] = [millis(check, 'startedAt'), millis(check, 'completedAt')];
  const ended = start !== undefined && end !== undefined && end >= start && state !== 'pending';
  return {
    name: oneLine(nameOf(check), 80) ?? 'check', state,
    ...(ended && { seconds: Math.trunc((end - start) / 1000) }), ...(said !== undefined && { said }), ...(link !== undefined && { link }),
  };
}
function commentOf(value: Value, review: boolean): PrComment | null {
  const body = asText(textAt(value, 'body'), COMMENT_CAP);
  if (body === '') return null;
  const at = millis(value, review ? 'submittedAt' : 'createdAt');
  const author = isValue(value.author) ? oneLine(textAt(value.author, 'login'), 60) : undefined;
  return { author: author ?? '?', ...(at !== undefined && { at }), body, review };
}

/** Why the person may not merge now, in the order they would fix it: every check must have passed, and GitHub must say it
 * merges cleanly. A commit never tested is never merged. */
function gate(value: Value, pr: Pr, checks: readonly PrCheck[]): PrBlocked | undefined {
  const failing = checks.filter((check) => check.state === 'failing').map((check) => check.name);
  const [mergeable, status] = [value.mergeable, value.mergeStateStatus];
  if (pr.state !== 'open') return { why: 'ended' };
  if (value.isDraft === true || status === 'DRAFT') return { why: 'draft' };
  if (failing.length) return { why: 'failing', checks: failing };
  if (checks.some((check) => check.state === 'pending')) return { why: 'pending' };
  if (checks.length === 0) return { why: 'noChecks' };
  if (mergeable === 'CONFLICTING' || status === 'DIRTY') return { why: 'conflict' };
  if (mergeable !== 'MERGEABLE') return { why: 'unknown' };
  if (status === 'CLEAN' || status === 'HAS_HOOKS') return undefined;
  return { why: status === 'BEHIND' ? 'behind' : status === 'BLOCKED' ? 'held' : 'unknown' };
}

function viewOf(value: Value, pr: Pr, rollup: readonly Value[]): PrView {
  const checks = rollup.map(checkOf);
  const comments = [...listAt(value, 'comments').map((c) => commentOf(c, false)), ...listAt(value, 'reviews').map((r) => commentOf(r, true))]
    .filter((comment) => comment !== null)
    .sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
  const blocked = gate(value, pr, checks);
  return {
    number: pr.number,
    title: oneLine(textAt(value, 'title'), 300) ?? '',
    state: pr.state,
    draft: value.isDraft === true,
    head: oneLine(textAt(value, 'headRefName'), 255) ?? '',
    headOid: pr.head,
    base: oneLine(textAt(value, 'baseRefName'), 255) ?? '',
    commits: listAt(value, 'commits').length,
    files: countAt(value, 'changedFiles') ?? 0,
    additions: countAt(value, 'additions') ?? 0,
    deletions: countAt(value, 'deletions') ?? 0,
    checks: checks.slice(0, CHECKS_SHOWN),
    failing: checks.filter((check) => check.state === 'failing').length,
    comments: comments.slice(-COMMENTS_SHOWN),
    body: asText(textAt(value, 'body'), BODY_CAP),
    ...(blocked && { blocked }),
  };
}

type Method = NonNullable<PrView['method']>;
/** A merge commit first, then a squash, then a rebase. */
const WAYS: readonly (readonly [string, Method])[] = [['mergeCommitAllowed', 'merge'], ['squashMergeAllowed', 'squash'], ['rebaseMergeAllowed', 'rebase']];

/** One pull request as its tab shows it. When nothing else holds the merge back, it also asks which ways the repository
 * allows merging, so the tab names the one a merge will use. */
export async function read(gh: Gh, repo: string, number: number): Promise<PrView> {
  const { value, pr, checks } = await fetchPr(gh, repo, number, VIEW_FIELDS);
  const view = viewOf(value, pr, checks);
  if (view.blocked) return view;
  try {
    const allowed = parsed(await gh(['repo', 'view', repo, '--json', WAYS.map(([field]) => field).join(',')]));
    const method = WAYS.find(([field]) => allowed[field] === true)?.[1];
    return method ? { ...view, method } : { ...view, blocked: { why: 'noMethod' } };
  } catch (e) {
    // An older gh, a login that cannot read the settings or a network blip keeps the view: only the merge waits.
    if (e instanceof Fail) return { ...view, blocked: { why: 'methodUnread' } };
    throw e;
  }
}

/** Merges one pull request through the person's own gh the way `method` says: only the commit they saw checked (`head`),
 * never deleting its branch, never as an admin past the repository's rules. Only the person's own click reaches it. Throws
 * a key and, when gh said why, its own words. */
export async function merge(gh: Gh, repo: string, number: number, head: string, method: string): Promise<void> {
  if (!WAYS.some(([, way]) => way === method) || !targetOk(repo, number) || !validOid(head)) throw badTarget();
  const { code, stderr } = await gh(['pr', 'merge', String(number), '--repo', repo, `--${method}`, '--match-head-commit', head]);
  if (code !== 0) throw new Fail('error.pr.mergeFailed', oneLine(stderr, 300) ?? '');
}

// ---- The program ----

const OUTPUT_CAP = 16 << 20;
const SAID_CAP = 8192;
const TIMEOUT = 180_000;
/** Variables that would aim the git that gh may start at another repository, other history or other settings than the folder
 * it runs in has. */
const REPO_VARIABLES = [
  'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_NAMESPACE', 'GIT_PREFIX',
  'GIT_GRAFT_FILE', 'GIT_SHALLOW_FILE', 'GIT_CONFIG', 'GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_COUNT',
];
/** The person's own environment, so their credential helper and gh login work, except for what would point git elsewhere or
 * ask a question. */
export function ghEnvironment(cwd: string, names: readonly string[]): Record<string, string | null> {
  const aims = (name: string): boolean => REPO_VARIABLES.includes(name.toUpperCase()) || /^GIT_CONFIG_(KEY|VALUE)_/i.test(name);
  const above = parent(cwd);
  return {
    ...Object.fromEntries([...REPO_VARIABLES, ...names.filter(aims)].map((name) => [name, null])),
    // The environment's own list of transports beats every `protocol.*.allow`, so it names the ones gh may use.
    GIT_ALLOW_PROTOCOL: 'https:ssh',
    // git, which gh may start, looks at the working folder itself and never above it.
    ...(above !== null && { GIT_CEILING_DIRECTORIES: above }),
    // A partial clone's promisor remote is the repository's choice: git may not fetch from it on its own.
    GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', SSH_ASKPASS_REQUIRE: 'never', GH_PROMPT_DISABLED: '1',
    GH_NO_UPDATE_NOTIFIER: '1', GH_SPINNER_DISABLED: '1', NO_COLOR: '1',
  };
}

const at = (path: string): Promise<'file' | 'folder' | 'other' | null> =>
  stat(path).then((found) => (found.isFile() ? 'file' : found.isDirectory() ? 'folder' : 'other'), () => null);
/** Windows spells a real path with a `\\?\` prefix, which git and the ceiling comparison do not take. */
const plainReal = async (path: string): Promise<string> => (await realpath(path)).replace(/^\\\\\?\\(?!UNC\\)/, '');

/**
 * The real path of the folder gh runs in, if it can be one: absolute, not the shared temp folder (which anything can turn
 * into a repository), made if missing, not a link, not laid out as a bare repository, and with no `.git` of any kind in it
 * or above it: so git finds no repository and no settings there.
 */
export async function privatePath(dir: string): Promise<string | null> {
  if (!isAbsolute(dir)) return null;
  try {
    await mkdir(dir, { recursive: true });
    if ((await lstat(dir)).isSymbolicLink()) return null;
    const real = await plainReal(dir);
    if (samePath(real, await plainReal(tmpdir()).catch(tmpdir))) return null;
    const layout = await Promise.all(['HEAD', 'objects', 'refs'].map((name) => at(join(real, name))));
    if (layout.join() === 'file,folder,folder') return null;
    const planted = await Promise.all(ancestors(real).map((folder) => lstat(join(folder, '.git')).then(() => true, () => false)));
    return planted.includes(true) ? null : real;
  } catch {
    return null;
  }
}

/** gh itself, never a script or a name to look up again. */
const located = (find: (name: string) => Cli | null): string | null => {
  const cli = find('gh');
  return cli && cli.prefix.length === 0 && isAbsolute(cli.command) && (!WINDOWS || /\.exe$/i.test(cli.command)) ? cli.command : null;
};
export interface GhParts {
  readonly programs: Programs;
  /** Faber's own folder for these calls. */
  readonly neutral: string;
  readonly find?: (name: string) => Cli | null;
}
/** Looked up at each call: a gh installed while Faber is open is found. */
export const ghOver = ({ programs, neutral, find = findCli }: GhParts): Gh => async (args) => {
  const file = located(find);
  if (file === null) throw ghMissing();
  const cwd = await privatePath(neutral);
  if (cwd === null) return { code: 126, stdout: '', stderr: '' };
  try {
    const { code, stdout, stderr, cut } = await programs.run({ file, args, cwd, env: ghEnvironment(cwd, Object.keys(process.env)), withinMs: TIMEOUT, limit: OUTPUT_CAP });
    // Output beyond the cap cannot be trusted: a failure, never a partial success.
    return { code: cut ? 125 : code, stdout: Buffer.from(stdout).toString(), stderr: Buffer.from(stderr.subarray(0, SAID_CAP)).toString() };
  } catch (e) {
    throw (e as { code?: unknown }).code === 'NotFound' ? ghMissing() : unreachable();
  }
};
