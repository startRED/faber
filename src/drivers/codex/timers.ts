// What is due without anybody asking: the housekeeping before every wait, and the one next deadline of the whole server.
import { beginIdleStop } from './commands.ts';
import { compactFinished, finishTurn, shut, stopDeadline, waitingOnTree, busy, nativePending, drained } from './thread.ts';
import type { Thread } from './thread.ts';
import { abandonOpen, configOverdue, discardFork, failBeforeOpen, goalOverdue, IDLE_RESUME_UNCONFIRMED, openIfLive, OPEN_TIMEOUT } from './opening.ts';
import { leaveClosed, nextRecheck, releaseThreads } from './release.ts';
import { writeLine } from './process.ts';
import { HEALTH_GRACE, isWaiting, now, ownsProcess, publish, refreshWriters, stopServer, treeEmpty } from './service.ts';
import type { Service, Waiting } from './service.ts';
import { subagentWriters } from './subagents.ts';
import { STOP_UNCONFIRMED } from './turns.ts';
import { commandsUnknown } from './turn-state.ts';

export const SHARED_SERVICE_STOPPED = 'reason.sharedServiceStopped';
export const SERVICE_STARTUP_TIMEOUT = 'reason.codexStartupTimeout';
const HEALTH_REPLY_ID = 'faber-shared-service-health';
const TREE_POLL = 1000;
// engine-core/src/stuck.rs: how long silence is ordinary.
const QUIET = 600_000;
const QUIET_COMMAND = 1_800_000;
const QUIET_TOOL_SERVER = 900_000;

// ------------------------------------------------------------------------------------------------------------ housekeeping

/** Runs before every wait. What it finds changes with each message, so nothing here is remembered. */
export const settle = async (svc: Service): Promise<void> => {
  reportStops(svc);
  await releaseThreads(svc);
  leaveClosed(svc);
  await resumeWaiting(svc);
  if (!svc.life.stopping && nothingLeft(svc) && beginIdleStop(svc)) await stopServer(svc);
};

/** Once a stopped conversation has nothing left to wait for, it hears whether everything it started is gone. */
const reportStops = (svc: Service): void => {
  if (!ownsProcess(svc)) return;
  for (const t of [...svc.threads.values()]) {
    const waiting = isWaiting(svc, (w) => (w.for === 'nativeStop' || w.for === 'nativeGone') && w.key === t.key);
    if (!t.end.stopChildren || t.end.stopReported || busy(t.turn) || t.writers.commands.size > 0 || waiting) continue;
    refreshWriters(svc, t.key);
    t.end.stopReported = true;
    publish(svc, t);
    const left = t.end.blocked || t.writers.tree || commandsUnknown(t.reading.commands) || subagentWriters(svc.subagents, t.key).unknown;
    if (left) t.sink({ type: 'error', message: 'error.rewind.stopUnconfirmed', fatal: false });
  }
};

/** Conversations waiting for a saved thread to be let go of try again, until their time is over. */
const resumeWaiting = async (svc: Service): Promise<void> => {
  for (const [key, by] of [...svc.openings.resuming]) {
    if (by > now(svc)) {
      await openIfLive(svc, key);
      continue;
    }
    svc.openings.resuming.delete(key);
    const saved = svc.threads.get(key)?.params.resume;
    const release = svc.threads.get(svc.byId.get(saved ?? '') ?? -1)?.end.release;
    const parked = release?.kind === 'onIdle' || (release?.kind === 'pending' && release.idle);
    // Nothing reached the old history or took the new turn. The engine can recover from its own saved transcript.
    failBeforeOpen(svc, key, parked ? IDLE_RESUME_UNCONFIRMED : OPEN_TIMEOUT);
  }
};

/** Every conversation left and none of them holds the server. */
const nothingLeft = (svc: Service): boolean => {
  const threads = [...svc.threads.values()];
  if (threads.length === 0) return svc.life.receivedOpen || svc.life.retired;
  return threads.every((t) => leftServer(svc, t));
};
const leftServer = (svc: Service, t: Thread): boolean => {
  const { end, turn, writers } = t;
  if (!end.closing || (!end.stopChildren && (!drained(t, svc.subagents) || writers.tree))) return false;
  if (end.release.kind === 'onIdle') return false;
  if (end.release.kind === 'pending' && end.release.idle) {
    const asking = isWaiting(svc, (w) => w.for === 'release' && w.key === t.key);
    if (end.release.recheck !== undefined || asking || !treeEmpty(svc)) return false;
  }
  if (nativePending(t, svc.subagents)) return false;
  return (!busy(turn) && !turn.stopOwed) || (ownsProcess(svc) && end.blocked);
};

