// The shared server's state, and the few actions every part of the driver needs: writing, asking, stopping.
// One warm server serves every conversation of an area, so a mistake here reaches a peer: state is kept per thread or per
// concern, and only this file ends the process.
import type { Patches } from './changes.ts';
import type { AppAnswer, AppRequest, Area, IdleThreadRelease, Permissions, Reply, Reported, UserTurn } from '../contract.ts';
import { writeLine } from './process.ts';
import type { ServerProcess, Written } from './process.ts';
import { WireTokens } from './tokens.ts';
import type { Timers } from '../runner.ts';
import { startParams } from './params.ts';
import type { CodexDelivery, CodexRules } from './rules.ts';
import type { CommandOutput, CommandRunner } from './runner.ts';
import type { Subagents } from './subagents.ts';
import { subagentsAtWork } from './subagents.ts';
import { active, failed, publishWriters, waitingOnTree } from './thread.ts';
import type { Thread } from './thread.ts';
import { stoppable } from './turn-state.ts';

/** `now` in milliseconds on a clock that only goes forward; what `after` returns cancels it. */
export type Clock = Pick<Timers, 'now' | 'after'>;

/** What an answer from Codex is for. `by`: when Faber stops waiting for it. */
export type Waiting =
  | { readonly for: 'initialize' }
  | { readonly for: 'unsubscribe'; readonly key: number; readonly by: number }
  | { readonly for: 'goal'; readonly key: number; readonly by: number }
  | { readonly for: 'forkTail'; readonly key: number; readonly by: number; readonly copy: ForkCopy }
  | { readonly for: 'release'; readonly key: number; readonly unsupportedOk: boolean; readonly by?: number }
  | { readonly for: 'idleGoal'; readonly key: number; readonly by: number; readonly release: IdleThreadRelease }
  | { readonly for: 'thread' | 'revert'; readonly key: number; by?: number }
  | { readonly for: 'turnStart' | 'interrupt' | 'compact' | 'subagentStop'; readonly key: number }
  /** Its tag tells the engine which message it was. */
  | { readonly for: 'steer'; readonly key: number; readonly tag: string }
  | {
      readonly for: 'mcpStatus';
      readonly thread: string;
      readonly reply: Reply<readonly Reported[] | null>;
      readonly rows: readonly Reported[];
      readonly cursors: ReadonlySet<string>;
    }
  | { readonly for: 'app'; readonly request: AppRequest; readonly reply: Reply<AppAnswer> }
  | NativeEnd;
/** What is kept of a fork's answer while its last turn is checked: never the copied transcript. */
export interface ForkCopy {
  readonly id: string;
  readonly model?: string;
}
/** A command of Codex's own being ended: first told to stop, then looked for until it is gone. */
export interface NativeEnd {
  readonly for: 'nativeStop' | 'nativeGone';
  readonly key: number;
  readonly thread: string;
  readonly item: string;
  readonly process: string;
  readonly pages: number;
}

export interface ServeOptions {
  readonly area: Area;
  readonly permissions: Permissions;
  readonly windows: boolean;
  readonly userHooks: boolean;
  readonly rules: CodexRules;
  readonly runner: CommandRunner;
  readonly tools: CodexDelivery;
  readonly clock: Clock;
}

/** Conversations on their way to a thread, by key, with when each stops waiting. */
export interface Openings {
  /** Opened before Codex finished starting, in order, so request ids stay predictable. */
  pending: number[];
  /** Waiting for the saved thread to be let go of. */
  readonly resuming: Map<number, number>;
  /** Waiting to ask again for a thread that was still held. */
  readonly reopening: Map<number, number>;
  /** Waiting for the account's tool server names, to turn them off. */
  readonly exposure: Map<number, number>;
}
export interface Greeting {
  ready: boolean;
  /** This release's protected profiles were checked on Windows. */
  guardedMxc: boolean;
  /** This release says when an unsubscribed thread finished shutting down. */
  releases: boolean;
  /** For the update sentinels: sent with the first threads that open, until it holds the answer about the skills folder. */
  seen?: { readonly version: string; skills?: true | string };
  seenSent: boolean;
  tools: CodexDelivery;
}
export interface Health {
  lastWire: number;
  readonly initializeBy: number;
  activeSince?: number;
  /** The probe is out: any word from the server before this proves it answers. */
  until?: number;
  lastCheck?: number;
  treePollAt?: number;
}
export interface Life {
  /** Takes new conversations. */
  alive: boolean;
  /** The process was told to end: commands wait for the drain. */
  stopping: boolean;
  /** The main loop is done. */
  over: boolean;
  retired: boolean;
  receivedOpen: boolean;
  /** Every process of the server is confirmed gone. */
  confirmed: boolean;
  /** Why the server was given up on, as a key. */
  failure?: string;
}

