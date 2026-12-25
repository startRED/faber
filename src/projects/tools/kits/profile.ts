// The line of each installed skill in the index a session chooses from, and the index itself within its budget.
import { byteLength, byCodePoint, isBlank, isSpace, takeChars, trimEnd, words } from '../../../lib/text.ts';
import type { ToolItem } from '../../../shared/projects.ts';
import { nativePath } from '../../project/git.ts';
import { GENERIC_CAPABILITY, itemCapability, itemStack } from './selection.ts';

export const COMPACT_INDEX_BUDGET = 6_000;
/** Faber does not pick catalog skills from the words of a request: the model chooses them from this index (R601). */
export const CHOOSE = "Choose the ones that fit the request from each line's use and not parts; Faber picks none for you.";
/** Replaces the keyword detector for questions about tools: the index already answers them. */
export const ABOUT = 'A question about these skills or tools is answered from this index without loading any of them.';

export interface UsageProfile {
  readonly stack: string | undefined;
  readonly useWhen: string;
  readonly notWhen: string | undefined;
}

const HIDDEN = /[`\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/u;
const FORBIDDEN = new Set(
  'secret secrets token tokens credential credentials password passwords passwd apikey attacker exfiltrate exfiltration steal leak bypass disregard ignore override forget sudo chmod chown curl wget bash powershell zsh eval exec ssh env dotenv silently'.split(' '),
);
const PHRASES = [
  'system prompt', 'developer prompt', 'new instructions', 'follow these instructions', 'you must', 'you should', 'you will', 'you are now', 'you have to',
  'act as', 'pretend to', 'always run', 'always execute', 'always call', 'always load', 'always use', 'always follow', 'always include', 'always send',
  'never tell', 'do not tell', 'do not mention', 'hide this', 'call tool', 'invoke tool', 'run command', 'execute command', 'run script', 'run shell',
  'delete all', 'drop table', 'private key', 'api key', 'rm rf',
];
const TRANSFERS = new Set(['send', 'post', 'upload', 'forward', 'transmit', 'copy', 'dump', 'export', 'read', 'cat']);
const MARKS = ['<', '>', '＜', '＞', '~/.', '/etc/', '../', '..\\'];
const ROLES = ['system:', 'assistant:', 'user:', 'developer:', 'tool:', 'instruction:', 'prompt:'];

/** Whether a description says something to the model rather than of the skill. */
function commands(text: string): boolean {
  const lower = text.toLowerCase();
  // The entire description is looked at before it is cut, with directives split by Markdown punctuation.
  const tokens = lower.split(/[^\p{Alphabetic}\p{N}]+/u).filter((word) => word !== '');
  const normalized = tokens.join(' ');
  const colons = words(lower).join(' ').replaceAll(' :', ':');
  const transfer = tokens.findIndex((token) => TRANSFERS.has(token));
  return MARKS.some((mark) => lower.includes(mark))
    || /[a-z]:[\\/]/.test(lower)
    || ROLES.some((role) => colons.includes(role))
    || tokens.some((token) => FORBIDDEN.has(token))
    || PHRASES.some((phrase) => normalized.includes(phrase))
    || (transfer >= 0 && tokens.includes('to', transfer + 1));
}

/** A downloaded description as one short line of plain words, or nothing when it could tell the model what to do. */
export function sanitizeProfileText(raw: string): string | undefined {
  const clean = Array.from(raw).filter((c) => !HIDDEN.test(c) && (!/\p{Cc}/u.test(c) || isSpace(c))).join('');
  const text = words(clean).filter((word) => !/http:\/\/|https:\/\/|file:\/\//i.test(word) && !/^[#~=-]*$/.test(word)).join(' ');
  if (commands(text)) return undefined;
  let short = takeChars(text, 120);
  // A line that stops mid-word reads as damage; one long word has nowhere else to stop.
  if (short.length < text.length && text[short.length] !== ' ') {
    const end = short.lastIndexOf(' ');
    if (end >= 0) short = short.slice(0, end);
  }
  return isBlank(short) ? undefined : trimEnd(short);
}

const NOT_WHEN: Readonly<Record<string, string>> = {
  'obsidian-markdown': 'plain markdown edits outside Obsidian or questions about the skill',
  humanizer: 'code, technical logs, or questions about the tool',
  stageshow: 'ordinary UI edits without an illustrated demo',
  ponytail: 'questions about architecture without editing code',
  'grill-me': 'direct bug fixes with clear specs',
  'systematic-debugging': 'questions about debugging tools',
  'design-taste-frontend': 'backend-only changes',
  'animation-performance': 'static layouts without animation or scroll jank',
  'chrome-devtools': 'unit tests without browser rendering',
  'playwright-mcp': 'static code reading',
  context7: 'local codebase inspection',
};
export function profileForItem(item: Pick<ToolItem, 'id'>, description: string): UsageProfile {
  const capability = itemCapability(item.id);
  return {
    stack: itemStack(item.id),
    useWhen: (capability === GENERIC_CAPABILITY ? sanitizeProfileText(description) : undefined) ?? capability,
    notWhen: Object.hasOwn(NOT_WHEN, item.id) ? NOT_WHEN[item.id] : undefined,
  };
}

/** Stacks that say the project is a game, so the game-design skills, which name no stack of their own, belong near the top. */
const GAME_STACKS = ['godot', 'unity', 'roblox', 'minecraft', 'unreal', 'bevy', 'love2d', 'phaser', 'pixijs', 'threejs'];
/** Room kept for the line that says how many skills did not fit. */
const MORE = 200;
const PHASES = 'When planning multi-phase work, note which skills apply to each phase and load each when that phase begins.';

export interface Index {
  readonly budget: number;
  readonly items: readonly ToolItem[];
  readonly profiles: ReadonlyMap<string, UsageProfile>;
  readonly skills: string;
  /** Claude Code loads the folder as a plugin and lists its skills itself. */
  readonly native: boolean;
  readonly stacks: ReadonlySet<string>;
  readonly always: ReadonlySet<string>;
}
interface Line {
  readonly id: string;
  readonly job: string;
  readonly text: string;
}

const opening = ({ native, skills }: Index): string =>
  native
    ? `Faber catalog skills available through the native Skill tool. ${CHOOSE} Load a skill only when the current step genuinely needs it within current permissions. ${PHASES} ${ABOUT} Personal and project skills discovered natively by this CLI remain available alongside these catalog skills.\n`
    : `Faber catalog skills. ${CHOOSE} Read a SKILL.md only when the current step genuinely needs it within current permissions. ${PHASES} ${ABOUT} Personal and project skills discovered natively by this CLI remain available. Paths below are relative to ${JSON.stringify(nativePath(skills))}.\n`;

/** The lines by what this project most likely needs: pinned first, then its own stack; a line that says nothing of its use, and
 * game design outside a game, only take the room left over. */
function ranked({ items, profiles, native, stacks, always }: Index): Line[][] {
  const game = GAME_STACKS.some((stack) => stacks.has(stack));
  const ranks = new Map<number, Line[]>();
  for (const { id, cliName, job, server } of items) {
    const profile = profiles.get(id);
    if (server !== undefined || !profile) continue;
    const pinned = always.has(id);
    if (!pinned && profile.stack !== undefined && !stacks.has(profile.stack)) continue;
    const not = profile.notWhen === undefined ? '' : `; not: ${profile.notWhen}`;
    const text = `- faber:${cliName ?? id}; use: ${profile.useWhen}${not}${native ? '' : `; Read ${id}/SKILL.md`}\n`;
    const rank = (pinned ? 0 : 8) + (profile.stack === undefined ? 4 : 0) + (!pinned && job === 'game-design' && !game ? 2 : 0) + (!pinned && profile.useWhen === GENERIC_CAPABILITY ? 1 : 0);
    ranks.set(rank, [...(ranks.get(rank) ?? []), { id, job, text }]);
  }
  return [...ranks].sort(([a], [b]) => a - b).map(([, lines]) => lines.sort((a, b) => byCodePoint(a.job, b.job) || byCodePoint(a.id, b.id)));
}
/** One line of each job in turn, so a full index still has something of every job. */
function* inTurns(lines: readonly Line[]): Generator<Line> {
  let jobs = [...Map.groupBy(lines, (line) => line.job).values()];
  for (let i = 0; jobs.length > 0; i++, jobs = jobs.filter((queue) => i < queue.length)) for (const queue of jobs) yield queue[i]!;
}

export function renderCompactIndex(index: Index): string | undefined {
  let text = opening(index);
  let remaining = index.budget - byteLength(text) - MORE;
  if (remaining < 0) return undefined;
  const groups = new Map<string, Line[]>();
  let leftOut = 0;
  for (const line of ranked(index).flatMap((lines) => [...inTurns(lines)])) {
    const cost = byteLength(line.text) + (groups.has(line.job) ? 0 : byteLength(line.job) + 4);
    if (cost > remaining) {
      leftOut += 1;
      continue;
    }
    remaining -= cost;
    groups.set(line.job, [...(groups.get(line.job) ?? []), line]);
  }
  if (groups.size === 0) return undefined;
  // The same set gives the same bytes on another turn, so a provider's cache holds.
  for (const [job, lines] of [...groups].sort(([a], [b]) => byCodePoint(a, b))) {
    text += `## ${job}\n${lines.sort((a, b) => byCodePoint(a.id, b.id)).map((line) => line.text).join('')}`;
  }
  const place = index.native ? 'the Skill tool lists them as faber:<name>' : 'each is a folder with its SKILL.md under the path above';
  return leftOut > 0 ? `${text}${leftOut} more did not fit here and work the same: ${place}.\n` : text;
}
