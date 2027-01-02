// The one shape of every CLI driver (src/drivers/<cli>): what the engine asks of a session, what the session reports, and what
// a start is asked to be. A driver knows its CLI's protocol and nothing of conversations, the store or the screen.
import { byteLength } from '../lib/text.ts';
import type { Signals } from '../core/signals.ts';
import type { AdvertisedCommand, Area, BackgroundState, ContextPart, Effort, Image, NativePoint, Part, PermissionMode, ReasoningSummary, ReplyStyle, RunsOn, SentPart, Vendor, WebSearch, WorkCopy } from '../shared/model.ts';
import type { ModelInfo } from '../shared/engine.ts';
import { valueText } from '../shared/codec/json.ts';
import type { ProcessTree } from '../native/types.ts';

export type { AdvertisedCommand, Area, ContextPart, Image, NativePoint, Part, RunsOn, Signals, Vendor, WebSearch };

// ---- What a start is asked to be ----

/** How a session may act. `dontAsk` is Full access; `isolated` exists only inside Faber and is never stored. */
export type Permissions = PermissionMode | 'isolated';
/** The modes that keep the person in the loop. */
export const guarded = (mode: Permissions): boolean => mode !== 'dontAsk' && mode !== 'isolated';

/** The model on this PC that answers. */
export interface LocalRun {
  /** Which start of the server it is: another one may get the same port. */
  readonly server: number;
  readonly port: number;
  readonly context: number;
  readonly name: string;
  /** How hard it thinks, when the person chose. */
  readonly effort?: string;
  /** Its engine reads pictures. One that does not refuses every request of a conversation that holds one. */
  readonly pictures?: boolean;
}
/** What a start takes from the settings besides the mode. Two that differ mean another session. */
export interface Tuning {
  /** Off when missing. */
  readonly web?: WebSearch;
  readonly summary?: ReasoningSummary;
  readonly replyStyle?: ReplyStyle;
  readonly replyStyleText?: string;
  /** The language chosen for Faber's screen, for a message that has none of its own. */
  readonly language?: string;
  readonly assumptions?: boolean;
  /** MCP Apps are on. */
  readonly apps?: boolean;
  /** Absolute paths of the person's "never touch" rules. */
  readonly protected?: readonly string[];
  /** The separate copy a guarded session works in, in each spelling; set by the driver once it checked the copy. */
  readonly ownCopy?: readonly string[];
  readonly publishApproval?: boolean;
  /** The project's own settings load: nothing in them runs by itself, or the person trusted them. */
  readonly projectSettings?: boolean;
  readonly local?: LocalRun;
  readonly benchPersonaOff?: boolean;
  readonly benchReviewOff?: boolean;
  readonly benchCreativeOff?: boolean;
  readonly benchChecksOff?: boolean;
}

