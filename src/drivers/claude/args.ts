// The command line of one long-lived Claude Code process that takes many turns over stdin.
// Every guarded mode names its permission mode, so neither the person's CLI settings nor an earlier session can pick a looser
// one. Full access bypasses approvals and only denies the sign-in files. Isolated disables
// startup integrations and routes tools to Faber's working-folder policy, and a question of Faber's own has no tools at all.
// The person's own setup of the CLI never loads (R652): `user` is no source of any session, and no server it finds by itself
// starts but the trusted project's. What of it is no tool comes in `tools.person`, and their written instructions as a file.
import { join } from 'node:path';
import { PLAN_DRAFTS } from '../../core/nudge.ts';
import { theirNames } from '../../core/own_servers.ts';
import { EFFORT } from '../../core/router.ts';
import { cutUnits } from '../../lib/text.ts';
import { guarded, type NativePoint, type Permissions, type PersonSetup } from '../contract.ts';
import { isObject, type Json, list } from '../json.ts';
import { ARTIFACT, PUBLISH_ENV, publishes, publishSettings } from './artifact.ts';
import { fullAccessDeny, ownDeny, toolDeny, UNKEPT_TOOLS, webDeny } from './deny.ts';
import { anyTool, CLAUDE_MCP_CONFIG, type Helper } from './faber_server.ts';
import {
  autocompactTokens,
  type ClaudeLaunch,
  draws,
  drawsApps,
  mcpTools,
  modeForClaude,
  offersServers,
  offersTools,
  permissionMode,
  type ServerLaunch,
  type Subagents,
  subagentsOf,
  unheardHelper,
} from './launch.ts';
import { type ClaudeWorld, nativePath, rulePath } from './world.ts';

// Chat stays lean: a fixed list of built-in tools. Full access has servers there, with `ToolSearch` so Claude Code loads their
// tools when needed: without it every definition went into the first request.
const CHAT_TOOLS = 'Read,Write,Edit,Glob,Grep,Bash,WebSearch,WebFetch,AskUserQuestion';
/**
 * All a model on this PC is given: each definition is read at a home PC's speed before the first word. No web search: the
 * one built in runs on its maker's servers.
 */
const LOCAL_TOOLS = 'Read,Write,Edit,Glob,Grep,Bash,WebFetch';
/** A quick question on the side reads, searches and lists, and nothing else. */
export const ASIDE_TOOLS = 'Read,Grep,Glob';
/** What a fork of the conversation's session is told for a quick question, on top of what it already knows. */
export const ASIDE_FORKED =
  'This is a quick side question from the person about this conversation, asked while the main agent keeps working. Answer it briefly and plainly. You can only read, search and list files in the working folder: you cannot edit files, run commands or browse. If the answer needs an action, say so in one line; the person can send it to the main agent.';

/** The empty integration loadout: no MCP servers, no settings files. */
const NO_INTEGRATIONS = ['--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--safe-mode', '--setting-sources', ''];

interface Settings {
  permissions?: { deny: string[]; ask?: string[]; blockReadsOutsideWorkingDirectories?: true };
  sandbox?: { autoAllowBashIfSandboxed: false };
  env?: Record<string, string>;
  disableAllHooks?: true;
  skipWebFetchPreflight?: true;
  /** Inside the folder the conversation works in, or the CLI goes back to its own place without a word. */
  plansDirectory?: string;
}

/**
 * Which settings files a session of the person's loads. A project's own bring its commands, skills and agents, and with them
 * whatever its settings run: a headless run skips Claude Code's trust prompt, so the engine asks for that trust itself, and
 * until then none load. A model on this PC loads none: they were chosen for another AI.
 */
const settingSources = ({ area, tuning }: ClaudeLaunch): string => {
  if (tuning.local) return '';
  return area === 'project' && tuning.projectSettings ? 'project,local' : '';
};
/** Whether Faber's own guide loads as a plugin, where Projects load the catalog's. */
const loadsPlugins = ({ tuning, area, permissions, flags }: ClaudeLaunch): boolean =>
  !tuning.local && area === 'project' && offersTools(area, permissions) && flags.pluginDir === true;

