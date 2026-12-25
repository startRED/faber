// Claude Code as one of the engine's drivers: the installed program, what its own help says it accepts, and the words and
// rules of Faber that a start needs. It serves the models on this PC too.
import { valid } from '../../core/points.ts';
import { markedEnv } from '../../core/proc.ts';
import { defaultModel } from '../../core/router.ts';
import type { Launcher, Programs } from '../../contract/ports.ts';
import { Fail } from '../../shared/failure.ts';
import { sandboxFolder } from '../../projects/project/copy.ts';
import { findCli } from '../../store/cli.ts';
import { childEnv, claudeRulePath, deniesDataWrite, editsOwnCopy, checkedInput, guardedCopyInput, guardedInput, namesProtected, namesRecord, relocatedCredentials, relocatedSignIns, storeEditRules } from '../../store/permissions.ts';
import type { Launch, LocalRun } from '../../contract/driver.ts';
import type { Driver, NativePoint, Session, SessionOpen, Vendor } from '../contract.ts';
import { identified } from '../identity.ts';
import type { GuardedCopy, PermissionChecks } from './approvals.ts';
import type { ServerParts } from './faber_server.ts';
import { claudeArgs } from './args.ts';
import { givenAtStart } from './given.ts';
import { autocompactTokens, flagsFromHelp, modeForClaude, supportsFork } from './launch.ts';
import { type ClaudeOptions, type Spawner, startClaude, startClaudeFork, startClaudeInCopy } from './session.ts';
import type { ClaudeWords, PermissionPaths } from './world.ts';

export interface ClaudeParts {
  readonly launcher: Launcher;
  readonly programs: Programs;
  readonly words: ClaudeWords;
  readonly server: ServerParts;
  readonly shorten: ClaudeOptions['shorten'];
  /** Every folder that holds Faber's data now. */
  readonly dataRoots: () => readonly string[];
  readonly dataDir: string;
  readonly originalSkills: readonly string[];
  /** Whether this version of Claude Code was given plugin folders and did not load them. */
  readonly pluginsOff?: () => boolean;
  /**
   * What sends an agent to the model on this PC (`Local.environment`). It throws when that server is not the one that runs now.
   */
  readonly localEnvironment: (run: LocalRun) => Readonly<Record<string, string | null>>;
  /** A test brings its own time. */
  readonly timers?: ClaudeOptions['timers'];
}

/** The first start of a CLI after an update can take this long: an antivirus reads the whole program. */
const HELP_MS = 20_000;
/** What it says of a flag it no longer has: it was changed under a running Faber. */
const REFUSED_FLAG = /unknown option/i;
const env = (name: string): string | undefined => process.env[name];
const orNull = (read: Var) => (name: string): string | null => read(name) ?? null;
const paths: PermissionPaths = { relocatedCredentials: (read) => relocatedCredentials(orNull(read)), relocatedSignIns: (read) => relocatedSignIns(orNull(read)), claudeRulePath, storeEditRules, childEnv };
type Var = Parameters<PermissionPaths['relocatedSignIns']>[0];
const own = (cli: { readonly command: string; readonly prefix: readonly string[] } | null | undefined): { command: string; prefix: string[] } | null => (cli ? { command: cli.command, prefix: [...cli.prefix] } : null);
const resolve = (name: string): ReturnType<typeof own> => own(findCli(name));

/** The rules of src/store/permissions.ts, asked the way the driver asks: null there and undefined here both refuse. */
const checks: PermissionChecks = {
  namesProtected,
  namesRecord,
  deniesDataWrite,
  editsOwnCopy,
  checkedInput: async (root, tool, input, sandbox) => (await checkedInput({ root, tool, input, sandbox: own(sandbox), resolve })) ?? undefined,
  guardedInput: async (root, mode, tool, input, sandbox) => (await guardedInput({ root, mode, tool, input, sandbox: own(sandbox), resolve })) ?? undefined,
  guardedCopyInput: async (root, mode, tool, input, sandbox, copy) => (await guardedCopyInput({ root, mode, tool, input, sandbox: own(sandbox), resolve }, copy)) ?? undefined,
};

/** Its folder is checked against the whole record at every request: the copy may be gone, or be another folder, by then. */
const inCopy = ({ dataDir, conversation, copy }: NonNullable<SessionOpen['copy']>): GuardedCopy => ({
  path: copy.path,
  folder: async (cwd) => (await sandboxFolder(dataDir, conversation, copy, cwd)) ?? undefined,
});

/** contract-request: belongs in `Driver`. Only Claude Code has it. */
export interface TakesPlugins {
  /** Whether the installed CLI takes a plugin folder (`--plugin-dir`); undefined until its help was read. */
  takesPlugins(): boolean | undefined;
}

