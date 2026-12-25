// MCP Apps through Claude Code (docs/design/mcp-apps.md): which tools carry an app (`mcp_status`), the whole result of such a
// call, and the control requests the app's host needs.
import type { AppAnswer, AppRequest, EngineEvent, Reply } from '../contract.ts';
import { at, type Json, list, str } from '../json.ts';
import { PREFIX } from './faber_server.ts';
import { controlRequest } from './input.ts';
import { blockText, DECLINED } from './reader.ts';

/** Lists asked for one call before its step stays text. */
const TRIES = 3;
/**
 * The CLI says it puts `mcp_call` through the person's permission rules and hooks. An older one ignores the request to and
 * runs the tool unchecked, so without this no tool is run.
 */
const CHECKS = 'mcp_call_check_permissions_v1';

interface App {
  readonly server: string;
  readonly tool: string;
  readonly uri: string;
}
/** A call that waits for the server's tool list before anyone knows whether it has an app. No result: it was cancelled. */
interface Waiting {
  readonly id: string;
  readonly name: string;
  readonly result?: Json;
}
type Sent =
  /** The list asked for the calls' sake. */
  | { readonly kind: 'list' }
  | { readonly kind: 'tools'; readonly server: string; readonly reply: Reply<AppAnswer> }
  | { readonly kind: 'other'; readonly reply: Reply<AppAnswer> };

/** The name Claude Code gives a server's tool: characters outside `[A-Za-z0-9_-]` become `_`. */
const called = (server: string, tool: string): string => {
  const plain = (name: string): string => name.replace(/[^A-Za-z0-9-]/gu, '_');
  return `mcp__${plain(server)}__${plain(tool)}`;
};
export const resourceUri = (tool: unknown): string | undefined =>
  str(at(tool, '_meta', 'ui', 'resourceUri')) ?? str(at(tool, '_meta', 'ui/resourceUri'));

/** The server's `CallToolResult`: the CLI's tool block holds the words, its sidecar the structured part. */
const wholeResult = (block: unknown, sidecar: unknown): Json => {
  const [beside, own] = [at(sidecar, 'content'), at(block, 'content')];
  const words = typeof own === 'string' ? [{ type: 'text', text: own }] : list(own);
  const result: Json = { content: Array.isArray(beside) ? beside : words };
  for (const key of ['structuredContent', '_meta']) if (at(sidecar, key) !== null) result[key] = at(sidecar, key);
  if (at(block, 'is_error') === true) result.isError = true;
  return result;
};
const appEvent = (call: Waiting, app: App): EngineEvent => ({ type: 'app', id: call.id, ...app, ...(call.result && { result: call.result }) });

export class Apps {
  readonly #on: boolean;
  /** By the name the model calls (`mcp__server__tool`): its app, or null when it is known to have none. */
  readonly #known = new Map<string, App | null>();
  readonly #calls = new Map<string, string>();
  #waiting: Waiting[] = [];
  readonly #sent = new Map<string, Sent>();
  /** Lists refused in a row: after `TRIES` no more are asked for until another call comes. */
  #failed = 0;
  #checks = false;

  constructor(on: boolean) {
    this.#on = on;
  }

  /** Reads what the CLI says it can do, from its start report or its answer to `initialize`. */
  learn(msg: unknown): void {
    const said = [at(msg, 'capabilities'), at(msg, 'response', 'response', 'capabilities')];
    this.#checks ||= said.some((names) => list(names).includes(CHECKS));
  }

  /** Notes the agent's own MCP calls and their results; a result of a tool with an app comes back as an `app` event. */
  observe(msg: unknown): EngineEvent[] {
    if (!this.#on || at(msg, 'parent_tool_use_id') !== null) return [];
    const type = at(msg, 'type');
    const events: EngineEvent[] = [];
    for (const block of list(at(msg, 'message', 'content'))) {
      const kind = at(block, 'type');
      if (type === 'assistant' && kind === 'tool_use') this.#called(block);
      else if (type === 'user' && kind === 'tool_result') events.push(...this.#returned(block, at(msg, 'tool_use_result')));
    }
    return events;
  }
  #called(block: unknown): void {
    const [id, name] = [str(at(block, 'id')), str(at(block, 'name'))];
    if (id === undefined || !name?.startsWith('mcp__') || name.startsWith(PREFIX)) return;
    this.#calls.set(id, name);
    this.#failed = 0;
  }
  #returned(block: unknown, sidecar: unknown): EngineEvent[] {
    const id = str(at(block, 'tool_use_id'));
    const name = id === undefined ? undefined : this.#calls.get(id);
    if (id === undefined || name === undefined) return [];
    this.#calls.delete(id);
    const words = blockText(at(block, 'content'));
    const failed = at(block, 'is_error') === true;
    if (failed && DECLINED.some((d) => words.startsWith(d))) return [];
    const cancelled = failed && words.startsWith('[Request interrupted');
    const call: Waiting = { id, name, ...(!cancelled && { result: wholeResult(block, sidecar) }) };
    const app = this.#known.get(name);
    if (app === undefined) this.#waiting.push(call);
    return app ? [appEvent(call, app)] : [];
  }

