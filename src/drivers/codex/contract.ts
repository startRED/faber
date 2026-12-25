// What this driver shares with the engine, whatever CLI is behind it.
// contract-request: these are the public types of engine-core/src/{events,model,content,background,signals,sentinels,points}.rs.
// Replace each with an import from src/core or src/shared once those files are on the base; the names are already theirs.
import type { Json } from './json.ts';
import type { OwnedTree } from './process.ts';

export type Vendor = 'claude' | 'codex' | 'gemini' | 'local';
export type Area = 'chat' | 'project';
/** `dontAsk` is Full access. `isolated` exists only inside Faber and is never stored. */
export type Permissions = 'ask' | 'acceptEdits' | 'plan' | 'auto' | 'dontAsk' | 'isolated';
/** The modes that keep the person in the loop. */
export const guarded = (mode: Permissions): boolean => mode !== 'dontAsk' && mode !== 'isolated';

export interface Tuning {
  /** Off when nobody chose. */
  readonly web?: 'off' | 'cached' | 'live';
  readonly summary?: 'default' | 'auto' | 'concise' | 'detailed' | 'none';
  readonly replyStyle?: 'default' | 'short' | 'explained' | 'own';
  readonly assumptions?: boolean;
  /** Absolute paths of the person's "never touch" rules. */
  readonly protected?: readonly string[];
  readonly publishApproval?: boolean;
  readonly benchPersonaOff?: boolean;
  readonly benchReviewOff?: boolean;
  readonly benchCreativeOff?: boolean;
  readonly benchChecksOff?: boolean;
  /** What only the persona reads (language, own style text, ...). */
  readonly [other: string]: unknown;
}

export interface Image {
  readonly mediaType: string;
  readonly base64: string;
}
export interface UserTurn {
  readonly text: string;
  readonly images?: readonly Image[];
}
export interface AdvertisedCommand {
  readonly name: string;
  readonly skill: boolean;
  readonly note?: string;
}
export interface NativePoint {
  readonly session: string;
  readonly cursor: { readonly entry?: string; readonly turn?: string };
}
export interface Reported {
  readonly name: string;
  readonly status?: string;
}
export interface CliSession {
  readonly vendor: Vendor;
  readonly id: string;
  readonly title: string;
  readonly model?: string;
  readonly updatedAt: number;
}

export type Part =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'image'; readonly mime: string; readonly data?: string }
  | { readonly type: 'resource'; readonly uri: string; readonly mime?: string; readonly text?: string }
  | { readonly type: 'json'; readonly value: unknown }
  | { readonly type: 'ui'; readonly uri: string; readonly mime: string };

/** `out` with the time the limit resets, when the CLI named one. */
export type Reach = 'clear' | { readonly out: number | null };
export interface Signals {
  readonly reach?: Reach;
  readonly overageActive?: boolean;
  readonly paidFallback?: boolean;
  readonly plan?: string;
  readonly billing?: string;
  readonly creditBalance?: number;
}

/** What the tool said at its start, for the update sentinels. `skills`: true when it took the folder, else its refusal. */
export interface Seen {
  readonly vendor: Vendor;
  readonly version: string;
  readonly skills?: true | string;
}

