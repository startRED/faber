// A stand-in for Antigravity that really starts the tool server it is given, as the CLI does: every prompt calls one of
// Faber's tools through it and answers with what the tool said. It asks for no hidden window: none may come of itself.
// `servers.txt` gets the process ids of the servers. While `<world>/deaf` is there it asks its server for far more than the
// pipe between them holds and reads none of it.
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const world = process.argv[2];
const SESSION = '00000000-0000-4000-8000-000000000123';
const lines = (stream, hear) => createInterface({ input: stream, crlfDelay: Infinity }).on('line', (line) => line.trim() && hear(JSON.parse(line)));
const say = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);

let server;
const waiting = new Map();
let next = 1;
const ask = (method, params) => new Promise((done) => {
  waiting.set(next, done);
  server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: next++, method, params })}\n`);
});
const start = async ({ command, args, env }) => {
  server = spawn(command, args, { env: { ...process.env, ...Object.fromEntries(env.map(({ name, value }) => [name, value])) }, stdio: ['pipe', 'pipe', 'inherit'] });
  appendFileSync(join(world, 'servers.txt'), `${server.pid}\n`);
  lines(server.stdout, ({ id, result, error }) => waiting.get(id)?.(result ?? { error }));
  await ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'agy', version: '1' } });
  server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
};
const used = async () => {
  if (existsSync(join(world, 'deaf'))) {
    server.stdout.pause();
    // Each answer is 30 KB and the pipe holds 64. Faber lets a CLI go that leaves more than 32 answers waiting.
    for (let i = 0; i < 16; i += 1) server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: next++, method: 'tools/list', params: {} })}\n`);
    return JSON.stringify({ tools: [], said: 'deaf' });
  }
  const { tools } = await ask('tools/list', {});
  const { content } = await ask('tools/call', { name: 'faber', arguments: { action: 'find', words: 'rename conversation' } });
  return JSON.stringify({ tools: tools.map(({ name }) => name), said: content[0].text });
};

lines(process.stdin, async ({ id, method, params }) => {
  if (id === undefined) return;
  if (method === 'initialize') return say({ id, result: { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { resume: {} } }, agentInfo: { name: 'Antigravity ACP Server', version: '1.5.14' }, authMethods: [] } });
  if (method === 'session/new') {
    if (params.mcpServers.length > 0) await start(params.mcpServers.at(-1));
    return say({ id, result: { sessionId: SESSION, models: { availableModels: [{ modelId: 'gemini-4-neon-high', name: 'Neon' }], currentModelId: 'gemini-4-neon-high' } } });
  }
  if (method !== 'session/prompt') return say({ id, result: {} });
  say({ method: 'session/update', params: { sessionId: SESSION, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: await used() } } } });
  say({ id, result: { stopReason: 'end_turn' } });
});
