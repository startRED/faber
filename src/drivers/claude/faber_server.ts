// Faber's own MCP server as Claude Code speaks to it over stdio: which tools a session holds, and how one of its messages
// becomes an answer or an event of the engine.
// The definitions of the tools are other modules' words, so they come in through `Definitions`.
import type { CallType, EngineEvent, Permissions, Tuning } from '../contract.ts';
import { at, type Json, str } from '../json.ts';
import { toolOf as progressTool } from '../progress.ts';

/** Whether a session offers the helper tool, or is itself a helper, a reviewer or a quick question on the side. */
export type Helper = 'off' | 'offers' | 'is' | 'reviewer' | 'aside';

/** The tools Faber's server holds for one session. */
export interface Tools {
  readonly helper: boolean;
  readonly team: boolean;
  readonly browse: boolean;
  readonly conversation: boolean;
  readonly verify: boolean;
  readonly map: boolean;
  /** The plan and the status, the review, and the read-only toolbox: a project's own agent. */
  readonly progress: boolean;
  readonly faber: boolean;
  readonly views: boolean;
  /** A picture made by the other AI. */
  readonly pictures: boolean;
  /** Opens the MCP servers in Faber: a project in Full access. */
  readonly servers: boolean;
}
export type ToolSet = keyof Tools;
export const anyTool = (tools: Tools): boolean => Object.values(tools).some(Boolean);

export const PREFIX = 'mcp__faber__';
export const CLAUDE_MCP_CONFIG = '{"mcpServers":{"faber":{"type":"sdk","name":"faber"}}}';

/** Each tool: what offers it, the name both drivers show for it, and the event its call becomes. */
const TOOLS: Readonly<Record<string, readonly [ToolSet, string, CallType]>> = {
  team: ['team', 'Team', 'teamCall'],
  helper: ['helper', 'Helper', 'helperCall'],
  review: ['progress', 'Review', 'reviewCall'],
  browse: ['browse', 'Browser', 'browseCall'],
  conversation: ['conversation', 'Conversation', 'conversationCall'],
  verify: ['verify', 'Verify', 'verifyCall'],
  map: ['map', 'Map', 'mapCall'],
  plan: ['progress', 'Plan', 'progressCall'],
  status: ['progress', 'Status', 'progressCall'],
  wrap_up: ['progress', 'WrapUp', 'progressCall'],
  show_view: ['views', 'ShowView', 'progressCall'],
  view_guide: ['views', 'ViewGuide', 'progressCall'],
  make_picture: ['pictures', 'MakePicture', 'toolboxCall'],
  settings: ['progress', 'Settings', 'toolboxCall'],
  quota: ['progress', 'Quota', 'toolboxCall'],
  catalog: ['progress', 'Catalog', 'toolboxCall'],
  memory_search: ['progress', 'MemorySearch', 'toolboxCall'],
  judge_creative: ['progress', 'CreativeJudge', 'toolboxCall'],
  offer_bigger: ['progress', 'OfferBigger', 'toolboxCall'],
  mcp_server: ['servers', 'McpServer', 'toolboxCall'],
  faber: ['faber', 'Faber', 'faberCall'],
};
const known = (name: string): readonly [ToolSet, string, CallType] | undefined => (Object.hasOwn(TOOLS, name) ? TOOLS[name] : undefined);
/** Whether a session with these tools holds the one of this name. */
export const called = (name: string, tools: Tools): boolean => {
  const tool = known(name);
  return tool !== undefined && tools[tool[0]];
};
const bare = (name: string): string | undefined => (name.startsWith(PREFIX) ? name.slice(PREFIX.length) : undefined);

/** The name shown for a call of one of Faber's tools; the team's has no step of its own. */
export const toolLabel = (name: string): string | undefined => {
  const tool = bare(name);
  return tool === undefined || tool === 'team' ? undefined : (progressTool(tool) ?? known(tool)?.[1]);
};

export const toolEvent = (tool: string, id: string, input: unknown): EngineEvent => {
  const [, label, type] = known(tool) ?? ['helper', 'Helper', 'helperCall' as const];
  const named = type === 'progressCall' || type === 'toolboxCall';
  return { type, id, ...(named && { tool: progressTool(tool) ?? label }), input };
};

