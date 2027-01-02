// Which tools the AI used in a conversation and why. The reason is never made up: it is what the AI wrote just before the
// call, or the few words it gave with it.
import type { Message, ToolUse } from './model.ts';
import { serverCall } from './server_use.ts';
import { skillsOpened } from './skill_use.ts';

/** The call's name, what tells it from others of that name (a skill, an action), how often, how many failed, and why, newest first. */
export type ToolUsed = [name: string, detail: string, times: number, failed: number, reasons: string[]];

const wordsAt = (input: unknown, key: string): string => {
  const value = (input as Record<string, unknown> | null | undefined)?.[key];
  return typeof value === 'string' ? value : '';
};
/** What a call counts as. One that opened skills counts for each of them, however it read them, and not as a command besides;
 * the page tool says what else than making a page it did. */
const usesOf = (tool: ToolUse): (readonly [name: string, detail: string])[] => {
  const skills = skillsOpened(tool);
  if (skills.length) return skills.map((id) => ['Skill', id]);
  const served = serverCall(tool);
  if (served) return served.opens || served.tool ? [[`mcp__${served.server}__${served.tool ?? ''}`, '']] : [];
  if (tool.name === 'Skill') return [['Skill', wordsAt(tool.input, 'skill')]];
  const action = tool.name === 'Artifact' ? wordsAt(tool.input, 'action') : '';
  return [[tool.name, action === 'publish' ? '' : action]];
};
const MAX_ROWS = 60;
const MAX_REASONS = 3;
const MAX_REASON = 240;
/** Drawn as themselves in the reply, or only the way to another tool. A `system/…` step is a notice of the CLI. */
const QUIET = new Set(['Plan', 'Status', 'WrapUp', 'ViewGuide', 'ToolSearch', 'TodoWrite', 'ShowView', 'FaberView']);
const shown = (tool: ToolUse): boolean => tool.parent === undefined && !tool.declined && !QUIET.has(tool.name) && !tool.name.startsWith('system/');

/** The last paragraph of words before the call, as one plain line; empty when it is a table, a list of code or nothing. */
const before = (text: string, at: number): string => {
  const last = text.slice(0, at).split(/\n\s*\n/).map((part) => part.trim()).findLast((part) => part !== '') ?? '';
  if (/^(?:[|<]|```)|```$/.test(last)) return '';
  const line = last.replace(/!?\[([^[\]]*)\]\([^()]*\)/g, '$1').replace(/[*`#]+/g, '').replace(/\s+/g, ' ').trim();
  return line.length > MAX_REASON ? `${[...line].slice(0, MAX_REASON - 1).join('').trimEnd()}…` : line;
};
/**
 * Words speak for the first call after them and for the ones started with it. A call that waited for another's result says why
 * by itself or not at all.
 */
const reasonOf = (message: Message, own: readonly ToolUse[], tool: ToolUse): string => {
  const why = serverCall(tool)?.why;
  if (why !== undefined) return before(why, Infinity);
  const described = (): string => before(wordsAt(tool.input, 'description'), Infinity);
  if (tool.at === undefined) return described();
  const first = own.find((one) => one.at === tool.at);
  if (first === tool) return before(message.text, tool.at) || described();
  const together = first?.ended !== undefined && tool.started !== undefined && tool.started <= first.ended;
  return described() || (together ? before(message.text, tool.at) : '');
};

/** The AI's own calls, the tool it used last first. A subagent's calls belong to its own page. */
export const toolsUsed = (messages: readonly Message[]): ToolUsed[] => {
  const rows = new Map<string, ToolUsed>();
  for (const message of messages.toReversed()) {
    if (message.role !== 'assistant') continue;
    const own = (message.tools ?? []).filter(shown);
    for (const tool of own.toReversed()) for (const [name, detail] of usesOf(tool).toReversed()) {
      const key = JSON.stringify([name, detail]);
      const row = rows.get(key) ?? [name, detail, 0, 0, []];
      rows.set(key, row);
      row[2]++;
      if (tool.ok === false) row[3]++;
      const reason = row[4].length < MAX_REASONS ? reasonOf(message, own, tool) : '';
      if (reason !== '' && !row[4].includes(reason)) row[4].push(reason);
    }
  }
  return [...rows.values()].slice(0, MAX_ROWS);
};
