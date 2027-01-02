// Starts Claude Code for one conversation and connects its process to the driver. The process starts right away, so a
// warmed-up session is already booting while the person types; what is sent meanwhile waits for it.
import { realpath } from 'node:fs/promises';
import { basename, isAbsolute, relative } from 'node:path';
import { type ConversationIdentity, type EventSink, guarded, type NativePoint, type Session } from '../contract.ts';
import { lateSession } from '../late_session.ts';
import { type DriverProcess, notStarted } from '../process.ts';
import { run, systemTimers, type Timers } from '../runner.ts';
import type { GuardedCopy, PermissionChecks, SandboxCli } from './approvals.ts';
import { claudeArgs, claudeForkArgs, leanEnv, personEnv, type PointCheck, startAsked } from './args.ts';
import { ClaudeDriver, type DriverParts } from './driver.ts';
import type { ServerParts } from './faber_server.ts';
import type { Room } from './test_runs.ts';
import { type ClaudeLaunch, drawsApps, hooked, mcpTools } from './launch.ts';
import { privateConfig } from './private_config.ts';
import { type ClaudeWorld, nativePath } from './world.ts';

/** Starts the unmodified CLI with these arguments, never through a shell. `env` is added to what it inherits. */
export type Spawner = (bin: string, args: readonly string[], cwd: string, env: Readonly<Record<string, string>>) => Promise<DriverProcess>;

export interface ClaudeOptions {
  readonly bin: string;
  readonly cwd: string;
  readonly launch: ClaudeLaunch;
  readonly spawn: Spawner;
  readonly world: ClaudeWorld;
  readonly checks: PermissionChecks;
  readonly server: ServerParts;
  /** The short form of a passing test run; saves the whole output under `folder`. */
  readonly shorten: (command: string, output: string, folder: string, millis: number) => Promise<string | undefined>;
  readonly room?: Room;
  readonly sandbox?: SandboxCli;
  readonly identity?: ConversationIdentity;
  readonly timers?: Timers;
}
/** Goes on from an earlier point of another session; refused when the CLI cannot fork or the point is not one. */
export interface Fork {
  readonly point: NativePoint;
  readonly supported: boolean;
  readonly valid: PointCheck;
}

const argsOf = ({ launch, world }: ClaudeOptions, fork: Fork | undefined): string[] =>
  fork ? claudeForkArgs(launch, world, fork.point, fork.supported, fork.valid) : claudeArgs(launch, world);

const partsOf = (opts: ClaudeOptions, args: readonly string[], process: DriverProcess, emit: EventSink, copy?: GuardedCopy): DriverParts => {
  const { launch, cwd, timers = systemTimers } = opts;
  return {
    launch,
    emit,
    clock: timers,
    tools: mcpTools(launch),
    drawsApps: drawsApps(launch),
    server: opts.server,
    asked: startAsked(args, launch),
    parking: args[args.indexOf('--permission-prompts') + 1] === 'none' && args.includes('--permission-prompts'),
    rules: {
      cwd,
      mode: launch.permissions,
      protected: launch.tuning.protected ?? [],
      checks: opts.checks,
      ...(opts.sandbox && { sandbox: opts.sandbox }),
      ...(copy && { copy }),
    },
    // The log goes in the conversation's own folder, never in one the CLI names.
    ...(hooked(launch) && { shorten: (command: string, output: string) => opts.shorten(command, output, cwd, timers.unix()) }),
    ...(opts.room && { room: opts.room }),
    ...(process.descendants && { descendants: process.descendants }),
    ...(process.working && { working: process.working }),
    ...(process.named && { named: process.named }),
  };
};