export interface Service {
  readonly options: ServeOptions;
  readonly process: ServerProcess;
  readonly tokens: WireTokens;
  readonly threads: Map<number, Thread>;
  readonly byId: Map<string, number>;
  readonly subagents: Subagents;
  readonly patches: Patches;
  readonly waiting: Map<string, Waiting>;
  readonly openings: Openings;
  readonly greeting: Greeting;
  readonly health: Health;
  readonly life: Life;
  /** Commands to the server still unread: an idle stop would lose them. */
  readonly queued: () => number;
  readonly checkTree: (key: number) => Promise<void>;
  /** A command of Faber's own ended. */
  readonly commandDone: (key: number, request: unknown, output: CommandOutput) => void;
  nextId: number;
}

const STARTUP_GRACE = 30_000;
export const HEALTH_GRACE = 5000;

export const newService = (
  parts: Pick<Service, 'options' | 'process' | 'life' | 'queued' | 'checkTree' | 'commandDone'>,
): Service => {
  const now = parts.options.clock.now();
  return {
    ...parts,
    tokens: new WireTokens(),
    threads: new Map(),
    byId: new Map(),
    subagents: new Map(),
    patches: new Map(),
    waiting: new Map(),
    openings: { pending: [], resuming: new Map(), reopening: new Map(), exposure: new Map() },
    greeting: { ready: false, guardedMxc: false, releases: false, seenSent: false, tools: parts.options.tools },
    health: { lastWire: now, initializeBy: now + STARTUP_GRACE },
    nextId: 0,
  };
};

export const now = (svc: Service): number => svc.options.clock.now();

// ----------------------------------------------------------------------------------------------------- writing and asking

/** Ends the process and all it started. Asked again after a stop nobody confirmed. */
export const endProcess = async (svc: Service): Promise<void> => {
  if (!svc.life.confirmed) svc.life.confirmed = await svc.process.kill();
};
export const stopServer = async (svc: Service): Promise<void> => {
  svc.life.stopping = true;
  svc.life.alive = false;
  await endProcess(svc);
};

/** A torn line poisons the whole stream, for every conversation: the process ends. */
export const write = async (svc: Service, message: unknown): Promise<Written> => {
  const result = await writeLine(svc.process, `${JSON.stringify(message)}\n`, svc.options.clock);
  if (result === 'torn') await endProcess(svc);
  return result;
};
export const answer = async (svc: Service, id: unknown, result: unknown): Promise<Written> => write(svc, { id, result });
export const request = async (svc: Service, method: string, params: unknown, waiting: Waiting): Promise<void> => {
  svc.nextId += 1;
  svc.waiting.set(String(svc.nextId), waiting);
  await write(svc, { id: svc.nextId, method, params });
};

export const isWaiting = (svc: Service, test: (waiting: Waiting) => boolean): boolean => [...svc.waiting.values()].some(test);
export const forget = (svc: Service, test: (waiting: Waiting) => boolean): void => {
  for (const [id, waiting] of svc.waiting) if (test(waiting)) svc.waiting.delete(id);
};
export const turnStartPending = (svc: Service, key: number): boolean => isWaiting(svc, (w) => w.for === 'turnStart' && w.key === key);

// ------------------------------------------------------------------------------------------------------------ the threads

/** Forgets the conversation. Its token dies with it. */
export const removeThread = (svc: Service, key: number): Thread | undefined => {
  const t = svc.threads.get(key);
  svc.threads.delete(key);
  t?.identity?.identity.revoke();
  return t;
};
/** The conversation could not go on, and nothing of it runs. */
export const dropThread = (svc: Service, key: number, message: string): void => {
  const t = removeThread(svc, key);
  if (t) failed(t, message);
  t?.sink({ type: 'writerExit', confirmed: true });
};

/** False for a replayed recording: no process stands behind the pipes. */
export const ownsProcess = (svc: Service): boolean => svc.process.tree !== undefined;
export const publish = (svc: Service, t: Thread): void => {
  const recheck = async (): Promise<void> => {
    await svc.process.named?.();
    if (!svc.life.over && svc.threads.get(t.key) === t) await svc.checkTree(t.key);
  };
  publishWriters(t, svc.subagents, ownsProcess(svc), () => serversAtRest(svc, t), svc.process.named && !svc.life.over && !t.end.closing ? recheck : undefined);
};

/** Terminals leave the server's group on Unix, so every conversation shares the doubt about what is still running. */
export const sharedDoubt = (svc: Service): boolean => svc.process.externalDescendants !== undefined;
export const treeEmpty = (svc: Service): boolean => {
  try {
    return svc.process.descendants?.().length === 0 && (svc.process.externalDescendants?.().length ?? 0) === 0;
  } catch {
    return false;
  }
};
/** Something a command or a hook started may still run: more than tool servers is left under the server, or nobody can tell. */
export const leftBehind = (svc: Service): boolean => {
  const { working, externalDescendants } = svc.process;
  try {
    return working ? working().length > 0 || (externalDescendants?.().length ?? 0) > 0 : !treeEmpty(svc);
  } catch {
    return true;
  }
};
/** Under the server run only the person's own tool servers, and no job this conversation may have given one: its files can be
 * noted and put back. A job writes in the folder of the conversation that gave it, as everything else of one does. */
