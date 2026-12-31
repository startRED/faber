// Letting go of native threads, so Codex unloads their runtimes: when a conversation closes while a peer keeps the server,
// and when an open one rests. Letting go proves nothing about processes, so the folder is handed back only once the server
// says the runtime is gone and nothing of it still writes.
import { at, has, str } from '../json.ts';
import { forget, HEALTH_GRACE, leftBehind, now, ownsProcess, publish, refreshWriters, removeThread, serversAtRest, write } from './service.ts';
import type { Service, Waiting } from './service.ts';
import { forgetSubagents } from './subagents.ts';
import { canLeave, drained, readyToRest } from './thread.ts';
import type { Release, Thread } from './thread.ts';
import type { IdleThreadRelease } from '../contract.ts';

const FIRST_RECHECK = 15_000;
const RECHECK = 75_000;
const RESUME_DELAY = 100;

const ownRelease = (key: number) => (w: Waiting) => w.for === 'release' && w.key === key;

/** The thread was let go of, or will not be: whoever waits to resume it may go on. */
export const settleRelease = (svc: Service, key: number, state: Release): void => {
  const t = svc.threads.get(key);
  if (t?.end.release.kind !== 'pending') return;
  t.end.release = state;
  forget(svc, ownRelease(key));
  refreshWriters(svc, key);
  publish(svc, t);
  if (t.id === undefined) return;
  const soon = now(svc) + RESUME_DELAY;
  for (const [waiting, by] of svc.openings.reopening) {
    if (svc.threads.get(waiting)?.params.resume === t.id) svc.openings.reopening.set(waiting, Math.min(by, soon));
  }
};

export const releaseAnswered = (svc: Service, w: Extract<Waiting, { for: 'release' }>, message: unknown): void => {
  if (at(message, 'result', 'status') === 'notLoaded') settleRelease(svc, w.key, { kind: 'unloaded' });
  else if (w.unsupportedOk && at(message, 'error', 'code') === -32601) settleRelease(svc, w.key, { kind: 'settled' });
};

// ------------------------------------------------------------------------------------------------------------- asking to unload

interface Ask {
  readonly first: boolean;
  readonly idle: boolean;
}
/** A server with nothing left ends by itself, but a peer or a tool server of the person's keeps it, and the thread's file with it. */
const kept = (t: Thread, hasPeer: boolean): boolean => hasPeer || t.writers.tree;
/** Whether this thread is due to be let go of now. */
const due = (t: Thread, peer: boolean, time: number): Ask | undefined => {
  const { release } = t.end;
  const hasPeer = kept(t, peer);
  if (release.kind === 'onIdle') return { first: true, idle: true };
  if (release.kind === 'onClose' || release.kind === 'lateOpen') return hasPeer ? { first: true, idle: false } : undefined;
  if (release.kind !== 'pending' || release.recheck === undefined || release.recheck > time) return undefined;
  return release.idle || hasPeer ? { first: false, idle: release.idle } : undefined;
};
/** Another conversation is about to load the same saved thread. */
const wantedByPeer = (svc: Service, id: string): boolean =>
  [...svc.threads.values()].some(
    (peer) =>
      peer.id === undefined &&
      !svc.openings.resuming.has(peer.key) &&
      !svc.openings.reopening.has(peer.key) &&
      (peer.params.resume === id || peer.opening.fork?.point.session === id),
  );

const letGo = async (svc: Service, t: Thread, id: string, { first, idle }: Ask, time: number): Promise<boolean> => {
  const unsupportedOk = first && t.end.release.kind === 'onClose';
  // Shutdown can start a hook, so the tree is still checked. If the closing notice is lost, the same request can establish
  // that the runtime is gone.
  const recheck = first ? time + FIRST_RECHECK : idle ? undefined : time + RECHECK;
  t.end.release = { kind: 'pending', idle, ...(recheck === undefined ? {} : { recheck }) };
  forget(svc, ownRelease(t.key));
  svc.nextId += 1;
  const request = `faber-release-${svc.nextId}`;
  const sent = await write(svc, { id: request, method: 'thread/unsubscribe', params: { threadId: id } });
  if (sent === 'ok') {
    svc.waiting.set(request, { for: 'release', key: t.key, unsupportedOk, ...(idle && !first ? { by: time + HEALTH_GRACE } : {}) });
  } else if (sent === 'failed' && unsupportedOk) {
    settleRelease(svc, t.key, { kind: 'settled' });
  }
  return sent !== 'torn';
};

