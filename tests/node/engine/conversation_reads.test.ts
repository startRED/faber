// What the command line and an agent read of a conversation, open and closed, over the real store.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import type { EngineNews } from '../../../src/contract/news.ts';
import type { ModuleFactory } from '../../../src/contract/ports.ts';
import { inputHash } from '../../../src/core/model.ts';
import { parseJson } from '../../../src/shared/codec/codec.ts';
import { buildModules } from '../../../src/engine/build.ts';
import { conversations } from '../../../src/engine/conversations.ts';
import { eventBus } from '../../../src/lib/bus.ts';
import { testClock } from '../../../src/lib/clock.ts';
import { newId } from '../../../src/lib/ids.ts';
import * as native from '../../../src/native/index.ts';
import type { RunningItem } from '../../../src/shared/model.ts';
import { sanitizeLedger } from '../../../src/store/ledger.ts';
import { openStore } from '../../../src/store/store.ts';
import { temporaryFolder } from '../temp.ts';
import { quietChanges, quietSessions } from './support/quiet.ts';

const root = temporaryFolder('conversation-reads');
let worlds = 0;
const fixed = (port: object) => (() => ({ port })) as unknown as ModuleFactory<never>;
const base = (id: string) => ({ id, title: id, area: 'chat', createdAt: 1, updatedAt: 1, messages: [] as object[] });
const opened = async (t: TestContext, records: readonly object[]) => {
  const dataDir = join(root, `w${++worlds}`);
  const items: Partial<RunningItem>[] = [];
  const save = (record: object): void => writeFileSync(join(dataDir, 'conversations', `${(record as { id: string }).id}.json`), JSON.stringify(record));
  mkdirSync(join(dataDir, 'conversations'), { recursive: true });
  records.forEach(save);
  const store = await openStore(dataDir, { parts: { sanitizeLedger } });
  const engine = buildModules(
    {
      dataDir, chatDir: `${dataDir}-chat`, installedDataDir: null, test: true, version: '1', clock: testClock(1_000_000), newId, native, store,
      news: eventBus<EngineNews>((name, error) => { throw new Error(`the news ${name}`, { cause: error }); }),
      tell: () => {},
      log: () => {},
    },
    { conversations, turns: fixed({ shrink: () => {}, busy: () => false, current: () => undefined, running: () => ({ items, revision: 0 }) }), sessions: fixed({ ...quietSessions, retire: () => {}, live: () => undefined }), changes: fixed({ ...quietChanges, mayRemove: async () => {}, blocked: () => false }) },
  );
  t.after(async () => {
    await engine.stop();
    await store.close();
  });
  // As it goes over the wire: what is missing is not there.
  const call = async (command: string, args: object): Promise<any> => {
    const handler = (engine.handlers as unknown as Record<string, (args: object) => unknown>)[command];
    assert.ok(handler, `${command} is answered by nobody`);
    return JSON.parse(JSON.stringify((await handler(args)) ?? null));
  };
  return { call, items, save, store, open: (id: string) => engine.services.conversations.open(id), memory: (id: string) => engine.services.conversations.get(id), change: engine.services.conversations.message };
};

const work = {
  ...base('saved'), title: 'Work', area: 'project', archivedAt: 5,
  messages: [
    { id: 'one', role: 'user', text: 'First request', at: 1 },
    {
      id: 'two', role: 'assistant', text: 'First reply', at: 2, status: 'done', wrapUp: { recap: 'First conclusion', done: true },
      tools: [
        { id: 'exit', name: 'PowerShell', input: { private: 'argument' }, ok: false, exitCode: 7, output: 'raw command output' },
        { id: 'refusal', name: 'Shell', input: null, ok: false, declined: true },
        { id: 'lost', name: 'webSearch', input: null, interrupted: true },
        { id: 'legacy', name: 'Read', input: null, ok: true },
      ],
    },
    { id: 'three', role: 'user', text: 'Second request', at: 3 },
    { id: 'four', role: 'assistant', text: 'Interrupted', at: 4, status: 'streaming' },
  ],
};

