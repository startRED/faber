// A session of Claude Code against a played process. The words and the permission rules are other modules': here they are small
// stand-ins, so a test sees what the driver does with them.
import { claudeArgs } from '../../../src/drivers/claude/args.ts';
import type { PermissionChecks } from '../../../src/drivers/claude/approvals.ts';
import type { Tools } from '../../../src/drivers/claude/faber_server.ts';
import { type ClaudeFlags, type ClaudeLaunch, NO_TOOLS } from '../../../src/drivers/claude/launch.ts';
import { type ClaudeOptions, startClaude } from '../../../src/drivers/claude/session.ts';
import type { ClaudeWorld, PermissionPaths } from '../../../src/drivers/claude/world.ts';
import type { Area, EngineEvent, Session, Tuning } from '../../../src/drivers/contract.ts';
import { type Entry, FakeProcess, Heard, type HeldClock, heldClock, type Loose, settle } from './replay.ts';

export const NEWER: ClaudeFlags = { autocompact: true, permissionPrompts: true, autoMode: true };

type Changes = Partial<Omit<ClaudeLaunch, 'tuning'>> & { readonly tuning?: Tuning };
export const launch = (area: Area, changes: Changes = {}): ClaudeLaunch => ({
  area,
  permissions: 'ask',
  // Most tests are not about the web: it is on, as the person's settings start.
  tuning: { web: 'live' },
  flags: {},
  helper: 'off',
  tools: NO_TOOLS,
  // A model with no compaction window of its own.
  model: 'unlisted-model',
  temporary: false,
  userHooks: false,
  browse: false,
  conversations: false,
  leads: false,
  verify: false,
  progress: false,
  faber: false,
  ...changes,
});

const slashes = (path: string): string => path.replaceAll('\\', '/').replace(/\/+$/, '');
const MOVABLE: readonly [name: string, file: boolean, inside: string][] = [
  ['CLAUDE_CONFIG_DIR', false, ''],
  ['CODEX_HOME', false, ''],
  ['GEMINI_CLI_HOME', false, '/.gemini'],
  ['DOCKER_CONFIG', false, ''],
  ['AWS_SHARED_CREDENTIALS_FILE', true, ''],
];
export const paths: PermissionPaths = {
  relocatedCredentials: (env) =>
    MOVABLE.flatMap(([name, file, inside]) => {
      const value = slashes(env(name) ?? '');
      return /^(\/|[A-Za-z]:\/)/.test(value) ? [[`${value}${inside}`, file] as const] : [];
    }),
  relocatedSignIns: (env) => paths.relocatedCredentials((name) => (/CLAUDE|CODEX|GEMINI/.test(name) ? env(name) : undefined)).map(([path]) => path),
  claudeRulePath: (path) => {
    const p = path.replaceAll('\\', '/');
    return /^[A-Za-z]:\//.test(p) ? `//${p[0]?.toLowerCase()}${p.slice(2)}` : `/${p}`;
  },
  storeEditRules: (root, own) => [`Edit(${paths.claudeRulePath(root)}/${own.length > 0 ? 'copies/????*' : '**'})`],
  childEnv: (root) => ({ GIT_TERMINAL_PROMPT: '0', TMP: `${root}/.faber/tmp` }),
};
export const world: ClaudeWorld = {
  env: () => undefined,
  windows: true,
  paths,
  words: {
    personaWith: ({ name }, draws, own = '') => `PERSONA${name === undefined ? '' : ` called ${name}.`}${draws ? ' VIEWS' : ''}${own}`,
    local: (_input, project) => `LOCAL ${project ? 'project' : 'chat'}`,
    projectDetails: (_tuning, verify, helper) => ` DETAILS${verify ? ' verify' : ''}${helper ? ' helper' : ''}`,
    PAGES: ' PAGES',
    NO_SHELL: ' NO_SHELL',
    HELPERS: ' HELPERS',
    BIGGER_OFFER: ' BIGGER_OFFER',
    ASSUMPTIONS: ' ASSUMPTIONS',
    LEADS: ' LEADS',
  },
  dataRoots: [],
  originalSkills: ['garden'],
  defaultModel: 'claude-sonnet-5-6',
};
export const argsOf = (start: ClaudeLaunch, where: ClaudeWorld = world): string[] => claudeArgs(start, where);
export const after = (args: readonly string[], flag: string): string | undefined => {
  const at = args.indexOf(flag);
  return at < 0 ? undefined : args[at + 1];
};
export const settingsOf = (args: readonly string[]): Loose => JSON.parse(after(args, '--settings') ?? 'null');
export const denyRules = (args: readonly string[]): string[] => settingsOf(args).permissions.deny;

/** Rules that allow everything, but for what a test changes. */
export const openChecks: PermissionChecks = {
  namesProtected: (_tool, input, _cwd, kept) => kept.some((path) => JSON.stringify(input).includes(JSON.stringify(path).slice(1, -1))),
  namesRecord: (input) => /faber-trust|taste\.md/.test(JSON.stringify(input)),
  deniesDataWrite: () => false,
  editsOwnCopy: () => false,
  checkedInput: (_cwd, _tool, input) => input,
  guardedInput: (_cwd, _mode, _tool, input) => input,
  guardedCopyInput: (_cwd, _mode, _tool, input) => input,
};
/** The names of the tools a session holds stand for their definitions. */
export const definitions = (tools: Tools): { name: string }[] =>
  Object.entries(tools)
    .filter(([, on]) => on)
    .map(([name]) => ({ name }));

export interface Played {
  readonly process: FakeProcess;
  readonly heard: Heard;
  readonly clock: HeldClock;
  readonly session: Session;
  /** The command line it was started with. */
  readonly args: () => readonly string[];
}
export const options = (process: FakeProcess, clock: HeldClock, start: ClaudeLaunch, more: Partial<ClaudeOptions> = {}): ClaudeOptions => ({
  bin: 'claude',
  cwd: 'C:/work',
  launch: start,
  spawn: async () => process,
  world,
  checks: openChecks,
  server: { definitions, version: '1', freshId: () => 'fresh' },
  shorten: async () => undefined,
  timers: clock,
  ...more,
});
export const play = (start: ClaudeLaunch, entries?: readonly Entry[], more: Partial<ClaudeOptions> = {}): Played => {
  const [process, clock, heard] = [new FakeProcess(entries), heldClock(), new Heard()];
  let args: readonly string[] = [];
  const spawn: ClaudeOptions['spawn'] = async (_bin, given) => {
    args = given;
    return process;
  };
  const session = startClaude(options(process, clock, start, { spawn, ...more }), heard.sink);
  return { process, heard, clock, session, args: () => args };
};
/** Plays a recording to the event `react` answers true to, then closes. */
export const drive = async (
  start: ClaudeLaunch,
  entries: readonly Entry[],
  first: string,
  react: (event: EngineEvent, session: Session) => boolean,
  more: Partial<ClaudeOptions> = {},
): Promise<Played> => {
  const played = play(start, entries, more);
  played.session.send({ text: first });
  while (!react(await played.heard.next(), played.session));
  await settle();
  return played;
};
