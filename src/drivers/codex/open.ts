// Codex as one of the engine's drivers: the installed program, the shared servers its conversations run on, and the words,
// tools and rules of Faber that a thread needs.
import type { Launcher } from '../../contract/ports.ts';
import * as browser from '../../core/browser.ts';
import * as map from '../../core/map.ts';
import { cliBinary, markedEnv } from '../../core/proc.ts';
import * as review from '../../core/review.ts';
import { defaultModel, EFFORT } from '../../core/router.ts';
import type { ProcessApi } from '../../native/types.ts';
import { Fail } from '../../shared/failure.ts';
import { sandboxFolder } from '../../projects/project/copy.ts';
import * as permissions from '../../store/permissions.ts';
import type { Driver, ServerKey, SessionOpen, ToolDelivery } from '../contract.ts';
import * as persona from '../persona.ts';
import * as progress from '../progress.ts';
import { commandRunner } from './command.ts';
import { type ControlOptions, listCodexModels, readCodexAccountModels, readCodexLimits } from './control.ts';
import { givenAtStart } from './given.ts';
import { CodexPool } from './pool.ts';
import type { AccessRules, CodexDelivery, CodexRules, LaunchRules, ToolRules } from './rules.ts';
import type { CommandRunner } from './runner.ts';
import type { Clock } from './service.ts';
import type { ThreadIdentity } from './thread.ts';

export interface CodexParts {
  readonly launcher: Launcher;
  readonly spawn: ProcessApi['spawn'];
  readonly dataDir: string;
  /** The settings let the window draw MCP Apps. */
  readonly apps: () => boolean;
  /**
   * The folders whose `.codex` a thread would load, `codexFolders` of src/projects/project_settings.ts.
   * Without them Codex would start a project's own servers and hooks unasked, so there is no default.
   */
  readonly codexFolders: LaunchRules['codexFolders'];
  /** The rules of the tools other modules define. */
  readonly tools: Pick<ToolRules, 'helper' | 'sibling' | 'verify' | 'faberTool' | 'toolbox' | 'showView'>;
  readonly runner?: CommandRunner;
  readonly clock?: Clock;
}

/** As the engine's own reading of the account and the models waits. */
const CONTROL_MS = 20_000;
const orNull = (cwd: string | undefined): string | null => cwd ?? null;
const access: AccessRules = {
  sandboxConfig: permissions.sandboxConfig,
  dataSandboxConfig: permissions.dataSandboxConfig,
  keepReadOnly: permissions.keepReadOnly,
  touchesCredentials: (input, cwd, env) => permissions.touchesCredentials(input, orNull(cwd), (name) => env(name) ?? null),
  namesProtected: (tool, input, cwd, paths) => permissions.namesProtected(tool, input, orNull(cwd), paths),
  deniesDataWrite: (mode, tool, input, cwd, copy) => permissions.deniesDataWrite(mode, tool, input, orNull(cwd), copy),
};
export const rulesOf = ({ tools, codexFolders }: Pick<CodexParts, 'tools' | 'codexFolders'>): CodexRules => ({
  access,
  words: persona,
  tools: { ...tools, browser, map, review, progress },
  launch: { defaultModel: () => defaultModel('codex', null, []), EFFORT, codexFolders },
});

/** What the tools module prepared for a start, as a thread takes it. */
export const deliveryOf = (tools: ToolDelivery): CodexDelivery => {
  const { startCard, skillInstructions, guideNote, codexInstructions, projectSkills } = tools;
  return {
    launches: [...tools.servers, ...tools.own.servers],
    disabledServers: tools.disabledServers,
    agentOverrides: tools.agentOverrides,
    skillsOff: projectSkills?.off ?? [],
    ownConfig: tools.ownConfig,
    drawsApps: false,
    ...(startCard !== undefined && { startCard }),
    ...(projectSkills?.descriptions !== undefined && { projectSkillDescriptions: projectSkills.descriptions }),
    ...(skillInstructions !== undefined && { skillInstructions }),
    ...(guideNote !== undefined && { guideNote }),
    ...(codexInstructions !== undefined && { codexInstructions }),
  };
};

const NOBODY = { id: '', revoke: (): void => {} };
/** A goal of the saved thread matters only where that thread itself goes on: a new one or a branch has none. */
const identityOf = ({ identity, nativeGoal, launch, fork }: SessionOpen): ThreadIdentity | undefined => {
  const goal = launch.resume !== undefined && !fork ? nativeGoal : undefined;
  return identity || goal ? { identity: identity ?? NOBODY, nativeGoal: goal ?? 'ordinary' } : undefined;
};
const keyOf = ({ area, userHooks, permissions: mode }: ServerKey): ServerKey => ({ area, userHooks, permissions: mode });

export const codexDriver = (parts: CodexParts): Driver => {
  const { launcher, dataDir: cwd, clock } = parts;
  const windows = process.platform === 'win32';
  const rules = rulesOf(parts);
  // The server speaks for no conversation: each thread's shell gets its own token.
  const spawn = async (_command: string, args: readonly string[], folder: string, belowNormal = false) => {
    const cli = launcher.cli('codex');
    if (!cli) throw new Fail('error.notConnected');
    return (await launcher.open({ cli, args, cwd: folder, env: markedEnv(), belowNormal })).process;
  };
  const common = { command: '', cwd, windows, spawn, rules, ...(clock && { clock }) };
  const runner = parts.runner ?? commandRunner({ spawn: parts.spawn, sandbox: () => launcher.cli('codex'), faber: cliBinary });
  const pool = new CodexPool({ apps: parts.apps, ...(clock && { clock }), options: () => ({ ...common, command: launcher.cli('codex')?.command ?? '', runner }) });
  const control: ControlOptions = { ...common, timeoutMs: CONTROL_MS, spawnBackground: (command, args, folder) => spawn(command, args, folder, true) };
  return {
    vendor: 'codex',
    open(start) {
      const { launch, sink, beforeTurn, fork, copy } = start;
      const identity = identityOf(start);
      return pool.open(keyOf(launch), {
        thread: launch,
        sink,
        tools: deliveryOf(launch.tools),
        ...(identity && { identity }),
        ...(beforeTurn !== undefined && { beforeTurn }),
        ...(fork && { nativeFork: fork }),
        ...(copy && { ownCopy: async () => (await sandboxFolder(copy.dataDir, copy.conversation, copy.copy, launch.cwd)) ?? undefined }),
      });
    },
    given: async (launch) => givenAtStart(launch, deliveryOf(launch.tools), rules.words),
    canFork: () => true,
    runs: (mode) => mode,
    probe: async () => {},
    prepare: (key) => pool.prepare(key),
    retireServer: (key) => pool.retire(key),
    readAccount: async () => (launcher.cli('codex') ? readCodexLimits(control) : []),
    models: async (account) => (!launcher.cli('codex') ? [] : account ? await readCodexAccountModels(control, account) : await listCodexModels(control)),
    close: () => pool.close(),
  };
};
