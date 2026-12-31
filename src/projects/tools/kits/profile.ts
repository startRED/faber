// The line of each installed skill in the index a session chooses from, and the index itself within its budget.
import { byteLength, byCodePoint, isSpace, takeChars, trimEnd, words } from '../../../lib/text.ts';
import type { ToolItem } from '../../../shared/projects.ts';
import { nativePath } from '../../project/git.ts';
import { itemStacks, useOf } from './uses.ts';

export const COMPACT_INDEX_BUDGET = 6_000;
/** Faber does not pick catalog skills from the words of a request: the model chooses them from this index (R601). */
export const CHOOSE = "Before your first change, and again as each new step begins, compare that step with the use and not parts of these lines. Open every skill that fits a different part of the work, each as its part starts, without waiting to be asked and also when you already know how. For one same part, open only the closest. There is no limit on how many and no number to reach: when no line fits, open none. Go on with one whose instructions you still have; open it again only when they are gone.";
/** Replaces the keyword detector for questions about tools: the index already answers them. */
export const ABOUT = 'A question about these skills or tools is answered from this index without loading any of them.';

const GENERIC_USE = 'Catalog instructions for this capability';

export interface UsageProfile {
  /** The kinds of project it is for; empty when it is for any. */
  readonly stacks: readonly string[];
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
  const short = shortLine(text);
  return short === '' ? undefined : short;
}
/** What fits in a line of the index. One that stops mid-word reads as damage; one long word has nowhere else to stop. */
function shortLine(text: string): string {
  let short = takeChars(text, 120);
  if (short.length < text.length && text[short.length] !== ' ') {
    const end = short.lastIndexOf(' ');
    if (end >= 0) short = short.slice(0, end);
  }
  return trimEnd(short);
}

/** The hand-written words of a catalog item, or its own description when Faber wrote none. */
export function profileForItem(item: Pick<ToolItem, 'id' | 'own'>, description: string): UsageProfile {
  // The person's own words are not a stranger's: they are only kept to one line's length.
  if (item.own !== undefined) return { stacks: itemStacks(item.id), useWhen: shortLine(words(item.own).join(' ')), notWhen: undefined };
  const own = useOf(item.id);
  return { stacks: itemStacks(item.id), useWhen: own?.use ?? sanitizeProfileText(description) ?? GENERIC_USE, notWhen: own?.not };
}

/** Room kept for the line that says how many skills did not fit. */
const MORE = 200;
/** Said where the maker's own list shows both families side by side; elsewhere the guides' list says it. Naming
 * them with their moments was measured: the model opened them in place of the catalog's, not beside them. */
const GUIDES_APART = "Faber's own faber-guide skills are apart from these and never counted with them: open them too whenever they fit.";

export interface Index {
  readonly budget: number;
  readonly items: readonly ToolItem[];
  readonly profiles: ReadonlyMap<string, UsageProfile>;
  readonly skills: string;
  /** Claude Code loads the folder as a plugin and lists its skills itself. */
  readonly native: boolean;
  readonly always: ReadonlySet<string>;
  /** Installed and on, for other kinds of project: only their names, with where to read them. */
  readonly elsewhere?: readonly ToolItem[];
  /** Named by the person and not among the skills Claude Code loads. */
  readonly apart?: ReadonlySet<string>;
}
interface Line {
  readonly id: string;
  readonly job: string;
  readonly text: string;
}

const opening = ({ native, skills }: Index): string =>
  native
    ? `Faber catalog skills for this project, available through the native Skill tool. ${CHOOSE} ${GUIDES_APART} They work within current permissions. ${ABOUT} Personal and project skills discovered natively by this CLI remain available alongside these catalog skills.\n`
    : `Faber catalog skills for this project. ${CHOOSE} Loading one is reading <name>/SKILL.md, or the file its line names. They work within current permissions. ${ABOUT} Personal and project skills discovered natively by this CLI remain available. Paths below are relative to ${JSON.stringify(nativePath(skills))}.\n`;

