// The running app's commands as tools over standard input and output, with the identity this process was given.
import { type Client, connect } from '../channel/client.ts';
import { parseWithId, readLines } from '../channel/wire.ts';
import type { Args } from './args.ts';
import { call, dataOf, greeting, version } from './connect.ts';
import { at, DONE, type Io, isObject, jsonText, listOf, textOf, UNREACHED } from './out.ts';

export const MAX_REQUEST = 1024 * 1024;
/** The newest protocol is the answer to a version nobody here knows. */
const VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];

export const toolsOf = (commands: unknown): Record<string, unknown>[] =>
  listOf(commands).map((command) => {
    const about = at(command, 'about');
    return { name: at(command, 'name') ?? null, description: typeof about === 'string' ? about : 'Faber command', inputSchema: at(command, 'inputSchema') ?? null };
  });

const callTool = async (client: Client, tools: readonly Record<string, unknown>[], params: unknown): Promise<unknown> => {
  const name = textOf(at(params, 'name'));
  const given = at(params, 'arguments');
  const args = given === undefined ? {} : given;
  const said = (value: unknown, isError: boolean): unknown => ({ content: [{ type: 'text', text: jsonText(value) }], isError });
  if (!tools.some((tool) => tool.name === name)) return said({ key: 'error.host.unknownCommand' }, true);
  if (!isObject(args)) return said({ key: 'error.host.badArgs' }, true);
  const answer = await call(client, name, args).catch(() => undefined);
  if (!answer) return said({ key: 'error.channel.closed' }, true);
  if (!('error' in answer)) return said(answer.ok ?? null, false);
  const { key, detail = null, data = null } = answer.error;
  return said({ key, detail, data }, true);
};

export const serveMcp = async (args: Args, io: Io): Promise<number> => {
  const token = io.env.FABER_AGENT_TOKEN || undefined;
  const conversation = io.env.FABER_CONVERSATION || undefined;
  const data = dataOf(args, io);
  if (data === undefined) return UNREACHED;
  const hello = greeting('faber mcp', io);
  const client = await connect(
    data,
    { client: hello.client + (conversation === undefined ? '' : ` conversation=${conversation}`), agentDepth: Math.max(1, hello.agentDepth), ...(token === undefined ? {} : { token }) },
    io.env,
  ).catch(() => undefined);
  if (!client) return UNREACHED;
  try {
    const caller = at(client.offer, 'caller');
    if (at(caller, 'kind') !== 'agent' || (token !== undefined && conversation !== undefined && at(caller, 'conversation') !== conversation)) return UNREACHED;
    const tools = toolsOf(at(client.offer, 'commands'));
    const say = (value: object): Promise<void> => io.print(`${jsonText({ jsonrpc: '2.0', ...value })}\n`);
    for await (const line of readLines(io.stdin, MAX_REQUEST)) {
      let request: unknown;
      try {
        request = parseWithId(line);
      } catch {
        await say({ id: null, error: { code: -32700, message: 'Parse error' } });
        continue;
      }
      // Without an id it is a notice, which gets no answer.
      const id = at(request, 'id');
      if (id === undefined) continue;
      const params = at(request, 'params');
      switch (at(request, 'method')) {
        case 'initialize': {
          const protocolVersion = VERSIONS.find((known) => known === at(params, 'protocolVersion')) ?? VERSIONS[0];
          await say({ id, result: { protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'faber', version: version() } } });
          break;
        }
        case 'ping':
          await say({ id, result: {} });
          break;
        case 'tools/list':
          await say({ id, result: { tools } });
          break;
        case 'tools/call':
          await say({ id, result: await callTool(client, tools, params) });
          break;
        default:
          await say({ id, error: { code: -32601, message: 'Method not found' } });
      }
    }
  } catch {
    // A line too long, or not text, ends the server like the end of its input.
  } finally {
    client.close();
  }
  return DONE;
};