export type Capture = 'delta' | 'snapshot' | 'terminal';
export type BackgroundUpdate =
  | { readonly kind: 'start'; readonly id: string; readonly command: string; readonly stoppable: boolean; readonly turnEnded: boolean }
  | { readonly kind: 'output'; readonly id: string; readonly text: string; readonly capture: Capture; readonly sourceTruncated: boolean }
  | { readonly kind: 'end'; readonly id: string; readonly state: 'running' | 'done' | 'stopped' | 'failed' };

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
  | { readonly type: 'writerExit'; readonly confirmed: boolean }
  | { readonly type: 'writers'; readonly active: readonly string[]; readonly unknown: boolean }
  | { readonly type: 'cursor'; readonly entry?: string; readonly turn?: string }
  | { readonly type: 'commands'; readonly commands: readonly AdvertisedCommand[] }
  | { readonly type: 'started'; readonly sessionId: string; readonly model: string }
  | { readonly type: 'turnStarted' }
  | { readonly type: 'ownTurn' }
  | { readonly type: 'nativeGoalHoldCleared'; readonly sessionId: string; readonly afterRearm: boolean }
  | { readonly type: 'compactFinished'; readonly outcome: CompactOutcome }
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'break'; readonly finalAnswer: boolean }
  | { readonly type: 'thinking'; readonly text: string }
  | { readonly type: 'settled' }
  | { readonly type: 'mainIdle' }
  | { readonly type: 'tool'; readonly id: string; readonly name: string; readonly input: unknown; readonly parent?: string }
  | { readonly type: 'childWords'; readonly parent: string; readonly text: string }
  | { readonly type: 'toolDetached'; readonly id: string }
  | { readonly type: 'app'; readonly id: string; readonly server: string; readonly tool: string; readonly uri: string; readonly result?: unknown }
  | { readonly type: 'helperDone'; readonly id: string; readonly ok: boolean; readonly text: string }
  | { readonly type: 'permission'; readonly requestId: string; readonly tool: string; readonly input: unknown }
  | { readonly type: 'native'; readonly vendor: Vendor; readonly kind: string; readonly call?: string; readonly payload: unknown }
  | { readonly type: 'permissionWithdrawn'; readonly requestId: string }
  | { readonly type: 'quota'; readonly window: string; readonly used: number; readonly resetsAt: number }
  | { readonly type: 'signals'; readonly signals: Signals }
  | { readonly type: 'cacheWarm'; readonly secs: number; readonly startedMs?: number }
  | { readonly type: 'parked'; readonly toolUseId: string; readonly tool: string; readonly input: unknown }
  | { readonly type: 'context'; readonly used?: number; readonly window?: number }
  | { readonly type: 'compacted'; readonly after?: number }
  | { readonly type: 'contextParts'; readonly parts: readonly unknown[] }
  | { readonly type: 'injected'; readonly tag?: string }
  | { readonly type: 'steerFailed'; readonly tag: string }
  | { readonly type: 'capabilities'; readonly names: readonly string[] }
  | { readonly type: 'reason'; readonly key: string }
  | { readonly type: 'error'; readonly message: string; readonly fatal: boolean };

export type EventSink = (event: EngineEvent) => void;

/** How the card of a server's own yes or no is named: `mcp__<server>` and this. */
export const FORM_TOOL = '__elicitation';
/** On such a card, the tool call Codex asks to approve, when that is what the form is. */
export const TOOL_CALL = 'toolCall';
/** The most of an unknown event's payload that is kept. */
export const NATIVE_PAYLOAD_BYTES = 16 * 1024;
/** The persisted tool preview, measured in characters. */
export const TOOL_OUTPUT_CHARS = 4000;
/** The largest complete failed result to pass through the diagnostic masker. */
export const MAX_FAILURE_SCAN_BYTES = 512 * 1024;
/** Base64 characters of one picture: about 4 MB of image. */
export const MAX_PART_IMAGE = 6 * 1024 * 1024;

// ------------------------------------------------------------------------------------------------------------- one session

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
  | { readonly kind: 'interruptQuietSearch'; readonly search: unknown }
  | { readonly kind: 'retire' }
  | { readonly kind: 'releaseIdle'; readonly release: IdleThreadRelease }
  | { readonly kind: 'close' };

/** The conversation a session's processes act for. `token` opens Faber's command channel and dies with the session. */
export interface ConversationIdentity {
  readonly id: string;
  readonly token?: string;
  revoke(): void;
}

/** One live conversation with a CLI. Commands are queued, so the caller never waits on the process. */
export interface Session {
  /** The processes behind it, shared with every conversation of the same server. */
  tree?(): OwnedTree | undefined;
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
  releaseIdle(thread: string, finish: (ready: boolean) => boolean): void;
  compact(): void;
  contextUsage(): void;
  interrupt(): void;
  close(): void;
  retire(): void;
}

export const sessionFrom = (
  command: (command: SessionCommand) => void,
  identity?: ConversationIdentity,
  tree?: () => OwnedTree | undefined,
): Session => ({
  ...(tree ? { tree } : {}),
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

export type { Json };