/** A quick question on the side: every read asks, so the driver checks it with the working-folder policy, whatever the mode. */
const asideArgs = (launch: ClaudeLaunch, world: ClaudeWorld): string[] => {
  const settings = {
    disableAllHooks: true,
    permissions: { blockReadsOutsideWorkingDirectories: true, deny: toolDeny(world.paths, world.env), ask: ['Read(//**)', '*'] },
  };
  return [
    ...['--tools', ASIDE_TOOLS, ...NO_INTEGRATIONS, '--permission-mode', 'bypassPermissions', '--settings', JSON.stringify(settings)],
    ...['--append-system-prompt', launch.instructions ?? ASIDE_FORKED, '--no-session-persistence'],
    // A fork leaves the conversation's session as it was.
    ...(launch.resume === undefined ? [] : ['--fork-session']),
  ];
};
/**
 * A request of Faber's own runs without the person's hooks, settings files, MCP servers and plugins, whatever mode they chose:
 * a hook that fired on every routing turn would run their commands unasked. It has no tools, so a request that came up anyway
 * is refused, never asked.
 */
const questionArgs = (instructions: string): string[] => ['--system-prompt', instructions, '--tools', '', '--no-session-persistence', '--permission-mode', 'dontAsk', ...NO_INTEGRATIONS, '--settings', '{"disableAllHooks":true}'];

/** The fixed list of tools of Chat and of a model on this PC; a project's own agent has them all. */
const toolArgs = (launch: ClaudeLaunch, windows: boolean): string[] => {
  const { area, tuning, permissions } = launch;
  if (area !== 'chat' && !tuning.local) return [];
  const tools = tuning.local ? LOCAL_TOOLS : CHAT_TOOLS;
  // In a guarded mode on Windows only PowerShell starts (see `guardedSettings`).
  const shell = windows && guarded(permissions) ? tools.replace('Bash', 'PowerShell') : tools;
  const more = permissions === 'plan' ? ',ExitPlanMode' : permissions === 'dontAsk' && !tuning.local ? ',ToolSearch' : '';
  return ['--tools', `${shell}${more}${publishes(launch) ? `,${ARTIFACT}` : ''}`];
};
/** Ask keeps Chat restricted with no MCP servers, and Isolated also drops every startup customization. */
const chatArgs = ({ area, permissions }: ClaudeLaunch): string[] => {
  if (area !== 'chat' || permissions === 'dontAsk') return [];
  return [permissions === 'isolated' ? '--safe-mode' : '--restricted'];
};

/** Only Faber's original guide and original skills are readable without a card. */
const guideAllowed = (launch: ClaudeLaunch, world: ClaudeWorld): string[] => {
  const { guide } = launch.tools;
  if (guide.kind === 'plugin' && loadsPlugins(launch)) return ['guide', ...world.originalSkills].map((name) => `Skill(faber-guide:${name})`);
  if (guide.kind !== 'index') return [];
  return ['guide', ...world.originalSkills].map((name) => `Read(${rulePath(world.paths, join(guide.dir, 'skills', name, 'SKILL.md'))})`);
};
/** What a guarded session may use without a card: Chat's web tools, Faber's own guide and the project's skills in use. */
const allowedArgs = (launch: ClaudeLaunch, world: ClaudeWorld): string[] => {
  if (!guarded(launch.permissions)) return [];
  const { web = 'off' } = launch.tuning;
  const skills = launch.tools.projectSkills;
  const allowed = [
    ...(launch.area === 'chat' && web !== 'off' ? [web === 'live' ? 'WebSearch,WebFetch' : 'WebSearch'] : []),
    ...guideAllowed(launch, world),
    // A project skill in use is one Faber wrote or the person turned on. Its name is a checked folder name (lowercase
    // letters, digits and dashes), so it cannot widen the rule.
    ...(skills?.plugin !== undefined && loadsPlugins(launch) ? skills.inUse.map((name) => `Skill(project-skills:${name})`) : []),
  ];
  return allowed.length > 0 ? ['--allowedTools', ...allowed] : [];
};

