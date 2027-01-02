import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Permissions, ServerLaunch } from '../../../src/contract/driver.ts';
import type { TurnRef } from '../../../src/contract/state.ts';
import type { Services } from '../../../src/contract/ports.ts';
import { NO_CATALOG } from '../../../src/engine/mcp_servers.ts';
import { buildTools } from '../../../src/engine/tools.ts';
import type { SkillMode } from '../../../src/shared/host.ts';
import type { Conversation, Vendor } from '../../../src/shared/model.ts';
import { serverCall } from '../../../src/shared/server_use.ts';
import { toolsUsed } from '../../../src/shared/tools_used.ts';
import { temporaryFolder } from '../temp.ts';
import { openDesk, until } from './support/desk.ts';
import { type FakeProcess, fakeProcess } from './support/fake_process.ts';

type Said = { id?: number; method?: string; params?: { name?: string; arguments?: { text?: string } } };
const answers = (message: unknown): unknown[] => {
  const { id, method, params } = message as Said;
  const result = method === 'initialize' ? { serverInfo: { name: 'x', description: 'Keeps the notes of a small team.' } }
    : method === 'tools/list' ? { tools: [{ name: 'echo', description: 'Says it again', inputSchema: { type: 'object' } }] }
      : method === 'tools/call' && params?.name === 'echo' ? { content: [{ type: 'text', text: params.arguments?.text ?? '' }], isError: params.arguments?.text === 'bad' } : undefined;
  return result ? [{ jsonrpc: '2.0', id, result }] : [];
};
/** A project at work with the servers `notes` (a program) and `drawing` (a web address) of the person's, and `maps` of the catalog. */
async function bench({ area = 'project', vendor = 'claude', permissions = 'dontAsk', more = {} }: { area?: 'project' | 'chat'; vendor?: Vendor; permissions?: Permissions; more?: Partial<Conversation> } = {}) {
  const started: FakeProcess[] = [];
  const ran: string[] = [];
  const held = { released: 0, silent: false };
  const modes = new Map<string, SkillMode>();
  const world = {
    launcher: {
      cli: () => ({ command: 'none', prefix: [] }), refresh: async () => {},
      open: async ({ cli, cwd }: { cli: { command: string }; cwd: string }) => {
        ran.push(`${cli.command} in ${cwd}`);
        const process = fakeProcess((message) => (held.silent ? [] : answers(message)));
        started.push(process);
        return { process };
      },
    },
  } as unknown as Partial<Services>;
  const maps: ServerLaunch = { name: 'faber-maps', command: 'maps', args: [], env: {} };
  const catalog = {
    ...NO_CATALOG,
    openable: async () => (modes.get('maps') === 'off' ? [] : [{ id: 'maps', name: 'faber-maps', label: 'maps', key: '1', stacks: ['source2'], use: 'build a map', always: modes.get('maps') === 'always' }]),
    launch: async () => ({ launch: maps, release: () => void held.released++ }),
    installed: async () => new Set(['faber-maps']),
    ownMode: async () => (name: string) => modes.get(name) ?? 'auto' as const,
  };
  const desk = await openDesk({
    folder: temporaryFolder('opened'), vendor, world,
    replaced: { tools: (s) => buildTools(s, { catalog: () => catalog, fetch: async () => Promise.reject(new Error('closed')) }) },
  });
  desk.mode.now = permissions;
  Object.assign(desk.s.store, { keptSkills: async () => ({}) });
  await desk.s.store.ownServers.change(() => [
    { name: 'notes', revision: 'r1', command: process.execPath, use: 'keep notes' },
    { name: 'drawing', revision: 'r2', url: 'http://127.0.0.1:9/mcp', use: 'draw a screen' },
  ]);
  const { id, turn } = await desk.working(area, more);
  const ask = (input: unknown, by: TurnRef = turn): Promise<[boolean, string]> => new Promise((done) => void desk.s.answer(by, { type: 'toolboxCall', id: crypto.randomUUID(), tool: 'McpServer', input }, (ok, text) => done([ok, text])));
  const offered = async (ai: Vendor = vendor) => desk.s.tools.delivery({ conversation: id, vendor: ai, permissions, folder: desk.s.sessions.live(id)!.folder, request: 'Paste: use maps and notes now', helper: 'offers' });
  return { ...desk, id, turn, ask, offered, started, ran, modes, held };
}

