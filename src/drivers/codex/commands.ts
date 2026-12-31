// What the engine asks of the server: open a conversation, and everything a session can be told.
import { appRequest } from './args.ts';
import { askServers, setSkills } from './answers.ts';
import type { AppAnswer, AppRequest, Delivery, EventSink, NativePoint, Reply, SessionCommand, UserTurn } from '../contract.ts';
import { steerParams } from './params.ts';
import { abandonOpen, cleanupLateOpen, failBeforeOpen, openThread, OPEN_TIMEOUT } from './opening.ts';
import { restThread } from './release.ts';
import { cardAnswer, decision } from './replies.ts';
import type { CodexDelivery, CodexThread } from './rules.ts';
import {
  answer,
  askInterrupt,
  endProcess,
  forget,
  now,
  ownsProcess,
  publish,
  refreshWriters,
  removeThread,
  request,
  sharedDoubt,
  startCompaction,
  startTurn,
  stopNative,
  stopSubagents,
} from './service.ts';
import type { Service, Waiting } from './service.ts';
import { active, askStop, busy, compactFinished, compactionTurn, drained, interruptTurn, nativePending, newThread, nothingDone, shut, stopping } from './thread.ts';
import type { OwnCopy, ThreadIdentity } from './thread.ts';
import { turnState } from './turn-state.ts';
import { dynamicResult } from './words.ts';

export interface CodexOpen {
  readonly thread: CodexThread;
  readonly sink: EventSink;
  readonly tools?: CodexDelivery;
  readonly identity?: ThreadIdentity;
  readonly beforeTurn?: string;
  readonly nativeFork?: NativePoint;
  readonly ownCopy?: OwnCopy;
}
export type ServerCommand =
  | { readonly kind: 'open'; readonly key: number; readonly open: CodexOpen }
  | { readonly kind: 'session'; readonly key: number; readonly command: SessionCommand }
  | { readonly kind: 'tools'; readonly tools: CodexDelivery }
  | { readonly kind: 'retire' };

export const serverCommand = async (svc: Service, command: ServerCommand): Promise<void> => {
  switch (command.kind) {
    case 'open':
      return openConversation(svc, command.key, command.open);
    case 'session':
      return sessionCommand(svc, command.key, command.command);
    case 'tools': {
      const changed = command.tools.skills !== svc.greeting.tools.skills;
      svc.greeting.tools = command.tools;
      // Before `initialized`, the first set carries the new value by itself.
      if (changed && svc.greeting.ready) await setSkills(svc);
      return;
    }
    case 'retire':
      svc.life.retired = true;
  }
};

/** A conversation that will never be served hears it, and that nothing of it runs. */
export const refuseOpen = ({ sink, identity }: CodexOpen, message: string): void => {
  identity?.identity.revoke();
  sink({ type: 'error', message, fatal: true });
  sink({ type: 'writerExit', confirmed: true });
};

// -------------------------------------------------------------------------------------------------------------------- open

const POINT_PART = /^[A-Za-z0-9_-]{1,128}$/;
/** Only a person's own conversation branches, from a point that names a thread and a turn. */
const validFork = ({ nativeFork, beforeTurn, thread }: CodexOpen): boolean =>
  nativeFork === undefined ||
  (POINT_PART.test(nativeFork.session) &&
    POINT_PART.test(nativeFork.cursor.turn ?? '') &&
    beforeTurn === undefined &&
    thread.instructions === undefined &&
    (thread.helper === 'off' || thread.helper === 'offers'));

/** A queued replacement must not reopen native history while its previous change may still commit. */
const historyBusy = (svc: Service, { nativeFork, beforeTurn, thread }: CodexOpen): boolean => {
  const source = nativeFork?.session ?? thread.resume;
  if (source === undefined) return false;
  if (beforeTurn !== undefined && svc.subagents.has(source)) return true;
  return [...svc.threads.values()].some((old) => {
    const same = old.params.resume === source;
    return (same && old.opening.beforeTurn !== undefined) || (beforeTurn !== undefined && !old.end.closing && (same || old.id === source));
  });
};

