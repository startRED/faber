// What the driver writes to `agy acp`: JSON-RPC messages, one per line (docs/dev/antigravity-cli.md#over-acp).
import type { Image, ServerLaunch } from '../contract.ts';
import type { Json } from '../json.ts';

/** The client's name in `initialize`. */
export const CLIENT_NAME = 'faber';

const request = (id: number, method: string, params: Json): Json => ({ jsonrpc: '2.0', id, method, params });

/** Declares forms, so a question comes as `elicitation/create` instead of reply text. */
export const initialize = (id: number, version: string): Json =>
  request(id, 'initialize', {
    protocolVersion: 1,
    clientCapabilities: { elicitation: { form: {} } },
    clientInfo: { name: CLIENT_NAME, version },
  });

/** Programs only: Antigravity does not say that it takes a web address, so none is sent to it. */
const mcpServers = (servers: readonly ServerLaunch[]): Json[] =>
  servers
    .filter((server) => server.remote === undefined)
    .map(({ name, command, args, env }) => ({
      name,
      command,
      args,
      env: Object.entries(env).map(([variable, value]) => ({ name: variable, value })),
    }));
export const sessionNew = (id: number, cwd: string, servers: readonly ServerLaunch[]): Json =>
  request(id, 'session/new', { cwd, mcpServers: mcpServers(servers) });
/** The conversation comes back, replayed first (which the reader does not show again). */
export const sessionLoad = (id: number, sessionId: string, cwd: string, servers: readonly ServerLaunch[]): Json =>
  request(id, 'session/load', { sessionId, cwd, mcpServers: mcpServers(servers) });
/**
 * The conversation comes back without a replay, and an unknown id is an error (`session/load` would answer it with an empty
 * session under that id).
 */
export const sessionResume = (id: number, sessionId: string, cwd: string, servers: readonly ServerLaunch[]): Json =>
  request(id, 'session/resume', { sessionId, cwd, mcpServers: mcpServers(servers) });

/**
 * Models Antigravity no longer serves, and the one a conversation held on them moves to: Gemini 4 Argon left on 2026-11-30,
 * and Neon is the closest model it still lists; Gemini 3.8 Flash was gone on 2026-12-21, and Helium is the fast one now.
 * Without this, a saved conversation on Argon fails at start.
 */
export const RETIRED: readonly (readonly [old: string, successor: string])[] = [
  ['gemini-4-argon', 'gemini-4-neon'],
  ['gemini-3.8-flash', 'gemini-helium'],
];
/** The model to ask for: the same id, or its successor's when the whole family left. */
export const successor = (model: string): string => {
  for (const [old, next] of RETIRED) if (model === old || model.startsWith(`${old}-`)) return `${next}${model.slice(old.length)}`;
  return model;
};

/** A model id that holds the effort too (`gemini-helium-low`). */
export const setModel = (id: number, sessionId: string, modelId: string): Json => request(id, 'session/set_model', { sessionId, modelId });
/** `model` (the family) or `thought_level` (the effort) on its own. */
export const setConfigOption = (id: number, sessionId: string, configId: string, value: string): Json =>
  request(id, 'session/set_config_option', { sessionId, configId, value });
/** `default` asks before a command or an MCP tool; the others are `accept-edits`, `auto` and `plan`. */
export const setMode = (id: number, sessionId: string, modeId: string): Json => request(id, 'session/set_mode', { sessionId, modeId });

export const prompt = (id: number, sessionId: string, text: string, images: readonly Image[] = []): Json =>
  request(id, 'session/prompt', {
    sessionId,
    prompt: [{ type: 'text', text }, ...images.map((image) => ({ type: 'image', mimeType: image.mediaType, data: image.base64 }))],
  });
/** The turn ends `cancelled`. A pending request still needs its answer. */
export const cancel = (sessionId: string): Json => ({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId } });

/** The chosen option of `session/request_permission`, or none for a cancelled request. */
export const permissionAnswer = (id: unknown, optionId?: string): Json => ({
  jsonrpc: '2.0',
  id,
  result: { outcome: optionId === undefined ? { outcome: 'cancelled' } : { outcome: 'selected', optionId } },
});
/** The form's fields (`{"q1": "2"}`), or nothing to decline. */
export const elicitationAnswer = (id: unknown, content?: unknown): Json => ({
  jsonrpc: '2.0',
  id,
  result: content === undefined ? { action: 'decline' } : { action: 'accept', content },
});
export const methodNotFound = (id: unknown, method: string): Json => ({
  jsonrpc: '2.0',
  id,
  error: { code: -32601, message: `Method not found: ${method}` },
});
