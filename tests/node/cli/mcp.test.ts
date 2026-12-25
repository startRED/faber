import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_REQUEST, toolsOf } from '../../../src/cli/mcp.ts';
import { exportedCommands } from '../../../src/contract/info.ts';
import { faber, type Ran, refuse, serve, windows } from './support.ts';

const request = (id: number, method: string, params?: unknown): string => `${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`;
const tool = (id: number, name: string, args?: unknown): string => request(id, 'tools/call', { name, arguments: args });
const said = (ran: Ran, at: number) => ({ failed: ran.lines[at].result.isError as boolean, value: JSON.parse(ran.lines[at].result.content[0].text) });

test('MCP echoes a numeric id beyond safe integers', windows, async () => {
  const served = await serve({});
  try {
    const ran = await faber(served.data, ['mcp'], { stdin: '{"method":"ping","id":9007199254740993}\n' });
    assert.match(ran.stdout, /"id":9007199254740993[,}]/);
  } finally {
    served.close();
  }
});

test('the tools are the whole table', () => {
  const tools = toolsOf(exportedCommands());
  assert.deepEqual(tools.map(({ name }) => name), exportedCommands().map(({ name }) => name));
  assert.ok(tools.every(({ description, inputSchema }) => typeof description === 'string' && (inputSchema as { type: string }).type === 'object'));
});

test('a call keeps the identity of who started the server, and its refusal says all of it', windows, async () => {
  const served = await serve({ conversation: ({ id }, who) => ({ id, caller: who.kind === 'agent' ? { kind: who.kind, conversation: who.conversation } : who }), answer_ask: refuse('error.reach.ask', 'field', { request: 'abcd1234' }) });
  const token = served.secret.token('c1');
  const mcp = (stdin: string, env: Record<string, string>) => faber(served.data, ['mcp'], { stdin, env });
  try {
    const input = [request(1, 'initialize', {}), request(2, 'tools/list'), tool(3, 'conversation', { id: 'c1' }), tool(4, 'answer_ask', { id: 'a', allow: true }), tool(5, 'nothing_like_it'), tool(6, 'conversation', null), request(7, 'other'), '{"method":"ping"}\n', '{\n', request(8, 'ping')].join('');
    const ran = await mcp(input, { FABER_AGENT_TOKEN: token, FABER_CONVERSATION: 'c1' });
    assert.equal(ran.code, 0);
    assert.deepEqual(ran.lines.map(({ id }) => id), [1, 2, 3, 4, 5, 6, 7, null, 8]);
    assert.deepEqual([ran.lines[0].result.protocolVersion, ran.lines[0].result.serverInfo.name], ['2025-06-18', 'faber']);
    assert.ok(ran.lines[1].result.tools.some(({ name }: { name: string }) => name === 'conversation'));
    assert.deepEqual(said(ran, 2), { failed: false, value: { id: 'c1', caller: { kind: 'agent', conversation: 'c1' } } });
    assert.deepEqual(said(ran, 3), { failed: true, value: { key: 'error.reach.ask', detail: 'field', data: { request: 'abcd1234' } } });
    assert.deepEqual([said(ran, 4).value.key, said(ran, 5).value.key], ['error.host.unknownCommand', 'error.host.badArgs']);
    assert.deepEqual([ran.lines[6].error.code, ran.lines[7].error.code], [-32601, -32700]);
    const nameless = await mcp(tool(1, 'conversation', { id: 'c1' }), { FABER_CONVERSATION: 'c1' });
    assert.deepEqual(said(nameless, 0).value.caller, { kind: 'agent', conversation: null });
    for (const env of [{ FABER_AGENT_TOKEN: token, FABER_CONVERSATION: 'other' }, { FABER_AGENT_TOKEN: 'invalid', FABER_CONVERSATION: 'c1' }]) {
      const refused = await mcp(input, env);
      assert.deepEqual([refused.code, refused.stdout], [3, '']);
    }
    served.calls.length = 0;
    const long = await mcp(`${'x'.repeat(MAX_REQUEST + 1)}\n${tool(1, 'conversation', { id: 'c1' })}`, { FABER_AGENT_TOKEN: token });
    assert.deepEqual([long.code, long.stdout, served.calls], [0, '', []], 'a line too long ends it');
  } finally {
    served.close();
  }
});

test('a filter the connected Faber would ignore is not sent', windows, async () => {
  const served = await serve({}, [
    { name: 'conversation', inputSchema: { properties: { id: { type: 'string' }, last: { type: 'integer' } } } },
    { name: 'conversations', inputSchema: { properties: { state: { type: 'array', items: { type: 'string' } } } } },
  ]);
  try {
    const stdin = [tool(1, 'conversation', { id: 'c1', from: 12 }), tool(2, 'conversations', { state: ['failed'] }), tool(3, 'conversation', { id: 'c1', last: 1 }), tool(4, 'conversations', { state: ['running'] })].join('');
    const ran = await faber(served.data, ['mcp'], { stdin });
    assert.deepEqual(said(ran, 0), { failed: true, value: { key: 'cli.error.refused', detail: 'conversation: from, limit', data: null } });
    assert.equal(said(ran, 1).value.detail, 'conversations: state');
    assert.deepEqual(served.calls, [['conversation', { id: 'c1', last: 1 }], ['conversations', { state: ['running'] }]]);
  } finally {
    served.close();
  }
});