export const releaseThreads = async (svc: Service): Promise<void> => {
  if (!svc.greeting.releases || svc.life.stopping) return;
  const time = now(svc);
  const hasPeer = [...svc.threads.values()].some((t) => !t.end.closing);
  const asks = [...svc.threads.values()].flatMap((t) => {
    const ask = due(t, hasPeer, time);
    if (!ask || t.id === undefined || !drained(t, svc.subagents) || svc.byId.get(t.id) !== t.key || wantedByPeer(svc, t.id)) return [];
    return [{ t, id: t.id, ask }];
  });
  for (const { t, id, ask } of asks) if (!(await letGo(svc, t, id, ask, time))) return;
};
/** When the next release is asked about again. */
export const nextRecheck = (svc: Service): number | undefined => {
  if (!svc.greeting.releases || svc.life.stopping) return undefined;
  const time = now(svc);
  const hasPeer = [...svc.threads.values()].some((t) => !t.end.closing);
  const times = [...svc.threads.values()].flatMap((t) => {
    const { release } = t.end;
    return release.kind === 'pending' && release.recheck !== undefined && release.recheck > time && (release.idle || kept(t, hasPeer)) ? [release.recheck] : [];
  });
  return times.length === 0 ? undefined : Math.min(...times);
};

/** Closed conversations with nothing left running leave the server, and the engine hears that their writers ended. */
export const leaveClosed = (svc: Service): void => {
  for (const t of [...svc.threads.values()]) {
    if (!canLeave(t, svc.subagents, ownsProcess(svc), () => leftBehind(svc) || (t.writers.mcpSince !== undefined && !serversAtRest(svc, t)))) continue;
    const opening = [...svc.waiting.values()].some(
      (w) => ((w.for === 'thread' && w.by !== undefined) || w.for === 'forkTail') && w.key === t.key,
    );
    if (t.id === undefined && opening) continue;
    forgetSubagents(svc.subagents, t.key);
    removeThread(svc, t.key);
    t.sink({ type: 'writerExit', confirmed: true });
    // A replacement may already have resumed this same native thread.
    if (t.id !== undefined && svc.byId.get(t.id) === t.key) svc.byId.delete(t.id);
  }
};

// ------------------------------------------------------------------------------------------------- an open conversation rests

/** Asks for the thread's goal first: an unfinished one keeps working by itself and must stay loaded. */
export const restThread = async (svc: Service, key: number, release: IdleThreadRelease): Promise<void> => {
  refreshWriters(svc, key);
  const t = svc.threads.get(key);
  const asked = [...svc.waiting.values()].some((w) => w.for === 'idleGoal' && w.key === key);
  const allowed = svc.greeting.releases && !svc.options.userHooks && !asked && svc.byId.get(release.thread) === key;
  if (!t || !allowed || !readyToRest(t, svc.subagents, release.thread, () => leftBehind(svc))) return;
  svc.nextId += 1;
  const id = svc.nextId;
  const sent = await write(svc, { id, method: 'thread/goal/get', params: { threadId: release.thread } });
  if (sent === 'ok') svc.waiting.set(String(id), { for: 'idleGoal', key, by: now(svc) + HEALTH_GRACE, release });
  else if (sent === 'failed') release.retry();
  else svc.life.over = true;
};

/** Undefined when the answer does not tell. */
const goalSafe = (message: unknown): boolean | undefined => {
  const error = at(message, 'error');
  const result = at(message, 'result');
  if (error === null) {
    if (!has(result, 'goal')) return undefined;
    const status = str(at(result, 'goal', 'status'));
    if (at(result, 'goal') === null) return true;
    return status === undefined ? undefined : status === 'complete';
  }
  const off = at(error, 'code') === -32600 && at(error, 'message') === 'goals feature is disabled';
  return off && !has(message, 'result') ? true : undefined;
};
export const restAnswered = (svc: Service, w: Extract<Waiting, { for: 'idleGoal' }>, message: unknown): void => {
  const safe = goalSafe(message);
  if (safe === undefined || w.by <= now(svc)) return w.release.retry();
  refreshWriters(svc, w.key);
  const t = svc.threads.get(w.key);
  const { thread } = w.release;
  if (!safe || !t || svc.byId.get(thread) !== w.key || !readyToRest(t, svc.subagents, thread, () => leftBehind(svc)) || !w.release.accept()) return;
  t.end.closing = true;
  t.end.release = { kind: 'onIdle' };
  t.identity?.identity.revoke();
  publish(svc, t);
};
