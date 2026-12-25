// The one place that starts git: the program itself, never a shell, in an environment made of a short list of names, with
// every filter and hook the repository's settings declare switched off. No credential is asked for, read or logged.
import { isUtf8 } from 'node:buffer';
import { unlink } from 'node:fs/promises';
import type { Finished, Git } from '../contract/ports.ts';
import { type Clock, systemClock } from '../lib/clock.ts';
import { withoutLineEnd } from '../lib/text.ts';
import { spawn as nativeSpawn, type EnvChanges, type NativeChild, type SpawnOptions } from '../native/index.ts';
import {
  CONFIG_QUERY, FIXED_ARGS, GitError, NULL_DEVICE, PERSON_ARGS, configOverrides, invocation, past, personInvocation, repositoryOptions, successful,
  type Invocation,
} from '../projects/project/git.ts';
import { maintenanceCall } from '../projects/project/maintenance.ts';
import { confirmTree } from '../projects/verify/run.ts';
import { findCli, findCliSoon, resolveCli, type Cli, type Computer } from '../store/cli.ts';
import { WINDOWS, isAbsolute } from '../store/permissions/path.ts';
import { exists, isFile } from '../store/permissions/disk.ts';
import { LATE, within } from './pane/wait.ts';

export type GitService = Git & { readonly looking: Promise<void> | undefined };

const COMMAND_TIME = 10_000;
const MAINTENANCE_TIME = 60_000;
const MAINTENANCE_MEMORY = 256 * 1024 * 1024;
const QUERY_LIMIT = 64 * 1024;
const TAIL = 4096;

const NAMES = ['PATH', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'LANG'];
/** The person's home folder and user name, so git finds their identity and settings, and hooks run as git runs them. */
const PERSON_NAMES = [
  ...NAMES, 'ComSpec', 'HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)',
  'XDG_CONFIG_HOME', 'USERNAME', 'USER', 'COMPUTERNAME',
];
const PERSON_ENV = { GIT_TERMINAL_PROMPT: '0' };
const OWN_ENV = {
  ...PERSON_ENV, GIT_LITERAL_PATHSPECS: '1', GIT_CONFIG_GLOBAL: NULL_DEVICE, GIT_CONFIG_NOSYSTEM: '1', GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1',
};

type Env = Readonly<Record<string, string | undefined>>;
const same = (name: string): string => (WINDOWS ? name.toUpperCase() : name);
/** Everything Faber itself was started with is taken away but the names given. */
export function onlyThese(env: Env, names: readonly string[], set: Readonly<Record<string, string>>): EnvChanges {
  const kept = new Set(names.map(same));
  const removed = Object.keys(env).filter((name) => !kept.has(same(name)));
  return { ...Object.fromEntries(removed.map((name) => [name, null])), ...set };
}

/** Git for Windows' own folders: an installer changes the PATH of later programs only. */
export const installDirs = (windows: boolean, env: (name: string) => string | undefined): string =>
  !windows
    ? ''
    : [['ProgramFiles', 'Git\\cmd'] as const, ['LOCALAPPDATA', 'Programs\\Git\\cmd'] as const]
        .flatMap(([name, sub]) => (env(name) === undefined ? [] : [`${env(name)}\\${sub}`]))
        .join(';');

const thisPc: Computer = { windows: WINDOWS, exists: isFile, read: () => '' };
/** Only git itself: never a script, a shim or a name to look up again. */
export function locate(find: (name: string) => Cli | null = findCli, env: Env = process.env, computer: Computer = thisPc): string | null {
  const cli = find('git') ?? resolveCli('git', installDirs(computer.windows, (name) => env[name]), computer);
  if (!cli || cli.prefix.length > 0 || !isAbsolute(cli.command) || (computer.windows && !/\.exe$/i.test(cli.command))) return null;
  return cli.command;
}

export interface GitParts {
  readonly spawn?: (options: SpawnOptions) => Promise<NativeChild>;
  readonly find?: () => string | null;
  readonly env?: Env;
  /** How long git's housekeeping may take. */
  readonly housekeeping?: number;
  readonly clock?: Clock;
}