test('numbered messages come with the state of the whole, the same of a closed conversation and of an open one', async (t) => {
  const world = await opened(t, [work]);
  const page = await world.call('conversation', { id: 'saved', from: 2 });
  assert.deepEqual([page.count, page.first, page.state, page.interruptedTurn, page.conclusion.recap], [4, 2, 'interrupted', 'four', 'First conclusion']);
  assert.deepEqual(page.messages.map((m: { id: string }) => m.id), ['two']);
  assert.deepEqual(page.messages[0].tools, [
    { name: 'PowerShell', ok: false, exitCode: 7, declined: false, interrupted: false },
    { name: 'Shell', ok: false, declined: true, interrupted: false },
    { name: 'webSearch', declined: false, interrupted: true },
    { name: 'Read', ok: true, declined: false, interrupted: false },
  ]);
  const beyond = await world.call('conversation', { id: 'saved', from: 7 });
  assert.deepEqual([beyond.count, beyond.first, beyond.messages], [4, undefined, []]);
  const tail = await world.call('conversation', { id: 'saved', last: 1 });
  assert.deepEqual([tail.first, tail.count, tail.messages[0].id, tail.messages[0].status], [undefined, 4, 'four', 'stopped']);
  assert.equal((await world.call('conversation', { id: 'saved' })).messages.length, 4);
  for (const bad of [{ from: 0 }, { limit: 2 }, { from: 1, last: 1 }, { from: 1, limit: 11 }]) await assert.rejects(world.call('conversation', { id: 'saved', ...bad }), { key: 'error.host.badArgs' });
  await assert.rejects(world.call('conversation', { id: 'nobody' }), { key: 'error.conversationGone' });
  assert.equal(world.memory('saved'), undefined, 'a read leaves it closed');

  await world.open('saved');
  assert.deepEqual(await world.call('conversation', { id: 'saved', from: 2 }), page);
});

test('a read of a closed conversation answers what its file says now', async (t) => {
  const record = { ...base('saved'), messages: [{ id: 'one', role: 'user', text: 'First', at: 1 }, { id: 'two', role: 'assistant', text: 'Answer', at: 2, status: 'done', wrapUp: { recap: 'Done', done: true } }] };
  const world = await opened(t, [record]);
  const summary = await world.call('conversation', { id: 'saved', last: 0 });
  assert.deepEqual([summary.count, summary.messages, summary.conclusion.recap, summary.state], [2, [], 'Done', 'concluded']);
  world.save({ ...record, messages: [...record.messages, { id: 'three', role: 'assistant', text: 'Added on disk', at: 3 }] });
  const newest = await world.call('conversation', { id: 'saved', last: 1 });
  assert.deepEqual([newest.count, newest.messages[0].text], [3, 'Added on disk']);
});

test('headers number the messages without their words, whatever the role asked for', async (t) => {
  const large = 'Message body. '.repeat(20_000);
  const world = await opened(t, [{
    ...base('indexed'),
    messages: [
      { id: 'q1', role: 'user', text: large, at: 1 },
      { id: 'a1', role: 'assistant', text: 'First answer', at: 2, status: 'done' },
      { id: 'q2', role: 'user', text: 'Second question', at: 3 },
      { id: 'q3', role: 'user', text: 'Follow-up', at: 4 },
      { id: 'a2', role: 'assistant', text: 'Partial answer', at: 5, status: 'streaming' },
    ],
  }]);
  for (const open of [false, true]) {
    if (open) await world.open('indexed');
    assert.deepEqual(await world.call('conversation_headers', { id: 'indexed', role: 'assistant', from: 2, limit: 1 }), {
      id: 'indexed', total: 5, matching: 2, headers: [{ number: 5, id: 'a2', role: 'assistant', at: 5, status: 'stopped' }],
    });
  }
  const all = await world.call('conversation_headers', { id: 'indexed' });
  assert.deepEqual([all.headers.length, all.headers[0]], [5, { number: 1, id: 'q1', role: 'user', at: 1 }]);
  assert.ok(JSON.stringify(all).length < 600);
  assert.deepEqual(await world.call('conversation_headers', { id: 'indexed', role: 'user', from: 4 }), { id: 'indexed', total: 5, matching: 3, headers: [] });
  for (const bad of [{ from: 0 }, { limit: 0 }, { limit: 101 }]) await assert.rejects(world.call('conversation_headers', { id: 'indexed', ...bad }), { key: 'error.host.badArgs' });
});

