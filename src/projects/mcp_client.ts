// Faber as the client of one MCP server the AI opened (docs/design/opened-servers.md): its handshake, its tools and its calls, over a
// program's own input and output or over HTTP (https://modelcontextprotocol.io/specification/2025-06-18/basic/transports). Who
// starts the program and who reaches the network is given, so a test does neither.
import type { ServerLaunch } from '../contract/driver.ts';
import type { DriverProcess } from '../drivers/process.ts';
import type { Clock } from '../lib/clock.ts';
import { asText, field, isRecord } from '../lib/json.ts';

const PROTOCOL = '2025-06-18';
/** The first start of an `npx` server downloads it. */
const OPENS_WITHIN = 90_000;
const LISTS_WITHIN = 30_000;
const CALLS_WITHIN = 10 * 60_000;
const MAX_TOOLS = 1_000;
const MAX_PAGES = 50;
const MAX_BODY = 32 * 1024 * 1024;
const NO_METHOD = -32601;

export interface ServerTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: unknown;
}
/** What a server says of itself. A stranger's words: data, never orders. */
export interface About {
  readonly description: string;
  readonly instructions: string;
  readonly tools: readonly ServerTool[];
}
export interface Client {
  readonly about: About;
  /** False once the server is gone: a call would only wait. */
  alive(): boolean;
  call(tool: string, input: unknown, stop: AbortSignal): Promise<unknown>;
  close(): void;
}
export interface ClientParts {
  readonly clock: Clock;
  readonly version: string;
  /** Starts the server's program in the project's folder. */
  readonly spawn: (launch: ServerLaunch) => Promise<DriverProcess>;
  readonly fetch: typeof fetch;
}
/** Why a server could not be used, in words the AI passes on. Never a value of its setup. */
export class ServerFailure extends Error {}

type Message = Record<string, unknown>;
interface Transport {
  send(message: Message, stop: AbortSignal): Promise<void>;
  close(): void;
}
interface Waiting {
  done(result: unknown): void;
  fail(error: Error): void;
}

