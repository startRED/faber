// Codex's answers to Faber's own requests, each by what it was asked for.
import { appAnswer, refusedWith } from './args.ts';
import { cleanVersion } from '../../core/sentinels.ts';
import { reported } from '../reported.ts';
import { at, list, str } from '../json.ts';
import { forkAnswered, goalAnswered, openThread, revertAnswered, threadAnswered, unsubscribed } from './opening.ts';
import { releaseAnswered, restAnswered } from './release.ts';
import { askInterrupt, ownsProcess, publish, refreshWriters, request, startCompaction, turnStartPending, write } from './service.ts';
import type { NativeEnd, Service, Waiting } from './service.ts';
import { compactFinished, finishTurn, nothingDone, revealTurn, active, shut } from './thread.ts';
import { confirmGone, terminalOf } from './turn-state.ts';
import { turnNews } from './turns.ts';
import { checkedRelease, cliVersion, printedVersion } from './words.ts';

export const TURN_START_FAILURE = 'Codex turn/start failed:';

export const answered = async (svc: Service, w: Waiting, message: unknown): Promise<void> => {
  const refused = refusedWith(message);
  switch (w.for) {
    case 'initialize':
      return refused === undefined ? greeted(svc, message) : sayTo(svc, svc.threads.keys(), `Codex initialize failed: ${refused}`, true);
    case 'unsubscribe':
      return unsubscribed(svc, w, message);
    case 'goal':
      return goalAnswered(svc, w.key, message);
    case 'thread':
      return threadAnswered(svc, w, message);
    case 'revert':
      return revertAnswered(svc, w, message);
    case 'forkTail':
      return forkAnswered(svc, w, message);
    case 'release':
      return releaseAnswered(svc, w, message);
    case 'idleGoal':
      return restAnswered(svc, w, message);
    case 'app':
      return w.reply.send(appAnswer(w.request, message));
    case 'mcpStatus':
      return serversAnswered(svc, w, message);
    case 'turnStart':
      return refused === undefined ? turnNamed(svc, w.key, message) : turnRefused(svc, w.key, refused);
    case 'compact':
      return refused === undefined ? undefined : compactionRefused(svc, w.key);
    case 'interrupt':
      return refused === undefined ? undefined : sayTo(svc, [w.key], `Codex turn/interrupt failed: ${refused}`, false);
    // The subagent had just ended: an error nobody needs.
    case 'subagentStop':
      return;
    // The turn ended, or cannot take a message: not an error of the conversation. The engine keeps the message for the next
    // turn. When accepted, it is in the turn once Codex reports it as a user message (`injected`).
    case 'steer':
      if (refused !== undefined) svc.threads.get(w.key)?.sink({ type: 'steerFailed', tag: w.tag });
      return;
    case 'nativeStop':
    case 'nativeGone':
      if (refused === undefined) return nativeEnd(svc, w, message);
      // With a process behind it, the tree says what the terminal's own server could not.
      return ownsProcess(svc) ? undefined : sayTo(svc, [w.key], 'error.rewind.stopUnconfirmed', false);
  }
};
const sayTo = (svc: Service, keys: Iterable<number>, message: string, fatal: boolean): void => {
  for (const key of [...keys]) svc.threads.get(key)?.sink({ type: 'error', message, fatal });
};

/** Codex is ready: whoever waited may open. */
const greeted = async (svc: Service, message: unknown): Promise<void> => {
  const { greeting, openings, options } = svc;
  const result = at(message, 'result');
  const checked = checkedRelease(cliVersion(result));
  greeting.seen = { version: cleanVersion(printedVersion(result) ?? '') };
  greeting.seenSent = false;
  greeting.guardedMxc = options.windows && checked;
  greeting.releases = checked;
  await write(svc, { method: 'initialized' });
  // The catalog's skills, before any thread opens; its answer needs nothing.
  if (greeting.tools.skills !== undefined) await setSkills(svc);
  greeting.ready = true;
  const waiting = openings.pending;
  openings.pending = [];
  for (const key of waiting) {
    const t = svc.threads.get(key);
    // One let go of meanwhile opens too: its answer is what lets it leave.
    if (t) await openThread(svc, t);
  }
};
export const setSkills = async (svc: Service): Promise<void> => {
  const { skills } = svc.greeting.tools;
  await write(svc, { id: 'faber-skills', method: 'skills/extraRoots/set', params: { extraRoots: skills === undefined ? [] : [skills] } });
};

// ----------------------------------------------------------------------------------------------------------- turn/start

const turnNamed = async (svc: Service, key: number, message: unknown): Promise<void> => {
  const t = svc.threads.get(key);
  if (!t || !(active(t.turn) || t.turn.stopOwed) || t.turn.notice !== 'pending') return;
  const { turn } = t;
  // When input joins a running goal turn, older servers return a submission id. Once `turn/started` names the running turn,
  // an answer cannot replace it.
  const named = str(at(message, 'result', 'turn', 'id'));
  if (named !== undefined) turn.id = named;
  if (turn.stopOwed && t.id !== undefined && turn.id !== undefined) {
    turn.stopOwed = false;
    await askInterrupt(svc, key, t.id, turn.id);
  }
  publish(svc, t);
  const ended = turn.early.splice(0).find((one) => str(at(one, 'params', 'turn', 'id')) === turn.id);
  if (ended !== undefined) await turnNews(svc, ended);
};