/** How long the look at the copy may hold a start: a folder on a disk that went may never answer. */
const LOOK_LIMIT = 10_000;
/** Whether `real` is the copy that holds the checked folder: not another one, nor the folder of them all. */
const isCopyOf = (real: string, { path }: GuardedCopy, folder: string): boolean => {
  // The look answers with the long prefix of Windows, which `real` does not have.
  const below = relative(real, nativePath(folder));
  return basename(real).toLowerCase() === basename(path).toLowerCase() && !isAbsolute(below) && !/^\.\.(?:[\\/]|$)/.test(below);
};
/** The names its folder has, while the session works in the conversation's own copy; none when that folder is another by now. */
const namesOf = async (copy: GuardedCopy, cwd: string): Promise<readonly string[] | undefined> => {
  const folder = await copy.folder(cwd);
  const real = await realpath(copy.path);
  // The copy may have been swapped while it was read: the rules would open the folder of another conversation.
  return folder !== undefined && isCopyOf(real, copy, folder) && (await copy.folder(cwd)) === folder ? [real, copy.path] : undefined;
};
/** What `work` gives, or nothing once it fails, takes too long or is called off. */
const unlessCalledOff = <T>(work: Promise<T>, off: AbortSignal, timers: Timers): Promise<T | undefined> =>
  new Promise((resolve) => {
    const nothing = (): void => resolve(undefined);
    const cancel = timers.after(LOOK_LIMIT, nothing);
    off.addEventListener('abort', nothing);
    work.then(resolve, nothing).finally(cancel);
  });
/** Only a guarded session of a project on Windows has the rules of its copy. */
const scoped = ({ launch, world }: ClaudeOptions): boolean =>
  world.windows && guarded(launch.permissions) && !launch.temporary && launch.area === 'project' && launch.instructions === undefined;

/** `given`: the separate copy the conversation works in. */
const start = (opts: ClaudeOptions, onEvent: EventSink, fork?: Fork, given?: GuardedCopy): Session => {
  const { launch, world, timers = systemTimers } = opts;
  const copy = given && scoped(opts) ? given : undefined;
  const plain = argsOf(opts, fork);
  const fail = (message: string, confirmed: boolean): void => {
    onEvent({ type: 'error', message, fatal: true });
    onEvent({ type: 'writerExit', confirmed });
  };
  const late = lateSession(opts.identity, () => {
    onEvent({ type: 'unsent' });
    onEvent({ type: 'error', message: 'error.cli.interruptTimeout', fatal: true });
  });
  const begin = async (): Promise<void> => {
    // A folder that could not be looked at keeps every rule on Faber's data.
    const ownCopy = copy && (await unlessCalledOff(namesOf(copy, opts.cwd), late.closing, timers));
    const args = ownCopy ? argsOf({ ...opts, launch: { ...launch, tuning: { ...launch.tuning, ownCopy } } }, fork) : plain;
    const config = await privateConfig(args, launch.tools.own);
    if (late.closing.aborted) {
      await config.remove();
      late.giveUp();
      return onEvent({ type: 'writerExit', confirmed: true });
    }
    let process: DriverProcess;
    try {
      process = await opts.spawn(opts.bin, config.args, opts.cwd, { ...leanEnv(launch, (name) => world.env(name) !== undefined), ...personEnv(launch) });
    } catch (error) {
      await config.remove();
      late.giveUp();
      onEvent({ type: 'unsent' });
      return fail(notStarted('Claude Code', error), true);
    }
    const emit: EventSink = (event) => {
      if (event.type === 'writerExit') void config.remove();
      onEvent(event);
    };
    const driver = new ClaudeDriver(partsOf(opts, args, process, emit, copy));
    const send = run(process, driver, timers, (error, confirmed) => {
      void config.remove();
      console.error('faber: the Claude Code driver failed', error);
      fail('Claude Code stopped (driver failure).', confirmed);
    });
    late.attach(send, process.tree);
  };
  void begin();
  return late.session;
};

export const startClaude = (opts: ClaudeOptions, onEvent: EventSink): Session => start(opts, onEvent);
/** Throws `error.sessionLost` when the session cannot go on from that point. */
export const startClaudeFork = (opts: ClaudeOptions, fork: Fork, onEvent: EventSink): Session => start(opts, onEvent, fork);
/** A session in the conversation's separate copy: a guarded one on Windows works there with the copy's own rules. */
export const startClaudeInCopy = (opts: ClaudeOptions, onEvent: EventSink, copy: GuardedCopy, fork?: Fork): Session => start(opts, onEvent, fork, copy);