/** What the session is: the person's own agent (`offers` may call helpers), a helper, a reviewer or a question on the side. */
export type Helper = 'off' | 'offers' | 'is' | 'reviewer' | 'aside';
/** The models of the CLI's own subagents: a reading one, and every other. */
export interface Subagents {
  readonly read: RunsOn;
  readonly build: RunsOn;
}
/** One server as the CLIs start it: a program, or a web address. `env` and `headers` may hold the person's keys: never logged. */
export interface ServerLaunch {
  readonly name: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  readonly remote?: { readonly url: string; readonly headers: Readonly<Record<string, string>> };
}
/** How Faber's own guide reaches the session, decided when it starts. */
export type Guide = { readonly kind: 'off' | 'text' } | { readonly kind: 'index' | 'plugin'; readonly dir: string };
export interface SavedServers {
  /** Their key by what is installed and switched on now. */
  readonly now: string;
  /** The ids to save for the thread: the ones of its earlier turns stay while its servers are the same. */
  merge(ids: readonly string[], identity: string | undefined): readonly string[];
}
/** The tools, skills and written context handed to one start, prepared by the tools module. Every driver reads its part. */
export interface ToolDelivery {
  readonly startCard?: string;
  readonly manifestStacks: readonly string[];
  /** False while no checked copy of the catalog is there; not a change of servers. */
  readonly catalogReady: boolean;
  /** The folder of the catalog's tools, which the agent may never change. */
  readonly root?: string;
  readonly plugin?: string;
  readonly skills?: string;
  readonly skillIds?: readonly string[];
  readonly servers: readonly ServerLaunch[];
  readonly disabledServers: readonly string[];
  /** The person's own servers, and the folder their config file is written in. */
  readonly own: { readonly servers: readonly ServerLaunch[]; readonly folder: string };
  readonly guide: Guide;
  /** The words of the guide and of the catalog for a CLI that takes them as text. */
  readonly guideNote?: string;
  readonly skillInstructions?: string;
  /** The index names MCP servers this session may open. */
  readonly opensServers?: boolean;
  readonly projectSkills?: {
    readonly plugin?: string;
    readonly inUse: readonly string[];
    /** The project's own skill files, and their names, this session is told to skip. */
    readonly off: readonly string[];
    readonly offNames: readonly string[];
    readonly descriptions?: string;
    /** A folder that cannot be covered: a CLI that reads it by itself is not started there. */
    readonly uncovered: boolean;
  };
  /** One file for Claude Code: the person's written instructions, and the project's while its own sources stay out. */
  readonly projectInstructions?: string;
  /** What of the person's Claude Code settings is no tool of theirs (`projects/person_setup.ts`). */
  readonly person?: PersonSetup;
  /** The files with the servers of the trusted project: Claude Code is given them and looks for none by itself. */
  readonly projectServers?: readonly string[];
  readonly codexInstructions?: string;
  readonly agentOverrides: readonly (readonly [string, unknown])[];
  /** The folder's own CLI settings may load: there are none, or the person trusted them. */
  readonly ownConfig: boolean;
  /** What this start got of the catalog, saved with the session: another identity starts a new one. */
  readonly kit?: {
    readonly ids: readonly string[];
    readonly identity: string | undefined;
    /** The servers of the thread this start goes on with, for the CLI that keeps them. */
    readonly saved?: SavedServers;
  };
  report?(reply: string): Promise<void>;
  /** Keeps the prepared files while the session lives. */
  release(): void;
}

/** The person's own settings for a CLI whose setup stays out (R652). */
export interface PersonSetup {
  /** For its settings, under Faber's own. */
  readonly settings: Readonly<Record<string, unknown>>;
  /** For its process, so no value is on a command line. */
  readonly env: Readonly<Record<string, string>>;
}

/** The person's instructions for a model: the text, and for a CLI that reads a file, that file and the one with the project's too. */
export interface ModelWords {
  readonly text: string;
  readonly file?: string;
  readonly withProject?: string;
}

/** What one start is asked to be, for every CLI. */
export interface Launch {
  readonly area: Area;
  readonly cwd: string;
  readonly permissions: Permissions;
  readonly tuning: Tuning;
  readonly tools: ToolDelivery;
  readonly helper: Helper;
  readonly model?: string;
  readonly effort?: Effort;
  readonly resume?: string;
  /** A temporary Chat: the CLI must not keep its session. */
  readonly temporary: boolean;
  readonly userHooks: boolean;
  /** The person's visible title; internal questions leave it out. */
  readonly title?: string;
  /** A side question (such as routing) with its own instructions: it reads nothing and runs nothing. */
  readonly instructions?: string;
  readonly userName?: string;
  readonly research?: 'plan' | 'report';
  /** The person's words for the Chat group, passed unchanged beside Faber's persona. */
  readonly groupInstructions?: string;
  /** The person's words for the model that answers (R648), on every session of theirs with it; never a helper's. */
  readonly modelInstructions?: ModelWords;
  readonly browse: boolean;
  readonly conversations: boolean;
  /** Told when to split a big request into a small team. */
  readonly leads: boolean;
  readonly verify: boolean;
  readonly progress: boolean;
  /** Faber's own commands. */
  readonly faber: boolean;
  /** The MCP servers in Faber may be opened while it works. */
  readonly servers?: boolean;
  readonly subagents?: Subagents;
  /** Leaves a plan mode the CLI remembers, once, after the person approved the plan. */
  readonly leavePlan?: boolean;
}

