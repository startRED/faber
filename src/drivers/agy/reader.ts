// What `agy acp` says, one JSON-RPC message per line, as events of the engine. No process here: whoever drives the session
// hands over each line it reads and each message it writes.
import { PROFILES } from '../../core/route/profiles.ts';
import { type Failure, fromText, reason as reasonOf } from '../../core/failure.ts';
import { cleanVersion } from '../../core/sentinels.ts';
import { type DoneEvent, type EngineEvent, native, type Seen, TOOL_OUTPUT_CHARS } from '../contract.ts';
import { at, isObject, type Json, list, num, parse, str, text, uint, valueText } from '../json.ts';
import { parts } from '../pending/content.ts';
import { failureReason } from '../pending/failure.ts';
import { take } from '../text.ts';
import { elicitationAnswer, methodNotFound, permissionAnswer } from './messages.ts';
import { card, contentOf, type Field, fieldsOf } from './questions.ts';
import { resultText, stepOf } from './steps.ts';

export interface AskedPermission {
  readonly kind: 'permission';
  /** The JSON-RPC id, echoed as it came (agy sends strings). */
  readonly id: unknown;
  readonly call: string;
  readonly allow?: string;
  readonly reject?: string;
  /** Whether `allow` grants this request alone (`allow_once`), never a standing grant for later ones. */
  readonly once: boolean;
}
export interface AskedQuestion {
  readonly kind: 'question';
  readonly id: unknown;
  readonly fields: readonly Field[];
}
/** A request agy is waiting on, kept until it is answered. */
export type Asked = AskedPermission | AskedQuestion;

/** What the client sent that an answer refers to. */
type Sent =
  | { readonly kind: 'prompt' }
  | { readonly kind: 'open'; readonly session?: string; readonly replay: boolean }
  | { readonly kind: 'model'; readonly model: string }
  | { readonly kind: 'setting' }
  | { readonly kind: 'other' };

/** A JSON-RPC id as a key: `"1"` and `1` stay apart. */
const key = (id: unknown): string => valueText(id);
/** The `requestId` of a card: agy's string id as it is, any other id as JSON. */
const askedKey = (id: unknown): string => str(id) ?? key(id);

const OPENS = new Set(['session/new', 'session/load', 'session/resume']);
const ANSWERED = new Set(['session/request_permission', 'elicitation/create']);
const EXHAUSTED = 'RESOURCE_EXHAUSTED';
const LOST: EngineEvent = { type: 'error', message: 'error.sessionLost', fatal: true };
/** The person's own words echoed back, and what the session offers to choose: no news. */
const QUIET = new Set(['user_message_chunk', 'available_commands_update', 'current_mode_update', 'config_option_update', 'session_info_update']);

export const exhausted = (msg: unknown): boolean => valueText(at(msg, 'error')).includes(EXHAUSTED);

/** A request of the agent's that Faber does not know is told so: the agent would wait for its answer forever. */
export const unknownRequest = (msg: unknown): Json | undefined => {
  const [method, id] = [str(at(msg, 'method')), at(msg, 'id')];
  return method === undefined || id === null || ANSWERED.has(method) ? undefined : methodNotFound(id, method);
};

/**
 * What a turn used, which counts that turn alone: the prompt without its cache in `inputTokens`, and the thinking apart from
 * the output, so both are added back the way Claude Code counts them.
 */
const done = (ok: boolean, reason: string, usage: unknown): DoneEvent => {
  const count = (name: string): number => uint(at(usage, name)) ?? 0;
  const [cacheReadTokens, cacheWriteTokens] = [count('cachedReadTokens'), count('cachedWriteTokens')];
  return {
    type: 'done',
    ok,
    reason,
    inputTokens: count('inputTokens') + cacheReadTokens + cacheWriteTokens,
    outputTokens: count('outputTokens') + count('thoughtTokens'),
    cacheReadTokens,
    cacheWriteTokens,
    cacheWrite1hTokens: 0,
    incomplete: !isObject(usage),
  };
};