// ------------------------------------------------------------------------------------------------------------- deadlines

export interface Timer {
  readonly at: number;
  readonly run: () => Promise<void> | void;
}
const least = (times: Iterable<number | undefined>): number | undefined => {
  const known = [...times].filter((at) => at !== undefined);
  return known.length === 0 ? undefined : Math.min(...known);
};
const until = (svc: Service, kinds: readonly Waiting['for'][]): number | undefined =>
  least([...svc.waiting.values()].map((w) => (kinds.includes(w.for) && 'by' in w ? w.by : undefined)));

/** The next thing that happens by itself, if nothing arrives before. */
export const nextTimer = (svc: Service): Timer | undefined => {
  const { exposure, resuming, reopening } = svc.openings;
  const watch = watchServer(svc);
  const timers: readonly [number | undefined, Timer['run']][] = [
    // The housekeeping before the next wait asks again.
    [nextRecheck(svc), () => {}],
    [until(svc, ['release']), () => releasesOverdue(svc)],
    [least(reopening.values()), () => reopenDue(svc)],
    [until(svc, ['goal', 'idleGoal']), () => goalsOverdue(svc)],
    [least(exposure.values()), () => configsOverdue(svc)],
    [until(svc, ['thread', 'revert', 'unsubscribe', 'forkTail']), () => opensOverdue(svc)],
    [least(resuming.values()), () => {}],
    [treePoll(svc), () => (delete svc.health.treePollAt, refreshWriters(svc))],
    [watch.at, watch.run],
  ];
  const at = least(timers.map(([time]) => time));
  const run = timers.find(([time]) => time === at)?.[1];
  return at === undefined || !run ? undefined : { at, run };
};

const releasesOverdue = (svc: Service): void => {
  for (const [id, w] of svc.waiting) if (w.for === 'release' && w.by !== undefined && w.by <= now(svc)) svc.waiting.delete(id);
};
const reopenDue = async (svc: Service): Promise<void> => {
  const due = [...svc.openings.reopening].filter(([, at]) => at <= now(svc));
  for (const [key] of due) svc.openings.reopening.delete(key);
  for (const [key] of due) await openIfLive(svc, key);
};
const goalsOverdue = async (svc: Service): Promise<void> => {
  for (const [id, w] of [...svc.waiting]) {
    if ((w.for !== 'goal' && w.for !== 'idleGoal') || w.by > now(svc)) continue;
    svc.waiting.delete(id);
    if (w.for === 'idleGoal') w.release.retry();
    else await goalOverdue(svc, w.key);
  }
};
const configsOverdue = async (svc: Service): Promise<void> => {
  for (const [key, at] of [...svc.openings.exposure]) {
    if (at > now(svc)) continue;
    svc.openings.exposure.delete(key);
    await configOverdue(svc, key);
  }
};
const opensOverdue = async (svc: Service): Promise<void> => {
  for (const [id, w] of [...svc.waiting]) {
    if (!('by' in w) || w.by === undefined || w.by > now(svc)) continue;
    if (w.for === 'thread' || w.for === 'revert') {
      // Its answer can still come, and is what tells which thread to let go of.
      delete w.by;
      abandonOpen(svc, w.key, OPEN_TIMEOUT);
    } else if (w.for === 'unsubscribe') {
      svc.waiting.delete(id);
      failBeforeOpen(svc, w.key, OPEN_TIMEOUT);
    } else if (w.for === 'forkTail') {
      svc.waiting.delete(id);
      await discardFork(svc, w.key, w.copy.id);
    }
  }
};

const treePoll = (svc: Service): number | undefined => {
  const { health } = svc;
  if (ownsProcess(svc) && [...svc.threads.values()].some(waitingOnTree)) return (health.treePollAt ??= now(svc) + TREE_POLL);
  delete health.treePollAt;
  return undefined;
};

// ------------------------------------------------------------------------------------------------- is the server still there

const working = (t: Thread): boolean => !shut(t) && t.asks.approvals.size === 0 && busy(t.turn);
/** How long the server may stay silent now. Undefined when silence means nothing: nobody works, or a person is asked. */
const quietFor = (svc: Service): number | undefined => {
  const threads = [...svc.threads.values()];
  if (!svc.greeting.ready || threads.some((t) => t.asks.approvals.size > 0)) return undefined;
  const [only, peer] = threads.filter(working);
  if (peer) return QUIET;
  if (!only || only.turn.id === undefined || only.reading.probes.size === 0) return undefined;
  return [...only.reading.probes.values()].includes('command') ? QUIET_COMMAND : QUIET_TOOL_SERVER;
};