/** The conversation a session's processes act for. `token` opens Faber's command channel and dies with the session. */
export interface ConversationIdentity {
  readonly id: string;
  readonly token?: string;
  revoke(): void;
}
/** The separate copy a guarded session works in, attached by the engine and never by a tool's request. */
export interface GuardedCopy {
  readonly dataDir: string;
  readonly conversation: string;
  /** The whole record: `sandboxFolder` (src/projects/project/copy.ts) checks its repository and the project's place in it. */
  readonly copy: WorkCopy;
}
/** One start. What the CLI says goes to `sink`, in order, and never again after `writerExit`. */
export interface SessionOpen {
  readonly launch: Launch;
  readonly sink: EventSink;
  readonly identity?: ConversationIdentity;
  /** Goes on from an earlier point of another session. */
  readonly fork?: NativePoint;
  /** Goes on from before this native turn (a rewind). */
  readonly beforeTurn?: string;
  readonly copy?: GuardedCopy;
  /** A goal the CLI keeps by itself: checked as stopped, or armed again, as the thread opens. */
  readonly nativeGoal?: 'checkStopped' | 'rearm';
}

/** What one process shared by several threads is started for (Codex): threads that differ in it never share one. */
export interface ServerKey {
  readonly area: Area;
  readonly userHooks: boolean;
  readonly permissions: Permissions;
}
/**
 * One thing Faber put in front of a CLI, as the reply lists it (`Message.sent`). `text` is whole: the engine cuts it and keeps it
 * in a file. Never an address with its user or key, nor a server's arguments or environment.
 */
export interface Given {
  readonly kind: SentPart['kind'];
  readonly name?: string;
  readonly text?: string;
}
/** What a driver itself hands over at the start; the rest is added by `sessions` and `turns`. */
export type GivenAtStart = Given & { readonly kind: 'instructions' | 'card' | 'group' | 'projectFile' | 'skills' | 'guide' | 'modelInstructions' };

/** One CLI. `src/drivers/index.ts` builds the four; the local models are driven by the `claude` one. */
export interface Driver {
  readonly vendor: Vendor;
  /** Answers at once: the CLI starts behind it, and what is asked meanwhile waits. Whatever fails comes through the sink. */
  open(start: SessionOpen): Session;
  /**
   * What `open` would hand the CLI for this launch, read back from what it really passes, in the order it is listed. It starts
   * nothing and never fails: a part that cannot be read is left out. Optional only until every driver has it.
   */
  given?(launch: Launch): Promise<readonly GivenAtStart[]>;
  /** Whether the installed CLI can go on from a point of another session. */
  canFork(): boolean;
  /** Only for a CLI that may take a plugin folder: whether the installed one does. Undefined until its help was read. */
  takesPlugins?(): boolean | undefined;
  /** The mode the installed CLI really runs for one asked. */
  runs(mode: Permissions): Permissions;
  /** Reads again what the CLI can do, after it was updated. */
  probe(): Promise<void>;
  /** Only for a shared process: starts it before a conversation needs it; the answer lets it go. */
  prepare?(key: ServerKey, tools: ToolDelivery): () => void;
  /** Only for a shared process: it takes no new thread, and ends after the ones it has. */
  retireServer?(key: ServerKey): void;
  /** Account windows read with a local request that spends nothing. */
  readAccount?(): Promise<readonly EngineEvent[]>;
  /** The models the account lists. `account` hears, from the same process, what `readAccount` would give. */
  models?(account?: (events: readonly EngineEvent[]) => void): Promise<readonly ModelInfo[]>;
  close(): Promise<void>;
}

// ---- What a session reports ----

export interface UserTurn {
  readonly text: string;
  readonly images?: readonly Image[];
}
export interface Reported {
  readonly name: string;
  readonly status?: string;
  /** It comes with a plugin or the CLI itself: a project cannot switch it off. */
  readonly fixed?: boolean;
}

/**
 * What the tool said at its start, for the update sentinels. An absent field: Faber did not pass that part in this start, so
 * its row cannot be judged. `tools` is null when Faber's server is not listed at all.
 */
