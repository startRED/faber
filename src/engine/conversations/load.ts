// What a conversation read from the disk becomes: no CLI runs it, so an answer cut off by a crash shows as stopped, never as
// typing for ever, and what waited behind it goes only when the person sends it.
import { committed } from '../../core/follow.ts';
import { command } from '../../core/nudge.ts';
import { editable } from '../../store/messages.ts';
import type { Conversation, Message, ToolUse } from '../../shared/model.ts';

const HELPER_CALLS = new Set(['Agent', 'Task', 'Helper', 'Review']);
const NO_ANSWER = 'No answer: decide yourself and say what you assumed in your report.';

/** A step never changes in place: whoever changes one puts a new one in its place. The feed counts on it. */
export const freezeTools = (message: Message): Message => {
  message.tools?.forEach(Object.freeze);
  return message;
};

const openHelper = (tool: ToolUse): boolean =>
  tool.ok === undefined &&
  HELPER_CALLS.has(tool.name) &&
  (!tool.interrupted || tool.sign !== undefined || (tool.team !== undefined && (tool.team.state !== 'ended' || tool.team.messages.some((m) => m.state === 'waiting'))));
const isCodexPlan = (m: Message): boolean => m.vendor === 'codex' && m.status === 'done';
const unsettled = (m: Message): boolean => {
  if (m.status === 'streaming' || m.tools?.some(openHelper)) return true;
  return m.permissions !== undefined && (!isCodexPlan(m) || m.permissions.some((p) => p.tool !== 'ExitPlanMode'));
};

const cutHelper = (tool: ToolUse, now: number, newId: () => string): ToolUse => {
  if (tool.ok !== undefined || !HELPER_CALLS.has(tool.name)) return tool;
  const { sign: _sign, team, ...rest } = tool;
  if (!team) return { ...rest, interrupted: true };
  const waiting = team.messages.filter((m) => m.state === 'waiting');
  const messages = team.messages.map((m) => (m.state === 'waiting' ? { ...m, state: 'lapsed' as const } : m));
  const lapsed = waiting.map((m) => ({ id: newId(), from: 'engine', to: tool.id, fromName: 'engine', toName: team.name, kind: 'noAnswer' as const, text: NO_ANSWER, at: now, ...(m.question === undefined ? {} : { question: m.question }) }));
  return { ...rest, interrupted: true, team: { ...team, state: 'ended', messages: [...messages, ...lapsed] } };
};
/** Ends what a message says is still going on. */
export const settle = (m: Message, now: number, newId: () => string): void => {
  if (m.tools?.some(openHelper)) m.tools = m.tools.map((tool) => cutHelper(tool, now, newId));
  const kept = isCodexPlan(m) ? m.permissions?.filter((p) => p.tool === 'ExitPlanMode') : undefined;
  if (kept) m.permissions = kept;
  else delete m.permissions;
  if (m.status === 'streaming') m.status = 'stopped';
};

const foundCommits = (m: Message): string[] =>
  (m.tools ?? [])
    .filter((tool) => {
      const line = tool.ok === true && !tool.declined ? command(tool) : null;
      return line !== null && committed(line, tool.output ?? '');
    })
    .map((tool) => tool.id);
const sameList = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

/** The person's own messages that waited go only when they send them. True when one changed. */
export const holdQueue = (c: Conversation): boolean => {
  const mine = (c.queued ?? []).filter((q) => !q.wake && !q.held);
  for (const q of mine) q.held = true;
  return mine.length > 0;
};

export const afterReading = (c: Conversation, now: number, newId: () => string): Conversation => {
  const last = c.messages.at(-1);
  if (last && (last.closed || last.status === 'streaming')) holdQueue(c);
  c.messages.forEach((read, index) => {
    if (unsettled(read)) {
      const m = editable(c, index);
      if (m.status === 'streaming') m.closed = true;
      settle(m, now, newId);
    }
    const commits = foundCommits(read);
    if (!sameList(commits, read.commits ?? [])) {
      const m = editable(c, index);
      if (commits.length) m.commits = commits;
      else delete m.commits;
    }
    freezeTools(c.messages[index] as Message);
  });
  for (const q of c.queued ?? []) delete q.sending;
  // A Codex session that carries an isolated host tool no mode uses any more starts again once, with the visible history.
  if (c.commandGate) {
    delete c.sessions.codex;
    delete c.tentative?.codex;
    delete c.costBase?.codex;
    delete c.commandGate;
  }
  return c;
};
