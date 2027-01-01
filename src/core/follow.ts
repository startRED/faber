// A project conversation follows its pull request (R200). When the agent opens, readies or queues a pull request, the
// conversation follows it: Faber reads its checks with the person's own gh now and then, and when they fail or the pull
// request conflicts with its base, it continues the conversation by itself with one short message, so the agent fixes it.
// Merged or closed ends the following with a quiet line. Green does not end it while the pull request is open: a queue run
// (`land.mjs`) posts its own status on the same commit later and may still turn it red. Nothing is spent on green.
//
// This file is the part with no process and no clock of its own: what a command's output names, what a reading means, and
// when to look again. `engine/pr_watch.ts` runs it. Times are in milliseconds.
import type { Follow, FollowState, Message } from '../shared/model.ts';
import { program, segments, successfulSegments } from './nudge.ts';
import { asciiLower, charCount as count, lines, trim, trimStart } from '../lib/text.ts';

export type Followed = Readonly<Message> & { readonly follow: Follow };
export const isOpen = (state: FollowState): boolean => state === 'pending' || state === 'failing' || state === 'conflict';
/** Whether a timer still reads it: an open one, and a green one until it is merged or closed, since a queue run may still turn
 * it red. */
export const watched = (state: FollowState): boolean => isOpen(state) || state === 'passing';
/** The reply holding the conversation's latest follow, open or not. */
export const followedIn = (c: { readonly messages: readonly Readonly<Message>[] } | undefined): Followed | undefined =>
  c?.messages.findLast((m): m is Followed => m.follow !== undefined);

/** The first look after a pull request is bound or changes: CI takes minutes, so sooner would only find it pending. */
export const FIRST = 90_000;
/** Looks grow apart by half each time nothing changed, up to this. */
export const LONGEST = 600_000;
/** Nothing changed for this long (a red pull request nobody pushes to): following stops. */
export const QUIET_MS = 6 * 3600 * 1000;
/** A pull request that still has no check at all after this long has none to follow. */
export const NO_CHECKS_MS = 15 * 60 * 1000;
/** gh failed this many times in a row: following stops and says so. */
export const MAX_FAILS = 5;

/**
 * How a command line touches a pull request: `opens` (`gh pr create`, `ready` or `reopen`: its output is the address),
 * `queues` (Faber's own `node scripts/landing/land.mjs <number>`) or `pushes` (`git push`: a followed one gets new checks).
 */
export type Kind = 'opens' | 'queues' | 'pushes';
/** The strongest first: a line that pushes and then opens one opens it. */
const STRENGTH: readonly Kind[] = ['opens', 'queues', 'pushes'];

/** `inspects` is a `git commit` whose options seem only to show what would be committed; its output decides. */
type Action = Kind | 'commit' | 'inspects';

/**
 * What a command line runs, read by the program position of each of its commands as the model nudge reads checks, so a
 * search for the words (`rg 'gh pr create'`) or an argument holding them runs none of them. A shell launcher's own line
 * (`powershell -Command "…"`, as Codex runs commands on Windows) is read again.
 */
export function kind(command: string): Kind | null {
  const all = commands(command, 0, false);
  return STRENGTH.find((k) => all.includes(k)) ?? null;
}

/**
 * Whether a command line can be one that commits at all, before anything reads it word by word: of the thousands a long
 * conversation holds, few can. Reading only takes quotes and escapes out of a word, so without them the name is there.
 */
