import assert from 'node:assert/strict';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { type AppRequest, sessionFrom } from '../../../src/contract/driver.ts';
import { page } from '../../../src/engine/mcp_apps.ts';
import { buildTools } from '../../../src/engine/tools.ts';
import type { McpAppCall, McpAppView } from '../../../src/shared/engine.ts';
import type { AppRef, Conversation, OwnServer, Vendor } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { keyOf, openDesk, until } from './support/desk.ts';

const MIME = 'text/html;profile=mcp-app';
const TOOLS = {
  tools: [
    { name: 'add' }, { name: 'list', annotations: { readOnlyHint: true } }, { name: 'secret', _meta: { ui: { visibility: ['model'] } } },
    { name: 'broken' }, { name: 'lost' }, { name: 'huge' }, { name: 'denied' },
  ],
};
const RESULT = { content: [], structuredContent: { n: 1 } };

/** A project's agent in Full access whose step `call` drew an app of `server`. */
const drawn = async (server = 'maps', { more = {}, uri = 'ui://maps/show', entry }: { more?: Partial<Conversation>; uri?: string; entry?: unknown } = {}) => {
  const own: { now: readonly OwnServer[] } = { now: [] };
  const desk = await openDesk({ folder: temporaryFolder('apps'), replaced: { tools: (s) => buildTools(s) } });
  (desk.s.store as { ownServers: unknown }).ownServers = { now: () => own.now, change: async (to: (now: readonly OwnServer[]) => readonly OwnServer[]) => (own.now = to(own.now)) };
  if (server === 'own-maps') own.now = [{ name: 'maps', revision: '', command: '', args: [], env: {}, url: 'https://example.com/mcp', headers: {} }];
  const setUp = (value: unknown): void => writeFileSync(join(desk.project, '.mcp.json'), JSON.stringify({ mcpServers: { maps: value } }));
  if (entry !== undefined) setUp(entry);
  desk.mode.now = 'dontAsk';
  const { id } = await desk.working('project', more);
  await desk.call('set_access', { id, level: 'dontAsk' });
  const asked: AppRequest[] = [];
  /** Holds the list of tools back until the test lets it go. */
  const gate: { wait?: Promise<void> } = {};
  const session = sessionFrom((command) => {
    if (command.kind !== 'apps') return;
    const { request, reply } = command;
    asked.push(request);
    if (request.kind === 'read') return reply.send({ ok: { contents: [{ uri: request.uri, mimeType: MIME, text: '<p>app</p>', _meta: { ui: { csp: { connectDomains: ['https://api.example.com', 7] } } } }] } });
    if (request.kind === 'tools') return void Promise.resolve(gate.wait).then(() => reply.send({ ok: TOOLS }));
    const answers: Record<string, () => void> = {
      denied: () => reply.send({ error: 'The tool did not run: a rule denies it.' }),
      broken: () => reply.send({ error: 'boom' }),
      lost: () => reply.drop(),
      huge: () => reply.send({ ok: { content: 'x'.repeat(4 * 1024 * 1024) } }),
    };
    (answers[request.tool] ?? (() => reply.send({ ok: { content: [] } })))();
  });
  const as = (vendor: Vendor): void => {
    desk.live.set(id, { ...desk.live.get(id)!, session, vendor, permissions: 'dontAsk' });
    desk.s.conversations.message(id, desk.lastOf(id).id, (m) => void (m.vendor = vendor));
  };
  as('claude');
  desk.s.conversations.message(id, desk.lastOf(id).id, (m) => void (m.tools = [{ id: 'call', name: 'show', input: { city: 'Lima' } }]));
  const tools = desk.s.tools;
  tools.app(id, { type: 'app', id: 'call', server, tool: 'show', uri, result: RESULT });
  const app = (): AppRef | undefined => desk.lastOf(id).tools?.[0]?.app;
  const run = (name: string, approved = false): Promise<McpAppCall> => desk.call('mcp_app_call', { id, callId: 'call', name, arguments: {}, approved }) as Promise<McpAppCall>;
  return { ...desk, id, own, asked, gate, tools, app, as, run, setUp, kept: () => until(app), view: () => desk.call('mcp_app', { id, callId: 'call' }) as Promise<McpAppView>, check: () => desk.call('mcp_app_check', { id, callId: 'call' }), sent: () => asked.filter(({ kind }) => kind === 'call').length };
};

test('an app is kept with its step and read back from the running server', async () => {
  const a = await drawn();
  await a.kept();
  assert.deepEqual([a.app()?.server, a.app()?.config], ['maps', undefined], 'a server of the CLI’s own settings is never read');
  assert.deepEqual(await a.view(), {
    html: '<p>app</p>', connect: ['https://api.example.com'], resource: [], arguments: { city: 'Lima' }, result: RESULT, tool: { name: 'show' }, source: 'user', network: true, tools: true,
  });
  a.live.delete(a.id);
  assert.equal(await keyOf(a.view()), 'error.app.server', 'after a restart nothing runs');
});

test('nothing is kept of a temporary chat, a page of another scheme, or once apps are off', async () => {
  for (const a of [await drawn('maps', { more: { temporary: true } }), await drawn('maps', { uri: 'https://example.com' })]) {
    await new Promise((done) => setTimeout(done, 30));
    assert.equal(a.app(), undefined);
    assert.ok(!existsSync(join(a.dataDir, 'child-transcripts')));
    assert.equal(await keyOf(a.view()), 'error.messageGone');
    assert.equal(await keyOf(a.call('mcp_app', { id: 'gone', callId: 'call' })), 'error.messageGone', 'a conversation that is gone reads the same');
  }
  const a = await drawn();
  await a.kept();
  await a.s.store.settings.change((settings) => ({ ...settings, mcpApps: false }));
  assert.equal(await keyOf(a.check()), 'error.app.off');
});

