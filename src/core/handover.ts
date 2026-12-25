// What a conversation carries to the other vendor when its own vendor cannot answer: the earlier messages as plain text,
// or a summary of them when they are too long, and, when a failed turn had already done work, a request to continue it.
import type { Message, ToolUse } from '../shared/model.ts';
import { field } from '../lib/json.ts';
import { said } from './model.ts';

/** Up to this many characters of earlier messages go over whole. */
export const FULL_LIMIT = 24_000;
/** A tool result is cut to this many characters. */
export const TOOL_CUT = 200;
/** A summary is written from the first message and this many characters of the end. */
export const SUMMARY_TAIL = 40_000;
/** The summary's length, in words. */
export const SUMMARY_WORDS = 600;

/** What the failed turn had done before the vendor stopped. `tools` are (name, result) pairs. */
export interface Partial {
  text: string;
  tools: [string, string][];
}

export const isEmpty = (done: Partial): boolean => done.text.trim() === '' && done.tools.length === 0;

/** The partial answer of a reply that did not finish. */
export const partialOf = (reply: Message): Partial => ({
  text: reply.text,
  tools: (reply.tools ?? []).map((t) => [t.name, toolResult(t)]),
});

// Lengths are in characters (code points), as Rust counts them, never UTF-16 units.
function cut(text: string, limit: number): string {
  const chars = Array.from(text);
  return chars.length <= limit ? text : `${chars.slice(0, Math.max(0, limit - 3)).join('')}...`;
}

/** The last `count` characters. */
function last(text: string, count: number): string {
  const chars = Array.from(text);
  return chars.slice(Math.max(0, chars.length - count)).join('');
}

function toolResult(tool: ToolUse): string {
  const output = cut(tool.output ?? '', TOOL_CUT);
  const key = tool.name === 'Helper' ? 'brief' : tool.name === 'Agent' || tool.name === 'Task' ? 'prompt' : null;
  if (key === null || tool.ok != null) return output;
  const brief = field(tool.input, key);
  if (typeof brief !== 'string' || brief === '') return output;
  // Like the partial reply text, the request keeps its requirements; only recorded output is shortened.
  return `unfinished (verify effects before repeating); recorded request:\n${brief}\nRecorded result: ${output}`;
}

/** Said where a request was stopped, wherever it is read later: without it the request reads as one still to be done. */
export const STOPPED_REQUEST = '[The user stopped this request before it was answered. Do not do it unless they ask for it again.]';
const STOPPED_ANSWER = '\n[This answer was stopped here, before its end.]';
/** Said where Faber closed or died before the answer: nobody took the request back, so it still stands. */
export const CLOSED_REQUEST = '[Faber was closed before this request was answered. Nobody stopped it.]';
const CLOSED_ANSWER = '\n[Faber was closed here, before the end of this answer.]';
/** Why a request has no answer, as whoever goes on must read it. */
export const unanswered = (reply: Readonly<Message>): string => (reply.closed ? CLOSED_REQUEST : STOPPED_REQUEST);

/** Every message as `User: ...` / `Assistant: ...`, tool results shortened. */
export function transcript(history: readonly Message[]): string {
  return history
    .map((m) => {
      const who = m.role === 'user' ? 'User' : 'Assistant';
      const tools = (m.tools ?? []).map((t) => `\n[${t.name} -> ${toolResult(t)}]`).join('');
      const words = `${said(m)}${tools}`;
      if (m.role !== 'assistant' || m.status !== 'stopped') return `${who}: ${words}`;
      return words.trim() === '' ? `${who}: ${unanswered(m)}` : `${who}: ${words}${m.closed ? CLOSED_ANSWER : STOPPED_ANSWER}`;
    })
    .join('\n\n');
}

/** How the other vendor learns what came before: the whole text, or the prompt that asks for a summary of it. */
export type Plan = { full: string } | { summarise: string };

export function plan(history: readonly Message[]): Plan {
  const all = transcript(history);
  if (Array.from(all).length <= FULL_LIMIT) return { full: all };
  return { summarise: `${transcript(history.slice(0, 1))}\n\n[...]\n\n${last(all, SUMMARY_TAIL)}` };
}

/** A history too long to go whole when no AI can summarise it: how it began and its newest messages. */
export function recent(history: readonly Message[]): string {
  const gap = '\n\n[Earlier messages are left out here: the conversation is too long.]\n\n';
  const first = cut(transcript(history.slice(0, 1)), Math.floor(FULL_LIMIT / 6));
  const room = FULL_LIMIT - Array.from(first).length - gap.length;
  return `${first}${gap}${last(transcript(history), room)}`;
}

export const withFull = (history: string, text: string, done: Partial): string =>
  withBefore(`Earlier in this conversation, with another assistant:\n\n${history}`, text, done);

/** The first message on the new vendor once the summary is written. */
export const withSummary = (summary: string, text: string, done: Partial): string =>
  withBefore(`Summary of this conversation so far, written by another assistant:\n\n${summary.trim()}`, text, done);

function withBefore(before: string, text: string, done: Partial): string {
  if (isEmpty(done)) return `${before}\n\nNow the user says:\n${text}`;
  const tools = done.tools.map(([name, out]) => `\n- ${name}: ${out}`).join('');
  return `${before}\n\nThe user then asked:\n${text}\n\nThe other assistant had started on it and was cut off. Its partial answer:\n${done.text.trim()}\n\nTool actions it started (verify effects before repeating any action):${tools || '\n- none'}\n\nContinue from there.`;
}
