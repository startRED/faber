// What follows the end of a turn while "Keep going" is on, from what the turn left alone.
import type { Away, KeepGoing, KeepWait } from '../../shared/model.ts';

/** Turns that did real work, sent by Faber, before it stops and lets the person look. One that only waited does not count. */
export const MAX_TURNS = 200;
/** Failures in a row (an error, or no AI Faber can reach) before it stops. */
export const MAX_FAILED = 6;
/** Moves to another AI inside one turn. */
export const MAX_MOVES = 4;
/** The longest it waits for a reset it knows, so one it reads wrongly never holds it forever. Seconds, as all below. */
export const MAX_WAIT = 8 * 24 * 3600;
/** With no known reset it looks again this often. A quota reading that shows room wakes it sooner. */
export const RETRY = 600;
export const BUSY_RETRY = 30;
/** After Faber opens, the accounts need a moment to be read before the work goes on. */
export const START_WAIT = 20;
/** The longest it waits for a background command before it looks again; the command's end wakes it sooner. */
const COMMAND_WAIT = 900;
/** After that command ended, Faber sends the next turn this much later. */
export const COMMAND_GRACE = 2;
/**
 * The same for a CLI that tells its agent itself: Faber's own turn is only the net under it, far enough away that the two do
 * not cross in practice.
 */
export const COMMAND_OWN = 120;
/** A turn shorter than this (milliseconds) that changed no file did not work, it only waited or looked. */
export const QUICK_MS = 60_000;
const AWAY_MS = 30 * 60_000;
const BACKOFF = [60, 300, 900] as const;
/** Errors that do not mend by waiting: one that comes twice in a row ends it. */
const PERMANENT = new Set(['error.notConnected', 'error.noSubscription', 'error.workingFolder', 'error.projectGone', 'error.conversationGone', 'error.keepGoing']);

export type Next = 'continue' | { readonly wait: number; readonly why: KeepWait['why'] } | { readonly halt: string };
export interface EndedTurn {
  /** A question for the person was still unanswered. */
  readonly asked: boolean;
  /** The reply said that nothing is left. */
  readonly saidStop: boolean;
  /** The turn only waited. */
  readonly idle: boolean;
  /** A background command of the conversation still runs: its end is what the turn waits for. */
  readonly command: boolean;
}

export const backoff = (failures: number): number => BACKOFF[Math.min(Math.max(failures, 1), BACKOFF.length) - 1] as number;
/** A turn that only waited rests two minutes, up to five when it keeps happening. */
export const rest = (kg: Pick<KeepGoing, 'idle'>): number => 120 + 60 * Math.min(kg.idle, 3);

/** What follows one more failure: a longer rest each time, then the end. */
export const failure = (kg: Pick<KeepGoing, 'failed' | 'lastError'>, error: string): Next => {
  const failures = kg.failed + 1;
  if (failures >= MAX_FAILED || (PERMANENT.has(error) && kg.lastError === error)) return { halt: 'reason.keepGoing.failed' };
  return { wait: backoff(failures), why: 'retry' };
};

/** What follows a turn that ended well. `noRoom` is why no AI may answer next; `kg.work` already counts the turn. */
export const next = (kg: Pick<KeepGoing, 'work' | 'idle'>, ended: EndedTurn, noRoom: string | null): Next => {
  if (ended.asked) return { halt: 'reason.keepGoing.asked' };
  if (ended.saidStop) return { halt: 'reason.keepGoing.done' };
  if (kg.work >= MAX_TURNS) return { halt: 'reason.keepGoing.cap' };
  if (noRoom !== null) return { halt: noRoom };
  if (!ended.idle) return 'continue';
  return ended.command ? { wait: COMMAND_WAIT, why: 'command' } : { wait: rest(kg), why: 'rest' };
};

/** What it did since it was turned on, once that was long enough for the person to be away. */
export const awayOf = (kg: KeepGoing, now: number): Away | undefined => {
  const ms = now - kg.since;
  return kg.since > 0 && ms >= AWAY_MS ? { minutes: Math.floor(ms / 60_000), turns: kg.work, switches: kg.switches, answered: kg.answered } : undefined;
};