test('the list and a read give a conversation the same state, and one that only waits is waiting', async (t) => {
  const reply = (status: string, done = false) => [{ id: 'reply', role: 'assistant', text: 'Reply', status, at: 1, ...(done ? { wrapUp: { done: true, recap: 'Done' } } : {}) }];
  const waitingOn = { ids: ['new'], note: 'the other one', since: 5, until: 300_005 };
  const world = await opened(t, [
    { ...base('failed'), messages: reply('error'), waitingOn }, { ...base('stopped'), messages: reply('stopped') }, { ...base('interrupted'), messages: reply('streaming') },
    { ...base('ended'), messages: reply('done') }, { ...base('concluded'), messages: reply('done', true) }, base('new'),
    { ...base('waits'), messages: reply('done'), waitingOn }, { ...base('checks'), messages: reply('done'), waitingOn },
  ]);
  for (const state of ['failed', 'stopped', 'interrupted', 'ended', 'concluded', 'new']) {
    const rows = await world.call('conversations', { state: [state] });
    assert.deepEqual([rows.map((r: { id: string }) => r.id), (await world.call('conversation', { id: state, last: 0 })).state], [[state], state]);
  }
  for (const running of [false, true]) {
    for (const [id, now] of [['waits', 'waiting'], ['checks', running ? 'working' : 'waiting']] as const) {
      if (running) {
        await world.open(id);
        if (id === 'checks') world.change(id, 'reply', (m) => void (m.checks = { state: 'running' } as never));
        world.items.push({ conversationId: id, state: 'working', waitingOn });
      }
      const read = await world.call('conversation', { id, last: 0 });
      const row = (await world.call('conversations', {})).find((r: { id: string }) => r.id === id);
      assert.deepEqual([read.state, read.waitingOn, row.state, row.waitingOn], [now, waitingOn, now, waitingOn], id);
    }
  }
});

test('steps are for the agent of a project alone, within its project, and without what a command was given', async (t) => {
  const messages = [{ id: 'answer', role: 'assistant', text: 'A reply body', at: 2, status: 'error', tools: [{ id: 'build', name: 'Bash', ok: false, input: { command: 'a private command' }, exitCode: 32, output: 'Permission denied\nPASSWORD=sample-hidden-value' }] }];
  const world = await opened(t, [
    { ...base('lead'), area: 'project', projectId: 'p' }, { ...base('child'), area: 'project', projectId: 'p', startedBy: 'lead', messages },
    { ...base('other'), area: 'project', projectId: 'q', messages },
  ]);
  await world.open('lead');
  const page = await world.call('conversation_steps', { by: 'lead', id: 'child', from: 1 });
  assert.deepEqual([page.messageId, page.count, page.tools[0].exitCode, 'diagnostic' in page.tools[0]], ['answer', 1, 32, false]);
  const one = JSON.stringify(await world.call('conversation_steps', { by: 'lead', id: 'child', from: 1, tool: 'build' }));
  assert.ok(one.includes('Permission denied') && !/sample-hidden-value|private command|reply body/.test(one));
  await assert.rejects(world.call('conversation_steps', { by: 'lead', id: 'other', from: 1 }), { key: 'error.session.refused' });
  await assert.rejects(world.call('conversation_steps', { by: 'lead', id: 'child', from: 1, limit: 1, tool: 'build' }), { key: 'error.session.refused' });
  for (const command of ['conversation_steps', 'conversation_command_results']) for (const by of [undefined, null, ' ']) await assert.rejects(world.call(command, { by, id: 'child', from: 1 }), { key: 'error.session.agentOnly' });
});

