import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ServerLaunch } from '../../../src/contract/driver.ts';
import { testClock } from '../../../src/lib/clock.ts';
import { connect, ServerFailure } from '../../../src/projects/mcp_client.ts';
import { fakeProcess } from '../engine/support/fake_process.ts';

const LAUNCH: ServerLaunch = { name: 'own-draw', command: 'draw', args: ['--token=verysecret'], env: {} };
type Said = { id?: number; method?: string; params?: { cursor?: string; name?: string } };
const ok = (id: number | undefined, result: unknown): object => ({ jsonrpc: '2.0', id, result });
/** A small drawing server: two pages of tools, one of them only for its own page. */
const draws = (message: unknown): unknown[] => {
  const { id, method, params } = message as Said;
  if (method === 'initialize') return ['a notice, not a message', { jsonrpc: '2.0', id: 'p', method: 'ping' }, ok(id, { serverInfo: { name: 'draw', description: 'Draws' }, instructions: 'Draw gently.' })];
  if (method === 'tools/list') return [ok(id, params?.cursor ? { tools: [{ name: 'erase', inputSchema: {} }, { name: 'paint', _meta: { ui: { visibility: ['app'] } } }] } : { tools: [{ name: 'line', description: 'A line' }], nextCursor: 'two' })];
  if (method === 'tools/call') return params?.name === 'line' ? [ok(id, { content: [{ type: 'text', text: 'drawn' }] })] : params?.name === 'bad' ? [{ jsonrpc: '2.0', id, error: { message: 'no such shape' } }] : [];
  return [];
};
const world = (over: object = {}) => ({ clock: testClock(0), version: '1', fetch: (() => assert.fail('no web')) as typeof fetch, spawn: async () => fakeProcess(draws), ...over });
const failure = (text: RegExp) => (error: unknown): boolean => error instanceof ServerFailure && text.test(error.message);
const quiet = (): AbortSignal => new AbortController().signal;

test('a program is greeted, says all its tools, answers a call and is ended', async () => {
  const program = fakeProcess(draws);
  const client = await connect(LAUNCH, world({ spawn: async () => program }), quiet());
  assert.deepEqual([client.about.description, client.about.instructions, client.about.tools.map(({ name }) => name)], ['Draws', 'Draw gently.', ['line', 'erase']]);
  assert.ok(program.wrote.some((one) => (one as { id?: unknown }).id === 'p' && 'result' in (one as object)), 'a ping is answered');
  assert.deepEqual(await client.call('line', null, quiet()), { content: [{ type: 'text', text: 'drawn' }] });
  await assert.rejects(client.call('bad', {}, quiet()), failure(/refused: no such shape/));
  client.close();
  assert.deepEqual([program.killed(), client.alive()], [true, false]);
  await assert.rejects(client.call('line', {}, quiet()), failure(/closed/));
});

test('a list of tools without an end is read only so far', async () => {
  for (const nextCursor of ['', 'same']) {
    const program = fakeProcess((message) => ((message as Said).method === 'tools/list' ? [ok((message as Said).id, { tools: [], nextCursor })] : draws(message)));
    await connect(LAUNCH, world({ spawn: async () => program }), quiet());
    assert.ok(program.wrote.filter((one) => (one as Said).method === 'tools/list').length <= 2);
  }
});

test('a call that is stopped or never answered ends, and the server hears of it', async () => {
  const [program, clock] = [fakeProcess(draws), testClock(0)];
  const client = await connect(LAUNCH, world({ spawn: async () => program, clock }), quiet());
  const stop = new AbortController();
  const waits = client.call('silent', {}, stop.signal);
  stop.abort();
  await assert.rejects(waits, failure(/stopped/));
  assert.equal((program.wrote.at(-1) as Said).method, 'notifications/cancelled');
  const late = assert.rejects(client.call('silent', {}, quiet()), failure(/in time/));
  clock.tick(10 * 60_000);
  await late;
  assert.ok(client.alive(), 'one slow call does not end it');
});

