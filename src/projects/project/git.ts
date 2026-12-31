// How Faber asks git: a fixed list of arguments that switches the repository's own programs off, and who runs it.
// Nothing here starts a process: src/host/git.ts does.
import { lines, withoutLast, withoutLineEnd } from '../../lib/text.ts';
import { Fail } from '../../shared/failure.ts';
import { byteOrder } from '../../shared/codec/codec.ts';
import { WINDOWS, relative } from '../../store/permissions/path.ts';

/** `command`: git answered with an error or took too long to read. `process`: it could not be started. `timeout`: it was
 * stopped at its deadline (only a call of the person's waits that long: a save and its hooks). */
export class GitError extends Fail {
  readonly why: 'command' | 'process' | 'timeout';
  constructor(why: 'command' | 'process' | 'timeout') {
    super(why === 'process' ? 'reason.git.unknown' : 'reason.git.command');
    this.why = why;
  }
}

/** A commit's full name, and not the all-zero one git gives for none. */
export const validOid = (oid: string): boolean => /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(oid) && /[^0]/.test(oid);

/** What `git merge-base HEAD` is asked with, best first, to tell the work of a folder from what it started on. `base` (the
 * person's branch a copy came from) goes first beside its place on the remote, as one: a copy brought forward past a local
 * branch nobody updated then does not count the commits of others as its own. */
export const forkPoints = (base?: string): readonly (readonly string[])[] => [
  ...(base?.startsWith('refs/heads/') ? [[base, base.replace('refs/heads/', 'refs/remotes/origin/')]] : []),
  ...(base === undefined ? [] : [[base]]),
  ['refs/remotes/origin/HEAD'], ['@{upstream}'], ['refs/heads/main'], ['refs/heads/master'],
];

/** The path without Windows' `\\?\` form, which git does not take. */
export const nativePath = (path: string): string =>
  path.startsWith('\\\\?\\UNC\\') ? `\\\\${path.slice(8)}` : path.startsWith('\\\\?\\') ? path.slice(4) : path;

const windowsKey = (path: string): string => withoutLast(nativePath(path).replaceAll('/', '\\'), '\\').toLowerCase();
/** Whether two spellings name one folder. Windows ignores the `\\?\` form, case and which slash separates the parts. */
export const sameFolder = (a: string, b: string): boolean => (WINDOWS ? windowsKey(a) === windowsKey(b) : relative(a, b) === '');
/** Whether `path` is `folder` or inside it, by the same identity as `sameFolder`. */
export const pathWithin = (path: string, folder: string): boolean => {
  if (!WINDOWS) return relative(path, folder) !== null;
  const [inside, outer] = [windowsKey(path), windowsKey(folder)];
  return inside === outer || inside.startsWith(`${outer}\\`);
};

export interface Invocation {
  readonly stdin?: string;
  readonly cwd: string;
  readonly args: readonly string[];
  /** When it must have ended, on `performance.now()`'s clock. */
  readonly deadline?: number;
}

export const NULL_DEVICE: string = WINDOWS ? 'NUL' : '/dev/null';
/** What only a call of Faber's own switches off: the person's commit keeps the repository's hooks, their signing choice and what
 * their attributes for every repository say, such as which files a program of theirs encrypts first. */
const FABERS_ONLY = [`core.hooksPath=${NULL_DEVICE}`, 'commit.gpgSign=false', `core.attributesFile=${NULL_DEVICE}`];
/** What a commit and a merge leave on: their hooks inherit these settings, and one may fetch as it does in the person's terminal. */
const WITH_HOOKS: readonly (string | undefined)[] = ['commit', 'merge'];
const NETWORK = ['credential.helper=', 'protocol.allow=never', 'protocol.file.allow=never'];
const FIXED: readonly string[] = [
  `core.hooksPath=${NULL_DEVICE}`,
  'core.fsmonitor=false',
  'core.longpaths=true',
  'credential.helper=',
  'protocol.allow=never',
  'protocol.file.allow=never',
  'core.pager=',
  'gc.auto=0',
  'maintenance.auto=false',
  'commit.gpgSign=false',
  'tag.gpgSign=false',
  'submodule.recurse=false',
  'core.sparseCheckout=false',
  `core.attributesFile=${NULL_DEVICE}`,
  'diff.external=',
  // Else a log starts the program the settings name for signatures.
  'log.showSignature=false',
];
const options = (list: readonly string[]): string[] => list.flatMap((config) => ['-c', config]);
export const FIXED_ARGS: readonly string[] = options(FIXED);
export const PERSON_ARGS: readonly string[] = options(FIXED.filter((config) => !FABERS_ONLY.includes(config)));
const COMMIT_ARGS = options(FIXED.filter((config) => !FABERS_ONLY.includes(config) && !NETWORK.includes(config)));