export interface Seen {
  readonly vendor: Vendor;
  readonly version: string;
  readonly guide?: readonly string[];
  readonly tools?: string | null;
  /** True when the tool took the skills folder, else why it did not. */
  readonly skills?: true | string;
  readonly models?: readonly string[];
}

export type Capture = 'delta' | 'snapshot' | 'terminal';
export type BackgroundUpdate =
  | { readonly kind: 'start'; readonly id: string; readonly command: string; readonly stoppable: boolean; readonly turnEnded: boolean }
  | { readonly kind: 'output'; readonly id: string; readonly text: string; readonly capture: Capture; readonly sourceTruncated: boolean }
  | { readonly kind: 'end'; readonly id: string; readonly state: BackgroundState };

/** `unconfirmed`: the request may still run, so no more work goes to this session. */
export type CompactOutcome = 'applied' | 'failed' | 'unconfirmed';

export interface ToolResultEvent {
  readonly type: 'toolResult';
  readonly id: string;
  readonly ok: boolean;
  readonly declined: boolean;
  readonly exitCode?: number;
  readonly text: string;
  readonly parts: readonly Part[];
}
/**
 * What a finished turn used. `costTotalUsd` is cumulative for the conversation on Claude Code (the engine subtracts what it
 * saw), and this turn's own on Codex. `inputTokens` counts the cached part.
 */
export interface DoneEvent {
  readonly type: 'done';
  readonly ok: boolean;
  readonly reason: string;
  readonly costTotalUsd?: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  readonly cacheWrite1hTokens: number;
  readonly incomplete: boolean;
}
/** The tool calls the engine answers with `Session.helperReply`. */
export type CallType =
  | 'browseCall'
  | 'conversationCall'
  | 'verifyCall'
  | 'mapCall'
  | 'toolboxCall'
  | 'faberCall'
  | 'progressCall'
  | 'reviewCall'
  | 'teamCall'
  | 'helperCall';
export interface CallEvent {
  readonly type: CallType;
  readonly id: string;
  /** Only for `toolboxCall` and `progressCall`: the name both drivers give it. */
  readonly tool?: string;
  readonly input: unknown;
}