  /** Whether to ask for the list: a call's tool is not known yet and no list is on its way. */
  get wantsList(): boolean {
    if (this.#failed >= TRIES || [...this.#sent.values()].some((sent) => sent.kind === 'list')) return false;
    return [...this.#calls.values(), ...this.#waiting.map((call) => call.name)].some((name) => !this.#known.has(name));
  }
  listRequest(id: string): Json {
    this.#sent.set(id, { kind: 'list' });
    return controlRequest(id, { subtype: 'mcp_status' });
  }

  /** The control request for what the app's host asks; undefined when it was answered at once. */
  request(id: string, request: AppRequest, reply: Reply<AppAnswer>): Json | undefined {
    if (!this.#on) {
      reply.send({ error: 'apps are off' });
      return undefined;
    }
    for (const [old, sent] of this.#sent) if (sent.kind !== 'list' && sent.reply.closed) this.#sent.delete(old);
    if (request.kind === 'tools') {
      this.#sent.set(id, { kind: 'tools', server: request.server, reply });
      return controlRequest(id, { subtype: 'mcp_status' });
    }
    if (request.kind === 'call' && !this.#checks) {
      reply.send({ error: 'The tool did not run: this CLI cannot check it.' });
      return undefined;
    }
    this.#sent.set(id, { kind: 'other', reply });
    if (request.kind === 'read') return controlRequest(id, { subtype: 'mcp_read_resource', serverName: request.server, uri: request.uri });
    return controlRequest(id, {
      subtype: 'mcp_call',
      server: request.server,
      tool: called(request.server, request.tool),
      arguments: request.arguments,
      check_permissions: true,
    });
  }

  /** Takes the answer to one of the requests above; undefined when the line answers something else. */
  answer(msg: unknown): EngineEvent[] | undefined {
    const response = at(msg, 'response');
    const id = str(at(response, 'request_id'));
    const sent = at(msg, 'type') === 'control_response' && id !== undefined ? this.#sent.get(id) : undefined;
    if (id === undefined || !sent) return undefined;
    this.#sent.delete(id);
    const ok = at(response, 'subtype') === 'success';
    const body = at(response, 'response');
    if (sent.kind === 'list') return ok ? this.#learned(body) : this.#refused();
    if (!ok) sent.reply.send({ error: str(at(response, 'error')) ?? '' });
    else if (sent.kind === 'other') sent.reply.send({ ok: body });
    else {
      const server = list(at(body, 'mcpServers')).find((s) => at(s, 'name') === sent.server && Array.isArray(at(s, 'tools')));
      sent.reply.send(server === undefined ? { error: 'server not connected' } : { ok: { tools: at(server, 'tools') } });
    }
    return [];
  }
  /** A refused list says nothing about any tool: the calls stay unknown. */
  #refused(): EngineEvent[] {
    this.#failed++;
    if (this.#failed >= TRIES) this.#waiting = [];
    return [];
  }
  #learned(body: unknown): EngineEvent[] {
    this.#failed = 0;
    for (const server of list(at(body, 'mcpServers'))) {
      const name = str(at(server, 'name'));
      if (name === undefined) continue;
      for (const tool of list(at(server, 'tools'))) {
        const [toolName, uri] = [str(at(tool, 'name')), resourceUri(tool)];
        if (toolName !== undefined && uri !== undefined) this.#known.set(called(name, toolName), { server: name, tool: toolName, uri });
      }
    }
    // Whatever the list did not name has no app: it is not asked about again.
    const waiting = this.#waiting;
    this.#waiting = [];
    for (const name of [...waiting.map((call) => call.name), ...this.#calls.values()]) if (!this.#known.has(name)) this.#known.set(name, null);
    return waiting.flatMap((call) => {
      const app = this.#known.get(call.name);
      return app ? [appEvent(call, app)] : [];
    });
  }

  /** The session ended: nobody will answer what is still out. */
  drop(): void {
    for (const sent of this.#sent.values()) if (sent.kind !== 'list') sent.reply.drop();
    this.#sent.clear();
  }
}
