// What one start of Claude Code is asked to be. The parts that belong to other modules (the persona, the catalog, the
// permission rules) come in as plain values and small interfaces.
import type { Area, Permissions, Tuning } from '../contract.ts';
import type { Helper, Tools } from './faber_server.ts';

/** contract-request: `ClaudeFlags` of src/shared/model.ts or src/core/model.ts. What the installed CLI is known to accept. */
export interface ClaudeFlags {
  readonly autocompact?: boolean;
  readonly permissionPrompts?: boolean;
  readonly autoMode?: boolean;
  readonly pluginDir?: boolean;
  readonly agents?: boolean;
}
/** contract-request: `Launch` of src/projects/tools.ts. One server as the CLIs start it: a program, or a web address. */
export interface ServerLaunch {
  readonly name: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  readonly remote?: { readonly url: string; readonly headers: Readonly<Record<string, string>> };
}
/** contract-request: `Guide` of src/projects/guide.ts. How Faber's own guide reaches the session. */
export type Guide = { readonly kind: 'off' | 'text' } | { readonly kind: 'index' | 'plugin'; readonly dir: string };
/** contract-request: `Delivery` of src/projects/tools.ts, the part this driver reads. */
export interface ToolDelivery {
  readonly startCard?: string;
  readonly servers: readonly ServerLaunch[];
  readonly disabledServers: readonly string[];
  /** The person's own servers, and the folder their config file is written in. */
  readonly own: { readonly servers: readonly ServerLaunch[]; readonly folder: string };
  /** The folder of the catalog's tools, which the agent may never change (`tools_root`). */
  readonly root?: string;
  readonly plugin?: string;
  readonly guide: Guide;
  readonly projectSkills?: { readonly plugin?: string; readonly inUse: readonly string[] };
  /** The project's written instructions as one file. */
  readonly projectInstructions?: string;
}
export const NO_TOOLS: ToolDelivery = { servers: [], disabledServers: [], own: { servers: [], folder: '' }, guide: { kind: 'off' } };

interface RunsOn {
  readonly model: string;
  readonly effort?: string;
}
/** The models of the CLI's own subagents: a reading one, and every other. */
export interface Subagents {
  readonly read: RunsOn;
  readonly build: RunsOn;
}

export interface ClaudeLaunch {
  readonly area: Area;
  readonly permissions: Permissions;
  readonly tuning: Tuning;
  readonly flags: ClaudeFlags;
  readonly helper: Helper;
  readonly tools: ToolDelivery;
  readonly model?: string;
  readonly effort?: string;
  readonly resume?: string;
  /** A temporary Chat: the CLI must not keep its session. */
  readonly temporary: boolean;
  readonly userHooks: boolean;
  /** A side question (such as routing) with its own instructions: no tools, no MCP servers. */
  readonly instructions?: string;
  readonly userName?: string;
  readonly research?: string;
  /** The person's words for the Chat group, passed unchanged beside Faber's persona. */
  readonly groupInstructions?: string;
  readonly browse: boolean;
  readonly conversations: boolean;
  /** Told when to split a big request into a small team. */
  readonly leads: boolean;
  readonly verify: boolean;
  readonly progress: boolean;
  /** Faber's own commands. */
  readonly faber: boolean;
  readonly subagents?: Subagents;
}

const FULL: Permissions = 'dontAsk';

/** The person's own agent draws: a helper, a reviewer, a quick question and Faber's own requests do not. */
export const draws = ({ tuning, instructions, helper }: ClaudeLaunch): boolean =>
  !tuning.local && instructions === undefined && (helper === 'off' || helper === 'offers');
/** Whether the CLI is told the window can draw MCP Apps: the person's own project conversation, where tool servers run. */
export const drawsApps = (launch: ClaudeLaunch): boolean =>
  launch.tuning.apps === true && launch.area === 'project' && launch.permissions === FULL && draws(launch);