const openConversation = async (svc: Service, key: number, open: CodexOpen): Promise<void> => {
  const { thread, sink, tools, identity, beforeTurn, nativeFork, ownCopy } = open;
  // A cancelled or rejected opening can leave the server empty without reaching the release of closed threads.
  svc.life.receivedOpen = true;
  if (!validFork(open) || historyBusy(svc, open)) return refuseOpen(open, 'error.sessionLost');
  // A send can ask for proof again after the quiet recheck budget ran out.
  const old = svc.threads.get(svc.byId.get(thread.resume ?? '') ?? -1);
  const release = old?.end.release;
  if (old && release?.kind === 'pending' && release.idle && release.recheck === undefined) {
    old.end.release = { ...release, recheck: now(svc) };
  }
  if (identity?.identity.token !== undefined) svc.tokens.add(identity.identity.token);
  const t = newThread({
    key,
    sink,
    params: thread,
    reading: turnState(thread.resume !== undefined || nativeFork !== undefined),
    ...(tools ? { delivery: tools } : {}),
    ...(identity ? { identity } : {}),
    ...(beforeTurn === undefined ? {} : { beforeTurn }),
    ...(nativeFork ? { fork: nativeFork } : {}),
    ...(ownCopy ? { ownCopy } : {}),
  });
  svc.threads.set(key, t);
  if (svc.greeting.ready) await openThread(svc, t);
  else svc.openings.pending.push(key);
  if (sharedDoubt(svc)) refreshWriters(svc, key);
};

// ------------------------------------------------------------------------------------------------------------- the session

const sessionCommand = async (svc: Service, key: number, command: SessionCommand): Promise<void> => {
  switch (command.kind) {
    case 'send':
      return send(svc, key, command.turn);
    case 'steer':
      return steer(svc, key, command.turn, command.tag);
    case 'answer':
      return command.ack.send(await answerCard(svc, key, command.requestId, command.allow, command.reply));
    case 'helperReply':
      return helperReply(svc, key, command);
    case 'compact':
      return compact(svc, key);
    case 'interrupt':
      return interrupt(svc, key);
    case 'close':
      return (await endOpening(svc, key)) ? undefined : close(svc, key);
    case 'retire':
      return (await endOpening(svc, key)) ? undefined : retire(svc, key);
    case 'releaseIdle':
      return restThread(svc, key, command.release);
    case 'apps':
      return askApp(svc, key, command.request, command.reply);
    case 'mcpStatus': {
      forget(svc, (w) => w.for === 'mcpStatus' && w.reply.closed);
      const thread = openId(svc, key);
      if (thread === undefined) return command.reply.send(null);
      return askServers(svc, { for: 'mcpStatus', thread, reply: command.reply, rows: [], cursors: new Set() });
    }
    case 'stopBackground':
      return command.ack.send('unknown');
    // Codex reports only the whole context, and names no search to stop.
    case 'contextUsage':
    case 'interruptQuietSearch':
      return;
  }
};
const openId = (svc: Service, key: number): string | undefined => {
  const t = svc.threads.get(key);
  return t && !shut(t) ? t.id : undefined;
};

const send = async (svc: Service, key: number, message: UserTurn): Promise<void> => {
  const t = svc.threads.get(key);
  if (!t || shut(t)) return;
  if (stopping(t.turn)) {
    t.turn.queued.push(message);
    return;
  }
  t.end.stopChildren = false;
  if (t.id === undefined) t.turn.queued.push(message);
  else await startTurn(svc, t, t.id, message);
};

const steer = async (svc: Service, key: number, message: UserTurn, tag: string): Promise<void> => {
  const t = svc.threads.get(key);
  if (!t) return;
  // No turn to name yet, so Codex could not tell which one this is for.
  if (t.id === undefined || t.turn.id === undefined) return t.sink({ type: 'steerFailed', tag });
  await request(svc, 'turn/steer', steerParams(t.id, t.turn.id, message, tag), { for: 'steer', key, tag });
};

