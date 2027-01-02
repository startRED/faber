// One conversation's side of the shared server: its state, in small groups, and the questions the rest asks of it.
import type { CompactOutcome, ConversationIdentity, EngineEvent, EventSink, NativePoint, UserTurn } from '../contract.ts';
import type { CommandRunner, CommandTree } from './runner.ts';
import type { CardReply } from './replies.ts';
import type { Outside } from './outside.ts';
import type { CodexDelivery, CodexThread } from './rules.ts';
import { subagentWriters } from './subagents.ts';
import type { Subagents } from './subagents.ts';
import { commandsPending, commandsUnknown } from './turn-state.ts';
import type { CodexTurnState } from './turn-state.ts';

/** What the engine knows of a goal the saved thread may hold: `checkStopped` keeps it held, `rearm` lets it go on. */
export type NativeGoalOpen = 'ordinary' | 'checkStopped' | 'rearm';
export interface ThreadIdentity {
  readonly identity: ConversationIdentity;
  readonly nativeGoal: NativeGoalOpen;
  /** Starts this conversation's own commands, under its identity. */
  readonly runner?: CommandRunner;
}

const STOP_GRACE_MS = 5000;

// ---------------------------------------------------------------------------------------------------------- small groups

export type GoalResume = 'allow' | 'check' | 'hold' | 'rearm' | 'rearmConfirmed';
/** How the thread is being opened. Nothing here matters once it has an id. */
export interface Opening {
  readonly fork?: { readonly point: NativePoint; verified: boolean };
  /** The saved thread is cut before this turn first. */
  beforeTurn?: string;
  /** The saved thread was let go of, so a resume takes this conversation's new settings. */
  unsubscribed: boolean;
  retryHeldUntil?: number;
  goal: GoalResume;
  nativeGoal: NativeGoalOpen;
  title?: string;
  leavePlan: boolean;
  /** What Codex has of its own, as far as it answered. */
  outside?: { config?: Pick<Outside, 'servers' | 'project'>; skills?: readonly string[]; hooks?: readonly string[] | 'unread' };
}

/**
 * `pending`: no authoritative `turn/started` yet; a `turn/start` answer may give a provisional id. `classifying`: an empty
 * compaction answer cannot name the turn, its first item can. `compacted`: it is the compaction, and it was applied.
 */
export type TurnNotice = 'pending' | 'visible' | 'suppressed' | 'classifying' | 'compacting' | 'compacted';
/** `sent` has no turn id. After an ambiguous end, `until` gives the next turn time to name it. */
export type CompactRequest = { readonly kind: 'none' } | { readonly kind: 'queued' } | { readonly kind: 'sent'; readonly until?: number };
export interface Turn {
  id?: string;
  notice: TurnNotice;
  running: boolean;
  /** A stop was asked: when it stops being believed. */
  stopBy?: number;
  /** More time for a stop the server answered to, once per stop. */
  grace?: { readonly original: number; readonly extended: number };
  /** The stop is owed to a turn whose id is still to come. */
  stopOwed: boolean;
  /** Turns that ended before the answer that names them. */
  early: unknown[];
  queued: UserTurn[];
  compact: CompactRequest;
}

/** What Codex waits for: its request ids, by the id the engine answers with. */
export interface Asks {
  readonly approvals: Map<string, unknown>;
  /** The approvals answered in a shape of their own. */
  readonly cards: Map<string, CardReply>;
  /** Tool calls waiting for the engine, by the call's id. */
  readonly calls: Map<string, unknown>;
}

export interface RunningCommand {
  cancel?: () => void;
  running: boolean;
}
/** What may still be writing in the folder. */
export interface Writers {
  readonly commands: Map<string, RunningCommand>;
  readonly unconfirmed: Map<string, CommandTree>;
  /** The server's own tree has members this conversation may own. */
  tree: boolean;
  /** When this runtime first used a tool server, in ms since 1970: one may keep state between turns, or run a job. */
  mcpSince?: number;
  /** At the last look `tree` was only tool servers at rest. */
  atRest: boolean;
  /** Local commands or hooks may leave a child beyond the terminal the server reported. */
  processToolsUsed: boolean;
}

