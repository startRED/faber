// MCP Apps (docs/design/mcp-apps.md): what a tool step keeps of its app, and what the screen that draws it may ask of the
// session's own MCP client. The page is read from the server each time it is drawn, and nothing here starts a CLI.
import { join } from 'node:path';
import type { AppAnswer, AppRequest, EngineEvent, Session } from '../contract/driver.ts';
import type { HandlersOf } from '../contract/handlers.ts';
import type { Services } from '../contract/ports.ts';
import { MAX_PART_URI } from '../core/content.ts';
import { appKey, inputHash, tuningOf } from '../core/model.ts';
import { PREFIX, theirs } from '../core/own_servers.ts';
import { asText, field, isRecord } from '../lib/json.ts';
import { byteLength } from '../lib/text.ts';
import { projectSetup } from '../projects/mcp_servers.ts';
import { parseJson } from '../shared/codec/codec.ts';
import { toWire, valueText } from '../shared/codec/json.ts';
import { ownServer } from '../shared/codec/model.ts';
import type { McpAppView } from '../shared/engine.ts';
import { Fail } from '../shared/failure.ts';
import type { AppRef, Message, ToolDetail, ToolUse } from '../shared/model.ts';
import { TRANSCRIPTS_DIR } from '../store/archive.ts';
import { fault } from '../store/fault.ts';
import { transcriptStore } from '../store/transcript.ts';

/** One result kept for an app, as JSON. A larger one stays plain text in the step. */
const RESULT_BYTES = 1024 * 1024;
/** Apps kept in one conversation: each holds a result on disk. */
const CONVERSATION_APPS = 100;
const PAGE_BYTES = 4 * 1024 * 1024;
const ARGUMENT_BYTES = 64 * 1024;
/** Tool calls an app ran that may have changed something, kept on its step; the newest. */
const RAN = 10;
/** Tools that only read, which apps run without asking: at most this many in a conversation in a minute. */
const READS = 30;
const MINUTE = 60_000;
const MIME = 'text/html;profile=mcp-app';
const NO_SERVER = 'error.app.server';
const NOT_THIS_TOOL = 'error.app.tool';

type AppEvent = Extract<EngineEvent, { type: 'app' }>;
type Source = McpAppView['source'];
/** What a live session holds for a kept app. */
interface Held {
  readonly session: Session;
  readonly app: AppRef;
  readonly source: Source;
  /** Only Claude Code can put an app's call through the person's rules. */
  readonly runs: boolean;
}

const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);
const under = (value: unknown, ...keys: readonly string[]): unknown => keys.reduce(field, value);
const origins = (list: unknown): string[] => listOf(list).filter((one): one is string => typeof one === 'string' && byteLength(one) <= 256).slice(0, 32);
const decoded = (blob: string): string | undefined => {
  const bytes = Buffer.from(blob, 'base64');
  if (bytes.toString('base64') !== blob) return undefined;
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return undefined;
  }
};
/** The page and its declared origins from a `resources/read` answer. Only an HTML app page is drawn. */
export function page(uri: string, read: unknown): Pick<McpAppView, 'html' | 'connect' | 'resource'> | undefined {
  const contents = listOf(field(read, 'contents'));
  const content = contents.find((one) => field(one, 'uri') === uri) ?? contents[0];
  if (asText(field(content, 'mimeType'))?.replace(/\s/gu, '').toLowerCase() !== MIME) return undefined;
  const blob = asText(field(content, 'blob'));
  const html = asText(field(content, 'text')) ?? (blob !== null && blob.length <= PAGE_BYTES * 2 ? decoded(blob) : undefined);
  if (html === undefined || byteLength(html) > PAGE_BYTES) return undefined;
  const csp = under(content, '_meta', 'ui', 'csp');
  return { html, connect: origins(field(csp, 'connectDomains')), resource: origins(field(csp, 'resourceDomains')) };
}
const named = (tools: unknown, name: string): unknown => listOf(field(tools, 'tools')).find((tool) => field(tool, 'name') === name);
/** A tool an app may call: one of its server's, open to apps. */
const callable = (tools: unknown, name: string): unknown => {
  const tool = named(tools, name);
  const visibility = under(tool, '_meta', 'ui', 'visibility') ?? null;
  return visibility === null || listOf(visibility).includes('app') ? tool : undefined;
};
/** Codex keeps MCP's name, Claude Code's status shortens it. */
const readOnly = (tool: unknown): boolean => under(tool, 'annotations', 'readOnlyHint') === true || under(tool, 'annotations', 'readOnly') === true;