/** What a session may call without a card. */
export interface Offers {
  readonly helper: Helper;
  readonly browse: boolean;
  readonly conversations: boolean;
  readonly verify: boolean;
  readonly progress: boolean;
  readonly faber: boolean;
  readonly views: boolean;
  readonly permissions: Permissions;
}
/**
 * Whether a request to use one of Faber's own tools is allowed by itself. A call changes nothing on its own: what a helper
 * does is held to the same mode, the engine checks every address the browser opens, and Faber's commands keep their own reach.
 */
export const allowedByRole = (name: string, offers: Offers): boolean => {
  const tool = bare(name);
  switch (tool === undefined ? undefined : known(tool)?.[0]) {
    case 'helper':
      return offers.helper === 'offers';
    case 'team':
      return offers.helper === 'is';
    case 'browse':
      return offers.browse;
    case 'conversation':
      return offers.conversations;
    case 'verify':
    case 'map':
      return offers.verify;
    case 'progress':
      return offers.progress;
    case 'views':
      return offers.views;
    // It writes a new file: Ask shows it first.
    case 'pictures':
      return offers.permissions !== 'ask' && offers.permissions !== 'plan';
    case 'faber':
      return offers.faber;
    // The engine asks the mode of now before anything starts.
    case 'servers':
      return offers.permissions === 'dontAsk';
    default:
      return false;
  }
};

export type Definition = Json & { readonly name: string };
/** The definitions of the tools a session holds, in the order they are listed. */
export type Definitions = (tools: Tools, tuning: Tuning) => readonly Definition[];

export type Mcp =
  /** Goes back at once. */
  | { readonly answer: Json }
  /** A call of a tool: the answer waits for the work. `id` is the tool call's own id, which names the call on screen. */
  | { readonly call: { readonly tool: string; readonly id: string; readonly rpc: unknown; readonly input: unknown } };

export interface ServerParts {
  readonly definitions: Definitions;
  readonly version: string;
  /** An id nobody else has, for a call whose CLI sent none: JSON-RPC ids start again in every process. */
  readonly freshId: () => string;
}

const error = (id: unknown, message: string): Mcp => ({ answer: { jsonrpc: '2.0', id, error: { code: -32601, message } } });
export const noSuchServer = (message: unknown): Mcp => error(at(message, 'id'), 'No such server');

/** What Faber's server answers to one message. */
export const mcpWith = (message: unknown, tools: Tools, tuning: Tuning, parts: ServerParts): Mcp => {
  const id = at(message, 'id');
  const answer = (result: Json): Mcp => ({ answer: { jsonrpc: '2.0', id, result } });
  const enabled = (name: string): boolean =>
    !(tuning.benchReviewOff && name === 'review') && !(tuning.benchCreativeOff && name === 'judge_creative');
  const method = str(at(message, 'method'));
  if (method === 'initialize') {
    return answer({
      protocolVersion: at(message, 'params', 'protocolVersion'),
      capabilities: { tools: {} },
      serverInfo: { name: 'faber', version: parts.version },
    });
  }
  if (method === 'tools/list') return answer({ tools: parts.definitions(tools, tuning).filter((tool) => enabled(tool.name)) });
  const name = str(at(message, 'params', 'name')) ?? '';
  const offered = known(name);
  if (method === 'tools/call' && offered && tools[offered[0]] && enabled(name)) {
    const call = str(at(message, 'params', '_meta', 'claudecode/toolUseId')) ?? `${name}-${parts.freshId()}`;
    return { call: { tool: name, id: call, rpc: id, input: at(message, 'params', 'arguments') } };
  }
  // A notification needs no answer, but the control request that carried it does.
  return id === null ? answer({}) : error(id, 'Faber has no such method');
};

/** What a picture in base64 is, by its first bytes. */
export const pictureType = (data: string): string =>
  data.startsWith('iVBOR') ? 'image/png' : data.startsWith('R0lG') ? 'image/gif' : data.startsWith('UklG') ? 'image/webp' : 'image/jpeg';
/** The answer to a tool call, once the work is done. */
export const mcpResult = (rpc: unknown, ok: boolean, text: string, pictures: readonly string[] = []): Json => ({
  jsonrpc: '2.0',
  id: rpc,
  result: {
    content: [{ type: 'text', text }, ...pictures.map((data) => ({ type: 'image', data, mimeType: pictureType(data) }))],
    isError: !ok,
  },
});
