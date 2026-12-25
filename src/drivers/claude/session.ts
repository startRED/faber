// Starts Claude Code for one conversation and connects its process to the driver. The process starts right away, so a
// warmed-up session is already booting while the person types; what is sent meanwhile waits for it.
import { realpath } from 'node:fs/promises';
import { type ConversationIdentity, type EventSink, guarded, type NativePoint, type Session } from '../contract.ts';
import { lateSession } from '../late_session.ts';
import type { DriverProcess } from '../process.ts';
import { run, systemTimers, type Timers } from '../runner.ts';
import type { GuardedCopy, PermissionChecks, SandboxCli } from './approvals.ts';
import { claudeArgs, claudeForkArgs, leanEnv, type PointCheck, startAsked } from './args.ts';
import { ClaudeDriver, type DriverParts } from './driver.ts';
import type { ServerParts } from './faber_server.ts';
import { type ClaudeLaunch, drawsApps, hooked, mcpTools } from './launch.ts';
import { privateConfig } from './private_config.ts';
import type { ClaudeWorld } from './world.ts';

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
    ...(process.descendants && { descendants: process.descendants }),
  };
};

const start = (opts: ClaudeOptions, onEvent: EventSink, args: readonly string[], copy?: GuardedCopy): Session => {
  const { launch, world, timers = systemTimers } = opts;
  const fail = (message: string, confirmed: boolean): void => {
    onEvent({ type: 'error', message, fatal: true });
    onEvent({ type: 'writerExit', confirmed });
  };
  const late = lateSession(opts.identity, () => {
    onEvent({ type: 'unsent' });
    onEvent({ type: 'error', message: 'error.cli.interruptTimeout', fatal: true });
  });
  const begin = async (): Promise<void> => {
    const config = await privateConfig(args, launch.tools.own);
    if (late.closed()) {
      await config.remove();
      late.giveUp();
      return onEvent({ type: 'writerExit', confirmed: true });
    }
    let process: DriverProcess;
    try {
      process = await opts.spawn(opts.bin, config.args, opts.cwd, leanEnv(launch, (name) => world.env(name) !== undefined));
    } catch (error) {
      await config.remove();
      late.giveUp();
      onEvent({ type: 'unsent' });
      return fail(`Claude Code could not start: ${error instanceof Error ? error.message : String(error)}`, true);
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

export const startClaude = (opts: ClaudeOptions, onEvent: EventSink): Session => start(opts, onEvent, argsOf(opts, undefined));
/** Throws `error.sessionLost` when the session cannot go on from that point. */
export const startClaudeFork = (opts: ClaudeOptions, fork: Fork, onEvent: EventSink): Session => start(opts, onEvent, argsOf(opts, fork));

/** A session in the conversation's separate copy: a guarded one on Windows works there with the copy's own rules. */
export const startClaudeInCopy = async (opts: ClaudeOptions, onEvent: EventSink, copy: GuardedCopy, fork?: Fork): Promise<Session> => {
  const { launch, world, cwd } = opts;
  const { permissions, temporary, area, instructions, tuning } = launch;
  const scoped = world.windows && guarded(permissions) && !temporary && area === 'project' && instructions === undefined;
  if (!scoped) return start(opts, onEvent, argsOf(opts, fork));
  let own = tuning.ownCopy;
  if ((await copy.folder(cwd)) !== undefined) {
    const real = await realpath(copy.path).catch(() => undefined);
    own = [...(real === undefined ? [] : [real]), copy.path];
  }
  const inCopy = { ...opts, launch: { ...launch, tuning: { ...tuning, ...(own && { ownCopy: own }) } } };
  return start(inCopy, onEvent, argsOf(inCopy, fork), copy);
};