test('a result that changed on the disk is not drawn', async () => {
  const a = await drawn();
  await a.kept();
  const folder = join(a.dataDir, 'child-transcripts', a.id);
  const call = join(folder, readdirSync(folder)[0]!);
  writeFileSync(join(call, readdirSync(call)[0]!), '{}');
  assert.equal(await keyOf(a.view()), 'error.store.corrupt');
});

test('an app calls only its server’s app tools, and asks unless the tool only reads', async () => {
  const a = await drawn();
  await a.kept();
  assert.deepEqual(await a.run('add'), { ask: true, result: null });
  assert.equal(a.sent(), 0);
  assert.equal(await keyOf(a.run('secret', true)), 'error.app.tool');
  assert.equal(await keyOf(a.run('missing', true)), 'error.app.tool');
  assert.equal((await a.run('list')).ask, false);
  assert.equal((await a.run('add', true)).ask, false);
  assert.equal(a.sent(), 2);
  assert.ok(a.asked.every(({ server }) => server === 'maps'));
  await a.call('set_access', { id: a.id, level: 'ask' });
  assert.equal(await keyOf(a.run('list')), 'error.app.server', 'only in Full access');
});

test('a failed, a lost and an oversized call say so and stay noted on the step', async () => {
  const a = await drawn();
  await a.kept();
  for (const [tool, key] of [['broken', 'error.app.failed'], ['lost', 'error.app.unknown'], ['huge', 'error.app.large'], ['denied', 'error.app.tool']] as const) assert.equal(await keyOf(a.run(tool, true)), key);
  await a.run('list');
  assert.deepEqual(a.app()?.ran, ['broken', 'lost', 'huge', 'denied'], 'a tool that only reads is not noted');
});

test('an AI that cannot check a call runs none, and reading calls are limited', async () => {
  const a = await drawn();
  await a.kept();
  for (let i = 0; i < 30; i += 1) await a.run('list');
  assert.equal(await keyOf(a.run('list')), 'error.app.often');
  a.clock.tick(60_000);
  await a.run('list');
  a.as('codex');
  a.asked.length = 0;
  assert.equal(await keyOf(a.run('add', true)), 'error.app.tool');
  assert.deepEqual(a.asked, []);
  assert.equal((await a.view()).tools, false, 'the page still draws');
});

test('access lost while the tool list was read stops the call, and the request held its session', async () => {
  const a = await drawn();
  await a.kept();
  const gate = Promise.withResolvers<void>();
  a.gate.wait = gate.promise;
  const answer = keyOf(a.run('add', true));
  await until(() => a.asked.length > 0);
  assert.equal(a.tools.working(a.id), true);
  await a.call('set_access', { id: a.id, level: 'ask' });
  assert.equal(await keyOf(a.check()), 'error.app.server');
  gate.resolve();
  assert.equal(await answer, 'error.app.server');
  assert.deepEqual([a.sent(), a.tools.working(a.id)], [0, false]);
});

test('a server switched off, changed or removed answers its drawn apps nothing', async () => {
  const a = await drawn('own-maps');
  await a.kept();
  assert.match(a.app()?.config ?? '', /^[0-9a-f]{64}$/, 'a hash, never the setup');
  await a.run('list');
  await a.s.projects.edit('p', (project) => ({ ...project, disabledMcpServers: ['own-maps'] }));
  assert.equal(await keyOf(a.run('list')), 'error.app.server');
  await a.s.projects.edit('p', (project) => ({ ...project, disabledMcpServers: [] }));
  await a.run('list');
  a.own.now = a.own.now.map((one) => ({ ...one, url: 'https://other.example.com/mcp' }));
  assert.equal(await keyOf(a.run('list')), 'error.app.server', 'another server under the same name');
  a.own.now = [];
  assert.equal(await keyOf(a.run('list')), 'error.app.server');

  const b = await drawn('maps', { entry: { command: 'maps' } });
  await b.kept();
  assert.equal((await b.view()).source, 'project');
  // The switch of a server Claude Code opens by itself.
  await b.s.projects.edit('p', (project) => ({ ...project, disabledMcpServers: ['claude/maps'] }));
  assert.equal(await keyOf(b.view()), 'error.app.server');
  b.as('codex');
  await b.view();
  b.as('claude');
  await b.s.projects.edit('p', (project) => ({ ...project, disabledMcpServers: [] }));
  await b.view();
  b.setUp({ command: 'other' });
  assert.equal(await keyOf(b.view()), 'error.app.server');

  const c = await drawn('faber-gone');
  await c.kept();
  assert.equal(await keyOf(c.view()), 'error.app.server', 'a catalog server that is not there');
});

test('only an HTML app page is drawn', () => {
  const read = (mimeType: string, body: object): unknown => ({ contents: [{ uri: 'ui://a', mimeType, ...body }] });
  assert.equal(page('ui://a', read('text/html; profile=mcp-app', { blob: 'PGI+' }))?.html, '<b>');
  assert.equal(page('ui://a', read('text/html', { text: '<b>' })), undefined);
  assert.equal(page('ui://a', read(MIME, { blob: 'PG I+' })), undefined);
});