export type EngineEvent =
  | ToolResultEvent
  | DoneEvent
  | CallEvent
  | { readonly type: 'mcpServers'; readonly servers: readonly Reported[] }
  | { readonly type: 'startReport'; readonly seen: Seen }
  | { readonly type: 'background'; readonly update: BackgroundUpdate }
  /** This session has ended; `confirmed`: every process it owns is known to have stopped. */
  | { readonly type: 'writerExit'; readonly confirmed: boolean }
  /** The writers this session still owns, work that outlives its main turn included. */
  | { readonly type: 'writers'; readonly active: readonly string[]; readonly unknown: boolean; readonly recheck?: () => Promise<void>; /** What is left is only what looks like the person's own tool servers. */ readonly onlyServers?: boolean }
  /** The last native entry or completed turn: only a point to go on from. */
  | { readonly type: 'cursor'; readonly entry?: string; readonly turn?: string }
  | { readonly type: 'commands'; readonly commands: readonly AdvertisedCommand[] }
  /** `pages`: the CLI has its maker's tool for private pages on. */
  | { readonly type: 'started'; readonly sessionId: string; readonly model: string; readonly pages?: boolean }
  /** Its start is over, the person's own start hooks included: it only waits for a message. */
  | { readonly type: 'ready' }
  /** The CLI took a turn. The session may have no saved history until the turn shows output. */
  | { readonly type: 'turnStarted' }
  /** The CLI began a turn nobody sent (a background command's notice, a goal going on). The engine opens a reply for it or stops it. */
  | { readonly type: 'ownTurn' }
  | { readonly type: 'nativeGoalHoldCleared'; readonly sessionId: string; readonly afterRearm: boolean }
  | { readonly type: 'compactFinished'; readonly outcome: CompactOutcome }
  | { readonly type: 'text'; readonly text: string }
  /** A new block of text starts, which must not run into the one before. */
  | { readonly type: 'break'; readonly finalAnswer: boolean }
  | { readonly type: 'thinking'; readonly text: string }
  /** The main thread said all it will say, though `done` may come much later: the screen reads the reply as done. */
  | { readonly type: 'settled' }
  /** Like `settled` while helpers it left still run: the main thread waits for no step, so a message goes in at once. */
  | { readonly type: 'mainIdle' }
  | { readonly type: 'tool'; readonly id: string; readonly name: string; readonly input: unknown; readonly parent?: string }
  /** Words of a subagent: they stay on the call that started it (`parent`), never in the answer. */
  | { readonly type: 'childWords'; readonly parent: string; readonly text: string }
  /** The tool went back to the agent while its process runs on. Not a result. */
  | { readonly type: 'toolDetached'; readonly id: string }
  /** A call whose tool carries an MCP App. It may follow the call's `toolResult`; no `result` when it was cancelled. */
  | { readonly type: 'app'; readonly id: string; readonly server: string; readonly tool: string; readonly uri: string; readonly result?: unknown }
  /** A subagent finished; `id` is the agent call that started it. */
  | { readonly type: 'helperDone'; readonly id: string; readonly ok: boolean; readonly text: string }
  | { readonly type: 'permission'; readonly requestId: string; readonly tool: string; readonly input: unknown }
  /** Something of the CLI with no name here. Made with `native`. */
  | { readonly type: 'native'; readonly vendor: Vendor; readonly kind: string; readonly call?: string; readonly payload: unknown }
  /** The CLI no longer waits for that `permission`: its card goes. */
  | { readonly type: 'permissionWithdrawn'; readonly requestId: string }
  | { readonly type: 'quota'; readonly window: string; readonly used: number; readonly resetsAt: number }
  | { readonly type: 'signals'; readonly signals: Signals }
  /** How long the prompt cache stays warm, counted from the start of the last request. Before `done`. */
  | { readonly type: 'cacheWarm'; readonly secs: number; readonly startedMs?: number }
  /** A request the CLI denied because nobody could answer. Before `done`, one for each. */
  | { readonly type: 'parked'; readonly toolUseId: string; readonly tool: string; readonly input: unknown }
  /** What the conversation's own agent holds in its context now. Either may be missing in one report. */
  | { readonly type: 'context'; readonly used?: number; readonly window?: number }
  /** The CLI compacted the conversation, whoever asked. */
  | { readonly type: 'compacted'; readonly after?: number }
  /** The answer to `contextUsage`. */
  | { readonly type: 'contextParts'; readonly parts: readonly ContextPart[] }
  /** The running turn took in a message sent with `steer`. With no tag, the oldest one on its way. */
  | { readonly type: 'injected'; readonly tag?: string }
  /** The turn did not take the message: it was not delivered, and the engine keeps it for the next. */
  | { readonly type: 'steerFailed'; readonly tag: string }
  /** The message of the turn under way never left the driver, so the CLI knows nothing of it. Before the `done` or the `error`
   * that ends the turn. `again`: its process ended of something older, so another one may take it. */
  | { readonly type: 'unsent'; readonly again?: true }
  | { readonly type: 'capabilities'; readonly names: readonly string[] }
  /** Why a turn did not end well, as a `reason.*` key. Before its `done`. */
  | { readonly type: 'reason'; readonly key: string }
  /** `fatal`: this session cannot serve another turn. */
  | { readonly type: 'error'; readonly message: string; readonly fatal: boolean };

export type EventSink = (event: EngineEvent) => void;

/** How the card of a server's own yes or no is named: `mcp__<server>` and this. */
export const FORM_TOOL = '__elicitation';
/** On such a card, the tool call the CLI asks to approve, when that is what the form is. */
export const TOOL_CALL = 'toolCall';
/** The most of an unknown event's payload that is kept. */
export const NATIVE_PAYLOAD_BYTES = 16 * 1024;
/** The persisted tool preview, measured in characters. */
export const TOOL_OUTPUT_CHARS = 4000;
/** The largest complete failed result to pass through the diagnostic masker. */
export const MAX_FAILURE_SCAN_BYTES = 512 * 1024;
/** Base64 characters of one picture: about 4 MB of image. */
export const MAX_PART_IMAGE = 6 * 1024 * 1024;