test('old steps sharing an id open their own details', async (t) => {
  const world = await opened(t, [base('chat')]);
  const large = { content: 'x'.repeat(5000) };
  const text = JSON.stringify(large);
  const pages = await world.store.archive.transcripts.appendDetail('chat', 'call', text);
  const detail = { pages, bytes: text.length, hash: inputHash(large) };
  const tools = [{ id: 'call', name: 'Write', input: { content: 'short' } }, { id: 'call', name: 'Write', input: {}, detail }];
  world.save({ ...base('chat'), messages: [{ id: 'r', role: 'assistant', text: '', at: 1, tools }] });
  const reply = (await world.open('chat')).messages[0]!;
  assert.deepEqual(await world.call('tool_detail', { id: 'chat', callId: reply.tools![0]!.id }), tools[0]!.input);
  assert.deepEqual(await world.call('tool_detail', { id: 'chat', callId: reply.tools![1]!.id }), large);
});

test('tool detail verifies 2.0 decimal spelling', async (t) => {
  const text = `{"content":"${'x'.repeat(5000)}","n":1.0}`;
  const world = await opened(t, [base('chat')]);
  const pages = await world.store.archive.transcripts.appendDetail('chat', 'call', text);
  const detail = { pages, bytes: text.length, hash: inputHash(parseJson(text)) };
  const tools = [{ id: 'call', name: 'Write', input: {}, detail }];
  world.save({ ...base('chat'), messages: [{ id: 'r', role: 'assistant', text: '', at: 1, tools }] });
  assert.deepEqual(await world.call('tool_detail', { id: 'chat', callId: 'call' }), JSON.parse(text));
});

test('a call’s whole input is read back, and never one that is not what the call was given', async (t) => {
  const large = { widget_code: 'x'.repeat(5_000) };
  const world = await opened(t, [base('chat')]);
  const text = JSON.stringify(large);
  const { transcripts } = (world.store as unknown as { archive: { transcripts: { readDetail: unknown } } }).archive;
  Object.assign(transcripts, { readDetail: async (_id: string, call: string) => (call === 'cut' ? text.slice(0, 40) : text) });
  const detail = { pages: 1, bytes: text.length, hash: inputHash(large) };
  const tools = [{ id: 'small', name: 'Read', input: { path: 'a' } }, { id: 'large', name: 'show', input: {}, detail }, { id: 'cut', name: 'show', input: {}, detail }, { id: 'changed', name: 'show', input: {}, detail: { ...detail, hash: 'other' } }];
  world.save({ ...base('chat'), messages: [{ id: 'r', role: 'assistant', text: '', at: 1, status: 'done', tools }] });
  assert.deepEqual(await world.call('tool_detail', { id: 'chat', callId: 'small' }), { path: 'a' });
  assert.deepEqual(await world.call('tool_detail', { id: 'chat', callId: 'large' }), large);
  for (const callId of ['cut', 'changed']) await assert.rejects(world.call('tool_detail', { id: 'chat', callId }), { key: 'error.store.corrupt' });
  await assert.rejects(world.call('tool_detail', { id: 'chat', callId: 'none' }), { key: 'error.messageGone' });
});

test('the card shown is the one of the session that is there now', async (t) => {
  const project = (id: string, native: string, area = 'project') => ({ ...base(id), area, sessions: { claude: native }, sessionStartCards: { claude: ['s1', 'The card'] }, messages: [{ id: 'r', role: 'assistant', vendor: 'claude', text: 'x', at: 1, status: 'done' }] });
  const { call } = await opened(t, [project('same', 's1'), project('later', 's2'), project('chat', 's1', 'chat')]);
  assert.deepEqual([await call('start_card', { id: 'same' }), await call('start_card', { id: 'later' }), await call('start_card', { id: 'chat' }), await call('start_card', { id: 'none' })], ['The card', null, null, null]);
});

test('opening one that cannot be read shows nothing, as one that is gone', async (t) => {
  const world = await opened(t, []);
  writeFileSync(join(root, `w${worlds}`, 'conversations/broken.json'), '{"id":"broken","title":"Dam');
  assert.equal(await world.call('open', { id: 'broken' }), null);
  assert.equal(await world.call('open', { id: 'gone' }), null);
  await assert.rejects(world.call('conversation', { id: 'broken' }), { key: 'error.conversationGone' });
});