const compact = async (svc: Service, key: number): Promise<void> => {
  const t = svc.threads.get(key);
  if (!t) return;
  if (shut(t) || stopping(t.turn)) return t.sink(compactFinished('failed'));
  if (t.turn.compact.kind !== 'none' || compactionTurn(t.turn.notice)) return;
  // The compaction request would interrupt an active goal turn. Wait when it is known to run; its news can also cross a
  // request already on the wire.
  if (!active(t.turn) && t.id !== undefined) await startCompaction(svc, t, t.id);
  else t.turn.compact = { kind: 'queued' };
};

/** The approval stays pending until the write worked, so a failed write can be answered again. */
const answerCard = async (svc: Service, key: number, requestId: string, allow: boolean, reply: unknown): Promise<Delivery> => {
  const t = svc.threads.get(key);
  if (!t || shut(t) || !t.asks.approvals.has(requestId)) return 'unknown';
  const card = t.asks.cards.get(requestId);
  const sent = await answer(svc, t.asks.approvals.get(requestId), card ? cardAnswer(card, allow, reply) : decision(allow));
  if (sent !== 'ok') return 'writeFailed';
  t.asks.approvals.delete(requestId);
  t.asks.cards.delete(requestId);
  return 'delivered';
};

/** A call no longer pending drops `ack`: the engine then resumes the caller another way. */
const helperReply = async (svc: Service, key: number, command: Extract<SessionCommand, { kind: 'helperReply' }>): Promise<void> => {
  const { id, ok, text, pictures, ack } = command;
  const calls = svc.threads.get(key)?.asks.calls;
  if (ack?.closed || !calls?.has(id)) return ack?.drop();
  const asked = calls.get(id);
  calls.delete(id);
  const gaveUp = new Promise<'gaveUp'>((resolve) => ack?.onClosed(() => resolve('gaveUp')));
  const sent = await Promise.race([gaveUp, answer(svc, asked, dynamicResult(ok, text, pictures))]);
  // The one waiting resumes the caller another way: a line half out must not be read as a second answer.
  if (sent === 'gaveUp') return endProcess(svc);
  if (sent === 'ok') ack?.send('delivered');
  else ack?.drop();
};

/** Refused outright when nothing is sent, so it never reads as a call of unknown result. */
const askApp = async (svc: Service, key: number, asked: AppRequest, reply: Reply<AppAnswer>): Promise<void> => {
  forget(svc, (w) => w.for === 'app' && w.reply.closed);
  const thread = svc.options.tools.drawsApps ? openId(svc, key) : undefined;
  const sent = thread === undefined ? undefined : appRequest(thread, asked);
  if (!sent) return reply.send({ error: 'The tool did not run: it cannot be run from an app here.' });
  await request(svc, sent.method, sent.params, { for: 'app', request: asked, reply });
};

// ------------------------------------------------------------------------------------------------------- stopping and leaving