type Mode = readonly [args: string[], settings: Settings];
const isolatedSettings = ({ area }: ClaudeLaunch, world: ClaudeWorld): Mode => [
  [
    ...(area === 'project' ? ['--safe-mode', '--strict-mcp-config'] : []),
    // Restricted mode refuses bypassPermissions, so Chat keeps its lean tools with the same host policy as Projects.
    ...['--setting-sources', '', '--permission-mode', 'bypassPermissions'],
  ],
  {
    permissions: {
      blockReadsOutsideWorkingDirectories: true,
      deny: [...toolDeny(world.paths, world.env), ...UNKEPT_TOOLS],
      ask: ['Read(//**)', 'Edit(//**)', 'Bash', 'PowerShell', '*'],
    },
    sandbox: { autoAllowBashIfSandboxed: false },
    env: { ...world.paths.childEnv('.') },
    disableAllHooks: true,
  },
];
/** No sandbox, no ask rules, network on, every folder. */
const fullSettings = (launch: ClaudeLaunch, world: ClaudeWorld, own: readonly string[], servers: boolean): Mode => [
  ['--permission-mode', 'bypassPermissions', '--setting-sources', settingSources(launch)],
  {
    permissions: { deny: [...fullAccessDeny(world.paths, world.env), ...own] },
    // Scopes the process-wide allowlist to catalog sessions; inline settings beat the person's variables.
    ...(servers && { env: { CLAUDE_CODE_MCP_ALLOWLIST_ENV: '1' } }),
    ...(launch.tuning.local && { disableAllHooks: true }),
  },
];
/** Every guarded mode carries every credential deny: a person's own rule or an approval card must not open them. */
const guardedSettings = (launch: ClaudeLaunch, world: ClaudeWorld, own: readonly string[], mode: Permissions): Mode => {
  const { publishApproval, projectSettings } = launch.tuning;
  const deny = [
    ...toolDeny(world.paths, world.env),
    ...own,
    // Monitor can start commands too, but has no checked replacement protocol here.
    'Monitor',
    // The CLI's own agents can have a permission mode of their own.
    ...(publishApproval ? ['Agent', 'Task', 'TeamCreate', 'Workflow'] : []),
    ...(projectSettings ? ['EnterWorktree'] : []),
    // Every approved command runs in the Windows sandbox, where Git Bash cannot start (git-for-windows/git#6576) and
    // PowerShell can. With both on offer the agent picks the one that fails.
    ...(world.windows ? ['Bash'] : []),
    // A tool whose every call is refused costs a helper its turns: it is not offered at all.
    ...(unheardHelper(launch) ? ['Bash', 'PowerShell', ...(mode === 'plan' ? ['Edit', 'Write', 'NotebookEdit', 'ExitPlanMode'] : [])] : []),
  ];
  // Ask rules take precedence over remembered CLI grants and native auto-approval. The CLI reads the project's settings again
  // while it runs, so a skill the AI wrote could allow itself tools: the person sees each such edit, whatever the mode allows.
  const planted = ['Edit(//**/.claude/**)', 'Write(//**/.claude/**)', 'Edit(//**/.mcp.json)', 'Write(//**/.mcp.json)'];
  return [
    [
      ...['--permission-mode', permissionMode(mode), '--setting-sources', settingSources(launch)],
      ...(launch.area === 'project' ? ['--strict-mcp-config'] : []),
    ],
    {
      permissions: { deny, ask: ['Bash', 'PowerShell', ...(projectSettings ? planted : [])] },
      plansDirectory: PLAN_DRAFTS,
      sandbox: { autoAllowBashIfSandboxed: false },
      disableAllHooks: true,
      ...(world.windows && { env: { CLAUDE_CODE_USE_POWERSHELL_TOOL: '1' } }),
    },
  ];
};