/** Keeps what comes after `skip`, up to `limit + 1` bytes, and says when there is more than `limit`. */
function windowOf(stream: NodeJS.ReadableStream, skip: number, limit: number, full: () => void): () => Buffer {
  const pieces: Buffer[] = [];
  let toSkip = skip;
  let kept = 0;
  stream.on('data', (piece: Buffer) => {
    const rest = piece.subarray(Math.min(toSkip, piece.length));
    toSkip -= piece.length - rest.length;
    const taken = rest.subarray(0, limit + 1 - kept);
    if (taken.length === 0) return;
    pieces.push(taken);
    kept += taken.length;
    if (kept > limit) full();
  });
  return () => Buffer.concat(pieces);
}
function tailOf(stream: NodeJS.ReadableStream): () => Buffer {
  let tail = Buffer.alloc(0);
  stream.on('data', (piece: Buffer) => {
    tail = Buffer.concat([tail, piece]).subarray(-TAIL);
  });
  return () => tail;
}

interface Run {
  readonly stdin?: string | undefined;
  readonly options: SpawnOptions;
  /** On `performance.now()`'s clock; none means as long as it takes. */
  readonly deadline: number | undefined;
  /** Reads what the program says. `enough` stops it at once. */
  readonly read: (child: NativeChild, enough: () => void) => void;
  /** It writes in the repository, with programs of its own: it is over only once nothing it started is left. */
  readonly whole?: boolean;
}
type Ending = { readonly how: 'ended'; readonly code: number } | { readonly how: 'enough' } | { readonly how: 'late' };

/** Runs one program to its end, or ends its whole tree. */
async function run({ spawn, clock }: Required<Pick<GitParts, 'spawn' | 'clock'>>, { options, deadline, read, whole, stdin }: Run): Promise<Ending> {
  if (past(deadline)) return { how: 'late' };
  const child = await spawn(options).catch(() => {
    throw new GitError('process');
  });
  let stopped: 'enough' | 'late' | null = null;
  const stop = (why: 'enough' | 'late'): void => {
    if (stopped) return;
    stopped = why;
    child.tree.terminate();
  };
  const timer = deadline === undefined ? undefined : setTimeout(() => stop('late'), Math.min(Math.max(deadline - performance.now(), 0), 2_147_483_647));
  try {
    const over = Promise.all([child.stdout, child.stderr].map((stream) => new Promise<void>((done) => stream.once('close', done))));
    for (const stream of [child.stdout, child.stderr]) stream.on('error', () => {});
    read(child, () => stop('enough'));
    if (stdin === undefined) child.stdin.end();
    else {
      child.stdin.on('error', () => stop('enough'));
      child.stdin.end(stdin);
    }
    const code = await child.exited;
    if (!stopped) await over;
    if (whole) await confirmTree(child.tree, clock);
    else if (stopped) await child.tree.finish();
    return stopped ? { how: stopped } : { how: 'ended', code };
  } catch {
    throw new GitError('process');
  } finally {
    clearTimeout(timer);
    child.close();
  }
}

