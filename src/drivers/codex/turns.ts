// Codex's notifications about a thread: turns that start and end, steps in between, and the same for a subagent's own thread.
import type { EngineEvent } from '../contract.ts';
import { at, isObject, str } from '../json.ts';
import { filled, idText } from './fields.ts';
import { parseCodexNotification } from './notifications.ts';
import { cardDropped, decision } from './replies.ts';
import {
  answer,
  askInterrupt,
  forget,
  now,
  publish,
  refreshWriters,
  sharedDoubt,
  startCompaction,
  startTurn,
  stopNative,
  stopSubagents,
  turnStartPending,
} from './service.ts';
import type { Service } from './service.ts';
import { childNews, subagentRunning, trackSubagent } from './subagents.ts';
import type { ChildNews } from './subagents.ts';
import { active, askStop, compactFinished, compactionTurn, finishTurn, revealTurn, shut, stopping } from './thread.ts';
import type { Thread, TurnNotice } from './thread.ts';
import { addSubagent, turnState } from './turn-state.ts';

const COMPACT_CONFIRM_GRACE = 5000;
export const STOP_UNCONFIRMED = 'error.cli.stopUnconfirmed';

/** Codex closed a request of its own (the server gave up, the turn moved on): its card goes, and no answer is owed. */
export const requestResolved = (svc: Service, request: string): void => {
  for (const { asks, sink } of svc.threads.values()) {
    // It also says this after Faber's own answer, when nothing is left to take away. A request put twice has a name of its own.
    for (const [requestId, id] of [...asks.approvals]) {
      if (idText(id) !== request) continue;
      asks.approvals.delete(requestId);
      asks.cards.delete(requestId);
      sink({ type: 'permissionWithdrawn', requestId });
    }
  }
};

/**
 * While a compaction was asked for, the running turn may be the compaction or an ordinary one: its first item says which.
 * Read before server requests too, which need a reply to belong to.
 */
export const classifyTurn = (svc: Service, method: string, params: unknown): void => {
  if (!method.startsWith('item/') && method !== 'thread/compacted') return;
  const t = svc.threads.get(svc.byId.get(str(at(params, 'threadId')) ?? '') ?? -1);
  if (!t || t.turn.id === undefined || at(params, 'turnId') !== t.turn.id) return;
  const { turn } = t;
  if (turn.notice !== 'classifying' && !compactionTurn(turn.notice)) return;
  if (at(params, 'item', 'type') !== 'contextCompaction' && method !== 'thread/compacted') {
    // A goal can compact inline before its first words; later regular items belong to its reply.
    revealTurn(t);
    return;
  }
  const applied = method === 'item/completed' || method === 'thread/compacted' || turn.notice === 'compacted';
  if (turn.notice === 'classifying' && !t.end.blocked) t.sink({ type: 'turnStarted' });
  turn.notice = applied ? 'compacted' : 'compacting';
};

// ------------------------------------------------------------------------------------------------------ whose news it is

const isItem = (method: string): boolean => method === 'item/started' || method === 'item/completed';
const noteTools = (t: Thread, method: string, params: unknown): void => {
  const kind = at(params, 'item', 'type');
  const ownCommand = kind === 'dynamicToolCall' && at(params, 'item', 'tool') === 'run_command';
  if (isItem(method) && kind === 'mcpToolCall') t.writers.mcpSince ??= Date.now();
  const hook = method === 'hook/started' || method === 'hook/completed';
  if (hook || (isItem(method) && (kind === 'commandExecution' || ownCommand))) t.writers.processToolsUsed = true;
};

/** Resuming a thread changes its session, but an earlier command still belongs to the conversation that ran it. */
const retainedOwner = (svc: Service, thread: string, params: unknown): number | undefined => {
  const item = str(at(params, 'item', 'id'));
  if (at(params, 'item', 'type') !== 'commandExecution' || item === undefined) return undefined;
  return [...svc.threads.values()].find((t) => t.end.closing && t.id === thread && t.reading.commands.items.has(item))?.key;
};