/** What the person gave the server and nobody else may read, whole and in the parts a program may repeat alone. */
const secretsOf = ({ env, args, remote }: ServerLaunch): string[] =>
  [
    ...[...Object.values(env), ...Object.values(remote?.headers ?? {})].filter((value) => value.length >= 3),
    ...[...Object.values(env), ...args, ...(remote ? [remote.url, ...Object.values(remote.headers)] : [])].flatMap((value) => [value, ...value.split(/[\s=:@/?&,;"']+/)]).filter((part) => part.length >= 6),
  ].sort((a, b) => b.length - a.length);
const without = (text: string, secrets: readonly string[]): string => secrets.reduce((left, secret) => left.replaceAll(secret, '…'), text);
/** A program's last words may name a key it was given. */
const lastWords = (stderr: string, hidden: readonly string[]): string => {
  const lines = stderr.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== '' && !hidden.some((value) => line.includes(value)) && !/key|token|secret|password|bearer/i.test(line));
  return lines.slice(-3).join(' ').slice(-300);
};

/** One message a line, both ways. */
async function program(launch: ServerLaunch, parts: ClientParts, hidden: readonly string[], hear: (message: unknown) => void, lost: (why: string) => void): Promise<Transport> {
  const process = await parts.spawn(launch).catch(() => {
    throw new ServerFailure('its program could not be started');
  });
  process.onLine((line) => {
    try {
      hear(JSON.parse(line));
    } catch {
      // Some programs print their own notices there.
    }
  });
  process.onExit(() => void process.ended().then(({ code, stderr }) => {
    const said = lastWords(stderr, hidden);
    lost(`its program ended (code ${code})${said === '' ? '' : `, saying: ${said}`}`);
  }, () => lost('its program ended')));
  return {
    send: (message) => process.stdin.write(`${JSON.stringify(message)}\n`).catch(() => {
      throw new ServerFailure('its program no longer listens');
    }),
    close: () => void process.kill().catch(() => {}),
  };
}

/** The text of each event of a stream. */
async function* events(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let held = '';
  for await (const chunk of body) {
    held += decoder.decode(chunk, { stream: true });
    if (held.length > MAX_BODY) throw new ServerFailure('its answer is too large');
    for (let end; (end = /\r?\n\r?\n/.exec(held)) !== null; held = held.slice(end.index + end[0].length)) {
      const data = held.slice(0, end.index).split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).replace(/^ /, ''));
      if (data.length > 0) yield data.join('\n');
    }
  }
}
const why = (status: number): string => (status === 401 || status === 403 ? 'it asks for a sign-in or a key that it was not given' : `it answered with the error ${status}`);
/** Each message is a request of its own, whose answer is one message or a stream of them. */
function web({ url, headers }: NonNullable<ServerLaunch['remote']>, { fetch: reach }: ClientParts, hear: (message: unknown) => void, lost: (why: string) => void): Transport {
  let session: string | undefined;
  const closing = new AbortController();
  const own = (): Record<string, string> => ({ ...headers, 'MCP-Protocol-Version': PROTOCOL, ...(session === undefined ? {} : { 'Mcp-Session-Id': session }) });
  return {
    async send(message, stop) {
      // Its headers may hold a key: they go to the address the person wrote and nowhere else.
      const answer = await reach(url, {
        method: 'POST', redirect: 'error', signal: AbortSignal.any([stop, closing.signal]), body: JSON.stringify(message),
        headers: { ...own(), 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      }).catch(() => {
        throw new ServerFailure(stop.aborted ? 'it was stopped' : 'nothing answers at its address: the app it belongs to may be closed');
      });
      if (!answer.ok) {
        void answer.body?.cancel().catch(() => {});
        // It no longer knows this session, as after its app was started again: the next call opens a new one.
        if (answer.status === 404 && session !== undefined) lost('it was started again meanwhile: open it once more');
        throw new ServerFailure(why(answer.status));
      }
      session = answer.headers.get('mcp-session-id') ?? session;
      if (!answer.body || answer.status === 202) return;
      if (answer.headers.get('content-type')?.includes('text/event-stream')) {
        for await (const data of events(answer.body)) hear(JSON.parse(data));
        return;
      }
      const text = await answer.text();
      if (text.length > MAX_BODY) throw new ServerFailure('its answer is too large');
      if (text.trim() === '') return;
      const said: unknown = JSON.parse(text);
      for (const one of Array.isArray(said) ? said : [said]) hear(one);
    },
    close() {
      closing.abort();
      if (session !== undefined) void reach(url, { method: 'DELETE', redirect: 'error', headers: own(), signal: AbortSignal.timeout(5_000) }).catch(() => {});
    },
  };
}

const toolOf = (one: unknown): ServerTool[] => {
  const name = asText(field(one, 'name'));
  // A tool that only its own drawn page may call.
  const visible = field(field(field(one, '_meta'), 'ui'), 'visibility');
  if (!name || (Array.isArray(visible) && !visible.includes('model'))) return [];
  return [{ name, description: asText(field(one, 'description')) ?? asText(field(one, 'title')) ?? '', inputSchema: field(one, 'inputSchema') ?? { type: 'object' } }];
};

/** Starts a server, or reaches it, and reads what it offers. Throws `ServerFailure`. `stop` ends it at any moment, also while it
 * opens: nothing of it is left running. */
export async function connect(launch: ServerLaunch, parts: ClientParts, stop: AbortSignal): Promise<Client> {
  const { clock } = parts;
  const hidden = secretsOf(launch);
  const waiting = new Map<number, Waiting>();
  const over = new AbortController();
  let last = 0;
  let gone: string | undefined;
  let transport: Transport | undefined;
  const lost = (reason: string): void => {
    gone ??= reason;
    for (const one of [...waiting.values()]) one.fail(new ServerFailure(gone));
  };
  const reply = (message: Message): void => void transport?.send(message, over.signal).catch(() => {});
  const hear = (message: unknown): void => {
    const [id, method] = [field(message, 'id'), asText(field(message, 'method'))];
    // Faber offers a server nothing of its own: no folders, no model, no questions to the person.
    if (method !== null) {
      if (id !== undefined) reply({ jsonrpc: '2.0', id, ...(method === 'ping' ? { result: {} } : { error: { code: NO_METHOD, message: 'Not offered' } }) });
      return;
    }
    const one = typeof id === 'number' ? waiting.get(id) : undefined;
    if (!one) return;
    const error = field(message, 'error');
    if (error === undefined) one.done(field(message, 'result'));
    else one.fail(new ServerFailure(`it refused: ${without(asText(field(error, 'message')) ?? 'no reason given', hidden).slice(0, 2_000)}`));
  };
  const request = (method: string, params: unknown, within: number, stop?: AbortSignal): Promise<unknown> =>
    new Promise((done, fail) => {
      if (gone !== undefined || !transport) return fail(new ServerFailure(gone ?? 'it is not open'));
      const id = ++last;
      const mine = new AbortController();
      const settle = (work: () => void): void => {
        if (!waiting.delete(id)) return;
        cancel();
        stop?.removeEventListener('abort', stopped);
        work();
      };
      const give = (reason: string) => (): void => settle(() => {
        reply({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: id, reason } });
        mine.abort();
        fail(new ServerFailure(reason));
      });
      const stopped = give('it was stopped');
      const cancel = clock.after(within, give('it did not answer in time'));
      waiting.set(id, { done: (result) => settle(() => done(result)), fail: (error) => settle(() => fail(error)) });
      if (stop?.aborted) return stopped();
      stop?.addEventListener('abort', stopped);
      transport.send({ jsonrpc: '2.0', id, method, params }, mine.signal).then(
        // Over HTTP the stream may end without an answer; a program answers later.
        () => launch.remote && waiting.get(id)?.fail(new ServerFailure('it gave no answer')),
        (error: unknown) => waiting.get(id)?.fail(error instanceof ServerFailure ? error : new ServerFailure('its answer could not be read')),
      );
    });
  const close = (): void => {
    stop.removeEventListener('abort', close);
    lost('it was closed');
    over.abort();
    transport?.close();
  };
  stop.addEventListener('abort', close);
  try {
    if (stop.aborted) throw new ServerFailure('it was closed');
    transport = launch.remote ? web(launch.remote, parts, hear, lost) : await program(launch, parts, hidden, hear, lost);
    // Closed while its program started: the end below reaches the program too.
    if (gone !== undefined) throw new ServerFailure(gone);
    const hello = await request('initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'faber', version: parts.version } }, OPENS_WITHIN);
    const slow = new AbortController();
    const cancel = clock.after(LISTS_WITHIN, () => slow.abort());
    await transport.send({ jsonrpc: '2.0', method: 'notifications/initialized' }, AbortSignal.any([over.signal, slow.signal])).finally(cancel);
    const tools: ServerTool[] = [];
    let cursor: string | null = null;
    for (const seen = new Set<string>(); seen.size < MAX_PAGES && tools.length < MAX_TOOLS; seen.add(cursor)) {
      const page: unknown = await request('tools/list', cursor === null ? {} : { cursor }, LISTS_WITHIN);
      const found = field(page, 'tools');
      tools.push(...(Array.isArray(found) ? found : []).flatMap(toolOf));
      cursor = asText(field(page, 'nextCursor'));
      if (!cursor || seen.has(cursor)) break;
    }
    const info = field(hello, 'serverInfo');
    const about: About = { description: asText(field(info, 'description')) ?? '', instructions: asText(field(hello, 'instructions')) ?? '', tools: tools.slice(0, MAX_TOOLS) };
    return {
      about,
      alive: () => gone === undefined,
      call: (name, input, stop) => request('tools/call', { name, arguments: isRecord(input) ? input : {} }, CALLS_WITHIN, stop),
      close,
    };
  } catch (error) {
    close();
    throw error instanceof ServerFailure ? error : new ServerFailure('it could not be reached');
  }
}