/** How far the native thread is from being let go of, so its runtime unloads. */
export type Release =
  | { readonly kind: 'keep' | 'unconfirmedOpen' | 'lateOpen' | 'onClose' | 'onIdle' | 'settled' | 'unloaded' }
  | { readonly kind: 'pending'; readonly recheck?: number; readonly idle: boolean };
export interface Ending {
  closing: boolean;
  stopChildren: boolean;
  stopReported: boolean;
  /** A stop nobody confirmed: the thread takes no more work. */
  blocked: boolean;
  release: Release;
}

/** The folder a guarded thread works in, when it is the one of its conversation's own copy, checked at every call. */
export type OwnCopy = () => Promise<string | undefined>;

export interface Thread {
  readonly key: number;
  readonly sink: EventSink;
  readonly params: CodexThread;
  readonly delivery?: CodexDelivery;
  readonly identity?: ThreadIdentity;
  readonly ownCopy?: OwnCopy;
  id?: string;
  readonly opening: Opening;
  readonly turn: Turn;
  readonly reading: CodexTurnState;
  readonly asks: Asks;
  readonly writers: Writers;
  readonly end: Ending;
}

export type ThreadStart = Pick<Thread, 'key' | 'sink' | 'params' | 'delivery' | 'identity' | 'ownCopy' | 'reading'> & {
  readonly fork?: NativePoint;
  readonly beforeTurn?: string;
};
export const newThread = (start: ThreadStart): Thread => {
  const { fork, beforeTurn, ...rest } = start;
  const nativeGoal = start.identity?.nativeGoal ?? 'ordinary';
  return {
    ...rest,
    opening: {
      ...(fork ? { fork: { point: fork, verified: false } } : {}),
      ...(beforeTurn === undefined ? {} : { beforeTurn }),
      unsubscribed: false,
      goal: nativeGoal === 'ordinary' ? 'allow' : 'check',
      nativeGoal,
      ...(start.params.title === undefined ? {} : { title: start.params.title }),
      leavePlan: start.params.leavePlan === true,
    },
    turn: { notice: 'pending', running: false, stopOwed: false, early: [], queued: [], compact: { kind: 'none' } },
    asks: { approvals: new Map(), cards: new Map(), calls: new Map() },
    writers: { commands: new Map(), unconfirmed: new Map(), tree: false, atRest: false, processToolsUsed: false },
    end: { closing: false, stopChildren: false, stopReported: false, blocked: false, release: { kind: 'keep' } },
  };
};

// -------------------------------------------------------------------------------------------------------------- the turn

export const stopping = (turn: Turn): boolean => turn.stopBy !== undefined;
/** Something of this conversation is on the wire, whether or not it has a turn id. */
export const active = (turn: Turn): boolean => turn.running || stopping(turn);
export const busy = (turn: Turn): boolean => active(turn) || turn.id !== undefined;
export const askStop = (turn: Turn, now: number): void => {
  turn.stopBy ??= now + STOP_GRACE_MS;
};
export const finishTurn = (turn: Turn): void => {
  turn.running = false;
  delete turn.stopBy;
};
export const stopDeadline = ({ stopBy, grace }: Turn): number | undefined =>
  stopBy !== undefined && grace?.original === stopBy ? grace.extended : stopBy;
export const compactionTurn = (notice: TurnNotice): boolean => notice === 'compacting' || notice === 'compacted';

/** Takes nothing more from the person or from Codex. */
export const shut = ({ end }: Thread): boolean => end.blocked || end.closing;

const NOTHING_USED = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0 };
/** The end of a reply that never reached a turn. */
export const nothingDone = (reason: string): EngineEvent => ({ type: 'done', ok: false, reason, costTotalUsd: 0, ...NOTHING_USED, incomplete: false });
/** This conversation cannot go on. A message still waiting here never reached Codex. */
export const failed = ({ turn, sink }: Thread, message: string): void => {
  if (turn.queued.length > 0) sink({ type: 'unsent' });
  sink({ type: 'error', message, fatal: true });
};
export const compactFinished = (outcome: CompactOutcome): EngineEvent => ({ type: 'compactFinished', outcome });

/** A turn that began by itself while a compaction was asked for turned out to be an ordinary one. */
export const revealTurn = ({ turn, end, sink }: Thread): void => {
  if (end.blocked || end.closing || end.stopChildren || stopping(turn)) {
    turn.notice = 'suppressed';
    return;
  }
  turn.notice = 'visible';
  sink({ type: 'ownTurn' });
  sink({ type: 'turnStarted' });
};