const modeSettings = (launch: ClaudeLaunch, world: ClaudeWorld, servers: boolean): Mode => {
  const { permissions, tuning, tools, flags } = launch;
  const own = [...webDeny(tuning.web ?? 'off'), ...ownDeny(world, tools, permissions !== 'isolated', tuning.protected ?? [])];
  const mode = modeForClaude(permissions, flags);
  if (mode === 'isolated') return isolatedSettings(launch, world);
  return mode === 'dontAsk' ? fullSettings(launch, world, own, servers) : guardedSettings(launch, world, own, mode);
};
const settingsArgs = (launch: ClaudeLaunch, world: ClaudeWorld, servers: boolean): string[] => {
  const [args, settings] = modeSettings(launch, world, servers);
  const { tuning, permissions } = launch;
  const env = { ...settings.env };
  if (permissions !== 'dontAsk') {
    const own = (tuning.ownCopy ?? []).map(nativePath);
    settings.permissions?.deny.push(...world.dataRoots.flatMap((root) => world.paths.storeEditRules(nativePath(root), own)));
  }
  // A folder's `.claude/scheduled_tasks.json` starts requests by itself, whatever the setting sources say: with those out, so
  // is the scheduler. It comes back with them, when the person trusted the file.
  if (!settingSources(launch).includes('project')) env.CLAUDE_CODE_DISABLE_CRON = '1';
  // Undocumented: without it the CLI does not advertise the MCP Apps extension to the servers. Probe it on every CLI update
  // (docs/design/mcp-apps.md).
  if (drawsApps(launch)) env.CLAUDE_CODE_MCP_APPS_HOST = 'true';
  if (publishes(launch)) Object.assign(env, publishSettings(world.env));
  // The default model of every subagent the session starts without naming one. Not forced: a model named on the call wins.
  const team = subagentsOf(launch);
  if (team) env.CLAUDE_CODE_SUBAGENT_MODEL = team.build.model;
  // Only what Faber hands over, a trusted project's servers among it: nothing of the person's, nor of their account.
  if (!args.includes('--strict-mcp-config')) args.push('--strict-mcp-config');
  // Before a page is read the CLI asks its maker about the name of the site, whoever answers the conversation and whatever the
  // environment says (code.claude.com/docs/en/data-usage, 2026-12-23). This setting takes that question away and only that: what
  // goes with it is the maker's list of dangerous sites. A model on this PC tells nobody what it reads.
  const quiet = tuning.local && { skipWebFetchPreflight: true as const };
  // What the project switched off of the servers the CLI finds by itself: it never starts them.
  const off = theirNames(launch.tools.disabledServers, 'claude').map((serverName) => ({ serverName }));
  const denied = off.length > 0 && { deniedMcpServers: off };
  const all = tuning.local ? settings : over(launch.tools.person ?? { settings: {}, env: {} }, settings);
  return [...args, '--settings', JSON.stringify({ ...all, ...quiet, ...denied, ...(Object.keys(env).length > 0 && { env }) })];
};

/** The person's own settings with Faber's over them; the lists of rules count together, as they did when the CLI read both. */
const over = ({ settings }: PersonSetup, ours: Settings): Json => {
  const [theirs, rules] = [isObject(settings['permissions']) ? settings['permissions'] : {}, ours.permissions ?? { deny: [] }];
  const both = (kind: 'ask' | 'deny'): string[] => [...list(theirs[kind]).filter((one) => typeof one === 'string'), ...(rules[kind] ?? [])];
  const ask = both('ask');
  return { ...settings, ...ours, permissions: { ...(ours.permissions?.blockReadsOutsideWorkingDirectories ? {} : theirs), ...rules, deny: both('deny'), ...(ask.length > 0 && { ask }) } };
};

/** A trusted project's own servers. They go before Faber's: of two servers of one name the last counts. */
const projectServerArgs = (launch: ClaudeLaunch): string[] =>
  settingSources(launch).includes('project') && launch.permissions === 'dontAsk' ? (launch.tools.projectServers ?? []).flatMap((path) => ['--mcp-config', path]) : [];

