import { readCommand, type CommandKind, type CommandRead } from './commands.ts';
import { prettyModel } from './models.ts';
import { findingBlocks, type Change, type ChangedLine, type Message, type ReviewFinding, type ReviewRound, type ToolUse, type Vendor } from './api.ts';
import { catalogName, lang, skillName, t } from './i18n.ts';
import { serverCall } from '../src/shared/server_use.ts';
import { skillsNamed } from '../src/shared/skill_use.ts';
import { readsIn } from './language.ts';
import type { Key } from './locales/en.ts';

export type { Change, ChangedLine };

// How a turn's work log reads on screen: reasoning summaries as separate short paragraphs and tool rows as a label plus
// the command itself. The engine keeps what the CLI sent; the tidying lives here so older conversations get it too.

export interface ThinkingPart {
  text: string;
  title: boolean;
}

/** Reasoning summaries arrive as `**Title**` blocks glued together; split them, drop the markers, mark the titles. */
export function thinkingParts(text: string): ThinkingPart[] {
  return text
    .replace(/\*\*\s*\*\*/g, '**\n\n**')
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const bare = part.replace(/\*\*/g, '').trim();
      return { text: bare, title: /^\*\*[^*]+\*\*$/.test(part) };
    })
    .filter((part) => part.text);
}