/** Asks the turn to stop. The turn to name to the server, when it is known; else the stop is owed to it. */
export const interruptTurn = (t: Thread, now: number): { readonly thread: string; readonly turn: string } | undefined => {
  for (const command of t.writers.commands.values()) {
    command.cancel?.();
    delete command.cancel;
  }
  if (t.end.blocked || stopping(t.turn) || !busy(t.turn)) return undefined;
  askStop(t.turn, now);
  const known = t.id !== undefined && t.turn.id !== undefined;
  t.turn.stopOwed = !known;
  return known ? { thread: t.id as string, turn: t.turn.id as string } : undefined;
};

// ------------------------------------------------------------------------------------------------- who may still be writing

export const waitingOnTree = ({ writers, turn }: Thread): boolean => writers.tree && !busy(turn);

const ownSubagents = (t: Thread, subagents: Subagents) => [...subagents.values()].filter((sub) => sub.key === t.key);
export const nativePending = (t: Thread, subagents: Subagents): boolean =>
  commandsPending(t.reading.commands) || ownSubagents(t, subagents).some((sub) => commandsPending(sub.state.commands));

const LETTING_GO: readonly Release['kind'][] = ['unconfirmedOpen', 'lateOpen', 'onClose', 'onIdle', 'pending'];
export const publishWriters = (t: Thread, subagents: Subagents, ownsServer: boolean, serversAtRest: () => boolean, recheck?: () => Promise<void>): void => {
  const { writers, turn, end, reading } = t;
  const helpers = subagentWriters(subagents, t.key);
  const heldByTree = ownsServer && writers.tree;
  const names = [
    ...helpers.active,
    ...[...writers.commands.keys()].map((id) => `command:${id}`),
    ...[...reading.commands.items.keys()].map((id) => `native-command:${id}`),
    ...(heldByTree ? ['process-tree'] : []),
    ...(turn.id === undefined ? [] : [`turn:${turn.id}`]),
  ];
  const doubt =
    helpers.unknown ||
    end.blocked ||
    LETTING_GO.includes(end.release.kind) ||
    writers.unconfirmed.size > 0 ||
    commandsUnknown(reading.commands) ||
    (active(turn) && turn.id === undefined);
  writers.atRest = heldByTree && !busy(turn) && serversAtRest();
  const onlyServers = writers.atRest && !doubt && names.length === 1;
  t.sink({ type: 'writers', active: names.sort(), unknown: doubt || heldByTree, ...(recheck && { recheck }), ...(onlyServers && { onlyServers }) });
};

/** Nothing of this conversation runs any more. */
export const drained = (t: Thread, subagents: Subagents): boolean => {
  const helpers = subagentWriters(subagents, t.key);
  return (
    !busy(t.turn) &&
    !t.turn.stopOwed &&
    !t.end.blocked &&
    t.writers.commands.size === 0 &&
    t.writers.unconfirmed.size === 0 &&
    t.asks.calls.size === 0 &&
    !commandsPending(t.reading.commands) &&
    helpers.active.length === 0 &&
    !helpers.unknown
  );
};

/** A closed conversation whose folder can be handed back. */
export const canLeave = (t: Thread, subagents: Subagents, ownsServer: boolean, leftBehind: () => boolean): boolean =>
  t.end.closing &&
  !['unconfirmedOpen', 'lateOpen', 'onIdle', 'pending'].includes(t.end.release.kind) &&
  drained(t, subagents) &&
  // The servers of its own runtime go with it, and those of its peers are no reason to hold its folder.
  (!ownsServer || (t.id !== undefined && (!t.writers.tree || (t.end.release.kind === 'unloaded' && !leftBehind()))));

/** An open conversation whose native thread can unload until its next message. */
export const readyToRest = (t: Thread, subagents: Subagents, id: string, leftBehind: () => boolean): boolean =>
  !t.end.closing &&
  t.end.release.kind === 'keep' &&
  t.writers.mcpSince === undefined &&
  t.id === id &&
  t.turn.queued.length === 0 &&
  t.turn.compact.kind === 'none' &&
  t.asks.approvals.size === 0 &&
  drained(t, subagents) &&
  !(t.writers.tree && t.writers.processToolsUsed && leftBehind());
