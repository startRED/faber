// Claude Code as one of the engine's drivers: the installed program, what its own help says it accepts, and the words and
// rules of Faber that a start needs. It serves the models on this PC too.
import { valid } from '../../core/points.ts';
import { markedEnv } from '../../core/proc.ts';
import { defaultModel } from '../../core/router.ts';
import type { Launcher, Programs } from '../../contract/ports.ts';
import { Fail } from '../../shared/failure.ts';
import { findCli } from '../../store/cli.ts';
import { childEnv, claudeRulePath, deniesDataWrite, editsOwnCopy, checkedInput, guardedCopyInput, guardedInput, namesProtected, namesRecord, relocatedCredentials, relocatedSignIns, storeEditRules } from '../../store/permissions.ts';
import type { ConversationIdentity, Driver, Session, SessionOpen, Vendor } from '../contract.ts';
import { identified } from '../identity.ts';
import type { PermissionChecks } from './approvals.ts';
import type { ServerParts } from './faber_server.ts';
import { flagsFromHelp, modeForClaude, supportsFork } from './launch.ts';
import { type ClaudeOptions, type Spawner, startClaude, startClaudeFork } from './session.ts';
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
}

const HELP_MS = 10_000;
const env = (name: string): string | undefined => process.env[name];
const paths: PermissionPaths = {
  relocatedCredentials: (read) => relocatedCredentials((name) => read(name) ?? null),
  relocatedSignIns: (read) => relocatedSignIns((name) => read(name) ?? null),
  claudeRulePath, storeEditRules, childEnv,
};

/** The rules of src/store/permissions.ts, asked the way the driver asks: null there and undefined here both refuse. */
const checks: PermissionChecks = {
  namesProtected,
  namesRecord,
  deniesDataWrite,
  editsOwnCopy,
  checkedInput: async (root, tool, input, sandbox) => (await checkedInput({ root, tool, input, sandbox: sandbox ?? null, resolve: findCli })) ?? undefined,
  guardedInput: async (root, mode, tool, input, sandbox) => (await guardedInput({ root, mode, tool, input, sandbox: sandbox ?? null, resolve: findCli })) ?? undefined,
  guardedCopyInput: async (root, mode, tool, input, sandbox, copy) => (await guardedCopyInput({ root, mode, tool, input, sandbox: sandbox ?? null, resolve: findCli }, copy)) ?? undefined,
};

export const claudeDriver = (vendor: Extract<Vendor, 'claude' | 'local'>, parts: ClaudeParts): Driver => {
  const { launcher } = parts;
  let flags = flagsFromHelp('');
  let forks = false;
  const spawnerOf =
    (identity: ConversationIdentity | undefined): Spawner =>
    async (_bin, args, cwd, changes) => {
      const cli = launcher.cli(vendor);
      if (!cli) throw new Fail('error.notConnected');
      return (await launcher.open({ cli, args, cwd, env: markedEnv({ changes, ...(identity && { identity }) }) })).process;
    };
  const optionsOf = ({ launch, identity }: SessionOpen): ClaudeOptions => {
    const sandbox = launcher.cli('codex');
    return {
      bin: launcher.cli(vendor)?.command ?? '',
      cwd: launch.cwd,
      // In Auto another model of the maker's judges each action. On this PC the same model would judge itself.
      launch: { ...launch, flags: { ...flags, autoMode: flags.autoMode && vendor !== 'local' } },
      spawn: spawnerOf(identity),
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
    };
  };
  return {
    vendor,
    open(start): Session {
      // The rules of a separate copy need its checks at every call, which the copies module still has to bring.
      if (start.copy) throw new Fail('error.host.notPorted', 'a session in a separate copy');
      const options = optionsOf(start);
      const sink = identified(start.sink, start.identity);
      return start.fork ? startClaudeFork(options, { point: start.fork, supported: forks, valid: (point) => valid(point, vendor) }, sink) : startClaude(options, sink);
    },
    canFork: () => forks,
    runs: (mode) => modeForClaude(mode, { ...flags, autoMode: flags.autoMode && vendor !== 'local' }),
    async probe() {
      const cli = launcher.cli(vendor);
      if (!cli) return;
      const help = await parts.programs
        .run({ file: cli.command, args: [...cli.prefix, '--help'], cwd: parts.dataDir, withinMs: HELP_MS })
        .then(({ stdout }) => new TextDecoder().decode(stdout), () => '');
      flags = flagsFromHelp(help);
      forks = supportsFork(help);
    },
    close: async () => {},
  };
};
