// The calls of Faber's own tools that came over the relay: each is tied to the step agy asked permission for, and answered
// once the engine did the work.
import type { Delivery, EventSink, Reply } from '../contract.ts';
import { mcpResult, mcpWith, PREFIX, type ServerParts, toolEvent, toolLabel, type Tools } from '../claude/faber_server.ts';
import { at, isObject, type Json, valueText } from '../json.ts';

const MAX_PENDING = 32;
const INACTIVE = 'The turn is inactive or has too many pending calls.';
const ENDED = 'The turn has ended.';

/** What goes back over the relay; `ack` hears whether it was delivered. */
export interface RelayReply {
  readonly value: Json;
  readonly ack?: Reply<Delivery>;
}
interface Approved {
  readonly tool: string;
  readonly id: string;
  readonly input: string;
}
/** `toolSummary` is agy's own note on the call, and not always there. */
const withoutSummary = (input: unknown): unknown => {
  if (!isObject(input)) return input;
  const { toolSummary: _, ...rest } = input;
  return rest;
};
const argumentsText = (input: unknown): string => valueText(withoutSummary(input));

export class Calls {
  /** The call's id to its JSON-RPC id, and whether it is a step of its own on screen. */
  readonly #pending = new Map<string, { readonly rpc: unknown; readonly separate: boolean }>();
  #approved: Approved[] = [];
  readonly #tools: Tools;
  readonly #server: ServerParts;
  constructor(tools: Tools, server: ServerParts) {
    this.#tools = tools;
    this.#server = server;
  }

  /** The step `id` may call `tool`, once. */
  approve(tool: string, id: string, input: unknown): boolean {
    if (this.#approved.some((call) => call.id === id) || this.#pending.has(id)) return false;
    if (this.#approved.length >= MAX_PENDING) this.#approved.shift();
    this.#approved.push({ tool, id, input: argumentsText(input) });
    return true;
  }
  /** The step ended, whether or not its call ever came. */
  observedResult(id: string): void {
    this.#approved = this.#approved.filter((call) => call.id !== id);
  }
  /** The step a call belongs to: the one with the same arguments, or the only one of its tool when agy did not show them. */
  #takeApproval(tool: string, input: unknown): string | undefined {
    const same = argumentsText(input);
    const ofTool = this.#approved.filter((call) => call.tool === tool);
    const only = ofTool.length === 1 && (ofTool[0]?.input === '{}' || ofTool[0]?.input === 'null') ? ofTool[0] : undefined;
    const found = ofTool.find((call) => call.input === same) ?? only;
    if (found) this.#approved = this.#approved.filter((call) => call !== found);
    return found?.id;
  }

  /** One message of the relay: an answer that goes back at once, or an event for the engine and nothing yet. */
  receive(request: unknown, active: boolean, emit: EventSink): RelayReply | undefined {
    if (at(request, 'id') === null) return undefined;
    const step = mcpWith(withoutMeta(request), this.#tools, {}, this.#server);
    if ('answer' in step) return { value: withVersion(request, step.answer) };
    const { tool, rpc, input, id: fresh } = step.call;
    if (!active || this.#pending.size >= MAX_PENDING) return { value: mcpResult(rpc, false, INACTIVE) };
    const approved = this.#takeApproval(tool, input);
    const id = approved ?? fresh;
    this.#pending.set(id, { rpc, separate: approved === undefined });
    // ACP can show only a summary. The real arguments are used for labels and links to a child's work.
    const name = toolLabel(`${PREFIX}${tool}`);
    if (name !== undefined) emit({ type: 'tool', id, name, input });
    emit(toolEvent(tool, id, input));
    return undefined;
  }
  /** The engine's answer to a call; nothing when it is not one that waits. */
  finish(id: string, ok: boolean, text: string, pictures: readonly string[], ack: Reply<Delivery> | undefined, emit: EventSink): RelayReply | undefined {
    const call = this.#pending.get(id);
    this.#pending.delete(id);
    if (!call) {
      ack?.drop();
      return undefined;
    }
    if (call.separate) emit({ type: 'toolResult', id, ok, declined: false, text, parts: [] });
    return { value: mcpResult(call.rpc, ok, text, pictures), ...(ack && { ack }) };
  }
  /** The turn is over: every call still waiting is told so. */
  cancel(emit: EventSink): RelayReply[] {
    this.#approved = [];
    const calls = [...this.#pending];
    this.#pending.clear();
    for (const [id, { separate }] of calls) if (separate) emit({ type: 'toolResult', id, ok: false, declined: false, text: ENDED, parts: [] });
    return calls.map(([, { rpc }]) => ({ value: mcpResult(rpc, false, ENDED) }));
  }
}

/** Only Claude Code's own transport may name the call by itself. */
const withoutMeta = (request: unknown): unknown => {
  const params = at(request, 'params');
  if (!isObject(request) || !isObject(params)) return request;
  const { _meta: _, ...rest } = params;
  return { ...request, params: rest };
};
const withVersion = (request: unknown, answer: Json): Json => {
  const result = at(answer, 'result');
  if (at(request, 'method') !== 'initialize' || !isObject(result) || at(result, 'protocolVersion') !== null) return answer;
  return { ...answer, result: { ...result, protocolVersion: '2025-03-26' } };
};