test('the index starts nothing; the AI opens a server in the middle of its request and goes on with it', async () => {
  const b = await bench();
  for (const ai of ['claude', 'codex', 'gemini', 'local'] as const) {
    const { skillInstructions, own, servers } = await b.offered(ai);
    assert.match(skillInstructions ?? '', /\n- drawing; use: draw a screen\n- notes; use: keep notes\n/, ai);
    assert.equal(skillInstructions?.includes('maps'), ai !== 'local', 'a model on this PC gets none of the catalog');
    assert.deepEqual([own.servers, servers], [[], []], `${ai}: a name in the request starts none`);
  }
  assert.equal(b.started.length, 0);
  const [ok, text] = await b.ask({ open: 'notes', why: 'guardar a nota' });
  assert.ok(ok, text);
  assert.match(text, /Opened notes[^]*### echo/);
  assert.ok(b.ran[0]!.endsWith(b.s.sessions.live(b.id)!.folder));
  assert.deepEqual(await b.ask({ server: 'own-notes', tool: 'echo', arguments: { text: 'hi' } }), [true, 'hi']);
  assert.match((await b.ask({ server: 'notes', describe: ['echo'] }))[1], /### echo/);
  assert.deepEqual([b.started.length, b.s.sessions.live(b.id)?.sid], [1, b.turn.sid], 'one process, and the same session');
  assert.match((await b.ask({ server: 'notes', tool: 'nope' }))[1], /Its tools: echo\./);
  const bad = await b.ask({ server: 'notes', tool: 'echo', arguments: { text: 'bad' } });
  assert.ok(!bad[0] && bad[1].includes('### echo'), 'a refusal comes with what the tool takes');
});

test('only a project with Full access opens one, and never for a turn that ended', async () => {
  for (const over of [{ area: 'chat' }, { permissions: 'ask' }, { permissions: 'plan' }, { permissions: 'acceptEdits' }] as const) {
    const b = await bench(over);
    const [ok, text] = await b.ask({ open: 'notes' });
    assert.deepEqual([ok, /only in a project with Full access/.test(text), b.started.length], [false, true, 0], JSON.stringify(over));
    assert.ok(!(await b.offered()).skillInstructions?.includes('notes'));
  }
  const b = await bench();
  assert.equal((await b.ask({ open: 'notes' }, { ...b.turn, sid: b.turn.sid + 1 }))[0], false);
  assert.equal(b.started.length, 0);
});

test('Off is not listed and does not open; Always is given from the start and is not opened twice', async () => {
  const b = await bench();
  b.modes.set('notes', 'off').set('maps', 'off').set('drawing', 'always');
  const claude = await b.offered();
  assert.ok(!/notes|maps/.test(claude.skillInstructions ?? ''));
  assert.deepEqual(claude.own.servers.map(({ name }) => name), ['own-drawing']);
  for (const name of ['notes', 'maps']) assert.match((await b.ask({ open: name }))[1], /is in Faber, switched off by the person/);
  assert.match((await b.ask({ open: 'other' }))[1], /^There is no tool server "other" in Faber\./);
  Object.assign(b.s.sessions.live(b.id)!, { given: [{ kind: 'server', name: 'own-drawing' }] });
  assert.match((await b.ask({ open: 'drawing' }))[1], /already among your own tools/);
  assert.equal(b.started.length, 0);
  assert.match((await b.offered('gemini')).skillInstructions ?? '', /Open them before anything else: drawing\./, 'its program takes no web address');
});

test('one that cannot be opened is told in plain words, never with its address or a key', async () => {
  const b = await bench();
  const [ok, text] = await b.ask({ open: 'drawing' });
  assert.deepEqual([ok, text.includes('127.0.0.1')], [false, false]);
  assert.match(text, /app it belongs to may be closed\. Tell the person[^]*Do not write as if it had been used/);
  for (const input of [null, {}, { server: 'notes' }, { open: '' }]) assert.match((await b.ask(input))[1], /^Use \{"open"/);
});

test('an open server ends with its session, its switch or its conversation, and the next call opens it again', async () => {
  const b = await bench();
  await b.ask({ open: 'notes' });
  await b.ask({ open: 'maps' });
  b.s.news.say('serverGone', { name: 'own-notes' });
  await until(() => b.started[0]!.killed());
  assert.equal(b.started[1]!.killed(), false);
  assert.deepEqual(await b.ask({ server: 'notes', tool: 'echo', arguments: { text: 'again' } }), [true, 'again']);
  b.s.news.say('sessionEnded', { conversation: b.id, sid: b.turn.sid, vendor: 'claude' });
  await until(() => b.started.every((one) => one.killed()));
  assert.deepEqual([b.started.length, b.held.released], [3, 1], 'the checked copy of the catalog is let go');
  b.held.silent = true;
  const [one, other] = [b.ask({ open: 'maps' }), b.ask({ open: 'maps' })];
  await until(() => b.started.length === 4);
  b.s.news.say('serverGone', { name: 'faber-maps' });
  assert.equal((await one)[1], (await other)[1], 'both hear the same reason');
  assert.equal(b.held.released, 2, 'a copy is let go also when it never opened');
  b.held.silent = false;
  const two = await Promise.all([b.ask({ open: 'notes' }), b.ask({ open: 'notes' })]);
  assert.deepEqual([two.map(([ok]) => ok), b.started.length], [[true, true], 5], 'two calls share one process');
  await b.engine.stop();
  assert.ok(b.started.at(-1)!.killed());
});

test('a call under way ends when the person stops the turn', async () => {
  const b = await bench();
  await b.ask({ open: 'notes' });
  const silent = b.ask({ server: 'notes', tool: 'echo', arguments: { text: 'x' } });
  await silent;
  Object.assign(b.started[0]!.stdin, { write: async () => {} });
  const waits = b.ask({ server: 'notes', tool: 'echo', arguments: {} });
  await new Promise((done) => setTimeout(done, 20));
  b.s.news.say('turnEnded', { ...b.turn, ok: false, stopped: true, end: null });
  assert.match((await waits)[1], /it was stopped/);
});

test('a resumed conversation lists its servers and a call opens one again, and a helper starts with the ones open now', async () => {
  const opened = { id: 't', name: 'McpServer', input: { open: 'notes', why: 'guardar a nota' }, ok: true };
  const b = await bench({ more: { messages: [{ id: 'u', role: 'user', text: 'x', at: 0 }, { id: 'a', role: 'assistant', text: '', at: 0, tools: [opened] }] } as Partial<Conversation> });
  const helper = async (): Promise<string[]> => (await b.s.tools.delivery({ conversation: b.id, vendor: 'claude', permissions: 'dontAsk', folder: b.s.sessions.live(b.id)!.folder, request: 'go', helper: 'is', job: 'build' })).own.servers.map(({ name }) => name);
  assert.deepEqual(await helper(), [], 'what closed since is not started for it');
  assert.match((await b.offered()).skillInstructions ?? '', /- notes; use: keep notes/);
  assert.deepEqual(await b.ask({ server: 'notes', tool: 'echo', arguments: { text: 'y' } }), [true, 'y']);
  assert.deepEqual([await helper(), (await b.offered()).own.servers], [['own-notes'], []]);
  assert.deepEqual([serverCall(opened)?.why, toolsUsed([{ id: 'a', role: 'assistant', text: '', at: 0, tools: [opened] }] as never)], ['guardar a nota', [['mcp__notes__', '', 1, 0, ['guardar a nota']]]]);
});

test('what ends while a server opens leaves nothing running', async () => {
  const ends: Record<string, (b: Awaited<ReturnType<typeof bench>>) => unknown> = {
    session: (b) => b.s.news.say('sessionEnded', { conversation: b.id, sid: b.turn.sid, vendor: 'claude' }),
    switch: (b) => (b.modes.set('notes', 'off'), b.s.news.say('serverGone', { name: 'own-notes' })),
    stop: (b) => b.s.news.say('turnEnded', { ...b.turn, ok: false, stopped: true, end: null }),
    engine: (b) => b.engine.stop(),
  };
  for (const [name, end] of Object.entries(ends)) for (const when of ['before', 'while'] as const) {
    const b = await bench();
    b.held.silent = true;
    const opens = b.ask({ open: 'notes' });
    if (when === 'while') await until(() => b.started.length === 1);
    await end(b);
    // Before it began, what ended may have had nothing to close: then nothing may begin.
    if (when === 'before' && name !== 'switch') Object.assign(b.s.sessions, { live: () => undefined });
    assert.equal((await opens)[0], false, `${name}, ${when}`);
    await until(() => b.started.every((one) => one.killed()));
  }
});

test('a server saved without a line gets one from what it says of itself, and a line of the person\'s stays', async () => {
  const b = await bench();
  const save = (server: object, edit = false): unknown => b.engine.handlers.save_own_mcp_server!({ server: { revision: '', command: process.execPath, ...server } as never, edit }, { outside: false, checkRevoked: () => {} });
  const use = (name: string) => b.s.store.ownServers.now().find((one) => one.name === name)?.use;
  b.held.silent = true;
  await save({ name: 'slow' });
  await until(() => b.started.length === 1);
  b.s.news.say('serverGone', { name: 'own-slow' });
  await until(() => b.started[0]!.killed());
  b.held.silent = false;
  b.modes.set('quiet', 'off');
  await save({ name: 'quiet' });
  await save({ name: 'team' });
  await until(() => use('team') !== undefined);
  assert.equal(use('team'), 'Keeps the notes of a small team.');
  await until(() => b.started.every((one) => one.killed()));
  const revision = b.s.store.ownServers.now().find((one) => one.name === 'team')!.revision;
  await save({ name: 'team', use: 'mine' }, true);
  assert.deepEqual([use('team'), b.s.store.ownServers.now().find((one) => one.name === 'team')!.revision === revision, b.started.length, use('quiet')], ['mine', true, 2, undefined], 'one that is off is not started for its line');
});