export const turnNews = async (svc: Service, message: unknown): Promise<void> => {
  const method = str(at(message, 'method')) ?? '';
  const params = at(message, 'params');
  // Look at the tree before a completion can forget its terminal.
  if (sharedDoubt(svc) && at(params, 'item', 'type') === 'commandExecution') refreshWriters(svc);
  const child = childNews(svc.subagents, message, svc.options.rules);
  if (child) return childTurn(svc, child, method, params);
  const thread = str(at(params, 'threadId')) ?? str(at(params, 'thread', 'id'));
  if (thread === undefined) return accountNews(svc, message);
  const key = retainedOwner(svc, thread, params) ?? svc.byId.get(thread);
  if (key === undefined) return;
  if (method === 'turn/completed') refreshWriters(svc, key);
  const t = svc.threads.get(key);
  if (!t) return;
  noteTools(t, method, params);
  await threadNews(svc, t, method, message);
};

/** Account-wide news, such as quota: one conversation passes it on. */
const accountNews = (svc: Service, message: unknown): void => {
  const [first] = svc.threads.values();
  if (!first) return;
  for (const event of parseCodexNotification(message, turnState(false), svc.options.rules)) first.sink(event);
};

const inTurn = (event: EngineEvent, turnEnded: boolean): EngineEvent =>
  event.type === 'background' && event.update.kind === 'start' ? { ...event, update: { ...event.update, turnEnded } } : event;

/**
 * A subagent's own thread speaks for the conversation that started it, and belongs to the reply it serves: once that reply is
 * over, what it still does or uses reaches no other reply.
 */
const childTurn = async (svc: Service, child: ChildNews, method: string, params: unknown): Promise<void> => {
  if (method === 'turn/completed') refreshWriters(svc, child.key);
  const t = svc.threads.get(child.key);
  if (!t) return;
  noteTools(t, method, params);
  publish(svc, t);
  if (t.end.stopChildren && method === 'turn/started') await stopSubagents(svc, t.key);
  const current = child.turn !== undefined && child.turn === t.turn.id;
  if (child.used && current) addSubagent(t.reading, child.used);
  const heard = current && !t.end.blocked && t.turn.notice !== 'suppressed';
  for (const event of child.events) {
    // Its original root turn can have ended even while another turn runs.
    if (event.type === 'background' || heard) t.sink(inTurn(event, !current));
  }
  if (t.end.stopChildren) await stopNative(svc, t.key);
};

// --------------------------------------------------------------------------------------------------- one thread's own news

const threadNews = async (svc: Service, t: Thread, method: string, message: unknown): Promise<void> => {
  const params = at(message, 'params');
  const { turn } = t;
  const ended = method === 'turn/completed';
  if (ended && str(at(params, 'turn', 'id')) !== turn.id) return strayEnd(svc, t, message);
  if (method === 'turn/started' && !(await turnBegan(svc, t, params))) return;
  const { notice } = turn;
  const stopped = stopping(turn);
  // Codex interrupts the old turn before it starts the requested compaction, even if an inline compaction of the old turn
  // managed to finish.
  const compacted = ended && compactionTurn(notice) && (stopped || at(params, 'turn', 'status') !== 'interrupted');
  if (ended) await turnEnded(svc, t, params, notice, compacted);
  noteProbe(t, method, params);
  const report = trackSubagent(svc.subagents, t.key, str(at(params, 'turnId')), message);
  if (!ended) publish(svc, t);
  const events = parseCodexNotification(message, t.reading, svc.options.rules);
  const other = str(at(params, 'turnId'));
  for (const event of report ? [...events, report] : events) {
    if (t.end.blocked) continue;
    if (compacted && event.type === 'done') t.sink(compactFinished(notice === 'compacted' && event.ok && !stopped ? 'applied' : 'failed'));
    else if (heard(notice, event)) t.sink(inTurn(event, other !== undefined && turn.id !== other));
  }
  publish(svc, t);
  if (ended && !shut(t)) await nextInLine(svc, t);
  if (t.end.stopChildren) await stopNative(svc, t.key);
};

/** What of a turn's news the engine hears: a compaction is no reply, and a suppressed turn only tells of its commands. */
const heard = (notice: TurnNotice, event: EngineEvent): boolean => {
  if (notice === 'suppressed') return event.type === 'background';
  if (notice !== 'classifying' && !compactionTurn(notice)) return true;
  return event.type !== 'done' && event.type !== 'reason' && !(event.type === 'error' && !event.fatal);
};

