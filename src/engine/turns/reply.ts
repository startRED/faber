// How what a CLI says becomes the reply: its words, its thinking and its steps. Only the message changes here; what a step
// means for the queue, the checks or the screen is decided by whoever called.
import { statSync } from 'node:fs';
import { of as changeOf } from '../../core/change.ts';
import { factsOf } from '../../core/facts.ts';
import { committed } from '../../core/follow.ts';
import { addWords, runsInBackground } from '../../core/model.ts';
import { command, isCheck } from '../../core/nudge.ts';
import { made } from '../../core/proof.ts';
import { isRecord } from '../../lib/json.ts';
import { takeChars } from '../../lib/text.ts';
import { TOOL as CONVERSATION } from '../../drivers/sibling.ts';
import { TOOL_OUTPUT_CHARS, type EngineEvent, type ToolResultEvent } from '../../contract/driver.ts';
import { type Payload, Trailer } from '../../drivers/progress.ts';
import type { Message, Part, ToolUse } from '../../shared/model.ts';

/** Where the stream stands inside the reply. */
export interface Stream {
  /** A new block of text starts with the next word. */
  breakPending: boolean;
  /** The final answer began: its own steps no longer move where it starts. */
  answerStarted: boolean;
  /** The main thread waits for no step of its own: a message goes in at once. */
  settled: boolean;
  /** The agent's own steps under way. */
  readonly openTools: Set<string>;
  /** Holds what may be the closing block of a project's reply, which the person never reads. */
  trailer: Trailer;
}
export const newStream = (m: Pick<Message, 'text' | 'activityEnd'>): Stream => ({
  breakPending: m.text !== '',
  answerStarted: m.activityEnd !== undefined && m.activityEnd < m.text.length,
  settled: false,
  openTools: new Set(),
  trailer: new Trailer(),
});

const SUBAGENTS = new Set(['Agent', 'Task', 'Helper']);
/** A step never changes in place: the feed and the view tell by that which ones the screen has. */
export const changeTool = (m: Message, id: string, change: (tool: ToolUse) => ToolUse): void => {
  m.tools = (m.tools ?? []).map((tool) => (tool.id === id ? Object.freeze(change(tool)) : tool));
};
export const toolIn = (m: Readonly<Message> | undefined, id: string): ToolUse | undefined => m?.tools?.find((tool) => tool.id === id);

const say = (m: Message, on: Stream, text: string): void => {
  if (text === '') return;
  if (on.breakPending) {
    m.text += '\n\n';
    m.textBreaks = [...(m.textBreaks ?? []), m.text.length];
    on.breakPending = false;
  }
  m.text += text;
};
/** The words held back go on the reply, before a step or at its end. Answers what a closing block held. */
export const release = (m: Message, on: Stream): Payload | undefined => {
  if (on.trailer.isEmpty()) return undefined;
  const { text, payload } = on.trailer.finish(m.text.slice(on.trailer.messageStart()));
  say(m, on, text);
  return payload;
};
const think = (m: Message, text: string): void => {
  if (text === '') return;
  // Thinking after new words, or after a new step of the agent's own, starts a new place in the thread.
  const at = m.text.length;
  const steps = (m.tools ?? []).filter((t) => t.parent === undefined).length;
  const last = m.thinkingMarks?.at(-1);
  if (!last || last.at !== at || last.steps !== steps) m.thinkingMarks = [...(m.thinkingMarks ?? []), { from: m.thinking?.length ?? 0, at, steps }];
  m.thinking = (m.thinking ?? '') + text;
};
const beginStep = (m: Message, on: Stream, event: Extract<EngineEvent, { type: 'tool' }>, now: number): void => {
  const { id, name, input, parent } = event;
  // A subagent works while the agent waits for it, so its steps never move where the answer begins.
  if (!on.answerStarted && parent === undefined) m.activityEnd = m.text.length;
  const check = isCheck({ name, input });
  const change = changeOf(name, input);
  const tool: ToolUse = {
    id,
    name,
    input,
    ...(parent === undefined ? { at: m.text.length } : { parent }),
    ...(SUBAGENTS.has(name) ? { transcript: { pages: 0, failed: false } } : {}),
    ...(check ? { check } : {}),
    ...(change === null ? {} : { change }),
    started: now,
  };
  m.tools = [...(m.tools ?? []), Object.freeze(tool)];
  if (parent === undefined && !runsInBackground(tool)) on.openTools.add(id);
};