const SHELLS = new Set(['powershell', 'pwsh', 'cmd', 'bash', 'zsh']);
const WRAPPED = /^\s*(?:"([^"]+)"|(\S+))\s+(?:-No\w+\s+)*(?:-Command|-c|-lc|\/c)\s+([\s\S]+)$/i;
const BOILERPLATE = /^(?:\s*(?:\[Console\]::OutputEncoding\s*=\s*[^;]+|\$OutputEncoding\s*=\s*[^;]+|chcp(?:\.com)?\s+\d+(?:\s*>\s*\$null|\s*>\s*NUL)?|\$env:(?:RUSTUP_HOME|CARGO_HOME|PATH)\s*=\s*(?:'[^']*'|"[^"]*"|[^\s;]+)|export\s+(?:RUSTUP_HOME|CARGO_HOME|PATH)=(?:'[^']*'|"[^"]*"|[^\s;]+))\s*(?:;|&&)\s*)+/i;

function stripBoilerplate(cmd: string): string {
  const stripped = cmd.replace(BOILERPLATE, '').trim();
  return stripped || cmd;
}
// Every step reads as what it does, in plain words: Codex names its item kinds in camelCase and Claude Code names its
// tools, and both map to the same words. A tool missing here keeps its own name.
const KINDS: Record<string, Key> = {
  commandExecution: 'tool.command',
  fileChange: 'tool.fileChange',
  webSearch: 'tool.webSearch',
  mcpToolCall: 'tool.mcp',
  Bash: 'tool.command',
  PowerShell: 'tool.command',
  Read: 'tool.read',
  Write: 'tool.write',
  Edit: 'tool.edit',
  MultiEdit: 'tool.edit',
  NotebookEdit: 'tool.edit',
  Glob: 'tool.glob',
  Grep: 'tool.grep',
  WebSearch: 'tool.webSearch',
  Artifact: 'tool.artifact',
  MakePicture: 'tool.makePicture',
  imageGeneration: 'tool.makePicture',
  WebFetch: 'tool.webFetch',
  Browser: 'tool.browse',
  Conversation: 'tool.conversation',
  Agent: 'tool.agent',
  Helper: 'tool.agent',
  Review: 'review.kind',
  Task: 'tool.agent',
  TodoWrite: 'tool.plan',
  ExitPlanMode: 'tool.showPlan',
  AskUserQuestion: 'tool.ask',
  // The larger-version offer is a question to the person, shown as the card it draws.
  OfferBigger: 'tool.ask',
  ToolSearch: 'tool.toolSearch',
};
/** A tool the person added that searches the web (`mcp__server__search_web_pages`) reads and counts as the CLI's own search. */
export const nameOf = (tool: ToolUse): string => (/^mcp__.+__.*(web_?search|search_?(the_?)?web(?!hook))/i.test(tool.name) ? 'WebSearch' : tool.name);
/** Claude Code's call that starts a subagent; it reads as the few words it was given. */
const SUBAGENT = new Set(['Agent', 'Task']);
/** The words of a step that ended, where they differ from the words of one at work. */
const PAST: Partial<Record<Key, Key>> = {
  'tool.command': 'step.command',
  'tool.fileChange': 'step.fileChange',
  'tool.webSearch': 'step.webSearch',
  'tool.artifact': 'step.artifact',
  'tool.makePicture': 'step.makePicture',
  'tool.mcp': 'step.mcp',
  'tool.tool': 'step.mcp',
  'tool.read': 'step.read',
  'tool.write': 'step.write',
  'tool.edit': 'step.edit',
  'tool.glob': 'step.glob',
  'tool.grep': 'step.grep',
  'tool.webFetch': 'step.read',
  'tool.browse': 'step.browse',
  'tool.toolSearch': 'step.toolSearch',
  'tool.plan': 'step.plan',
  'tool.showPlan': 'step.showPlan',
  'tool.verify': 'step.verify',
  'tool.verifyFull': 'step.verifyFull',
  'tool.map': 'step.map',
  'tool.memorySearch': 'step.memorySearch',
  'tool.catalog': 'step.catalog',
  'tool.quota': 'step.quota',
};

export interface ToolRow {
  label: string;
  detail: string;
}

const SHELL_TOOLS = new Set(['Bash', 'PowerShell', 'commandExecution']);
/** The words for what a command does, where a step of its own kind already has them. */
const SAME_WORDS: Partial<Record<CommandKind, Key>> = { command: 'tool.command', edit: 'tool.edit', search: 'tool.grep', read: 'tool.read', list: 'tool.glob' };

/** The command a step ran, as it is: without the shell that wraps it (Codex) and the lines that only set the encoding. Empty
 * for a step that is no command. */
export function commandOf(tool: ToolUse): string {
  if (!SHELL_TOOLS.has(tool.name)) return '';
  const raw = detailOf(tool.input);
  const wrapped = WRAPPED.exec(raw);
  const exe = (wrapped?.[1] ?? wrapped?.[2] ?? '').split(/[\\/]+/).pop()!.replace(/\.exe$/i, '').toLowerCase();
  if (wrapped && (exe === 'sh' || SHELLS.has(exe))) {
    let rest = wrapped[3]!.trim();
    if (rest.length > 1 && rest.startsWith('"') && rest.endsWith('"')) rest = rest.slice(1, -1).replace(/\\"/g, '"');
    else if (rest.length > 1 && rest.startsWith("'") && rest.endsWith("'")) rest = rest.slice(1, -1).replace(/''/g, "'");
    return stripBoilerplate(rest);
  }
  // The path of the program is the only part Codex escapes twice.
  return stripBoilerplate(raw.replace(/^"([^"]+)"/, (_, path: string) => `"${path.replace(/\\\\/g, '\\')}"`));
}

/** What a command's own few words must not leave unsaid ("Run the tests" on a line that also pushes): what it sent, saved,
 * installed or deleted, and a command that by its words publishes or throws work away. */
const HEAVY: readonly CommandKind[] = ['push', 'commit', 'install', 'delete'];
const HEAVY_WORDS = /\b(?:publish|deploy|release|merge|drop)\b|--(?:hard|force)\b/i;
function heavy(read: CommandRead): string {
  const did = HEAVY.filter((kind) => kind === read.kind || read.also.includes(kind)).map((kind) => t(`step.also.${kind as 'push' | 'commit' | 'install' | 'delete'}`));
  const ran = [read.kind === 'command' ? read.target : '', ...read.more].filter((text) => HEAVY_WORDS.test(text));
  if (ran.length) did.push(t('step.also.ran', { command: ran.join(', ') }));
  return did.join(', ');
}

/** A command as a sentence: the AI's own few words about it when they read in the language of the screen, else what Faber
 * reads in the command. One it cannot read stays a command with its text. */
function commandRow(tool: ToolUse, say: (key: Key) => string): ToolRow {
  const command = commandOf(tool);
  const own = (tool.input as { description?: unknown } | undefined)?.description;
  const read = readCommand(command);
  if (typeof own === 'string' && own.trim() && readsIn(own, lang())) return { label: own.trim(), detail: read ? heavy(read) : '' };
  if (!read) return { label: say('tool.command'), detail: command };
  const besides = [...read.also.map((kind) => t(`step.also.${kind as 'push' | 'commit' | 'install' | 'delete' | 'edit'}`)), ...(read.more.length ? [t('step.also.ran', { command: read.more.join(', ') })] : [])];
  const also = besides.length ? t('step.also', { what: besides.join(', ') }) : '';
  const same = SAME_WORDS[read.kind];
  const label = same ? say(same) : say(`tool.cmd.${read.kind as Exclude<CommandKind, 'command' | 'edit' | 'search' | 'read' | 'list'>}`);
  return { label, detail: [read.target, also].filter(Boolean).join(' · ') };
}

function detailOf(input: unknown): string {
  if (typeof input === 'string') return input;
  if (Array.isArray(input)) return input.map((c) => (c as { path?: string })?.path).filter(Boolean).join(', ');
  const o = input as Record<string, unknown> | undefined;
  const detail = o && (o.query ?? o.url ?? o.target ?? o.file_path ?? o.notebook_path ?? o.command ?? o.pattern ?? o.skill ?? o.plan);
  return typeof detail === 'string' ? detail.replace(/^https?:\/\//, '') : '';
}

/** Whose tools a search for tools asked for: the servers by name, without Faber's own. */
function toolOwners(input: unknown): string {
  const query = (input as { query?: unknown } | undefined)?.query;
  if (typeof query !== 'string') return '';
  if (!query.startsWith('select:')) return query;
  const owners = query.slice(7).split(',').map((name) => /^mcp__(.+?)__/.exec(name.trim())?.[1] ?? '').filter((name) => name && name !== 'faber');
  return [...new Set(owners)].join(', ');
}

function shownPath(path: string, folder?: string): string {
  const value = path.replace(/\\/g, '/');
  const base = folder?.replace(/\\/g, '/').replace(/\/+$/, '') || (folder?.startsWith('/') ? '/' : '');
  // Windows paths, on a drive or a network share (`\\server\share`), ignore letter case; others keep it.
  const windows = (/^[a-z]:\//i.test(value) && /^[a-z]:(?:\/|$)/i.test(base)) || (value.startsWith('//') && base.startsWith('//'));
  const compare = (s: string) => windows ? s.toLowerCase() : s;
  const prefix = base === '/' ? base : `${base}/`;
  if (base && compare(value).startsWith(compare(prefix))) return value.slice(prefix.length);
  if (!/^(?:[a-z]:\/|\/)/i.test(value)) return value;
  return value.split('/').filter(Boolean).slice(-2).join('/');
}

export function toolRow(tool: ToolUse, done = false, folder?: string): ToolRow {
  // A step that ended reads in the past ("Read", "Ran"), one still at work in the present ("Reading", "Running").
  const say = (key: Key) => t(done ? PAST[key] ?? (key.startsWith('tool.cmd.') ? (`step.${key.slice(5)}` as Key) : key) : key);
  // Opening a skill reads as that, by its name, whether the AI has a tool for it or reads its file with a command.
  const skills = skillsNamed(tool);
  if (skills.length) {
    const read = SHELL_TOOLS.has(tool.name) ? readCommand(commandOf(tool)) : undefined;
    return { label: t(done ? 'step.skill' : 'tool.skill', { n: skills.length }), detail: [skills.map(skillName).join(', '), read ? heavy(read) : ''].filter(Boolean).join(' · ') };
  }
  if (SHELL_TOOLS.has(tool.name)) return commandRow(tool, say);
  // Which tools it got ready says nothing to a person beyond whose they are.
  if (tool.name === 'ToolSearch') return { label: say('tool.toolSearch'), detail: toolOwners(tool.input) };
  // A server the AI opened by itself, or a tool of it called through Faber, reads as the AI's own would.
  const served = serverCall(tool);
  if (served?.opens) return { label: t(done ? 'step.serverOpen' : 'tool.serverOpen', { name: catalogName(served.server) }), detail: served.why && readsIn(served.why, lang()) ? served.why : '' };
  if (served) return served.tool ? toolRow({ ...tool, name: `mcp__${served.server}__${served.tool}`, input: served.input }, done, folder) : { label: say('tool.toolSearch'), detail: catalogName(served.server) };
  if (tool.name === 'Settings') {
    const value = (tool.input && typeof tool.input === 'object' ? tool.input as Record<string, unknown> : {}).web_search;
    return { label: say('tool.settingsWebSearch'), detail: value === 'off' || value === 'cached' || value === 'live' ? say(`set.webSearch.${value}`) : '' };
  }
  const input = tool.input as { description?: unknown; title?: unknown; id?: unknown; level?: unknown; kind?: unknown; query?: unknown; install?: unknown; set_enabled?: unknown; remove?: unknown } | undefined;
  // The check a conclusion named, run again by Faber itself (`proof::OWN_RUN`): neither the quick checks nor all of them.
  if (tool.name === 'Verify' && tool.id.startsWith('faber-check-')) return { label: t('step.verifyNamed'), detail: '' };
  // Faber's checks (R190) read as what they run, with nothing after: the folder is the conversation's own.
  if (tool.name === 'Verify') return { label: say(input?.level === 'full' ? 'tool.verifyFull' : 'tool.verify'), detail: '' };
  // The project map (R146) reads as reading it, with what was looked up.
  if (tool.name === 'Map') return { label: say('tool.map'), detail: [input?.kind, input?.query].filter((v) => typeof v === 'string' && v).join(' ') };
  // Faber's two read-only lookups: the limits of the AIs (nothing after) and a catalog search (with its words).
  if (tool.name === 'CreativeJudge') return { label: say('tool.creativeJudge'), detail: '' };
  if (tool.name === 'Quota') return { label: say('tool.quota'), detail: '' };
  // A search of the project's own past conversations and notes reads as that, with its words.
  if (tool.name === 'MemorySearch') return { label: say('tool.memorySearch'), detail: typeof input?.query === 'string' ? input.query : '' };
  // With an id to install it reads as installing, with the id; the person's card comes before anything is installed.
  if (tool.name === 'Catalog' && typeof input?.remove === 'string') return { label: say('tool.catalogRemove'), detail: input.remove };
  if (tool.name === 'Catalog' && typeof input?.install === 'string') return { label: say('tool.catalogInstall'), detail: input.install };
  if (tool.name === 'Catalog' && input?.set_enabled && typeof input.set_enabled === 'object') {
    const change = input.set_enabled as Record<string, unknown>;
    return { label: t(change.enabled === true ? 'tool.catalogEnable' : 'tool.catalogDisable'), detail: typeof change.id === 'string' ? change.id : '' };
  }
  if (tool.name === 'Catalog') return { label: say('tool.catalog'), detail: typeof input?.query === 'string' ? input.query : '' };
  // Its page tool also reads, lists and answers comments: only making a page reads as one.
  if (tool.name === 'Artifact' || tool.name === 'mcp__claude-artifacts__publish_files') {
    const { action, title, description } = (tool.input ?? {}) as Record<string, unknown>;
    const makes = action === undefined || action === 'publish';
    return { label: say(makes ? 'tool.artifact' : 'tool.tool'), detail: [title, description].find((v): v is string => typeof v === 'string') ?? '' };
  }
  if (tool.name === 'MakePicture') return { label: say('tool.makePicture'), detail: typeof (tool.input as { path?: unknown } | undefined)?.path === 'string' ? (tool.input as { path: string }).path.split(/[\\/]/).pop()! : '' };
  // Its own context, and compacting or clearing it, read as what they are, with nothing after.
  const action = tool.name === 'Conversation' ? (tool.input as { action?: unknown } | undefined)?.action : undefined;
  if (action === 'compact' || action === 'clear' || action === 'context') return { label: say(`tool.${action}`), detail: '' };
  // A conversation the agent starts reads as its title; one it reads back, as its id.
  const named = SUBAGENT.has(tool.name) ? input?.description : tool.name === 'Helper' ? input?.title : tool.name === 'Conversation' ? (input?.title ?? input?.id) : undefined;
  // A helper's few words show only in the person's language (task 130); its own view keeps them.
  if (isAgentCall(tool) && !(typeof named === 'string' && readsIn(named, lang()))) return { label: say(KINDS[tool.name]!), detail: '' };
  const fileDetail = tool.name === 'fileChange' ? filesOf(tool).join(', ') : detailOf(tool.input);
  const raw = typeof named === 'string' ? named : fileDetail;
  const camel = /^[a-z]+[A-Z]/.test(tool.name);
  // An MCP tool (`mcp__server__tool`) reads as using a tool, with whose it is and its own words when the call names nothing else.
  const mcp = /^mcp__(.+?)__(.+)$/.exec(tool.name);
  const known = KINDS[nameOf(tool)];
  const label = known ? say(known) : mcp ? say('tool.mcp') : camel ? say('tool.tool') : tool.name;
  if (mcp && !raw) return { label, detail: `${mcp[1]!} · ${mcp[2]!.replace(/[_-]+/g, ' ').trim()}` };
  const inputObject = tool.input && typeof tool.input === 'object' && !Array.isArray(tool.input) ? tool.input as Record<string, unknown> : undefined;
  const isFile = tool.name === 'fileChange' || (!!inputObject && inputObject.query == null && inputObject.url == null && inputObject.target == null && (typeof inputObject.file_path === 'string' || typeof inputObject.notebook_path === 'string'));
  return { label, detail: folder !== undefined && isFile ? filesOf(tool).map((path) => shownPath(path, folder)).join(', ') : raw };
}

/** One line for a row or a status: newlines folded, the middle cut so the start and the end both stay readable. */
export function middle(text: string, max = 96): string {
  const line = text.replace(/\s+/g, ' ').trim();
  if (line.length <= max) return line;
  const head = Math.ceil((max - 1) * 0.6);
  return `${line.slice(0, head)}…${line.slice(line.length - (max - 1 - head))}`;
}

export const toolLine = (tool: ToolUse, folder?: string): string => {
  const row = toolRow(tool, false, folder);
  return row.detail ? `${row.label} · ${middle(row.detail)}` : row.label;
};

// Steps of one kind in a row read as one phrase with a count ("Changing 3 files"), opening into the single steps. A tool not
// listed here (a tool server's, a plan, a question) is always its own step.
/** The counts only a run's summary makes, out of what its commands did. */
const COMMAND_COUNTS = { look: true, test: true, check: true } as const;
type SummaryKind = GroupKind | keyof typeof COMMAND_COUNTS | 'skill';
const COMMAND_GROUPS: Partial<Record<CommandKind, keyof typeof COMMAND_COUNTS>> = { read: 'look', list: 'look', search: 'look', changes: 'look', test: 'test', build: 'check', check: 'check' };
type GroupKind = 'change' | 'read' | 'page' | 'search' | 'web' | 'command';
const GROUPED: Record<string, GroupKind> = {
  Edit: 'change', MultiEdit: 'change', NotebookEdit: 'change', Write: 'change', fileChange: 'change',
  Read: 'read', WebFetch: 'page', Glob: 'search', Grep: 'search', WebSearch: 'web', webSearch: 'web',
  Bash: 'command', PowerShell: 'command', commandExecution: 'command',
};

/** The kind a step counts under; one that opened a skill stands by itself, under the skill's name. */
const groupOf = (tool: ToolUse): GroupKind | undefined => (skillsNamed(tool).length ? undefined : GROUPED[nameOf(tool)]);

/** One step, or two or more of one kind in a row (`kind` and `n`, how many things the phrase counts). */
export interface StepGroup {
  tools: ToolUse[];
  kind?: GroupKind;
  n: number;
}

/** The files a step names: Claude Code's `file_path`, Codex's list of changes or its changes keyed by path. */
export function filesOf(tool: ToolUse): string[] {
  const input = tool.input as Record<string, unknown> | unknown[] | null | undefined;
  if (Array.isArray(input)) return input.map((c) => (c as { path?: unknown } | null)?.path).filter((p): p is string => typeof p === 'string');
  if (!input || typeof input !== 'object') return [];
  const one = input.file_path ?? input.notebook_path;
  return typeof one === 'string' ? [one] : tool.name === 'fileChange' ? Object.keys(input) : [];
}

/** What a phrase counts: files for file steps (the same file twice is one), steps for anything else. */
function countOf(kind: GroupKind, tools: ToolUse[]): number {
  if (kind !== 'change' && kind !== 'read') return tools.length;
  return new Set(tools.flatMap((tool) => { const files = filesOf(tool); return files.length ? files : [`#${tool.id}`]; })).size;
}

const groupPhrase = (kind: GroupKind, n: number) => t(`tool.group.${kind}`, { n });

/** The steps in order, a run of one kind that touches at least two things as one group. A run that counts only one thing
 * (three edits to one file) stays as the single steps. */
export function groupSteps(tools: ToolUse[]): StepGroup[] {
  const runs: ToolUse[][] = [];
  for (const tool of tools) {
    const last = runs.at(-1);
    const kind = groupOf(tool);
    if (kind && last && groupOf(last[0]!) === kind) last.push(tool);
    else runs.push([tool]);
  }
  return runs.flatMap((run) => {
    const kind = groupOf(run[0]!);
    const n = kind ? countOf(kind, run) : 0;
    return kind && run.length > 1 && n >= 2 ? [{ tools: run, kind, n }] : run.map((tool) => ({ tools: [tool], n: 1 }));
  });
}

/** What a group is called: its phrase with the count. */
export const groupLabel = (group: StepGroup): string => (group.kind ? groupPhrase(group.kind, group.n) : '');

/** The living sentence for a step: inside a group it reads the group so far and then the step ("Reading 3 files · a.ts"), so
 * a burst of reads does not flash by file name; anywhere else it is the step's own line. */
export function stepLine(groups: StepGroup[], tool: ToolUse, folder?: string): string {
  const group = groups.find((g) => g.kind && g.tools.some((s) => s.id === tool.id));
  if (!group) return toolLine(tool, folder);
  const n = countOf(group.kind!, group.tools.slice(0, group.tools.findIndex((s) => s.id === tool.id) + 1));
  if (n < 2) return toolLine(tool, folder);
  const { detail } = toolRow(tool, false, folder);
  return detail ? `${groupPhrase(group.kind!, n)} · ${middle(detail)}` : groupPhrase(group.kind!, n);
}

/** A piece of work the agent handed on: a subagent of its own CLI (`Agent`, `Task`), or a helper from the other AI (`Helper`,
 * Faber's own tool, R161). */
/** A call of the plan, the now line, the closing box (task 017) or a view: drawn as themselves, never as a step (a view's
 * source is the AI's code, never shown; `FaberView` is the view tool of older conversations). */
export const isProgressCall = (tool: ToolUse): boolean => ['Plan', 'Status', 'WrapUp', 'ShowView', 'ViewGuide', 'FaberView'].includes(tool.name);

export const isAgentCall = (tool: ToolUse): boolean => SUBAGENT.has(tool.name) || tool.name === 'Helper' || tool.name === 'Review';

/** Why the rounds stopped, as the engine keeps it (a locale key), or nothing while they go on. */
export const reviewStop = (review: NonNullable<Message['review']>): string => review.stop ?? '';

export interface AgentStep {
  call: ToolUse;
  review?: ReviewRound;
  /** The task that handed it work, when that task is in this reply. */
  parent?: { id: string; title: string };
  /** Its name on screen: the few words it was given when they read in the person's language, else "Helper 1", "Helper 2"…
   * by its place among the reply's helpers (task 130). Faber never guesses a translation. */
  title: string;
  /** The few words the CLI or the agent gave it, as they came; empty when none. Its view shows them when `title` differs. */
  named: string;
  /** What it was called for, in a few words ("looks things up"). */
  why: string;
  /** One of the AIs that read the changes for a review. */
  reviewer: boolean;
  /** The kind of subagent (`Explore`, `Plan`, a person's own agent), when the agent named one; for a helper, the AI that ran it. */
  kind: string;
  /** A helper from the other AI, not a subagent of the agent's own CLI. */
  helper: boolean;
  vendor?: Vendor;
  model?: string;
  effort?: string;
  job?: string;
  /** The whole brief the agent sent it, word for word; empty when the CLI gives none (Codex names its subagents only). */
  brief: string;
  /** What the subagent ran, in order. */
  tools: ToolUse[];
  /** The ones it handed work to, by their names on screen. */
  handed: { id: string; title: string }[];
  report: string;
  /** Sent to the background: its call returned when it started, and it finishes later. */
  background: boolean;
}

// Claude Code frames a subagent's report as model output and indents every line of it (2026-10 recording).
const HANDBACK = /^\[Subagent hand-back\][\s\S]*?The report follows:\n/;

/** What Faber adds under a helper's words for the main AI alone, and why one that was stopped ended: its state says that. */
const FOR_THE_AI = /\n\nFor interrupted edits, inspect the same folder[\s\S]*$/;
const WHY_STOPPED = /(^|\n\n)The helper stopped( before it finished)?: [\s\S]*$/;

const WHYS = [[/no quota left/, 'quota'], [/billed per use/, 'billed'], [/not connected|is connected|no connected AI/i, 'absent'], [/already working/, 'busy']] as const;
/** A report as the person reads it: why a helper ended is written for the main AI, in English, and says here the same in their language. */
export const reportToRead = (text: string): string =>
  text.replace(WHY_STOPPED, (why, gap: string) => `${gap}${t(`agent.why.${WHYS.find(([said]) => said.test(why))?.[1] ?? 'other'}`)}`);

/** The subagent's report without the frame Claude Code puts around it, its lines back at their own indent. */
export function agentReport(output = '', stopped = false): string {
  output = output.replace(FOR_THE_AI, '');
  if (stopped) output = output.replace(WHY_STOPPED, '');
  const frame = HANDBACK.exec(output);
  if (!frame) return output.trim();
  return output
    .slice(frame[0].length)
    .split('\n')
    .map((line) => line.replace(/^ {2}/, ''))
    .join('\n')
    .trim();
}

/** A kind of subagent as words: the CLI's general one is "General", and a person's own agent (`code-reviewer`) reads "Code reviewer". The
 * names Explore and Plan, and the AI that ran a helper, are words already. */
export function agentKind(kind: string): string {
  if (kind === 'general-purpose') return t('agent.kind.general');
  const words = kind
    .replace(/[-_]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Where a subagent is, in one word: still at work (in the background, waiting on the person, or seemingly stuck), or how it
 * ended. A call left open after its reply ended was stopped with it, unless it was sent to the background. */
export type AgentState = 'running' | 'background' | 'waiting' | 'waitingLead' | 'stuck' | 'stopped' | 'declined' | 'done' | 'failed';
export function agentState(step: AgentStep, streaming: boolean): AgentState {
  const { ok, declined, sign } = step.call;
  if (ok === false && !declined && step.call.interrupted) return 'stopped';
  if (ok === undefined) {
    if (step.call.interrupted) return 'stopped';
    if (!streaming && (!step.call.team || step.call.team.state === 'ended')) return step.background ? 'background' : 'stopped';
    if (step.call.team?.state === 'waitingLead') return 'waitingLead';
    if (sign) return sign === 'waiting' ? 'waiting' : 'stuck';
    return step.background || !streaming ? 'background' : 'running';
  }
  if (declined) return 'declined';
  return ok ? 'done' : 'failed';
}

/** The word for where a helper is. "Done" is kept for one whose checks all passed; one that only ended reads "finished",
 * since its call returning proves nothing about its work (task 130). */
export function agentWord(step: AgentStep, streaming: boolean): Key {
  const state = agentState(step, streaming);
  const facts = step.call.facts;
  return state === 'done' && facts?.checks && !facts.failed ? 'agent.checked' : `agent.${state}`;
}

function agentBackground(tool: ToolUse, byId: Map<string, ToolUse>): boolean {
  for (let at: ToolUse | undefined = tool, hops = 0; at && hops <= byId.size; at = at.parent ? byId.get(at.parent) : undefined, hops++) {
    if ((at.input as { run_in_background?: unknown } | undefined)?.run_in_background === true) return true;
  }
  return false;
}

/** How many subagents and helpers are still at work, nested ones each counted: what a Stop would end with the turn. A reply
 * that ended (a message taken into the turn ends the one before it) still holds the background ones it sent and theirs;
 * the last Stop or error ended everything before it. */
export function helpersAtWork(messages: Message[] = []): number {
  const ended = messages.findLastIndex((m) => m.role === 'assistant' && (m.status === 'stopped' || m.status === 'error'));
  const agent = (tool: ToolUse) => SUBAGENT.has(tool.name) || tool.name === 'Helper';
  const replies = messages.slice(ended + 1).filter((m) => m.role === 'assistant');
  // Only agent calls: a long conversation's other steps are never walked. A subagent's own steps land in the reply under
  // way, so its parent may sit in an earlier one; a subagent's parent is an agent call.
  const calls = replies.flatMap((m) => (m.tools ?? []).filter(agent).map((tool) => ({ tool, streaming: m.status === 'streaming' })));
  const open = calls.filter((c) => c.tool.ok === undefined && !c.tool.interrupted);
  if (!open.length) return 0;
  const byId = new Map(calls.map((c) => [c.tool.id, c.tool]));
  return open.filter((c) => c.streaming || agentBackground(c.tool, byId)).length;
}

/** Keeps tool rows steady when only the reply's text grows. A report correction can keep its original length. */
export function sameTools(a: ToolUse[], b: ToolUse[]): boolean {
  return a.length === b.length && a.every((tool, i) => {
    const next = b[i]!;
    return tool === next || (
      tool.id === next.id && tool.name === next.name && tool.ok === next.ok && tool.sign === next.sign &&
      tool.team?.state === next.team?.state && tool.team?.name === next.team?.name && tool.team?.messages.length === next.team?.messages.length &&
      tool.interrupted === next.interrupted && tool.wordsChars === next.wordsChars &&
      tool.transcript?.pages === next.transcript?.pages && tool.transcript?.failed === next.transcript?.failed &&
      (tool.output ?? '') === (next.output ?? '')
    );
  });
}

/** Each helper's place among the agent calls of one reply, from 1: what "Helper 1" counts, and each review's among its
 * reviews. A view that reads the steps of
 * several replies passes the numbers of the reply the helper belongs to, so it has the same name everywhere. */
export function helperNumbers(tools: ToolUse[] = []): Map<string, number> {
  const placed = (reviews: boolean) => tools.filter((call) => isAgentCall(call) && (call.name === 'Review') === reviews).map((call, i): [string, number] => [call.id, i + 1]);
  return new Map([...placed(false), ...placed(true)]);
}

/** What a helper was called for, in a few words: a reviewer's part, a helper's job or a CLI subagent's kind. A person's own
 * agent (`code-reviewer`) keeps its name. */
function agentWhy(job: string): string {
  switch (job) {
    case 'read': case 'Explore': return t('agent.why.read');
    case 'build': return t('agent.why.build');
    case 'review': return t('agent.why.review');
    case 'advise': return t('agent.why.advise');
    case 'Plan': return t('agent.why.plan');
    case 'defects': return t('agent.why.defects');
    case 'skeptic': return t('agent.why.skeptic');
    case '': case 'general-purpose': return t('agent.why.general');
    default: return agentKind(job);
  }
}

/** A reviewer's answer: its five scores and what it found. */
export interface ReviewerAnswer {
  lines: number[];
  rows: Omit<ReviewFinding, 'reviewers'>[];
  /** The answer ends in the middle: the engine keeps only the start of a long one. */
  cut: boolean;
  /** What it wrote around the answer. */
  before: string;
  after: string;
}

const SEVERITIES = ['P0', 'P1', 'P2', 'P3'] as const;

/** The answer a reviewer gave as data (engine-core `review::brief`), found in the words around it, or nothing when there is
 * none. Each finding is read on its own, so an answer cut in the middle still shows the ones it holds. */
export function reviewerAnswer(text: string): ReviewerAnswer | undefined {
  const head = /\{\s*"lines"\s*:\s*\[([\d\s,]+)\]\s*,\s*"rows"\s*:\s*\[/.exec(text);
  if (!head) return undefined;
  const rows: ReviewerAnswer['rows'] = [];
  const said = (value: unknown) => (typeof value === 'string' ? value : undefined);
  const from = head.index + head[0].length;
  let end = -1;
  let start = -1;
  let depth = 0;
  let string = false;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (string) {
      if (c === '\\') i++;
      else if (c === '"') string = false;
    } else if (c === '"') string = true;
    else if (c === '{' && depth++ === 0) start = i;
    else if (c === '}' && --depth === 0) {
      try {
        const row = JSON.parse(text.slice(start, i + 1)) as Partial<ReviewFinding>;
        if (typeof row.what === 'string' && typeof row.file === 'string') rows.push({ line: Number(row.line), file: row.file, at: row.at, what: row.what, should: said(row.should) ?? '', evidence: said(row.evidence), severity: SEVERITIES.find((severity) => severity === String(row.severity).trim().toUpperCase()), visible: row.visible });
      } catch { /* a finding that is no data is left out */ }
    } else if (c === ']' && depth === 0) {
      end = text.indexOf('}', i) + 1;
      break;
    }
  }
  const words = (part: string) => part.replace(/^\s*```\w*\s*$/gm, '').trim();
  return { lines: head[1]!.split(',').map(Number), rows, cut: end <= 0, before: words(text.slice(0, head.index)), after: end > 0 ? words(text.slice(end)) : '' };
}

/** What a helper that ended came back with, as one line: a review's score and what follows from it, how many problems a
 * reviewer found, or the first words of a report. Data nobody reads (a table, code) says nothing here. */
export function agentResult(step: AgentStep): string {
  if (step.review) {
    const toFix = step.review.agreed.filter(findingBlocks).length;
    return `${t('review.score', { total: step.review.total })} · ${step.review.total >= REVIEW_TARGET ? t('review.approved') : toFix ? t('review.toFix', { n: toFix }) : t('review.noneConfirmed')}`;
  }
  if (step.call.name === 'Review') return step.call.ok === undefined ? '' : t('review.unscored');
  const answer = reviewerAnswer(step.report);
  if (answer) return answer.rows.length ? t(answer.cut ? 'agent.foundCut' : 'agent.found', { n: answer.rows.length }) : t('agent.foundNone');
  const line = step.report.split('\n').map((part) => part.trim()).find(Boolean) ?? '';
  return /^(?:[{[|<]|```|---)/.test(line) ? '' : line.replace(/^#+\s*|^[-*]\s+/, '').replace(/[*`]{1,3}(?=\S)|(?<=\S)[*`]{1,3}/g, '').replace(/(?<![\w/.])(_{1,2})([^\s_](?:[^_]*[^\s_])?)\1(?![\w/(]|\.\w)/g, '$2');
}

/** The score a review approves at (engine-core `review::TARGET`). */
export const REVIEW_TARGET = 21;

/** Each subagent, including nested ones, with its own tools. The parent keeps the handoff, the child keeps its work. */
export function agentSteps(tools: ToolUse[] = [], helperKind = '', numbers = helperNumbers(tools), rounds: ReviewRound[] = [], acts: import('./api.ts').FaberAct[] = []): AgentStep[] {
  const text = (v: unknown) => (typeof v === 'string' ? v : '');
  const byId = new Map(tools.map((tool) => [tool.id, tool]));
  const parentOf = (tool: ToolUse) => {
    let at = tool.parent ? byId.get(tool.parent) : undefined;
    for (let hops = 0; at && hops < tools.length; hops++) {
      if (at.id === tool.id) return undefined;
      if (isAgentCall(at)) return at;
      at = at.parent ? byId.get(at.parent) : undefined;
    }
    return undefined;
  };
  const namedOf = (call: ToolUse) => {
    const input = (call.input ?? {}) as Record<string, unknown>;
    return text(call.name === 'Helper' ? input.title : input.description).trim();
  };
  const titleOf = (call: ToolUse) => {
    if (call.name === 'Review') return t('review.round', { n: numbers.get(call.id) ?? 1 });
    // A reviewer is told by its place in its own review: neither the name its team gave it nor the few words Faber sends
    // with it say what it does.
    const parent = parentOf(call);
    if (parent?.name === 'Review') return t('agent.reviewer', { n: tools.filter((tool) => isAgentCall(tool) && tool.parent === parent.id).indexOf(call) + 1 });
    if (call.team?.name) return call.team.name;
    const named = namedOf(call);
    return named && readsIn(named, lang()) ? named : t('agent.numbered', { n: numbers.get(call.id) ?? 1 });
  };
  const own = new Map<string, ToolUse[]>();
  for (const tool of tools) {
    const parent = parentOf(tool);
    if (!parent) continue;
    const group = own.get(parent.id) ?? [];
    group.push(tool);
    own.set(parent.id, group);
  }
  return tools.filter(isAgentCall).map((call) => {
    const input = (call.input ?? {}) as Record<string, unknown>;
    const helper = call.name === 'Helper';
    const parent = parentOf(call);
    const act = acts.find((a) => a.kind === 'helper' && a.params?.call === call.id);
    // A helper's model is in its act; a CLI subagent's is the one Faber set for its role.
    const model = act?.actor.who === 'ai' ? act.actor.model : call.runsOn?.model;
    const job = act?.params?.job;
    const jobWord = job === 'read' ? t('tool.read') : job === 'build' ? t('tool.write') : job === 'review' ? t('review.kind') : job === 'advise' ? t('team.job.advise') : '';
    const helperModel = model ? [jobWord, prettyModel(model), act?.params?.effort ? t(`answer.effort.${act.params.effort as 'low' | 'medium' | 'high' | 'xhigh'}`) : ''].filter(Boolean).join(' · ') : helperKind;
    const reviewer = parent?.name === 'Review';
    return {
      call,
      reviewer,
      why: call.name === 'Review' ? '' : agentWhy(reviewer ? text(input.role) || 'review' : helper ? text(call.team?.job ?? job ?? input.job) : text(input.subagent_type)),
      review: call.name === 'Review' ? rounds.find((r) => r.call === call.id) : undefined,
      parent: parent ? { id: parent.id, title: titleOf(parent) } : undefined,
      title: titleOf(call),
      named: namedOf(call),
      kind: call.name === 'Review' ? t('review.kind') : helper ? helperModel : text(input.subagent_type),
      helper,
      vendor: act?.actor.who === 'ai' ? act.actor.vendor : undefined,
      model,
      effort: act ? act.params?.effort : call.runsOn?.effort,
      job: call.team?.job ?? job,
      brief: text(helper ? input.brief : input.prompt).trim(),
      tools: own.get(call.id) ?? [],
      handed: (own.get(call.id) ?? []).filter((tool) => isAgentCall(tool) && tool.parent === call.id).map((tool) => ({ id: tool.id, title: titleOf(tool) })),
      report: agentReport(call.output, call.interrupted),
      background: agentBackground(call, byId),
    };
  });
}

/** The sites a reply opened, the one it opened last at the end, and the one it reads now (R161 step 9). Only a page read
 * names a site: a search names a query, and Codex reports its searches only. */
export interface Sources {
  hosts: string[];
  now?: string;
}

function hostOf(url: unknown): string {
  if (typeof url !== 'string') return '';
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function sourcesOf(tools: ToolUse[]): Sources {
  const hosts: string[] = [];
  let now: string | undefined;
  for (const tool of tools) {
    if (tool.name !== 'WebFetch' || tool.declined) continue;
    const host = hostOf((tool.input as { url?: unknown } | undefined)?.url);
    if (!host) continue;
    // Opened again, it moves to the end, so the one it reads now is always in view.
    const at = hosts.indexOf(host);
    if (at >= 0) hosts.splice(at, 1);
    hosts.push(host);
    if (tool.ok === undefined) now = host;
  }
  // Still loading while later ones ended, it moves to the end too, so it never falls out of the four in view.
  if (now) hosts.push(...hosts.splice(hosts.indexOf(now), 1));
  return { hosts, now };
}

const lines = (text: string) => (text ? text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n') : []);

/** Past this many lines on a side, a replacement is compared only at its ends: the longest common run is quadratic. */
const COMPARED = 400;

/** One replacement as the lines it changed: a line both sides keep, in order, is not a change. */
function replaced(before: string, after: string): ChangedLine[] {
  const a = lines(before);
  const b = lines(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const x = a.slice(start, a.length - end);
  const y = b.slice(start, b.length - end);
  const gone = (text: string) => ({ added: false, text });
  const came = (text: string) => ({ added: true, text });
  if (x.length > COMPARED || y.length > COMPARED) return [...x.map(gone), ...y.map(came)];
  // keep[i][j]: how many lines x[i..] and y[j..] keep in common.
  const keep = Array.from({ length: x.length + 1 }, () => Array.from<number>({ length: y.length + 1 }).fill(0));
  for (let i = x.length - 1; i >= 0; i--)
    for (let j = y.length - 1; j >= 0; j--) keep[i]![j] = x[i] === y[j] ? keep[i + 1]![j + 1]! + 1 : Math.max(keep[i + 1]![j]!, keep[i]![j + 1]!);
  const out: ChangedLine[] = [];
  let i = 0;
  let j = 0;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) {
      i++;
      j++;
    } else if (j < y.length && (i === x.length || keep[i]![j + 1]! >= keep[i + 1]![j]!)) out.push(came(y[j++]!));
    else out.push(gone(x[i++]!));
  }
  // Removed lines read before the lines that replace them, as in a diff.
  return [...out.filter((line) => !line.added), ...out.filter((line) => line.added)];
}

/** A unified diff's own lines. Its file headers (`---`, `+++`) come before the first hunk; inside a hunk every `+` or `-`
 * line is content, even one that starts with three of them. */
function diffed(diff: string): ChangedLine[] {
  const all = lines(diff);
  let inHunk = !all.some((line) => line.startsWith('@@'));
  const out: ChangedLine[] = [];
  for (const line of all) {
    if (line.startsWith('@@')) inHunk = true;
    else if (inHunk && /^[+-]/.test(line)) out.push({ added: line[0] === '+', text: line.slice(1) });
  }
  return out;
}

/** One of Codex's file changes: a list item with its `diff`, or a value keyed by its path that holds a unified diff or,
 * for a new file, its content, directly or under its kind (`{ update: { unified_diff } }`, `{ add: { content } }`). */
function codexChange(change: unknown): ChangedLine[] {
  const o = change as Record<string, unknown> | undefined;
  if (!o || typeof o !== 'object') return [];
  const diff = o.diff ?? o.unified_diff;
  if (typeof diff === 'string') return diffed(diff);
  if (typeof o.content === 'string') return lines(o.content).map((text) => ({ added: true, text }));
  return Object.entries(o).flatMap(([kind, inner]) => (inner && typeof inner === 'object' && !Array.isArray(inner)
    ? codexChange(inner).map((line) => (kind === 'delete' ? { ...line, added: false } : line)) : []));
}

/** The lines an edit step changed: Claude Code's Edit, MultiEdit and Write, and Codex's file changes. Anything else, or an
 * edit that changed nothing, has none. The engine's own reading comes first; reading the input is for older conversations. */
export function changeOf(tool: ToolUse): Change | undefined {
  if (tool.change) return tool.change;
  const text = (v: unknown) => (typeof v === 'string' ? v : '');
  const input = tool.input as Record<string, unknown> | unknown[] | undefined;
  let changed: ChangedLine[] = [];
  if (tool.name === 'Edit' && input && !Array.isArray(input)) changed = replaced(text(input.old_string), text(input.new_string));
  else if (tool.name === 'MultiEdit' && input && !Array.isArray(input) && Array.isArray(input.edits))
    changed = (input.edits as Record<string, unknown>[]).flatMap((edit) => replaced(text(edit?.old_string), text(edit?.new_string)));
  else if (tool.name === 'Write' && input && !Array.isArray(input)) changed = lines(text(input.content)).map((line) => ({ added: true, text: line }));
  else if (tool.name === 'fileChange' && input) changed = (Array.isArray(input) ? input : Object.values(input)).flatMap(codexChange);
  if (!changed.length) return undefined;
  const added = changed.filter((line) => line.added).length;
  return { added, removed: changed.length - added, lines: changed };
}

/** A run of steps that ended, as one short line: a phrase with a count per kind, in the order the kinds first came ("Read 3
 * files · Ran 2 commands"), and the rest counted as other steps. Empty when none ended; `over` says the reply is, so a step cut with it counts too. */
export function stepsSummary(tools: ToolUse[], over = false): string {
  const ended = tools.filter((tool) => over || tool.ok !== undefined || tool.interrupted);
  const kinds: SummaryKind[] = [];
  const byKind = new Map<SummaryKind, ToolUse[]>();
  let others = 0;
  for (const tool of ended) {
    // What the person denied changed, read or ran nothing; what was cut before it ended may not have.
    const group = tool.declined || (tool.ok === undefined && !tool.interrupted) ? undefined : skillsNamed(tool).length ? 'skill' : GROUPED[nameOf(tool)];
    if (!group) {
      others++;
      continue;
    }
    // What most commands do has its own count: "ran 18 commands" says nothing about the work.
    const did = group === 'command' ? readCommand(commandOf(tool))?.kind : undefined;
    const kind = (did && COMMAND_GROUPS[did]) ?? group;
    if (!byKind.has(kind)) {
      kinds.push(kind);
      byKind.set(kind, []);
    }
    byKind.get(kind)!.push(tool);
  }
  const phrases = kinds.map((kind) => t(`step.group.${kind}`, { n: kind === 'skill' ? new Set(byKind.get(kind)!.flatMap(skillsNamed)).size : kind in COMMAND_COUNTS ? byKind.get(kind)!.length : countOf(kind as GroupKind, byKind.get(kind)!) }));
  if (others) phrases.push(t(phrases.length ? 'step.others' : 'step.only', { n: others }));
  return phrases.join(' · ');
}

/** How many automated tests a reply's checks passed, read from the runners' own last count line (Vitest, Jest, pytest, cargo
 * and node --test print one), or undefined when a check failed or none said a count: the summary then lists the steps. */
// shortcut: one count per check command (its last count line), so a cargo run over several test binaries counts the last one; sum the lines if that matters.
export function testsPassed(tools: ToolUse[]): number | undefined {
  const latest = new Map<string, ToolUse>();
  for (const tool of tools) {
    if (!tool.check || tool.ok === undefined || tool.declined) continue;
    const command = (tool.input as { command?: unknown } | null)?.command;
    latest.set(`${tool.name}\n${typeof command === 'string' ? command.trim() : JSON.stringify(tool.input)}`, tool);
  }
  let total = 0;
  for (const tool of latest.values()) {
    if (!tool.ok) return undefined;
    const counts = [...(tool.output ?? '').matchAll(/\b(\d+) (?:tests? )?passed\b|^# pass (\d+)$/gim)];
    const last = counts.at(-1);
    if (!last) return undefined;
    total += Number(last[1] ?? last[2]);
  }
  return total || undefined;
}