export const serversAtRest = (svc: Service, t: Thread): boolean => {
  const { working, externalDescendants } = svc.process;
  try {
    const left = working?.({ now: Date.now(), spoke: undefined, called: t.writers.mcpSince, forFiles: true, shared: true });
    return left?.length === 0 && (externalDescendants?.().length ?? 0) === 0;
  } catch {
    return false;
  }
};
/** Looks at the server's tree for one conversation, or for all that wait on it. */
export const refreshWriters = (svc: Service, key?: number): void => {
  const shared = sharedDoubt(svc);
  const concerned = [...svc.threads.values()].filter((t) => shared || (key === undefined ? waitingOnTree(t) : t.key === key));
  if (concerned.length === 0) return;
  const held = ownsProcess(svc) && !treeEmpty(svc);
  const changed = concerned.filter((t) => t.writers.tree !== held || (held && waitingOnTree(t) && t.writers.atRest !== serversAtRest(svc, t)));
  for (const t of changed) t.writers.tree = held;
  for (const t of changed) publish(svc, t);
};

// -------------------------------------------------------------------------------------------------------------- the turns

export const startTurn = async (svc: Service, t: Thread, id: string, message: UserTurn): Promise<void> => {
  const { turn, reading, opening } = t;
  if (!active(turn) && turn.id === undefined) {
    // An old answer can arrive after its turn ended and a new one started.
    forget(svc, (w) => w.for === 'turnStart' && w.key === t.key);
    if (reading.total) reading.base = reading.total;
    else delete reading.base;
  }
  turn.running = true;
  publish(svc, t);
  const leavePlan = opening.leavePlan && reading.model !== '';
  if (leavePlan) opening.leavePlan = false;
  const params = startParams(id, t.params, reading.model, message, { leavePlan, effort: svc.options.rules.launch.EFFORT });
  await request(svc, 'turn/start', params, { for: 'turnStart', key: t.key });
};

export const startCompaction = async (svc: Service, t: Thread, id: string): Promise<void> => {
  t.turn.compact = { kind: 'sent' };
  t.turn.running = true;
  publish(svc, t);
  await request(svc, 'thread/compact/start', { threadId: id }, { for: 'compact', key: t.key });
};

export const askInterrupt = (svc: Service, key: number, thread: string, turn: string): Promise<void> =>
  request(svc, 'turn/interrupt', { threadId: thread, turnId: turn }, { for: 'interrupt', key });

/** Stop reaches the conversation's subagents too; one that just ended answers with an error nobody needs. */
export const stopSubagents = async (svc: Service, key: number): Promise<void> => {
  for (const { thread, turn } of subagentsAtWork(svc.subagents, key)) {
    await request(svc, 'turn/interrupt', { threadId: thread, turnId: turn }, { for: 'subagentStop', key });
  }
};

/** Tries again to end the commands of Faber's own whose end nobody confirmed. */
export const retryCommands = (svc: Service, t: Thread): void => {
  for (const [command, tree] of t.writers.unconfirmed) {
    const known = t.writers.commands.get(command);
    if (known?.running) continue;
    if (known) known.running = true;
    const finish = (confirmed: boolean): void =>
      svc.commandDone(t.key, JSON.parse(command), {
        success: false,
        text: 'error.cli.stopUnconfirmed',
        confirmed,
        ...(confirmed ? {} : { unresolved: tree }),
      });
    tree.retire().then(finish, () => finish(false));
  }
};

/** Ends the commands Codex left running for this conversation and its subagents. The server only names terminals. */
export const stopNative = async (svc: Service, key: number): Promise<void> => {
  refreshWriters(svc, key);
  const t = svc.threads.get(key);
  if (t) retryCommands(svc, t);
  const own = t?.id === undefined ? [] : stoppable(t.reading.commands).map((command) => ({ ...command, thread: t.id as string }));
  const helpers = [...svc.subagents].flatMap(([thread, sub]) =>
    sub.key === key ? stoppable(sub.state.commands).map((command) => ({ ...command, thread })) : [],
  );
  for (const { thread, item, process } of [...own, ...helpers]) {
    const asked = isWaiting(
      svc,
      (w) => (w.for === 'nativeStop' || w.for === 'nativeGone') && w.key === key && w.thread === thread && w.item === item && w.process === process,
    );
    if (asked) continue;
    const params = { threadId: thread, processId: process };
    await request(svc, 'thread/backgroundTerminals/terminate', params, { for: 'nativeStop', key, thread, item, process, pages: 100 });
  }
};