const turnRefused = async (svc: Service, key: number, detail: string): Promise<void> => {
  const t = svc.threads.get(key);
  if (!t || !active(t.turn)) return;
  const { turn } = t;
  const noTurn = turn.id === undefined && turn.notice === 'pending' && !turnStartPending(svc, key);
  const refused = noTurn && turn.compact.kind === 'none';
  if (refused) {
    finishTurn(turn);
    turn.stopOwed = false;
    t.reading.probes.clear();
    turn.early = [];
    publish(svc, t);
  }
  if (shut(t)) return;
  t.sink({ type: 'error', message: `${TURN_START_FAILURE} ${detail}`, fatal: refused });
  // The request ended. The compaction can still hold the session.
  if (noTurn && !refused) t.sink(nothingDone('start refused'));
  // No completion will arrive to advance the queued compaction.
  if (noTurn && turn.compact.kind === 'queued' && t.id !== undefined) await startCompaction(svc, t, t.id);
};

const compactionRefused = (svc: Service, key: number): void => {
  const t = svc.threads.get(key);
  if (t?.turn.compact.kind !== 'sent') return;
  const { turn } = t;
  turn.compact = { kind: 'none' };
  if (turn.notice === 'classifying') revealTurn(t);
  if (turn.id === undefined && !turnStartPending(svc, key)) {
    finishTurn(turn);
    turn.stopOwed = false;
  }
  publish(svc, t);
  t.sink(compactFinished('failed'));
};

// ------------------------------------------------------------------------------------------------------------ tool servers

const MOST_ROWS = 256;
const MOST_PAGES = 16;
const MOST_CURSOR = 1024;
const serversAnswered = async (svc: Service, w: Extract<Waiting, { for: 'mcpStatus' }>, message: unknown): Promise<void> => {
  if (w.reply.closed) return;
  const result = at(message, 'result');
  const data = at(result, 'data');
  const cursor = at(result, 'nextCursor');
  if (at(message, 'error') !== null || !Array.isArray(data) || w.rows.length + data.length > MOST_ROWS) return w.reply.send(null);
  // `codex_apps` is the CLI's own; a plugin's is in no config a thread could change.
  const fixed = new Set(['codex_apps', ...data.filter((row) => str(at(row, 'pluginId')) !== undefined).map((row) => str(at(row, 'name')))]);
  const rows = [...w.rows, ...reported(data, 'runtimeStatus').map((row) => ({ ...row, ...(fixed.has(row.name) && { fixed: true }) }))];
  if (cursor === null) return w.reply.send(rows);
  const usable = typeof cursor === 'string' && Buffer.byteLength(cursor) <= MOST_CURSOR && w.cursors.size < MOST_PAGES && !w.cursors.has(cursor);
  if (!usable) return w.reply.send(null);
  await askServers(svc, { ...w, rows, cursors: new Set([...w.cursors, cursor]) }, cursor);
};
export const askServers = (svc: Service, w: Extract<Waiting, { for: 'mcpStatus' }>, cursor?: string): Promise<void> => {
  const params = { threadId: w.thread, detail: 'toolsAndAuthOnly', limit: 100, ...(cursor === undefined ? {} : { cursor }) };
  return request(svc, 'mcpServerStatus/list', params, w);
};

// ------------------------------------------------------------------------------------------- commands Codex left running

/** An accepted stop does not prove the writer is gone: the terminals are listed until it is on no page. */
const nativeEnd = async (svc: Service, w: NativeEnd, message: unknown): Promise<void> => {
  const { key, thread, item, process } = w;
  const next = (cursor?: string): Promise<void> => {
    const pages = cursor === undefined ? w.pages : w.pages - 1;
    const params = { threadId: thread, ...(cursor === undefined ? {} : { cursor }) };
    return request(svc, 'thread/backgroundTerminals/list', params, { ...w, for: 'nativeGone', pages });
  };
  if (w.for === 'nativeStop') return next();
  const result = at(message, 'result');
  const data = at(result, 'data');
  const cursor = at(result, 'nextCursor');
  const listed = list(data).map(terminalOf);
  if (!Array.isArray(data) || listed.includes(undefined) || !(cursor === null || typeof cursor === 'string') || listed.includes(process)) return;
  if (cursor !== null) return w.pages > 0 ? next(cursor) : undefined;
  refreshWriters(svc, key);
  const t = svc.threads.get(key);
  if (!t) return;
  const helper = svc.subagents.get(thread);
  if (t.id === thread) confirmGone(t.reading.commands, item, process);
  else if (helper?.key === key) confirmGone(helper.state.commands, item, process);
  publish(svc, t);
};