export const mayCommit = (command: string): boolean => command.replace(/["'\\]+/g, '').includes('commit');

/**
 * Whether a successful command confirms `git commit`, using the same quote-aware parser as pull request following. A
 * successful alternative or pipeline cannot confirm an individual commit, so ambiguous shell chains do not count.
 */
export function commits(command: string): boolean {
  return mayCommit(command) && commands(command, 0, true).includes('commit');
}

/**
 * Whether a successful command made a commit: the parser of `commits` finds `git commit`, and Git's output shows the commit
 * line (`[main 1a2b3c4] fix`) or, when its options are a plain commit, nothing (`--quiet`). A command that only shows what
 * would be committed prints a status instead, however its options were spelled.
 */
export function committed(command: string, output: string): boolean {
  // shortcut: the command and its kept output are the only evidence, so a few odd lines still miscount: an output cut at
  // the 4000 characters a tool keeps lets the options decide alone (an abbreviated `--dry` then counts), a later command
  // printing a summary-shaped line counts, and a quiet commit followed by other output does not. Compare HEAD before and
  // after the reply if a person ever sees one of these.
  if (!mayCommit(command)) return false;
  const actions = commands(command, 0, true);
  const commit = actions.includes('commit');
  if (count(output) >= 4000) return commit;
  const printed = (): boolean => lines(output).some((line) => commitLine(trimStart(line)));
  return (commit && (trim(output) === '' || printed())) || (actions.includes('inspects') && printed());
}

/** `[<branch or detached HEAD> (root-commit)? <abbreviated id>] <subject>`. */
function commitLine(line: string): boolean {
  const close = line.indexOf(']');
  if (!line.startsWith('[') || close < 0) return false;
  const inside = line.slice(1, close);
  const space = inside.lastIndexOf(' ');
  return space >= 0 && /^[0-9a-fA-F]{7,64}$/.test(inside.slice(space + 1));
}

function commands(line: string, depth: number, requireSuccess: boolean): Action[] {
  const found = requireSuccess ? successfulSegments(line) : segments(line);
  return (found ?? []).flatMap((w) => runs(w, depth, requireSuccess));
}

const ASSIGNMENT = /^[\p{Alphabetic}\p{N}_]+=/u;
const SHELLS = ['bash', 'sh', 'zsh', 'pwsh', 'powershell', 'cmd'];
const FLAGS = ['-c', '-lc', '-ic', '-command', '/c'];

function runs(all: readonly string[], depth: number, requireSuccess: boolean): Action[] {
  let skip = 0;
  while (skip < all.length && ASSIGNMENT.test(all[skip] as string)) skip++;
  const [first, ...rest] = all.slice(skip);
  if (first === undefined) return [];
  // The first word that is not an option, past the options that take a value (`git -C <folder> push`).
  const verb = (takes: readonly string[]): string | undefined => {
    for (let i = 0; i < rest.length; i++) {
      const w = rest[i] as string;
      if (takes.includes(w)) i++;
      else if (!w.startsWith('-')) return w;
    }
    return undefined;
  };
  const name = program(first);
  if (name === 'gh') {
    const pr = rest.indexOf('pr');
    const action = pr < 0 ? undefined : rest[pr + 1];
    return verb(['-R', '--repo']) === 'pr' && (action === 'create' || action === 'ready' || action === 'reopen') ? ['opens'] : [];
  }
  if (name === 'node') return verb([])?.split(/[/\\]/).at(-1) === 'land.mjs' ? ['queues'] : [];
  if (name === 'git') {
    const sub = verb(['-C', '-c']);
    if (sub === 'push') return ['pushes'];
    if (sub !== 'commit') return [];
    return inspects(rest.slice(rest.indexOf('commit') + 1)) ? ['inspects'] : ['commit'];
  }
  if (SHELLS.includes(name) && depth < 2) {
    const flag = rest.findIndex((w) => FLAGS.includes(asciiLower(w)));
    if (flag < 0) return [];
    // The others run the one word after their flag. `cmd /c` runs the words after it: one quoted word is a line to read
    // again, several are read as they were split, so a quoted argument never turns back into commands.
    const after = rest.slice(flag + 1);
    if (after.length !== 1 && name === 'cmd') return runs(after, depth + 1, requireSuccess);
    return after[0] === undefined ? [] : commands(after[0], depth + 1, requireSuccess);
  }
  return [];
}

const TAKES = [
  '-m', '--message', '-F', '--file', '-C', '--reuse-message', '-c', '--reedit-message', '-t', '--template', '--author', '--date',
  '--cleanup', '--fixup', '--squash', '--trailer', '--pathspec-from-file',
];

/**
 * Whether `git commit`'s arguments only show what would be committed (`--dry-run`, and `--short`, `--porcelain` and
 * `--long`, `-z` and `--null`, which imply it) or ask for help. An option's value (`-m --short`, `-am -z`) is never read as
 * an option.
 */
function inspects(args: readonly string[]): boolean {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string;
    if (arg === '--') return false;
    if (['--dry-run', '--short', '--porcelain', '--long', '--null', '--help'].includes(arg)) return true;
    if (TAKES.includes(arg)) {
      i++;
    } else if (arg.length > 1 && arg.startsWith('-') && !arg.startsWith('--')) {
      // A cluster of short options (`-az`): one that takes a value ends it, with the value after it or in the next word.
      for (let at = 1; at < arg.length; at++) {
        const c = arg[at] as string;
        if (c === 'z' || c === 'h') return true;
        if ('mFCct'.includes(c)) {
          if (at + 1 === arg.length) i++;
          break;
        }
      }
    }
  }
  return false;
}

export interface Found {
  /** `owner/name`. */
  repo: string;
  number: number;
  url: string;
}

const nameOk = (name: string): boolean => name !== '.' && name !== '..' && /^[A-Za-z0-9_.-]{1,100}$/.test(name);

/** A pull request's number, or null. Rust reads a u64; one a JavaScript number cannot hold exactly is refused. */
function numberOf(text: string): number | null {
  const n = /^\+?[0-9]+$/.test(text) ? Number(text) : Number.NaN;
  return Number.isSafeInteger(n) ? n : null;
}

/** Every `https://github.com/<owner>/<name>/pull/<number>` in a text, in order. */
export function urls(text: string): Found[] {
  const HOST = 'https://github.com/';
  const found: Found[] = [];
  for (let at = text.indexOf(HOST); at >= 0; at = text.indexOf(HOST, at + HOST.length)) {
    const path = /[A-Za-z0-9/_.-]*/y;
    path.lastIndex = at + HOST.length;
    const [owner = '', name = '', pull, digits = ''] = (path.exec(text)?.[0] ?? '').split('/');
    const number = numberOf(digits);
    if (pull === 'pull' && nameOk(owner) && nameOk(name) && number !== null && number > 0) {
      found.push({ repo: `${owner}/${name}`, number, url: `${HOST}${owner}/${name}/pull/${number}` });
    }
  }
  return found;
}

/** Every `owner/name#number` in a text, the way `gh pr ready` and `gh pr reopen` name the pull request they changed. */
export function refs(text: string): Found[] {
  return text.split(/[\p{White_Space}()[\],:;'"]/u).flatMap((word) => {
    const hash = word.indexOf('#');
    if (hash < 0) return [];
    const repo = word.slice(0, hash);
    const slash = repo.indexOf('/');
    if (slash < 0) return [];
    const owner = repo.slice(0, slash);
    const name = repo.slice(slash + 1);
    const number = numberOf(word.slice(hash + 1).replace(/(?<!\.)\.+$/, ''));
    if (number === null || number <= 0 || !nameOk(owner) || !nameOk(name)) return [];
    return [{ repo, number, url: `https://github.com/${owner}/${name}/pull/${number}` }];
  });
}

/** The number in `land.mjs`'s `#<number> is queued as …`. */
export function queued(output: string): number | null {
  for (const line of lines(output).reverse()) {
    const bare = trim(line);
    const at = bare.indexOf(' is queued as ');
    const number = bare.startsWith('#') && at >= 0 ? numberOf(bare.slice(1, at)) : null;
    if (number !== null) return number;
  }
  return null;
}

/**
 * What a command and its output say about a pull request: the one it opened, or the number it queued. `known` finds the
 * address of a number the conversation showed before, since `land.mjs` prints only the number.
 */
export function found(command: string, output: string, known: (number: number) => Found | null): [Kind, Found | null] | null {
  const what = kind(command);
  if (what === null) return null;
  if (what === 'pushes') return [what, null];
  // gh names the pull request before its title, which may name others.
  if (what === 'opens') return [what, urls(output).at(-1) ?? refs(output)[0] ?? null];
  const number = queued(output);
  return [what, number === null ? null : (urls(output).findLast((f) => f.number === number) ?? known(number))];
}

/** A new pull request to follow. */
export function start(found: Found, nowMs: number): Follow {
  return { repo: found.repo, number: found.number, url: found.url, state: 'pending', since: nowMs };
}

// What GitHub says of a pull request (`projects/project/remote.ts` reads it).

export type PrState = 'open' | 'merged' | 'closed';
/** `none`: the PR has no checks. */
export type CiState = 'none' | 'pending' | 'passing' | 'failing';

export interface Ci {
  state: CiState;
  /** The commit these results are for. */
  head: string;
  failed: string[];
  total: number;
}

export interface Failure {
  name: string;
  link?: string;
  said?: string;
}

/** A pull request as a project conversation follows it: any repository the person's gh can read, and only read. */
export interface Look {
  state: PrState;
  head: string;
  ci: Ci;
  /** GitHub found a merge conflict with the base branch. */
  conflict: boolean;
  /** Each failed check, with the link and the short words GitHub gave it. */
  failures: Failure[];
}

/** What a reading asks of the engine. */
export type Next =
  /** Look again later. */
  | { kind: 'keep' }
  /** Continue the conversation with this message, unless the same thing was already woken for (`Follow.woke`). */
  | { kind: 'wake'; why: 'wake.conflict' | 'wake.checksFailed'; key: string; text: string }
  /** Following ended; the line says how. */
  | { kind: 'end' };

const unfail = (f: Follow): void => {
  delete f.failed;
  delete f.failing;
};

function read(f: Follow, look: Look, nowMs: number): Next {
  if (look.state !== 'open') {
    f.state = look.state;
    return { kind: 'end' };
  }
  if (look.conflict) {
    f.state = 'conflict';
    const text = `[Faber] Pull request #${f.number} (${f.repo}) now has a merge conflict with its base branch. Bring the branch up to date, settle the conflict, run the checks, push, and queue it again the way it was queued before. Keep your answer short. Reply in the language of the conversation.`;
    return { kind: 'wake', why: 'wake.conflict', key: look.head, text };
  }
  if (look.ci.state === 'failing') {
    f.state = 'failing';
    const names = look.failures.map((x) => x.name);
    unfail(f);
    if (names.length) f.failed = names;
    const failing = Math.max(look.ci.failed.length, names.length);
    if (failing) f.failing = failing;
    const short = Array.from(look.head).slice(0, 9).join('');
    const said = look.failures
      .map((x) => `- ${x.name}${x.said === undefined ? '' : `: ${x.said}`}${x.link === undefined ? '' : ` (${x.link})`}`)
      .join('\n');
    const text = `[Faber] Checks failed on pull request #${f.number} (${f.repo}) at commit ${short}:\n${said}\nRead why (for GitHub Actions, \`gh run view <run id> --log-failed\` shows the failing lines), fix it, run the checks, push, and queue it again the way it was queued before. Keep your answer short. Reply in the language of the conversation.`;
    return { kind: 'wake', why: 'wake.checksFailed', key: look.head, text };
  }
  if (look.ci.state === 'passing') {
    f.state = 'passing';
    unfail(f);
    return { kind: 'keep' };
  }
  if (look.ci.state === 'none' && nowMs - f.since >= NO_CHECKS_MS) {
    f.state = 'stopped';
    f.problem = 'follow.noChecks';
    return { kind: 'end' };
  }
  f.state = 'pending';
  unfail(f);
  return { kind: 'keep' };
}

const seen = (f: Follow): string => JSON.stringify([f.state, f.failed ?? [], f.failing ?? 0, f.head ?? null]);

/** Reads one look into the follow and says what follows, with whether anything a person sees moved. */
export function step(f: Follow, look: Look, nowMs: number): [Next, boolean] {
  const before = seen(f);
  if (f.head !== look.head) {
    f.head = look.head;
    f.since = nowMs;
    delete f.held;
  }
  let next = read(f, look, nowMs);
  // A commit already woken for, or told to the person, whatever failed on it, waits for the agent's push: a new commit is a
  // new chance. A base that moves under the same commit cannot make it spend a second turn.
  if (next.kind === 'wake' && f.woke === next.key) next = { kind: 'keep' };
  if (next.kind === 'keep' && nowMs - f.since >= QUIET_MS) {
    f.state = 'stopped';
    f.problem = 'follow.quiet';
    next = { kind: 'end' };
  }
  return [next, before !== seen(f)];
}

/** When to look next: soon after a change, then further apart. */
export function delay(previous: number, changed: boolean): number {
  return changed ? FIRST : Math.min(previous + previous / 2, LONGEST);
}