const watchServer = (svc: Service): { readonly at: number | undefined; readonly run: Timer['run'] } => {
  const { health, greeting } = svc;
  const quiet = quietFor(svc);
  if (quiet === undefined) delete health.activeSince;
  const quietBy = quiet === undefined ? undefined : Math.max(health.lastWire, (health.activeSince ??= now(svc))) + quiet;
  const threads = [...svc.threads.values()];
  const compactions = threads.map(({ turn, end }) => (turn.compact.kind === 'sent' && !end.blocked ? turn.compact.until : undefined));
  const starting = greeting.ready ? undefined : health.initializeBy;
  const at = health.until ?? least([...threads.map((t) => stopDeadline(t.turn)), quietBy, ...compactions, starting]);
  return { at, run: () => checkServer(svc, quietBy) };
};
const giveUp = (svc: Service, failure: string): void => {
  svc.life.failure = failure;
  svc.life.over = true;
};

const checkServer = async (svc: Service, quietBy: number | undefined): Promise<void> => {
  const { health, greeting } = svc;
  const time = now(svc);
  if (health.until !== undefined) return giveUp(svc, SHARED_SERVICE_STOPPED);
  // No turn was sent before the greeting, so the engine can keep using the ordinary queue and retry path.
  if (!greeting.ready && time >= health.initializeBy) return giveUp(svc, SERVICE_STARTUP_TIMEOUT);
  compactionsOverdue(svc, time);
  const expired = [...svc.threads.values()].filter((t) => (stopDeadline(t.turn) ?? Infinity) <= time);
  if ((quietBy !== undefined && quietBy <= time) || (greeting.ready && expired.some((t) => stopUnanswered(svc, t)))) return probe(svc);
  for (const t of expired) stopExpired(svc, t);
};

/**
 * A loaded-thread list is local and sends no model request. Any message after it proves the server answers and protects its
 * peers, even when this version refuses the method.
 */
const probe = async (svc: Service): Promise<void> => {
  const line = JSON.stringify({ id: HEALTH_REPLY_ID, method: 'thread/loaded/list', params: { limit: 1 } });
  if ((await writeLine(svc.process, `${line}\n`, svc.options.clock)) !== 'ok') return giveUp(svc, SHARED_SERVICE_STOPPED);
  svc.health.lastCheck = now(svc);
  svc.health.until = svc.health.lastCheck + HEALTH_GRACE;
};

/**
 * Acknowledgements and status updates can precede the end of a turn. When the end is missing the server is checked once, but
 * never while another conversation asks the person something.
 */
const stopUnanswered = (svc: Service, t: Thread): boolean => {
  const { stopBy } = t.turn;
  const { lastCheck, lastWire } = svc.health;
  if (shut(t) || stopBy === undefined || (lastCheck !== undefined && stopBy <= lastCheck)) return false;
  const threads = [...svc.threads.values()];
  if (threads.some((peer) => peer !== t && peer.asks.approvals.size > 0)) return false;
  if (t.turn.id !== undefined) return true;
  // Without a known turn, late starts are left to the check of a server that several conversations share.
  const shared = threads.filter(working).length > 1;
  return shared && lastWire <= stopBy - HEALTH_GRACE && isWaiting(svc, (w) => (w.for === 'interrupt' || w.for === 'turnStart') && w.key === t.key);
};

const compactionsOverdue = (svc: Service, time: number): void => {
  for (const t of svc.threads.values()) {
    const { turn, end } = t;
    if (end.blocked || turn.id !== undefined || turn.compact.kind !== 'sent') continue;
    if ((turn.compact.until ?? Infinity) > time && (turn.stopBy ?? Infinity) > time) continue;
    // A known turn ended, but an empty answer cannot prove whether the compaction ran. The thread takes no more work, and a
    // turn that names itself late is still stopped.
    end.blocked = true;
    finishTurn(turn);
    publish(svc, t);
    t.sink(compactFinished('unconfirmed'));
  }
};

/** A shared process cannot be killed for one task: the thread is set aside until its turn ends or the server recovers. */
const stopExpired = (svc: Service, t: Thread): void => {
  t.end.blocked = true;
  finishTurn(t.turn);
  publish(svc, t);
  t.sink({ type: 'error', message: STOP_UNCONFIRMED, fatal: true });
};