/** The subagents' models of a project's own agent; no other session sets them. */
export const subagentsOf = (launch: ClaudeLaunch): Subagents | undefined =>
  launch.area === 'project' && launch.helper === 'offers' ? launch.subagents : undefined;

/** Catalog instructions reach the person's sessions in both areas; Isolated keeps customizations off. */
export const offersTools = (_area: Area, permissions: Permissions): boolean => permissions !== 'isolated';
/** Catalog servers require Full access. */
export const offersServers = (_area: Area, permissions: Permissions): boolean => permissions === FULL;

/** The tools Faber's MCP server holds for a launch. */
export const mcpTools = (launch: ClaudeLaunch): Tools => ({
  team: launch.helper === 'is',
  helper: launch.helper === 'offers',
  browse: launch.browse,
  conversation: launch.conversations,
  verify: launch.verify && !launch.tuning.benchChecksOff,
  // The map only reads files: it goes where the checks go.
  map: launch.verify,
  progress: launch.progress,
  faber: launch.faber,
  views: draws(launch),
});
/** Whether a launch registers Faber's hook: a project's own sessions, which have a shell. */
export const hooked = ({ area, instructions, helper }: ClaudeLaunch): boolean =>
  area === 'project' && instructions === undefined && helper !== 'aside';

/** The mode Claude Code really runs: a CLI that does not list `auto` gets the nearest safer one. */
export const modeForClaude = (mode: Permissions, flags: ClaudeFlags): Permissions => (mode === 'auto' && !flags.autoMode ? 'acceptEdits' : mode);
/** The native permission mode for the next start. */
export const permissionMode = (mode: Permissions): string => {
  if (mode === FULL) return 'bypassPermissions';
  return mode === 'ask' || mode === 'isolated' ? 'default' : mode;
};

/**
 * How full a conversation gets before Claude Code compacts it, in tokens: the size the context meter counts against. Haiku
 * thrashes at 100K, where the base context eats the room. Unknown models keep the CLI's own.
 */
export const autocompactTokens = (model: string): number | undefined => {
  const name = model.toLowerCase();
  if (name.includes('haiku')) return 150_000;
  if (name.includes('sonnet')) return 300_000;
  return name.includes('opus') || name.includes('fable') ? 400_000 : undefined;
};

/** An option line of the help: indented, `flag` first, then its value's placeholder or the gap before its description. */
const declares = (line: string, flag: string, gap: RegExp): boolean => /^[ \t]/.test(line) && line.trimStart().startsWith(flag) && gap.test(line.trimStart().slice(flag.length));
export const supportsFork = (help: string): boolean => help.split(/\r?\n/).some((line) => declares(line, '--fork-session', /^($| {2}|\t)/));
/** The flags a help text declares. One named in a sentence, an error or a description is no support. */
export const flagsFromHelp = (help: string): Required<ClaudeFlags> => {
  const lines = help.split(/\r?\n/);
  const named = (line: string, flag: string): boolean =>
    declares(/^\s+-[^-]/.test(line) ? line.replace(/^(\s+).*?, \s*/, '$1') : line, flag, /^($| {2}|\t|\s*[<[])/);
  const has = (flag: string): boolean => lines.some((line) => named(line, flag));
  // The choices of `--permission-mode` are quoted words on the option's own lines, up to the next option.
  const from = lines.findIndex((line) => named(line, '--permission-mode'));
  const rest = from < 0 ? [] : lines.slice(from + 1);
  const next = rest.findIndex((line) => line.trimStart().startsWith('-'));
  const modes = from < 0 ? '' : [lines[from], ...rest.slice(0, next < 0 ? undefined : next)].join(' ');
  return {
    autocompact: has('--autocompact'),
    permissionPrompts: has('--permission-prompts'),
    autoMode: modes.includes('"auto"'),
    pluginDir: has('--plugin-dir'),
    agents: has('--agents'),
  };
};