export function gitService({ spawn = nativeSpawn, find, env = process.env, housekeeping = MAINTENANCE_TIME, clock = systemClock }: GitParts = {}): GitService {
  const pc = { spawn, clock };
  // A git that is not there is remembered too, until `refresh`.
  let known: string | null | undefined;
  let looking: Promise<void> | undefined;
  const refresh = (ms = COMMAND_TIME): void | Promise<void> => {
    if (find) {
      known = find();
      return;
    }
    if (!looking) {
      const dirs = installDirs(WINDOWS, (name) => env[name]);
      looking = findCliSoon('git', undefined, dirs).then((cli) => {
        known = cli && locate(() => cli);
      }).finally(() => (looking = undefined));
    }
    return within(clock, ms, looking).then((answer) => {
      if (answer === LATE && known === undefined) throw new GitError('command');
    });
  };
  const program = (): string => {
    if (!known) throw new GitError('process');
    return known;
  };
  const own = onlyThese(env, NAMES, OWN_ENV);
  const person = onlyThese(env, PERSON_NAMES, PERSON_ENV);

  const window = async (cwd: string, args: readonly string[], skip: number, limit: number, deadline: number | undefined): Promise<{ code: number | null; stdout: Buffer }> => {
    let taken = (): Buffer => Buffer.alloc(0);
    const ending = await run(pc, {
      options: { file: program(), args, cwd, env: own }, deadline,
      read: (child, enough) => {
        child.stderr.resume();
        taken = windowOf(child.stdout, skip, limit, enough);
      },
    });
    if (ending.how === 'late') throw new GitError('command');
    return { code: ending.how === 'ended' ? ending.code : null, stdout: taken() };
  };
  /** Asked before every call, about the same repository the call names. Without an answer nothing runs. */
  const overrides = async ({ cwd, args }: Invocation, deadline: number): Promise<string[]> => {
    if (service.missing() === undefined) await refresh(deadline - performance.now());
    const { code, stdout } = await window(cwd, [...repositoryOptions(args), ...CONFIG_QUERY], 0, QUERY_LIMIT, deadline);
    if ((code !== 0 && code !== 1) || stdout.length > QUERY_LIMIT || !isUtf8(stdout)) throw new GitError('command');
    return configOverrides(stdout.toString());
  };
  const soon = (): number => performance.now() + COMMAND_TIME;

  const service: GitService = {
    async execute(call) {
      // Making a copy can take longer than a read for the screen.
      if (call.deadline !== undefined) return service.executeWindow(call, 0, Number.MAX_SAFE_INTEGER - 1);
      const args = [...(await overrides(call, soon())), ...call.args];
      const { code, stdout } = await window(call.cwd, args, 0, Number.MAX_SAFE_INTEGER - 1, undefined);
      return { success: successful(call.args, code), stdout };
    },
    async executeWindow(call, skip, limit) {
      if (past(call.deadline)) throw new GitError('command');
      const deadline = Math.min(call.deadline ?? Infinity, soon());
      const args = [...(await overrides(call, deadline)), ...call.args];
      const { code, stdout } = await window(call.cwd, args, skip, limit, deadline);
      return { success: successful(call.args, code) || stdout.length > limit, stdout };
    },
    async executePerson(call) {
      if (call.deadline === undefined) throw new GitError('command');
      // The repository's own filters and the hooks its settings declare never run on a click; those in its hooks folder do.
      const args = [...(await overrides(call, soon())), ...call.args];
      let said: (() => Buffer)[] = [];
      const ending = await run(pc, {
        options: { file: program(), args, cwd: call.cwd, env: person }, deadline: call.deadline, whole: true, stdin: call.stdin,
        read: (child) => { said = [tailOf(child.stdout), tailOf(child.stderr)]; },
      });
      if (ending.how !== 'ended') throw new GitError(ending.how === 'late' ? 'timeout' : 'process');
      return { success: ending.code === 0, stdout: Buffer.concat(said.map((tail) => tail())) };
    },
    async maintain(root) {
      const call = maintenanceCall(root);
      const args = [...(await overrides(call, soon())), ...call.args];
      const where = await window(root, [...FIXED_ARGS, 'rev-parse', '--path-format=absolute', '--git-path', 'objects/maintenance.lock'], 0, QUERY_LIMIT, soon());
      const lock = where.code === 0 ? withoutLineEnd(where.stdout.toString()) : '';
      const theirs = lock === '' || exists(lock);
      const ending = await run(pc, {
        options: { file: program(), args, cwd: root, env: own, memoryCap: MAINTENANCE_MEMORY }, deadline: performance.now() + housekeeping, whole: true,
        read: ({ stdout, stderr }) => { stdout.resume(); stderr.resume(); },
      });
      // Stopped half way it leaves its lock, and every housekeeping after it, the person's own too, would do nothing.
      if (ending.how !== 'ended' && !theirs) await unlink(lock).catch(() => {});
      if (ending.how !== 'ended' || ending.code !== 0) throw new GitError('command');
    },

    async run({ root, args, withinMs, limit }) {
      const bare = startsWith(args, FIXED_ARGS) ? args.slice(FIXED_ARGS.length) : args;
      const call = invocation(root, bare, withinMs === undefined ? undefined : performance.now() + withinMs);
      const { success, stdout } = limit === undefined ? await service.execute(call) : await service.executeWindow(call, 0, limit);
      return finished(success, stdout.subarray(0, limit), limit !== undefined && stdout.length > limit);
    },
    async asPerson({ root, args, withinMs = COMMAND_TIME }) {
      const bare = startsWith(args, PERSON_ARGS) ? args.slice(PERSON_ARGS.length) : args;
      const { success, stdout } = await service.executePerson(personInvocation(root, bare, performance.now() + withinMs));
      return finished(success, stdout, false);
    },
    get looking() { return looking; },
    missing() {
      if (known === undefined && find) known = find();
      return known === undefined ? undefined : known === null;
    },
    refresh,
  };
  return service;
}

const startsWith = (args: readonly string[], fixed: readonly string[]): boolean => fixed.every((arg, i) => args[i] === arg);
/** Git's own words on a failure stay here: they can name a person's files. A caller learns only that it failed. */
const finished = (success: boolean, stdout: Uint8Array, cut: boolean): Finished => ({ code: success ? 0 : 1, stdout, stderr: new Uint8Array(), cut });