/** What the person set for the process in the CLI's own settings: it wins over Faber's, as it does when the CLI reads them. */
export const personEnv = ({ tuning, instructions, helper, tools }: ClaudeLaunch): Record<string, string> =>
  tuning.local || instructions !== undefined || helper === 'aside' ? {} : (tools.person?.env ?? {});

/** What Faber says to a project's own agent, a helper or a reviewer, after the persona. */
const projectWords = (launch: ClaudeLaunch, { words }: ClaudeWorld): string => {
  const { helper, tuning, tools } = launch;
  return [
    words.projectDetails(tuning, launch.verify, helper === 'is' || helper === 'reviewer'),
    unheardHelper(launch) ? words.NO_SHELL : '',
    tools.startCard === undefined ? '' : `\n\n${tools.startCard}`,
    helper === 'offers' ? words.HELPERS : '',
    launch.progress ? words.BIGGER_OFFER : '',
    launch.progress && tuning.assumptions ? words.ASSUMPTIONS : '',
    launch.leads ? words.LEADS : '',
  ].join('');
};
const sessionWords = (launch: ClaudeLaunch, world: ClaudeWorld): string => {
  const { tuning, area } = launch;
  const card = area === 'project' ? launch.tools.startCard : undefined;
  const input = {
    tuning,
    ...(launch.userName !== undefined && { name: launch.userName }),
    ...(launch.research !== undefined && { research: launch.research }),
  };
  if (tuning.local) return world.words.local(input, area === 'project', launch.helper === 'offers') + (card === undefined ? '' : `\n\n${card}`);
  if (tuning.benchPersonaOff) return card ?? '';
  return world.words.personaWith(input, draws(launch), publishes(launch) ? world.words.PAGES : '') + (area === 'project' ? projectWords(launch, world) : '');
};
/** What of the person's instructions a command line still holds beside everything else. */
const WORDS_LIMIT = 12_000;
const wordArgs = (launch: ClaudeLaunch, world: ClaudeWorld): string[] => {
  const { tuning, tools, area, permissions, flags, groupInstructions } = launch;
  const args: string[] = [];
  let words = sessionWords(launch, world);
  if (groupInstructions !== undefined && !tuning.benchPersonaOff) {
    words += `\n\nThe person's instructions for this chat group:\n${groupInstructions}`;
  }
  const project = permissions === 'isolated' ? undefined : tools.projectInstructions;
  const mine = launch.modelInstructions;
  // It takes one such file; a command line on Windows would not hold a long text.
  const file = project !== undefined && mine ? mine.withProject : (mine?.file ?? project);
  // The two flags together need 2.1.283; `--autocompact` came later, so a CLI that lists it takes both.
  if (file !== undefined && flags.autocompact) {
    args.push('--append-system-prompt-file', file);
    // A resumed session keeps the words it recorded until it compacts: one begun before the person's came this way, or before
    // they changed them, would go on without.
    if (flags.promptSnapshot && !tuning.local) args.push('--system-prompt-snapshot', 'off');
  }
  else {
    if (mine) words += `\n\n${cutUnits(mine.text, WORDS_LIMIT)}`;
    if (mine?.file !== undefined && mine.text.length > WORDS_LIMIT) words += `\n\nThese instructions go on in ${mine.file}: read that file before you work.`;
    if (project !== undefined) words += area === 'project' ? "\n\nBefore working, read the project's own instructions: CLAUDE.md, or AGENTS.md without one." : '';
    if (project !== undefined && tools.person) words += `\n\nBefore working, read the person's instructions in ${project}.`;
  }
  // On this PC Faber's words stand alone, without the CLI's own ahead of them.
  if (words !== '') args.push(tuning.local ? '--system-prompt' : '--append-system-prompt', words);
  return args;
};

const serverEntry = ({ remote, command, args, env }: ServerLaunch): Json =>
  remote ? { type: 'http', url: remote.url, headers: remote.headers } : { type: 'stdio', command, args, env };