const interrupt = async (svc: Service, key: number): Promise<void> => {
  const t = svc.threads.get(key);
  if (t) dropHeld(t);
  const alone = ![...svc.threads.values()].some(
    (peer) => peer.key !== key && (!drained(peer, svc.subagents) || peer.writers.tree || peer.id === undefined || peer.turn.queued.length > 0),
  );
  const idle = t !== undefined && !busy(t.turn) && !nativePending(t, svc.subagents);
  if (ownsProcess(svc) && idle && alone && beginIdleStop(svc)) {
    // With no other writer, the server's own container is the smallest complete stop boundary.
    if (svc.openings.exposure.delete(key)) failBeforeOpen(svc, key, 'error.driverStopped');
    await endProcess(svc);
    svc.life.over = true;
    return;
  }
  if (t) {
    t.end.stopChildren = true;
    t.end.stopReported = false;
    const known = interruptTurn(t, now(svc));
    if (known) await askInterrupt(svc, key, known.thread, known.turn);
  }
  await stopSubagents(svc, key);
  await stopNative(svc, key);
};
/** No turn is on the wire while the thread opens: what was waiting is discarded without starting any work. */
const dropHeld = (t: NonNullable<ReturnType<Service['threads']['get']>>): void => {
  const { turn, opening, end } = t;
  // A later send resets the worker stop, but does not rearm the old goal.
  if (opening.goal === 'check' && opening.nativeGoal === 'rearm') opening.nativeGoal = 'checkStopped';
  const held = turn.queued.length > 0;
  turn.queued = [];
  if (held && !end.blocked && !busy(turn)) {
    t.sink({ type: 'unsent' });
    t.sink(nothingDone('interrupted'));
  }
  // A compaction still waiting for its thread never starts; its end is said here, as Codex would.
  if (turn.compact.kind !== 'queued') return;
  turn.compact = { kind: 'none' };
  t.sink(compactFinished('failed'));
};

/** Stops taking conversations, unless one is already in the queue. */
export const beginIdleStop = (svc: Service): boolean => {
  if (svc.queued() > 0) return false;
  svc.life.alive = false;
  return true;
};

/** Closing a conversation whose thread is not open yet. True when nothing more is owed to it. */
const endOpening = async (svc: Service, key: number): Promise<boolean> => {
  const t = svc.threads.get(key);
  const waits = (kinds: readonly Waiting['for'][]): Waiting | undefined =>
    [...svc.waiting.values()].find((w) => kinds.includes(w.for) && 'key' in w && w.key === key);
  const cut = waits(['revert']);
  if (cut?.for === 'revert') {
    delete cut.by;
    if (t) t.end.closing = true;
    abandonOpen(svc, key, OPEN_TIMEOUT);
    return true;
  }
  const fork = waits(['forkTail']);
  if (fork?.for === 'forkTail') {
    if (t) t.end.closing = true;
    forget(svc, (w) => w === fork);
    abandonOpen(svc, key, OPEN_TIMEOUT);
    await cleanupLateOpen(svc, key, fork.copy.id);
    return true;
  }
  const { exposure, resuming, reopening } = svc.openings;
  const held = [exposure, resuming, reopening].filter((line) => line.delete(key)).length > 0;
  if (!held && !waits(['unsubscribe', 'goal'])) return false;
  // No native thread was opened for this one, so it owns no writer to stop.
  forget(svc, (w) => (w.for === 'unsubscribe' || w.for === 'goal') && w.key === key);
  removeThread(svc, key)?.sink({ type: 'writerExit', confirmed: true });
  return true;
};

const retire = (svc: Service, key: number): void => {
  refreshWriters(svc, key);
  const t = svc.threads.get(key);
  if (!t) return;
  t.end.closing = true;
  // The next session of this thread may be on another server, which cannot load it before this one lets go.
  if (svc.greeting.releases && t.end.release.kind === 'keep') t.end.release = { kind: 'onClose' };
  publish(svc, t);
};

/** Keeps an active thread until its end acknowledges the stop; its peers keep running. */
const close = async (svc: Service, key: number): Promise<void> => {
  svc.openings.pending = svc.openings.pending.filter((one) => one !== key);
  // A subagent can outlive its reply; closing the conversation stops it either way.
  await stopSubagents(svc, key);
  const t = svc.threads.get(key);
  if (t) {
    const { turn, end } = t;
    turn.queued = [];
    if (turn.compact.kind === 'queued') turn.compact = { kind: 'none' };
    end.closing = true;
    end.stopChildren = true;
    end.stopReported = false;
    if (svc.greeting.releases && end.release.kind === 'keep') end.release = { kind: 'onClose' };
    const known = interruptTurn(t, now(svc));
    if (known) await askInterrupt(svc, key, known.thread, known.turn);
    if (busy(turn) && !end.blocked) askStop(turn, now(svc));
    publish(svc, t);
  }
  await stopNative(svc, key);
};