/** The lines by what this project most likely needs: pinned first, then its own stack; one that says nothing of its use only
 * takes the room left over. */
function ranked({ items, profiles, native, skills, always, apart }: Index): Line[][] {
  const ranks = new Map<number, Line[]>();
  for (const { id, cliName, job, server } of items) {
    const profile = profiles.get(id);
    if (server !== undefined || !profile) continue;
    const not = profile.notWhen === undefined ? '' : `; not: ${profile.notWhen}`;
    const read = !native ? (cliName === undefined || cliName === id ? '' : `; Read ${id}/SKILL.md`) : apart?.has(id) ? `; Read ${JSON.stringify(nativePath(`${skills}/${id}/SKILL.md`))}` : '';
    const text = `- faber:${cliName ?? id}; use: ${profile.useWhen}${not}${read}\n`;
    const rank = (always.has(id) ? 0 : 4) + (profile.stacks.length === 0 ? 2 : 0) + (profile.useWhen === GENERIC_USE ? 1 : 0);
    ranks.set(rank, [...(ranks.get(rank) ?? []), { id, job, text }]);
  }
  return [...ranks].sort(([a], [b]) => a - b).map(([, lines]) => lines.sort((a, b) => byCodePoint(a.job, b.job) || byCodePoint(a.id, b.id)));
}
/** One line for what is installed for other kinds of project: a new folder says nothing of its stack yet, and the work may
 * turn to one. The short form names only the kinds. */
function others({ elsewhere = [], profiles, skills }: Index): { readonly long: string; readonly short: string } | undefined {
  const groups = Map.groupBy(elsewhere.filter(({ id }) => profiles.has(id)), ({ id }) => profiles.get(id)!.stacks.length > 2 ? 'games and 3D' : profiles.get(id)!.stacks[0]!);
  if (groups.size === 0) return undefined;
  const from = JSON.stringify(nativePath(skills));
  const sorted = [...groups].sort(([a], [b]) => byCodePoint(a, b));
  const names = sorted.map(([stack, items]) => `${stack}: ${items.map(({ id }) => id).sort(byCodePoint).join(', ')}`).join('; ');
  const long = `Installed for other kinds of project. When the work turns to one of these, first read <name>/SKILL.md of what fits under ${from}: ${names}.\n`;
  const short = `Skills for other kinds of project are installed too (${sorted.map(([stack]) => stack).join(', ')}). When the work turns to one of these, first look at the folder names in ${from} and read the SKILL.md of what fits.\n`;
  return { long, short };
}
/** One line of each job in turn, so a full index still has something of every job. */
function* inTurns(lines: readonly Line[]): Generator<Line> {
  let jobs = [...Map.groupBy(lines, (line) => line.job).values()];
  for (let i = 0; jobs.length > 0; i++, jobs = jobs.filter((queue) => i < queue.length)) for (const queue of jobs) yield queue[i]!;
}

export function renderCompactIndex(index: Index): string | undefined {
  let text = opening(index);
  const more = others(index);
  // Room for the short line is kept first: without it nothing says those skills are there.
  const kept = byteLength(more?.short ?? '');
  let remaining = index.budget - byteLength(text) - MORE - kept;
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
  const rest = more === undefined ? '' : byteLength(more.long) <= remaining + kept ? more.long : more.short;
  if (groups.size === 0 && rest === '') return undefined;
  // The same set gives the same bytes on another turn, so a provider's cache holds.
  for (const [job, lines] of [...groups].sort(([a], [b]) => byCodePoint(a, b))) {
    text += `## ${job}\n${lines.sort((a, b) => byCodePoint(a.id, b.id)).map((line) => line.text).join('')}`;
  }
  const place = index.native ? 'the Skill tool lists them as faber:<name>' : 'each is a folder with its SKILL.md under the path above';
  return `${text}${leftOut > 0 ? `${leftOut} more did not fit here and work the same: ${place}.\n` : ''}${rest}`;
}