const take = (text: string, chars: number): string => Array.from(text.slice(0, chars * 2)).slice(0, chars).join('');
/** An event Faber does not interpret, its payload held to `NATIVE_PAYLOAD_BYTES`. */
export const native = (vendor: Vendor, kind: string, call: string | undefined, payload: unknown): EngineEvent => {
  const text = valueText(payload);
  const kept = byteLength(text) <= NATIVE_PAYLOAD_BYTES ? payload : take(text, NATIVE_PAYLOAD_BYTES);
  return { type: 'native', vendor, kind: take(kind, 80), ...(call !== undefined && { call }), payload: kept };
};
/** Whether the event is the reply's own words or work: true from the main thread, false from a subagent or a result. */
export const movesReply = (event: EngineEvent): boolean | undefined => {
  if (event.type === 'text' || event.type === 'thinking') return true;
  if (event.type === 'tool') return event.parent === undefined;
  return ['childWords', 'toolDetached', 'toolResult', 'helperDone'].includes(event.type) ? false : undefined;
};

// ---- One session ----

/**
 * What became of an answer: written, not one the session waits for (nothing was written), or the write failed and the
 * request is kept, so the same answer can be given again.
 */
export type Delivery = 'delivered' | 'unknown' | 'writeFailed';

/** One answer owed to somebody. Every path sends it or drops it; a dropped one resolves the receiver to undefined. */
export interface Reply<T> {
  send(value: T): void;
  drop(): void;
  /** The one waiting gave up. */
  readonly closed: boolean;
  onClosed(listener: () => void): void;
}
export interface Receiver<T> {
  readonly value: Promise<T | undefined>;
  cancel(): void;
}
export const oneshot = <T>(): [Reply<T>, Receiver<T>] => {
  let settled = false;
  let closed = false;
  let resolve: (value: T | undefined) => void = () => {};
  const listeners: (() => void)[] = [];
  const value = new Promise<T | undefined>((done) => (resolve = done));
  const settle = (result: T | undefined): void => {
    settled = true;
    resolve(result);
  };
  const reply: Reply<T> = {
    send: (result) => settle(result),
    drop: () => settle(undefined),
    get closed() {
      return closed;
    },
    onClosed: (listener) => (closed ? listener() : void listeners.push(listener)),
  };
  const cancel = (): void => {
    if (settled || closed) return;
    closed = true;
    settle(undefined);
    for (const listener of listeners) listener();
  };
  return [reply, { value, cancel }];
};

/** One request to a session's MCP client. */
export type AppRequest =
  | { readonly kind: 'tools'; readonly server: string }
  | { readonly kind: 'read'; readonly server: string; readonly uri: string }
  | { readonly kind: 'call'; readonly server: string; readonly tool: string; readonly arguments: unknown };
export type AppAnswer = { readonly ok: unknown } | { readonly error: string };

/** The driver asks for the engine's last word only once it checked that the native thread is safe to unload. */
export interface IdleThreadRelease {
  readonly thread: string;
  /** False when the engine has work for the conversation after all. */
  accept(): boolean;
  retry(): void;
}

/** Permission to interrupt an isolated hosted search, checked again against the live reply by the driver. */
export interface QuietSearchInterrupt {
  /** The call of the search. */
  readonly tool: string;
  check(step: 'current' | 'deferred' | 'confirmed'): boolean;
}