export interface McpApps {
  readonly handlers: Pick<HandlersOf<'tools'>, 'mcp_app' | 'mcp_app_check' | 'mcp_app_call'>;
  /** Puts a call's app on its step, the result in the conversation's detail pages. A temporary chat writes nothing. */
  keep(conversation: string, event: AppEvent): Promise<void>;
  /** An app's request is under way: the session it asks is not to be closed. */
  working(conversation: string): boolean;
}
/** `serverIdentity`: today's key of a catalog server by its id; nothing when it is not there to use. */
export function mcpApps(s: Services, serverIdentity: (id: string) => string | undefined): McpApps {
  // Apart from the store's own transcripts and their locks: the pages of an app are written once, by this alone.
  const details = transcriptStore(join(s.dataDir, TRANSCRIPTS_DIR));
  const requests = new Map<string, number>();
  const reads = new Map<string, { readonly since: number; count: number }>();
  s.news.on('gone', ({ conversation }) => reads.delete(conversation));

  const during = async <T>(conversation: string, work: () => Promise<T>): Promise<T> => {
    const letGo = s.conversations.hold(conversation);
    requests.set(conversation, (requests.get(conversation) ?? 0) + 1);
    s.news.say('work', { conversation });
    try {
      return await work();
    } finally {
      const left = (requests.get(conversation) ?? 1) - 1;
      if (left > 0) requests.set(conversation, left);
      else requests.delete(conversation);
      letGo();
      s.news.say('work', { conversation });
    }
  };
  /** Undefined when nothing came back: it may have been carried out. */
  const ask = async (session: Session, request: AppRequest, seconds: number): Promise<AppAnswer | undefined> => {
    const asked = session.apps(request);
    const stop = s.clock.after(seconds * 1000, () => asked.cancel());
    return asked.value.finally(stop);
  };
  const answered = async (session: Session, request: AppRequest, seconds: number): Promise<unknown> => {
    const answer = await ask(session, request, seconds);
    if (!answer || 'error' in answer) throw new Fail(NO_SERVER);
    return answer.ok;
  };

  // ---- Which server an app belongs to ----

  /** A hash of how the project's `.mcp.json` sets this server up. */
  const setupOf = async (project: string | undefined, server: string): Promise<string | undefined> => {
    const folder = project === undefined ? undefined : s.projects.get(project)?.path;
    if (folder === undefined || server.startsWith(PREFIX) || server.startsWith('faber-')) return undefined;
    return projectSetup(s.workers, folder, server);
  };
  /** Where a server comes from, and a hash of how it is set up where Faber can read that. One set up in the CLI itself has
   * none: Faber never reads the CLI's own settings. */
  const sourceOf = (server: string, setup: string | undefined): readonly [Source, string | undefined] => {
    if (server.startsWith(PREFIX)) {
      const saved = s.store.ownServers.now().find((one) => one.name === server.slice(PREFIX.length));
      return ['own', saved && inputHash(toWire(ownServer, saved))];
    }
    if (server.startsWith('faber-')) {
      const identity = serverIdentity(server.slice('faber-'.length));
      return ['catalog', identity === undefined ? undefined : inputHash(identity)];
    }
    return setup === undefined ? ['user', undefined] : ['project', setup];
  };
  const stepOf = (messages: readonly Message[], call: string): readonly [Message, ToolUse] | undefined => {
    for (const message of messages.toReversed()) {
      const tool = message.tools?.find((one) => one.id === call);
      if (tool) return [message, tool];
    }
    return undefined;
  };
  /** The live session that holds a kept app's server, only in the mode where tool servers run. Refused when the server was
   * switched off for the project, removed, or set up differently since the call ran. All of it is decided at one moment. */
  const heldBy = async (conversation: string, call: string): Promise<Held> => {
    if (!tuningOf(s.store.settings.now()).apps) throw new Fail('error.app.off');
    const opened = await s.conversations.open(conversation).catch((e: unknown) => {
      // Its step went with it: the app says the same as for a step that is not there.
      throw e instanceof Fail && e.key === 'error.conversationGone' ? new Fail('error.messageGone') : e;
    });
    const [message, tool] = (opened.area === 'project' && stepOf(opened.messages, call)) || [];
    if (!message?.vendor || !tool?.app) throw new Fail('error.messageGone');
    const { app } = tool;
    const setup = await setupOf(opened.projectId, app.server);
    if (!tuningOf(s.store.settings.now()).apps) throw new Fail('error.app.off');
    const [source, config] = sourceOf(app.server, setup);
    const gone = config === undefined && (source === 'own' || source === 'catalog');
    const off = opened.projectId !== undefined && s.projects.get(opened.projectId)?.disabledMcpServers?.some((name) => name === app.server || name === theirs(message.vendor ?? 'claude', app.server));
    const live = s.sessions.live(conversation);
    const full = s.approvals.mode(conversation) === 'dontAsk' && live?.permissions === 'dontAsk';
    if (gone || off || config !== app.config || !live || !full || live.vendor !== message.vendor || live.retiring) throw new Fail(NO_SERVER);
    return { session: live.session, app, source, runs: message.vendor === 'claude' };
  };

  // ---- What is kept ----

  const keep: McpApps['keep'] = async (conversation, { id: call, server, tool, uri, result }) => {
    const c = s.conversations.get(conversation);
    const step = c && stepOf(c.messages, call)?.[1];
    const room = c?.area === 'project' && !c.temporary && c.messages.reduce((n, m) => n + (m.tools ?? []).filter((one) => one.app).length, 0) < CONVERSATION_APPS;
    if (!room || !tuningOf(s.store.settings.now()).apps || !step || step.parent !== undefined || step.declined || step.app) return;
    if (!uri.startsWith('ui://') || byteLength(uri) > MAX_PART_URI) return;
    const text = result === undefined ? undefined : valueText(result);
    if (text !== undefined && byteLength(text) > RESULT_BYTES) return;
    await during(conversation, async () => {
      const [, config] = sourceOf(server, await setupOf(c.projectId, server));
      let kept: ToolDetail | undefined;
      if (text !== undefined) kept = { pages: await details.appendDetail(conversation, appKey(call), text), bytes: byteLength(text), hash: inputHash(result) };
      const now = s.conversations.get(conversation);
      // Deleted meanwhile: nothing of it stays behind.
      if (!now) return kept && details.removeConversation(conversation);
      const [message] = stepOf(now.messages, call) ?? [];
      if (!message) return;
      s.conversations.tool(conversation, call, (one) => void (one.app = { server, tool, uri, ...(kept ? { result: kept } : {}), ...(config === undefined ? {} : { config }) }));
      s.turns.show(conversation, message.id, true);
    });
  };
  /** Leaves on the step that its app ran a tool: it happens outside any reply. */
  const note = (conversation: string, call: string, name: string): void => {
    const [message] = stepOf(s.conversations.get(conversation)?.messages ?? [], call) ?? [];
    if (!message) return;
    s.conversations.tool(conversation, call, (one) => void (one.app && (one.app = { ...one.app, ran: [...(one.app.ran ?? []), name].slice(-RAN) })));
    s.turns.show(conversation, message.id, true);
  };
  const wholeOf = async (conversation: string, key: string, { pages, bytes, hash }: ToolDetail): Promise<unknown> => {
    const text = await details.readDetail(conversation, key, pages, bytes);
    let value: unknown;
    try {
      value = parseJson(text);
    } catch {
      throw fault('corrupt');
    }
    if (inputHash(value) !== hash) throw fault('corrupt');
    return value;
  };
  /** Counts a tool run without asking; false past the minute's limit. */
  const mayRead = (conversation: string): boolean => {
    const now = s.clock.steady();
    const before = reads.get(conversation);
    const counted = before && now - before.since < MINUTE ? before : { since: now, count: 0 };
    counted.count += 1;
    reads.set(conversation, counted);
    return counted.count <= READS;
  };
  const network = (): boolean => (s.store.settings.now().webSearch ?? 'live') === 'live';

  return {
    keep,
    working: (conversation) => requests.has(conversation),
    handlers: {
      async mcp_app({ id, callId }) {
        const { session, app, source, runs } = await heldBy(id, callId);
        return during(id, async () => {
          const drawn = page(app.uri, await answered(session, { kind: 'read', server: app.server, uri: app.uri }, 30));
          if (!drawn) throw new Fail('error.app.page');
          const tools = await answered(session, { kind: 'tools', server: app.server }, 15);
          const result = app.result ? await wholeOf(id, appKey(callId), app.result) : null;
          const step = stepOf(s.conversations.get(id)?.messages ?? [], callId)?.[1];
          if (!step) throw new Fail('error.messageGone');
          const input = step.detail ? await wholeOf(id, callId, step.detail) : step.input;
          return { ...drawn, arguments: input, result, tool: named(tools, app.tool) ?? { name: app.tool }, source, network: network(), tools: runs };
        });
      },
      async mcp_app_check({ id, callId }) {
        await heldBy(id, callId);
        return network();
      },
      async mcp_app_call({ id, callId, name, arguments: given, approved }) {
        if (byteLength(name) > 256 || !isRecord(given) || byteLength(valueText(given)) > ARGUMENT_BYTES) throw new Fail(NOT_THIS_TOOL);
        const { session, app, runs } = await heldBy(id, callId);
        if (!runs) throw new Fail(NOT_THIS_TOOL);
        return during(id, async () => {
          const tool = callable(await answered(session, { kind: 'tools', server: app.server }, 15), name);
          if (tool === undefined) throw new Fail(NOT_THIS_TOOL);
          if (!approved && !readOnly(tool)) return { ask: true, result: null };
          // The list took a while: the server or the access may have changed meanwhile.
          const now = await heldBy(id, callId);
          // One that may change something is noted before it is sent: it may be carried out even if nothing comes back.
          if (!readOnly(tool)) note(id, callId, name);
          else if (!mayRead(id)) throw new Fail('error.app.often');
          const answer = await ask(now.session, { kind: 'call', server: app.server, tool: name, arguments: given }, 120);
          if (!answer) throw new Fail('error.app.unknown');
          // A rule, a hook or the CLI refused it before it reached the server.
          if ('error' in answer) throw new Fail(answer.error.startsWith('The tool did not run') ? NOT_THIS_TOOL : 'error.app.failed');
          if (byteLength(valueText(answer.ok)) > PAGE_BYTES) throw new Fail('error.app.large');
          return { ask: false, result: answer.ok };
        });
      },
    },
  };
}