export const invocation = (cwd: string, args: readonly string[], deadline?: number): Invocation => ({
  cwd,
  args: [...FIXED_ARGS, ...args],
  ...(deadline === undefined ? {} : { deadline }),
});
/** A command the person asked for on the screen (saving a commit, bringing the work into their folder): the repository's own hooks and the person's own git
 * settings stay on, as they do when the person runs git; everything else stays fixed. Name files with `exactly`: a hook must
 * not inherit the switch that makes git read paths letter by letter, or its own patterns would match nothing. */
export const personInvocation = (cwd: string, args: readonly string[], deadline?: number): Invocation => ({
  ...invocation(cwd, [], deadline),
  args: [...(WITH_HOOKS.includes(args[0]) ? COMMIT_ARGS : PERSON_ARGS), ...args],
});

/** One path, letter by letter, from the top of the work tree. */
export const exactly = (path: string): string => `:(top,literal)${path}`;

export interface Output {
  readonly success: boolean;
  readonly stdout: Buffer;
}
/** Runs a call. Each throws `GitError`; an answer git calls a failure is `success: false`. */
export interface Executor {
  /** Without a deadline it takes as long as it needs: making a copy of a large project does. */
  execute(call: Invocation): Promise<Output>;
  /** Drops the first `skip` bytes and keeps at most `limit + 1`; the extra byte tells the reader that not all fitted. */
  executeWindow(call: Invocation, skip: number, limit: number): Promise<Output>;
  /** A call built with `personInvocation`: the end of its output and of its errors together, under the call's deadline. */
  executePerson(call: Invocation): Promise<Output>;
  /** Git's own housekeeping, with its memory and its time limited. */
  maintain(root: string): Promise<void>;
}

export const past = (deadline: number | undefined): boolean => deadline !== undefined && performance.now() >= deadline;

/** What Rust's trait gave every runner: the other calls over a single `execute`. */
export const executorOver = (execute: (call: Invocation) => Promise<Output>, maintenance: (root: string) => Invocation): Executor => ({
  execute,
  async executeWindow(call, skip, limit) {
    if (past(call.deadline)) throw new GitError('command');
    const { success, stdout } = await execute(call);
    return { success, stdout: stdout.subarray(Math.min(skip, stdout.length), skip + limit + 1) };
  },
  executePerson: execute,
  async maintain(root) {
    if (!(await execute(maintenance(root))).success) throw new GitError('command');
  },
});

/** diff --no-index uses exit 1 for a successful comparison that found differences. */
export const successful = (args: readonly string[], code: number | null): boolean => code === 0 || (code === 1 && args.includes('--no-index'));

/** The `--git-dir=` and `--work-tree=` options a call gives before its subcommand, after the `-c` pairs. */
export function repositoryOptions(args: readonly string[]): string[] {
  let at = 0;
  while (args[at] === '-c') at += 2;
  const found: string[] = [];
  for (; /^--(?:git-dir|work-tree)=/.test(args[at] ?? ''); at++) found.push(args[at] ?? '');
  return found;
}

/** Asks for the names (never the values) of every setting that would start a program of the repository's. */
export const CONFIG_QUERY: readonly string[] = [
  ...FIXED_ARGS, 'config', '--includes', '--name-only', '--get-regexp', '^(filter\\..*\\.(clean|smudge|process|required)|hook\\..*)$',
];
/** The switches that turn those off. Anything it does not fully understand is refused, never ignored. A name may have any
 * character but the one that ends it in `-c name=value`. */
export function configOverrides(keys: string): string[] {
  const found = new Set<string>();
  for (const key of lines(keys)) {
    if (/[=\p{Cc}]/u.test(key)) throw new GitError('command');
    // `hook.jobs` and the like: how many run at once, no program.
    if (/^hook\.[^.]+$/.test(key)) continue;
    if (key.startsWith('filter.')) found.add(`${key}=${key.endsWith('.required') ? 'false' : ''}`);
    else {
      const hook = /^hook\.(.+)\.[^.]*$/.exec(key)?.[1];
      if (hook === undefined) throw new GitError('command');
      found.add(`hook.${hook}.enabled=false`);
    }
  }
  return options([...found].sort(byteOrder));
}

/** The answer as text, without the line end git closes it with; null for any failure. Files whose names are not UTF-8 come
 * with the replacement character, as in Rust. */
export async function ask(git: Executor, cwd: string, args: readonly string[]): Promise<string | null> {
  try {
    const { success, stdout } = await git.execute(invocation(cwd, args));
    return success ? withoutLineEnd(stdout.toString()) : null;
  } catch (e) {
    if (e instanceof GitError) return null;
    throw e;
  }
}