test('closing ends it at any moment of its opening, and a silent welcome does not hold it', async () => {
  for (const silent of ['spawn', 'initialize', 'tools/list']) {
    const [stop, program] = [new AbortController(), fakeProcess((message) => ((message as Said).method === silent ? [] : draws(message)))];
    const started = Promise.withResolvers<void>();
    const opens = connect(LAUNCH, world({ spawn: async () => (silent === 'spawn' ? started.promise.then(() => program) : program) }), stop.signal);
    await new Promise((done) => setTimeout(done, 5));
    stop.abort();
    started.resolve();
    await assert.rejects(opens, failure(/closed/), silent);
    assert.ok(program.killed(), silent);
  }
  const clock = testClock(0);
  const mute = async (_: string, init: RequestInit): Promise<Response> => {
    const message = JSON.parse(init.body as string) as Said;
    if (message.method !== 'notifications/initialized') return new Response(JSON.stringify(draws(message).at(-1)));
    return new Promise((_done, fail) => init.signal!.addEventListener('abort', () => fail(new Error('aborted'))));
  };
  const held = connect({ ...LAUNCH, remote: { url: 'https://example.test/mcp', headers: {} } }, world({ clock, fetch: mute }), quiet());
  const ends = assert.rejects(held, ServerFailure);
  await new Promise((done) => setTimeout(done, 5));
  clock.tick(30_000);
  await ends;
});

test('a program that ends says why, without the values it was given', async () => {
  const program = { ...fakeProcess(() => ['exit']), ended: async () => ({ code: '1', stderr: 'bad --token=verysecret\nAPI key missing\nNo open document\n' }) };
  await assert.rejects(connect(LAUNCH, world({ spawn: async () => program }), quiet()), (error: Error) => failure(/ended \(code 1\), saying: No open document$/)(error) && !/verysecret|key/.test(error.message));
  assert.ok(program.killed());
  const refuses = fakeProcess((message) => [{ jsonrpc: '2.0', id: (message as Said).id, error: { message: 'Invalid credential verysecret for k9k9k9' } }]);
  await assert.rejects(connect({ ...LAUNCH, env: { K: 'k9k9k9' } }, world({ spawn: async () => refuses }), quiet()), failure(/^it refused: Invalid credential … for …$/));
  await assert.rejects(connect(LAUNCH, world({ spawn: async () => Promise.reject(new Error('C:/secret')) }), quiet()), failure(/^its program could not be started$/));
});

test('a server at a web address is reached with its headers alone, as one answer or as a stream', async () => {
  const remote = { url: 'https://example.test/mcp', headers: { Authorization: 'Bearer k' } };
  const asked: RequestInit[] = [];
  const reach = (stream: boolean, status = 200) => (async (url: string, init: RequestInit) => {
    asked.push(init);
    assert.equal(url, remote.url);
    if (init.method === 'DELETE') return new Response(null, { status: 200 });
    const message = JSON.parse(init.body as string) as Said;
    const said = draws(message).filter((one) => typeof one === 'object' && (one as Said).id === message.id);
    if (status !== 200) return new Response('<html>', { status });
    if (said.length === 0) return new Response(null, { status: 202 });
    return stream
      ? new Response(said.map((one) => `event: message\r\ndata: ${JSON.stringify(one)}\r\n\r\n`).join(''), { headers: { 'content-type': 'text/event-stream', 'mcp-session-id': 's1' } })
      : new Response(JSON.stringify(said[0]), { headers: { 'content-type': 'application/json', 'mcp-session-id': 's1' } });
  }) as unknown as typeof fetch;
  for (const stream of [false, true]) {
    asked.length = 0;
    const client = await connect({ ...LAUNCH, remote }, world({ fetch: reach(stream) }), quiet());
    assert.deepEqual(client.about.tools.map(({ name }) => name), ['line', 'erase']);
    assert.deepEqual(await client.call('line', {}, quiet()), { content: [{ type: 'text', text: 'drawn' }] });
    await assert.rejects(client.call('silent', {}, quiet()), failure(/no answer/));
    client.close();
    assert.ok(asked.every(({ redirect }) => redirect === 'error'), 'a key never follows a redirect');
    const last = asked.at(-1)!;
    assert.deepEqual([last.method, (last.headers as Record<string, string>)['Mcp-Session-Id'], (last.headers as Record<string, string>)['Authorization']], ['DELETE', 's1', 'Bearer k']);
  }
  let gone = false;
  const restarted = await connect({ ...LAUNCH, remote }, world({ fetch: (async (url: string, init: RequestInit) => (gone ? new Response(null, { status: 404 }) : reach(false)(url, init))) as typeof fetch }), quiet());
  gone = true;
  await assert.rejects(restarted.call('line', {}, quiet()), ServerFailure);
  assert.equal(restarted.alive(), false, 'its app was started again: the next call opens a new session');
  await assert.rejects(connect({ ...LAUNCH, remote }, world({ fetch: reach(false, 401) }), quiet()), failure(/sign-in or a key/));
  await assert.rejects(connect({ ...LAUNCH, remote }, world({ fetch: async () => Promise.reject(new Error('ECONNREFUSED')) }), quiet()), failure(/may be closed/));
});