/** One connection's state: the requests in flight, the open tool calls, the questions waiting for an answer. */
export class AcpReader {
  readonly #sent = new Map<string, Sent>();
  #session = '';
  /** The MCP servers given at the start, to split `mcp_<server>_<tool>`. */
  #servers: readonly string[] = [];
  readonly #open = new Set<string>();
  readonly #done = new Set<string>();
  readonly #declined = new Set<string>();
  readonly #pending = new Map<string, Asked>();
  #afterTool = false;
  #badLine = false;

  /** The session the last `session/new`, `load` or `resume` opened; empty before it. */
  get session(): string {
    return this.#session;
  }
  /** The request still waiting for the person's answer, by the `requestId` of its `permission` event. */
  asked(requestId: string): Asked | undefined {
    return this.#pending.get(requestId);
  }

  /** Notes a message the driver wrote: a request, so its answer can be read, or an answer to agy's own request. */
  sent(msg: unknown): void {
    const [id, method, params] = [at(msg, 'id'), str(at(msg, 'method')), at(msg, 'params')];
    if (method === undefined) return this.#answered(id, msg);
    if (id === null) return;
    if (OPENS.has(method)) this.#servers = list(at(params, 'mcpServers')).flatMap((server) => str(at(server, 'name')) ?? []);
    this.#sent.set(key(id), this.#request(method, params));
  }
  #request(method: string, params: unknown): Sent {
    switch (method) {
      case 'session/prompt':
        return { kind: 'prompt' };
      case 'session/new':
        return { kind: 'open', replay: false };
      case 'session/load':
      case 'session/resume': {
        const session = str(at(params, 'sessionId'));
        return { kind: 'open', replay: method === 'session/load', ...(session !== undefined && { session }) };
      }
      case 'session/set_model':
        return { kind: 'model', model: text(at(params, 'modelId')) };
      case 'session/set_mode':
      case 'session/set_config_option':
        return { kind: 'setting' };
      default:
        return { kind: 'other' };
    }
  }
  #answered(id: unknown, msg: unknown): void {
    const asked = this.#pending.get(askedKey(id));
    this.#pending.delete(askedKey(id));
    if (asked?.kind !== 'permission' || asked.reject === undefined) return;
    if (at(msg, 'result', 'outcome', 'optionId') === asked.reject) this.#declined.add(asked.call);
  }

  /** The answer for a permission card: the allow or the reject option agy offered. None once answered, or unknown. */
  answerPermission(requestId: string, allow: boolean): Json | undefined {
    const asked = this.#pending.get(requestId);
    if (asked?.kind !== 'permission') return undefined;
    const msg = permissionAnswer(asked.id, allow ? asked.allow : asked.reject);
    this.sent(msg);
    return msg;
  }
  /** The answer for a question card: `reply` maps each shown question to the chosen label or free text; without one it is skipped. */
  answerQuestion(requestId: string, reply?: unknown): Json | undefined {
    const asked = this.#pending.get(requestId);
    if (asked?.kind !== 'question') return undefined;
    this.#pending.delete(requestId);
    return elicitationAnswer(asked.id, contentOf(asked.fields, reply));
  }
  /** Answers every request still waiting as cancelled, as a stop needs (agy waits for them otherwise). */
  cancelPending(): Json[] {
    const answers = [...this.#pending.values()].map(({ kind, id }) => (kind === 'permission' ? permissionAnswer(id) : elicitationAnswer(id)));
    this.#pending.clear();
    return answers;
  }

  /** Reads one line agy printed. A line that is not JSON is skipped, and said once in the log. */
  read(line: string): EngineEvent[] {
    const msg = parse(line);
    if (msg) return this.readValue(msg.value);
    if (!this.#badLine) console.error(`faber: Antigravity printed a line that is not JSON: ${take(line, 80)}`);
    this.#badLine = true;
    return [];
  }
  readValue(msg: unknown): EngineEvent[] {
    const [method, params] = [str(at(msg, 'method')), at(msg, 'params')];
    if (method === undefined) return this.#answer(msg);
    // While a `session/load` is in flight, what comes is the conversation's history, already shown.
    if (method === 'session/update') return this.#replaying ? [] : this.#update(at(params, 'update'));
    if (at(msg, 'id') !== null) {
      if (method === 'session/request_permission') return this.#permission(at(msg, 'id'), params);
      if (method === 'elicitation/create') return this.#question(at(msg, 'id'), params);
    }
    return [native('gemini', method, undefined, params)];
  }
  get #replaying(): boolean {
    return [...this.#sent.values()].some((sent) => sent.kind === 'open' && sent.replay);
  }

  // ------------------------------------------------------------------------------------------- answers to the client's requests

  #answer(msg: unknown): EngineEvent[] {
    const id = key(at(msg, 'id'));
    const sent = this.#sent.get(id);
    this.#sent.delete(id);
    if (!sent) return [];
    const result = at(msg, 'result');
    const error = isObject(at(msg, 'error')) ? text(at(msg, 'error', 'message')) : undefined;
    switch (sent.kind) {
      case 'prompt':
        if (error === undefined) return this.#end(text(at(result, 'stopReason')), at(result, 'usage'));
        return [...(error.startsWith('Session not found') ? [LOST] : []), ...this.#endFailed(msg, error)];
      case 'open': {
        if (error !== undefined) return [LOST];
        const session = str(at(result, 'sessionId')) ?? sent.session;
        if (session === undefined) return [];
        this.#session = session;
        return [{ type: 'started', sessionId: session, model: text(at(result, 'models', 'currentModelId')) }];
      }
      // A model, an effort or a mode agy lacks: the reply must not run on another one.
      case 'model':
        return error === undefined ? [{ type: 'started', sessionId: this.#session, model: sent.model }] : this.#endFailed(msg, error);
      case 'setting':
        return error === undefined ? [] : this.#endFailed(msg, error);
      case 'other':
        return [];
    }
  }
  #failure(msg: unknown, message: string): Failure | null {
    if (exhausted(msg)) return 'limit';
    const said = fromText(message);
    if (said !== null && said !== 'limit') return said;
    return at(msg, 'error', 'code') === -32602 ? 'rejected' : null;
  }
  #endFailed(msg: unknown, message: string): EngineEvent[] {
    return [{ type: 'reason', key: reasonOf('reason.failed', this.#failure(msg, message)) }, ...this.#closeOpen(), done(false, message, null)];
  }
  #end(stop: string, usage: unknown): EngineEvent[] {
    const ok = stop === 'end_turn';
    return [...(ok ? [] : [{ type: 'reason', key: failureReason(stop) } as const]), ...this.#closeOpen(), done(ok, stop, usage)];
  }
  /** A call still open when its turn ends never finishes (a question asked as text stays `pending`): it ends with the turn. */
  #closeOpen(): EngineEvent[] {
    this.#afterTool = false;
    const open = [...this.#open].sort();
    this.#open.clear();
    for (const id of open) this.#done.add(id);
    return open.map((id) => ({ type: 'toolResult', id, ok: false, declined: false, text: '', parts: [] }));
  }

  // ---------------------------------------------------------------------------------------------------------------- the turn

  #update(update: unknown): EngineEvent[] {
    const kind = text(at(update, 'sessionUpdate'));
    const words = at(update, 'content', 'type') === 'text' ? text(at(update, 'content', 'text')) : undefined;
    if (kind === 'agent_message_chunk' && words !== undefined) {
      const apart = this.#afterTool;
      this.#afterTool = false;
      return [...(apart ? [{ type: 'break', finalAnswer: false } as const] : []), { type: 'text', text: words }];
    }
    if (kind === 'agent_thought_chunk' && words !== undefined) return [{ type: 'thinking', text: words }];
    if (kind === 'usage_update') {
      const [used, window] = [uint(at(update, 'used')), uint(at(update, 'size'))];
      return [{ type: 'context', ...(used !== undefined && { used }), ...(window !== undefined && { window }) }];
    }
    if (kind === 'tool_call' || kind === 'tool_call_update') return this.#tool(update);
    return QUIET.has(kind) ? [] : [native('gemini', kind, str(at(update, 'toolCallId')), update)];
  }
  #tool(call: unknown): EngineEvent[] {
    const id = str(at(call, 'toolCallId'));
    if (id === undefined || this.#done.has(id)) return [];
    const events = this.#start(id, call);
    const status = at(call, 'status');
    if (status !== 'completed' && status !== 'failed') return events;
    this.#open.delete(id);
    this.#done.add(id);
    const declined = this.#declined.delete(id);
    const command = stepOf(call, this.#servers)[0] === 'Bash';
    const code = command ? num(at(call, 'rawOutput', 'exit_code')) : undefined;
    // A code past 32 bits is no code of a process.
    const exitCode = code === undefined || code !== (code | 0) ? undefined : code;
    const blocks = list(at(call, 'content')).filter((part) => at(part, 'type') === 'content');
    events.push({
      type: 'toolResult',
      id,
      ok: status === 'completed' && !declined && (exitCode ?? 0) === 0,
      declined,
      ...(exitCode !== undefined && { exitCode }),
      text: take(resultText(call, command), TOOL_OUTPUT_CHARS),
      parts: parts(blocks.map((part) => at(part, 'content'))),
    });
    return events;
  }
  /** The call's `tool` event the first time it is seen. */
  #start(id: string, call: unknown): EngineEvent[] {
    if (this.#open.has(id)) return [];
    this.#open.add(id);
    this.#afterTool = true;
    const [name, input] = stepOf(call, this.#servers);
    return [{ type: 'tool', id, name, input }];
  }

  #permission(id: unknown, params: unknown): EngineEvent[] {
    const toolCall = at(params, 'toolCall');
    const call = str(at(toolCall, 'toolCallId'));
    if (call === undefined) return [];
    const options = list(at(params, 'options'));
    // A one-time answer first: Faber decides each request itself, so it never hands agy a standing grant.
    const pick = (what: string): unknown =>
      options.find((option) => at(option, 'kind') === `${what}_once`) ?? options.find((option) => text(at(option, 'kind')).startsWith(what));
    const [allow, reject] = [str(at(pick('allow'), 'optionId')), str(at(pick('reject'), 'optionId'))];
    const once = at(pick('allow'), 'kind') === 'allow_once';
    const requestId = askedKey(id);
    this.#pending.set(requestId, {
      kind: 'permission',
      id,
      call,
      once,
      ...(allow !== undefined && { allow }),
      ...(reject !== undefined && { reject }),
    });
    const events = this.#start(call, toolCall);
    const [tool, input] = stepOf(toolCall, this.#servers);
    events.push({ type: 'permission', requestId, tool, input });
    return events;
  }
  #question(id: unknown, params: unknown): EngineEvent[] {
    const fields = fieldsOf(params);
    if (fields.length === 0) return [];
    const requestId = askedKey(id);
    this.#pending.set(requestId, { kind: 'question', id, fields });
    return [{ type: 'permission', requestId, tool: 'AskUserQuestion', input: card(fields) }];
  }
}

// contract-request: `seenAntigravity` belongs to src/core/sentinels.ts (engine-core/src/sentinels.rs).
/** The version of `initialize` and, of the models `session/new` (or `resume`) lists, those Auto may choose. */
export const seenAntigravity = (version: string, models: unknown): Seen => {
  if (!Array.isArray(models)) return { vendor: 'gemini', version: cleanVersion(version) };
  const listed = new Set(models.map((model) => at(model, 'modelId')));
  const auto = PROFILES.filter((profile) => profile.vendor === 'gemini' && (listed.has(`${profile.model}-${profile.effort}`) || listed.has(profile.model)));
  return { vendor: 'gemini', version: cleanVersion(version), models: auto.map((profile) => `${profile.model}-${profile.effort}`) };
};