export const claudeDriver = (vendor: Extract<Vendor, 'claude' | 'local'>, parts: ClaudeParts): Driver & TakesPlugins => {
  const { launcher } = parts;
  let flags = flagsFromHelp('');
  let forks = false;
  /**
   * The address and key of the model on this PC. Started without them the same program would send the conversation to its
   * maker with the person's own sign-in, so a session with no server of its own opens nothing.
   */
  const toLocal = ({ tuning }: Launch): Readonly<Record<string, string | null>> => {
    if (vendor !== 'local' && !tuning.local) return {};
    if (vendor !== 'local' || !tuning.local) throw new Fail('error.localModel.gone');
    return parts.localEnvironment(tuning.local);
  };
  const spawnerOf =
    ({ launch, identity }: SessionOpen): Spawner =>
    async (_bin, args, cwd, changes) => {
      const cli = launcher.cli(vendor);
      if (!cli) throw new Fail('error.notConnected');
      return (await launcher.open({ cli, args, cwd, env: markedEnv({ changes: { ...changes, ...toLocal(launch) }, ...(identity && { identity }) }) })).process;
    };
  const optionsOf = (start: SessionOpen): ClaudeOptions => {
    const { launch, identity } = start;
    const sandbox = launcher.cli('codex');
    return {
      bin: launcher.cli(vendor)?.command ?? '',
      cwd: launch.cwd,
      // In Auto another model of the maker's judges each action. On this PC the same model would judge itself.
      launch: { ...launch, flags: { ...flags, autoMode: flags.autoMode && vendor !== 'local', pluginDir: flags.pluginDir && parts.pluginsOff?.() !== true } },
      spawn: spawnerOf(start),
      world: {
        env,
        windows: process.platform === 'win32',
        paths,
        words: parts.words,
        dataRoots: parts.dataRoots(),
        originalSkills: parts.originalSkills,
        defaultModel: defaultModel('claude', null, []),
      },
      checks,
      server: parts.server,
      shorten: parts.shorten,
      ...(sandbox && { sandbox }),
      ...(identity && { identity }),
      ...(parts.timers && { timers: parts.timers }),
    };
  };
  /**
   * The size a conversation is counted against: the point where this CLI was told to compact, since it never grows beyond
   * it, or the room a model on this PC was given.
   */
  const counted = ({ launch, sink }: SessionOpen): SessionOpen['sink'] => {
    let model = launch.model;
    let reported: number | undefined;
    return (event) => {
      if (event.type === 'started') model ??= event.model;
      if (event.type !== 'context') return sink(event);
      const point = (flags.autocompact && vendor === 'claude' && model !== undefined ? autocompactTokens(model) : undefined) ?? launch.tuning.local?.context;
      reported = event.window ?? reported;
      sink(point === undefined ? event : { ...event, window: Math.min(point, reported ?? point) });
    };
  };
  const probe = async (): Promise<void> => {
    const cli = launcher.cli(vendor);
    if (!cli) return;
    const help = await parts.programs
      .run({ file: cli.command, args: [...cli.prefix, '--help'], cwd: parts.dataDir, env: markedEnv(), withinMs: HELP_MS })
      // A help that failed, or came half, says nothing of what this CLI takes.
      .then(({ code, cut, stdout }) => (code === 0 && !cut ? new TextDecoder().decode(stdout) : ''), () => '');
    flags = flagsFromHelp(help);
    forks = supportsFork(help);
  };
  /** A refused flag takes the newer ones away at once, so the next start has none, and the help is read again behind it. */
  const refusing = (sink: SessionOpen['sink']): SessionOpen['sink'] => (event) => {
    if (event.type === 'error' && event.fatal && REFUSED_FLAG.test(event.message) && Object.values(flags).some(Boolean)) {
      flags = flagsFromHelp('');
      forks = false;
      void probe();
    }
    sink(event);
  };
  return {
    vendor,
    open(start): Session {
      // Asked again right before the program starts: the server may go meanwhile.
      toLocal(start.launch);
      const options = optionsOf(start);
      const sink = refusing(counted({ ...start, sink: identified(start.sink, start.identity) }));
      const fork = start.fork && { point: start.fork, supported: forks, valid: (point: NativePoint) => valid(point, vendor) };
      if (start.copy) return startClaudeInCopy(options, sink, inCopy(start.copy), fork);
      return fork ? startClaudeFork(options, fork, sink) : startClaude(options, sink);
    },
    async given(launch: Launch) {
      const options = optionsOf({ launch, sink: () => {} });
      return givenAtStart(claudeArgs(options.launch, options.world), launch);
    },
    canFork: () => forks,
    takesPlugins: () => (Object.values(flags).some(Boolean) ? flags.pluginDir : undefined),
    runs: (mode) => modeForClaude(mode, { ...flags, autoMode: flags.autoMode && vendor !== 'local' }),
    probe,
    close: async () => {},
  };
};
