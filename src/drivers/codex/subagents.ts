// Codex's own subagents (its `multi_agent` feature, R161). Each works in a thread of its own that Faber never opened: the
// thread that started it reports it as `subAgentActivity` items, and its own notifications name its thread.
import type { DoneEvent, EngineEvent } from '../contract.ts';
import { at, str, text } from '../json.ts';
import { trim } from '../text.ts';
import { parseCodexNotification } from './notifications.ts';
import type { ReaderRules } from './notifications.ts';
import { commandsUnknown, turnState } from './turn-state.ts';
import type { CodexTurnState } from './turn-state.ts';

interface Subagent {
  /** The conversation it works for. */
  readonly key: number;
  /** The call that started it, under which its tools show. */
  readonly call: string;
  /** Its latest words, which become its report. */
  report: string;
  readonly state: CodexTurnState;
  /**
   * The conversation's turn it works for. Its approvals and usage belong to that turn only: once the turn is over they
   * reach no other reply.
   */
  turn?: string;
  /** Its own turn, while one is under way. */
  own?: string;
  /** Announced, but it has not said whether its turn is running. */
  pending: boolean;
}
/** By the subagent's own thread id. */
export type Subagents = Map<string, Subagent>;

/** What one notification of a subagent's thread means for its conversation. */
export interface ChildNews {
  readonly key: number;
  /** The conversation's turn the subagent serves. */
  readonly turn?: string;
  readonly events: readonly EngineEvent[];
  /** Its own turn ended with this usage, which counts for `turn`. */
  readonly used?: DoneEvent;
}

export const ownerOf = (subagents: Subagents, thread: string): { readonly key: number; readonly turn?: string } | undefined => subagents.get(thread);

/** Whether a subagent of conversation `key` is still at work for its turn `turn`. */
export const subagentRunning = (subagents: Subagents, key: number, turn: string): boolean =>
  [...subagents.values()].some((sub) => sub.key === key && sub.own !== undefined && sub.turn === turn);

/** The subagents of conversation `key` at work now, so a stop reaches them too. */
export const subagentsAtWork = (subagents: Subagents, key: number): readonly { readonly thread: string; readonly turn: string }[] =>
  [...subagents].flatMap(([thread, sub]) => (sub.key === key && sub.own !== undefined ? [{ thread, turn: sub.own }] : []));

/** What the subagents of conversation `key` may still be writing with. */
export const subagentWriters = (subagents: Subagents, key: number): { readonly active: string[]; readonly unknown: boolean } => {
  const own = [...subagents].filter(([, sub]) => sub.key === key);
  const working = own.filter(([, sub]) => sub.own !== undefined || sub.pending || sub.state.commands.items.size > 0);
  return {
    active: working.map(([thread]) => `helper:${thread}`),
    unknown: own.some(([, sub]) => sub.pending || commandsUnknown(sub.state.commands)),
  };
};

/** The conversation closed: its subagents' threads are no longer followed. */
export const forgetSubagents = (subagents: Subagents, key: number): void => {
  for (const [thread, sub] of subagents) if (sub.key === key) subagents.delete(thread);
};

/**
 * Follows the subagents a notification of conversation `key`, sent for its turn `turn`, starts and ends. One that ends
 * settles the call that started it, with its report.
 */
export const trackSubagent = (subagents: Subagents, key: number, turn: string | undefined, message: unknown): EngineEvent | undefined => {
  const item = at(message, 'params', 'item');
  if (at(item, 'type') !== 'subAgentActivity') return undefined;
  const method = at(message, 'method');
  const kind = at(item, 'kind');
  const thread = text(at(item, 'agentThreadId'));
  if (method === 'item/started' && kind === 'started' && thread !== '' && !subagents.has(thread)) {
    // A subagent's thread starts empty; its model prices what it uses.
    const state = turnState(false, text(at(item, 'model')));
    const sub: Subagent = { key, call: text(at(item, 'id')), report: '', state, pending: true };
    if (turn !== undefined) sub.turn = turn;
    subagents.set(thread, sub);
  }
  if (method !== 'item/completed' || (kind !== 'completed' && kind !== 'interrupted')) return undefined;
  const sub = subagents.get(thread);
  if (sub?.key !== key) return undefined;
  sub.pending = false;
  delete sub.own;
  return { type: 'toolResult', id: sub.call, ok: kind === 'completed', declined: false, text: sub.report, parts: [] };
};

/** Each turn of a subagent names the conversation's turn it serves (a later message to it starts a new one). */
const followTurn = (sub: Subagent, message: unknown): void => {
  const method = at(message, 'method');
  const turn = at(message, 'params', 'turn');
  if (method === 'turn/started') {
    const own = str(at(turn, 'id'));
    if (own === undefined) delete sub.own;
    else sub.own = own;
    sub.pending = own === undefined;
    sub.report = '';
    const root = str(at(turn, 'rootTurnId'));
    if (root !== undefined) sub.turn = root;
  } else if (method === 'turn/completed') {
    delete sub.own;
    sub.pending = false;
  }
};

/** The steps it ran, under the call that started it. Its own words never join the answer. */
const childEvent = (event: EngineEvent, call: string): readonly EngineEvent[] => {
  if (event.type === 'tool') return [{ ...event, parent: event.parent ?? call }];
  return event.type === 'toolResult' || event.type === 'background' ? [event] : [];
};

/** A notification from a subagent's own thread, for its conversation. Undefined when the thread is no subagent's. */
export const childNews = (subagents: Subagents, message: unknown, rules: ReaderRules): ChildNews | undefined => {
  const sub = subagents.get(text(at(message, 'params', 'threadId')));
  if (!sub) return undefined;
  followTurn(sub, message);
  const { key, call, turn } = sub;
  const item = at(message, 'params', 'item');
  const words = at(message, 'method') === 'item/completed' && at(item, 'type') === 'agentMessage' ? text(at(item, 'text')) : '';
  if (words !== '') sub.report = words;
  const read = parseCodexNotification(message, sub.state, rules);
  const used = read.findLast((event) => event.type === 'done');
  const events = read.flatMap((event) => childEvent(event, call));
  // Each finished message is words of its own, kept on its call in order with its commands. Its final answer is its report,
  // which the call's result carries, so it is not kept twice.
  if (trim(words) !== '' && at(item, 'phase') !== 'final_answer') events.push({ type: 'childWords', parent: call, text: words });
  // A subagent's own subagent works for the same conversation and folds into the step it started from.
  const nested = trackSubagent(subagents, key, turn, message);
  if (nested) events.push(nested);
  return { key, events, ...(turn === undefined ? {} : { turn }), ...(used ? { used } : {}) };
};