export type SessionCommand =
  | { readonly kind: 'apps'; readonly request: AppRequest; readonly reply: Reply<AppAnswer> }
  | { readonly kind: 'mcpStatus'; readonly reply: Reply<readonly Reported[] | null> }
  | { readonly kind: 'stopBackground'; readonly id: string; readonly ack: Reply<Delivery> }
  | { readonly kind: 'send'; readonly turn: UserTurn }
  | { readonly kind: 'steer'; readonly turn: UserTurn; readonly tag: string }
  | { readonly kind: 'answer'; readonly requestId: string; readonly allow: boolean; readonly reply?: unknown; readonly ack: Reply<Delivery> }
  | {
      readonly kind: 'helperReply';
      readonly id: string;
      readonly ok: boolean;
      readonly text: string;
      /** JPEG pictures, base64, after the text. */
      readonly pictures: readonly string[];
      readonly ack?: Reply<Delivery>;
    }
  | { readonly kind: 'compact' }
  | { readonly kind: 'contextUsage' }
  | { readonly kind: 'interrupt' }
  | { readonly kind: 'interruptQuietSearch'; readonly search: QuietSearchInterrupt }
  | { readonly kind: 'retire' }
  | { readonly kind: 'releaseIdle'; readonly release: IdleThreadRelease }
  | { readonly kind: 'close' };

/** One live conversation with a CLI. Commands are queued, so the caller never waits on the process. */
export interface Session {
  /** The processes it owns; threads of one server give the same tree. Missing for a recording. */
  readonly tree?: ProcessTree;
  command(command: SessionCommand): void;
  send(turn: UserTurn): void;
  steer(turn: UserTurn, tag: string): void;
  answer(requestId: string, allow: boolean, reply?: unknown): Receiver<Delivery>;
  helperReply(id: string, ok: boolean, text: string, pictures?: readonly string[]): void;
  /** Like `helperReply`, and hears whether the CLI got the result. */
  helperReplyDelivered(id: string, ok: boolean, text: string): Receiver<Delivery>;
  apps(request: AppRequest): Receiver<AppAnswer>;
  mcpStatus(): Receiver<readonly Reported[] | null>;
  stopBackground(id: string): Receiver<Delivery>;
  interruptQuietSearch(search: QuietSearchInterrupt): void;
  releaseIdle(thread: string, finish: (ready: boolean) => boolean): void;
  compact(): void;
  contextUsage(): void;
  interrupt(): void;
  close(): void;
  retire(): void;
}

export const sessionFrom = (command: (command: SessionCommand) => void, identity?: ConversationIdentity, tree?: ProcessTree): Session => ({
  ...(tree && { tree }),
  command,
  send: (turn) => command({ kind: 'send', turn }),
  steer: (turn, tag) => command({ kind: 'steer', turn, tag }),
  answer: (requestId, allow, reply) => {
    const [ack, delivered] = oneshot<Delivery>();
    command({ kind: 'answer', requestId, allow, ack, ...(reply === undefined ? {} : { reply }) });
    return delivered;
  },
  helperReply: (id, ok, text, pictures = []) => command({ kind: 'helperReply', id, ok, text, pictures }),
  helperReplyDelivered: (id, ok, text) => {
    const [ack, delivered] = oneshot<Delivery>();
    command({ kind: 'helperReply', id, ok, text, pictures: [], ack });
    return delivered;
  },
  apps: (request) => {
    const [reply, answer] = oneshot<AppAnswer>();
    command({ kind: 'apps', request, reply });
    return answer;
  },
  mcpStatus: () => {
    const [reply, answer] = oneshot<readonly Reported[] | null>();
    command({ kind: 'mcpStatus', reply });
    return answer;
  },
  stopBackground: (id) => {
    const [ack, delivered] = oneshot<Delivery>();
    command({ kind: 'stopBackground', id, ack });
    return delivered;
  },
  interruptQuietSearch: (search) => command({ kind: 'interruptQuietSearch', search }),
  releaseIdle: (thread, finish) => {
    // The engine is asked once, whatever happens to the request after that.
    let asked = false;
    const once = (ready: boolean): boolean => {
      if (asked) return false;
      asked = true;
      return finish(ready);
    };
    command({ kind: 'releaseIdle', release: { thread, accept: () => once(true), retry: () => void once(false) } });
  },
  compact: () => command({ kind: 'compact' }),
  contextUsage: () => command({ kind: 'contextUsage' }),
  interrupt: () => command({ kind: 'interrupt' }),
  close: () => {
    identity?.revoke();
    command({ kind: 'close' });
  },
  retire: () => {
    identity?.revoke();
    command({ kind: 'retire' });
  },
});