/** Faber's own server, answered by the driver over stdio, and the catalog's and the person's beside it. */
const serverArgs = (launch: ClaudeLaunch, servers: readonly ServerLaunch[]): string[] => {
  const faber = anyTool(mcpTools(launch));
  if (servers.length === 0) return faber ? ['--mcp-config', CLAUDE_MCP_CONFIG] : [];
  const own = (faber ? JSON.parse(CLAUDE_MCP_CONFIG).mcpServers : {}) as Json;
  const all = { ...own, ...Object.fromEntries(servers.map((server) => [server.name, serverEntry(server)])) };
  return ['--mcp-config', JSON.stringify({ mcpServers: all })];
};

/** The reading subagent, kept to reading, on the reading model. */
const readingAgent = ({ read }: Subagents): Json => ({
  Explore: {
    description:
      'Fast read-only agent for searching and reading a codebase: finds files by pattern, searches code for keywords, reads files and answers questions about them. Use it for wide searches and reading many files.',
    prompt:
      'You are a read-only search agent. Find and read what the task asks for with Glob, Grep and Read, then report what you found: the files and lines that matter and short excerpts, never whole files. Never create, change or delete a file.',
    tools: ['Read', 'Grep', 'Glob'],
    disallowedTools: ['Bash', 'PowerShell', 'Edit', 'Write', 'NotebookEdit'],
    model: read.model,
    ...(read.effort !== undefined && { effort: read.effort }),
  },
});
const pluginArgs = (launch: ClaudeLaunch): string[] => {
  const { tools, area, permissions, flags } = launch;
  const catalog = area === 'project' && offersTools(area, permissions) && flags.pluginDir ? tools.plugin : undefined;
  const guide = tools.guide.kind === 'plugin' && loadsPlugins(launch) ? tools.guide.dir : undefined;
  // The CLI never reads `.agents/skills`, and its own project folder stays out with the project's settings, so the checked
  // copies under Faber's data are the only way in.
  const skills = loadsPlugins(launch) ? tools.projectSkills?.plugin : undefined;
  return [catalog, guide, skills].filter((dir) => dir !== undefined).flatMap((dir) => ['--plugin-dir', dir]);
};

/** A conversation of the person's, a helper or a reviewer. */
const sessionArgs = (launch: ClaudeLaunch, world: ClaudeWorld): string[] => {
  const { tools, helper } = launch;
  const offered = offersServers(launch.area, launch.permissions) ? [...tools.servers, ...tools.own.servers] : [];
  const servers = offered.filter((server) => !tools.disabledServers.includes(server.name));
  const team = launch.flags.agents ? subagentsOf(launch) : undefined;
  return [
    ...toolArgs(launch, world.windows),
    ...chatArgs(launch),
    ...allowedArgs(launch, world),
    ...settingsArgs(launch, world, servers.length > 0),
    ...wordArgs(launch, world),
    ...projectServerArgs(launch),
    ...serverArgs(launch, servers),
    ...pluginArgs(launch),
    ...(team ? ['--agents', JSON.stringify(readingAgent(team))] : []),
    // The CLI echoes each line it is given when it takes it in, so a line the person wrote while it works is known to be read.
    '--replay-user-messages',
    ...(helper === 'is' || helper === 'reviewer' ? ['--no-session-persistence'] : []),
  ];
};