/** The end of a turn Faber does not know: it may be the one whose `turn/start` answer is still to come. */
const strayEnd = (svc: Service, t: Thread, message: unknown): void => {
  const { turn } = t;
  if (turn.id !== undefined || !turnStartPending(svc, t.key)) return;
  if (turn.early.length < 2) {
    turn.early.push(message);
    return;
  }
  t.end.blocked = true;
  finishTurn(turn);
  publish(svc, t);
  t.sink({ type: 'error', message: STOP_UNCONFIRMED, fatal: true });
};

/** `turn/started`. False when the news is not a turn, or is already known. */
const turnBegan = async (svc: Service, t: Thread, params: unknown): Promise<boolean> => {
  const { turn, end } = t;
  const id = filled(at(params, 'turn', 'id'));
  const same = turn.id === id;
  if (id === undefined || (same && turn.notice !== 'pending')) return false;
  if (!same) t.reading.probes.clear();
  const classifying = turn.compact.kind === 'sent' && turn.id === undefined;
  if (classifying) turn.compact = { kind: 'sent' };
  // Nothing of Faber's is on the wire: Codex went on by itself.
  const independent = !active(turn) && turn.id === undefined && !turn.stopOwed;
  if (independent) forget(svc, (w) => w.for === 'turnStart' && w.key === t.key);
  const refused = independent && (shut(t) || end.stopChildren || t.params.instructions !== undefined);
  // A stop that expired set the thread aside but is still owed to its real turn.
  const owed = turn.stopOwed || (!same && (stopping(turn) || end.blocked));
  turn.id = id;
  turn.notice = classifying ? 'classifying' : refused ? 'suppressed' : 'visible';
  turn.running = true;
  if (refused) askStop(turn, now(svc));
  if ((refused || owed) && t.id !== undefined) {
    turn.stopOwed = false;
    await askInterrupt(svc, t.key, t.id, id);
  }
  publish(svc, t);
  if (!end.blocked && !refused && !classifying) {
    if (independent) t.sink({ type: 'ownTurn' });
    t.sink({ type: 'turnStarted' });
  }
  return true;
};

const turnEnded = async (svc: Service, t: Thread, params: unknown, notice: TurnNotice, compacted: boolean): Promise<void> => {
  const { turn, reading, asks } = t;
  reading.probes.clear();
  const id = str(at(params, 'turn', 'id'));
  if (notice !== 'classifying' && !compactionTurn(notice)) t.sink({ type: 'cursor', ...(id === undefined ? {} : { turn: id }) });
  // A subagent still at work has not reported what it used: the reply's usage says so.
  if (turn.id !== undefined && subagentRunning(svc.subagents, t.key, turn.id)) reading.subagents.incomplete = true;
  // Only a subagent can still be waiting on an approval once the turn is over; its card goes with the reply, so the request
  // is refused instead of hanging unseen.
  for (const [request, asked] of [...asks.approvals]) {
    const card = asks.cards.get(request);
    asks.approvals.delete(request);
    asks.cards.delete(request);
    await answer(svc, asked, card ? cardDropped(card) : decision(false));
  }
  delete turn.id;
  turn.notice = 'pending';
  if (compacted) turn.compact = { kind: 'none' };
  // The compaction is still on the wire after an overlapping goal turn ends.
  if (turn.compact.kind === 'sent') turn.compact = { kind: 'sent', until: now(svc) + COMPACT_CONFIRM_GRACE };
  else if (!compacted || !turnStartPending(svc, t.key)) {
    finishTurn(turn);
    turn.stopOwed = false;
  }
};

/** The steps under way that let a silent turn be checked. */
const noteProbe = (t: Thread, method: string, params: unknown): void => {
  const item = at(params, 'item');
  const id = filled(at(item, 'id'));
  if (t.turn.id === undefined || at(params, 'turnId') !== t.turn.id || id === undefined || !isObject(item)) return;
  if (method === 'item/completed') t.reading.probes.delete(id);
  if (method !== 'item/started' || item['status'] !== 'inProgress') return;
  if (item['type'] === 'mcpToolCall') t.reading.probes.set(id, 'mcp');
  else if (item['type'] === 'commandExecution') t.reading.probes.set(id, 'command');
};

const nextInLine = async (svc: Service, t: Thread): Promise<void> => {
  if (t.id === undefined) return;
  if (t.turn.compact.kind === 'queued') return startCompaction(svc, t, t.id);
  if (t.turn.compact.kind !== 'none') return;
  for (const message of t.turn.queued.splice(0)) {
    t.end.stopChildren = false;
    await startTurn(svc, t, t.id, message);
  }
};