/** As `ToolUse.made` can be saved: whole, though Windows gives a fraction, and none for a file dated before 1970. */
const modified = (file: string): number | null => {
  const at = Math.floor(statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? -1);
  return at < 0 ? null : at;
};
/** The result on the step it belongs to, which may be one of an earlier reply. */
export const endStep = (m: Message, event: ToolResultEvent, parts: readonly Part[], folder: string, now: number, failureTail?: string, later: readonly ToolUse[] = []): void => {
  const { id, ok, declined, exitCode, text } = event;
  changeTool(m, id, (tool) => {
    const { made: _made, exitCode: before, parts: _parts, declined: _declined, failure_tail: _tail, ...rest } = tool;
    const ended: ToolUse = { ...rest, ok, ended: now, output: takeChars(text, TOOL_OUTPUT_CHARS), ...(declined ? { declined } : {}), ...(parts.length ? { parts: [...parts] } : {}), ...(failureTail === undefined ? {} : { failure_tail: failureTail }) };
    if (declined) return ended;
    const code = exitCode ?? before;
    if (code !== undefined) ended.exitCode = code;
    const wrote = made(ended, folder, modified);
    return wrote === null ? ended : { ...ended, made: wrote };
  });
  const tool = toolIn(m, id);
  const line = tool && ok && !declined ? command(tool) : null;
  const commits = (m.commits ?? []).filter((saved) => saved !== id);
  if (line !== null && committed(line, tool?.output ?? '')) commits.push(id);
  if (commits.length) m.commits = commits;
  else delete m.commits;
  settleFacts(m, id, later);
};
/** The agent reads the saved output of a command, its own or of a conversation it started. */
export const readsCommands = ({ name, input }: ToolUse): boolean =>
  name === CONVERSATION && isRecord(input) && typeof input.action === 'string' && input.action.trim() === 'command_results';
/** What a subagent changed and checked, once its call ended. `later`: the steps of the replies after `m`, where its own go
 * once a message joined the turn. */
export const settleFacts = (m: Message, id: string, later: readonly ToolUse[] = []): void => {
  const call = toolIn(m, id);
  const facts = call && SUBAGENTS.has(call.name) ? factsOf([...(m.tools ?? []), ...later], call) : null;
  if (facts) changeTool(m, id, (tool) => ({ ...tool, facts }));
};

/** Puts one event of the stream in the reply. False when the event is not about its content. */
export const take = (m: Message, on: Stream, event: EngineEvent, now: number): boolean => {
  switch (event.type) {
    case 'text':
      if (event.text !== '') on.settled = false;
      say(m, on, event.text);
      return true;
    case 'thinking':
      if (event.text !== '') on.settled = false;
      think(m, event.text);
      return true;
    case 'break':
      if (event.finalAnswer && !on.answerStarted) {
        m.activityEnd = m.text.length;
        on.answerStarted = true;
      }
      if (m.text !== '') on.breakPending = true;
      return true;
    case 'tool':
      if (event.parent === undefined) on.settled = false;
      beginStep(m, on, event, now);
      return true;
    case 'childWords': {
      const at = (m.tools ?? []).filter((t) => t.parent === event.parent).length;
      changeTool(m, event.parent, (tool) => {
        const next = { ...tool, ...(tool.words ? { words: tool.words.map((w) => ({ ...w })) } : {}) };
        addWords(next, at, event.text);
        return next;
      });
      return true;
    }
    case 'settled':
      // A step still open (a helper in the background) means it is not done.
      if ((m.tools ?? []).every((t) => t.ok !== undefined || t.parent !== undefined)) m.finishedAt = now;
      on.settled = true;
      return true;
    case 'helperDone':
      if (toolIn(m, event.id)?.ok === undefined) changeTool(m, event.id, (tool) => ({ ...tool, ok: event.ok, ended: now, output: takeChars(event.text, TOOL_OUTPUT_CHARS) }));
      settleFacts(m, event.id);
      return true;
    default:
      return false;
  }
};