export const claudeArgs = (launch: ClaudeLaunch, world: ClaudeWorld): string[] => {
  const aside = launch.helper === 'aside';
  const own = !aside && launch.instructions === undefined;
  // Every start names its model and effort, never the CLI's own pick.
  const model = launch.model || world.defaultModel;
  // How hard a model on this PC thinks is its own setting. The CLI names an effort in every request, which wins over the one its
  // engine was started with (checked 2026-12-30): only here does it count.
  const effort = launch.tuning.local ? launch.tuning.local.effort : launch.effort || EFFORT;
  const window = own && launch.flags.autocompact && !launch.tuning.local ? autocompactTokens(model) : undefined;
  return [
    ...['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages'],
    '--exclude-dynamic-system-prompt-sections',
    // The host answers the CLI's permission requests over stdio, Full access included: a question the agent asks the person is
    // a card in every mode.
    ...['--permission-prompt-tool', 'stdio'],
    ...(launch.temporary ? ['--no-session-persistence'] : []),
    ...(aside ? asideArgs(launch, world) : launch.instructions === undefined ? sessionArgs(launch, world) : questionArgs(launch.instructions)),
    // An older CLI that does not list the flag would refuse to start with it.
    ...(window === undefined ? [] : ['--autocompact', `${window / 1000}k`]),
    ...['--model', model],
    ...(effort ? ['--effort', effort] : []),
    ...(launch.resume === undefined ? [] : ['--resume', launch.resume]),
  ];
};

/** Whether a rewind point names one place of a Claude Code session: `valid` of src/core/points.ts. */
export type PointCheck = (point: NativePoint) => boolean;
/** The arguments of a session that goes on from an earlier point of another. */
export const claudeForkArgs = (launch: ClaudeLaunch, world: ClaudeWorld, point: NativePoint, supported: boolean, valid: PointCheck): string[] => {
  const roles: readonly Helper[] = ['off', 'offers'];
  const { entry } = point.cursor;
  if (!supported || !valid(point) || !entry || launch.instructions !== undefined || !roles.includes(launch.helper)) {
    throw new Error('error.sessionLost');
  }
  return [...claudeArgs({ ...launch, resume: point.session }, world), '--fork-session', `--resume-session-at=${entry}`];
};

/**
 * What a session's process gets: its private pages, and in a project what makes it start with less text nobody uses. On the process and never in
 * `--settings`, which wins over the person's own settings; `own` says which names they set.
 */
export const leanEnv = (launch: ClaudeLaunch, own: (name: string) => boolean): Record<string, string> => {
  const { area, instructions, helper, tuning } = launch;
  const pages = publishes(launch) ? PUBLISH_ENV : {};
  const kept = (set: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(set).filter(([name]) => !own(name)));
  if (area !== 'project' || instructions !== undefined || helper === 'aside' || tuning.local) return kept(pages);
  const reviews = helper === 'reviewer';
  const once = (reviews || helper === 'is') && !own('ENABLE_PROMPT_CACHING_1H');
  return kept({
    ...pages,
    // Faber's helpers and conversations do what the CLI's workflows do, within limits the person sees.
    CLAUDE_CODE_DISABLE_WORKFLOWS: '1',
    // One job and no return, so the hour's higher price buys nothing.
    ...(once && { CLAUDE_CODE_PROMPT_CACHE_TTL: '5m' }),
    // Over this many letters the list of skills keeps names alone: elsewhere it would hide what Faber's guides are for.
    ...(reviews && { SLASH_COMMAND_TOOL_CHAR_BUDGET: '2000' }),
  });
};

const valuesOf = (args: readonly string[], flag: string): string[] => args.flatMap((arg, i) => (arg === flag ? [args[i + 1] ?? ''] : []));
/** The servers in an `--mcp-config` value; none when it is not one. */
export const serversIn = (config: string): Json => {
  try {
    const servers = (JSON.parse(config) as Json).mcpServers;
    return isObject(servers) ? servers : {};
  } catch {
    return {};
  }
};
/**
 * What this start passed of the parts the update sentinels read: the guide as a plugin and Faber's own tool server. Read from
 * the arguments themselves, so a fork or an aside judges what it really got.
 */
export const startAsked = (args: readonly string[], { tools }: ClaudeLaunch): { readonly guide: boolean; readonly tools: boolean } => ({
  guide: tools.guide.kind === 'plugin' && valuesOf(args, '--plugin-dir').includes(tools.guide.dir),
  tools: valuesOf(args, '--mcp-config').some((config) => isObject(serversIn(config).faber)),
});
