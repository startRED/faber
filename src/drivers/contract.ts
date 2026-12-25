// What the Claude Code and Antigravity drivers share with the engine.
// contract-request: the session's own types of engine-core/src/{events,background,sentinels}.rs. The names and shapes are the
// same as in src/drivers/codex/contract.ts (lane read-codex): keep one, in src/core/events.ts.
import type { Signals } from '../core/signals.ts';
import type { AdvertisedCommand, Area, BackgroundState, ContextPart, Image, NativePoint, Part, PermissionMode, Vendor, WebSearch } from '../shared/model.ts';
import { valueText } from './json.ts';
import { byteLength, take } from './text.ts';

export type { AdvertisedCommand, Area, ContextPart, Image, NativePoint, Part, Signals, Vendor, WebSearch };
/** `dontAsk` is Full access. `isolated` exists only inside Faber and is never stored. */
export type Permissions = PermissionMode | 'isolated';
/** The modes that keep the person in the loop. */
export const guarded = (mode: Permissions): boolean => mode !== 'dontAsk' && mode !== 'isolated';

/** The model on this PC that answers. */
export interface LocalRun {
  readonly port: number;
  readonly context: number;
  readonly name: string;
}
export interface Tuning {
  /** Off when nobody chose. `cached`: Claude Code has no cache, so it keeps searching and does not fetch pages. */
  readonly web?: WebSearch;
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
  /** What only the persona reads (language, reply style, ...). */
  readonly [other: string]: unknown;
}

export interface UserTurn {
  readonly text: string;
  readonly images?: readonly Image[];
}
export interface Reported {
  readonly name: string;
  readonly status?: string;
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
  | { readonly type: 'contextParts'; readonly parts: readonly ContextPart[] }
  | { readonly type: 'injected'; readonly tag?: string }
  | { readonly type: 'steerFailed'; readonly tag: string }
  | { readonly type: 'capabilities'; readonly names: readonly string[] }
  | { readonly type: 'reason'; readonly key: string }
  | { readonly type: 'error'; readonly message: string; readonly fatal: boolean };

export type EventSink = (event: EngineEvent) => void;

/** The most of an unknown event's payload that is kept. */
export const NATIVE_PAYLOAD_BYTES = 16 * 1024;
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

/** The conversation a session's processes act for. `token` opens Faber's command channel and dies with the session. */
export interface ConversationIdentity {
  readonly id: string;
  readonly token?: string;
  revoke(): void;
}

/** One live conversation with a CLI. Commands are queued, so the caller never waits on the process. */
export interface Session {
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

export const sessionFrom = (command: (command: SessionCommand) => void, identity?: ConversationIdentity): Session => ({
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

/** An event Faber does not interpret, its payload held to `NATIVE_PAYLOAD_BYTES`. */
export const native = (vendor: Vendor, kind: string, call: string | undefined, payload: unknown): EngineEvent => {
  const text = valueText(payload);
  const kept = byteLength(text) <= NATIVE_PAYLOAD_BYTES ? payload : take(text, NATIVE_PAYLOAD_BYTES);
  return { type: 'native', vendor, kind: take(kind, 80), ...(call !== undefined && { call }), payload: kept };
};
