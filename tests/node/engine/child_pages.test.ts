// What a subagent said and did while it worked is on the disk, page by page, in the order it came.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { EngineEvent } from '../../../src/contract/driver.ts';
import { TOOL } from '../../../src/drivers/sibling.ts';
import type { ToolUse } from '../../../src/shared/model.ts';
import { transcriptStore, type TranscriptStore } from '../../../src/store/transcript.ts';
import { temporaryFolder } from '../temp.ts';
import { openDesk, settled, until } from './support/desk.ts';

const opened = async (t: TestContext, change: (store: TranscriptStore) => TranscriptStore = (store) => store) => {
  const folder = temporaryFolder('child-pages');
  const desk = await openDesk({ folder });
  t.after(() => desk.engine.stop());
  const transcripts = transcriptStore(join(folder, 'transcripts'));
  Object.assign(desk.s.store, { archive: { transcripts: change(transcripts) } });
  const { id, turn } = await desk.working('project');
  desk.says(id, { type: 'tool', id: 'agent', name: 'Agent', input: { prompt: 'Look' } });
  const call = (): ToolUse | undefined => desk.s.conversations.get(id)?.messages.find((m) => m.id === turn.reply)?.tools?.find((tool) => tool.id === 'agent');
  const read = async (pages: number) => (await Promise.all(Array.from({ length: pages }, (_, page) => transcripts.readPage(id, 'agent', page)))).flat();
  return { desk, id, turn, call, read, transcripts };
};

test('the words, steps and answers of a subagent are kept in the order they came', async (t) => {
  const { desk, id, turn, call, read, transcripts } = await opened(t);
  assert.deepEqual(call()?.transcript, { pages: 0, failed: false });
  desk.says(id, { type: 'childWords', parent: 'agent', text: 'Looking.' });
  desk.says(id, { type: 'tool', id: 'read', name: 'Read', input: { file_path: 'a.txt' }, parent: 'agent' });
  desk.says(id, { type: 'toolResult', id: 'read', ok: true, declined: false, text: 'its lines', parts: [] });
  desk.says(id, { type: 'childWords', parent: 'agent', text: 'Found it.' });
  // Words of the main agent are its reply's, not the subagent's.
  desk.says(id, { type: 'text', text: 'Mine.' });
  desk.says(id, { type: 'helperDone', id: 'agent', ok: true, text: 'The report.' });
  await until(() => call()?.transcript?.pages === 5);
  assert.deepEqual(await read(5), [
    { at: 0, kind: 'text', text: 'Looking.' },
    { at: 1, kind: 'tool', tool: 'read', text: '' },
    { at: 1, kind: 'result', tool: 'read', text: 'its lines' },
    { at: 1, kind: 'text', text: 'Found it.' },
    { at: 1, kind: 'result', tool: 'agent', text: 'The report.' },
  ]);
  assert.equal(call()?.transcript?.failed, false);

  // A record from before the first page: the call and its step come back from beside it.
  const before = desk.s.conversations.get(id)?.messages.map((m) => (m.id === turn.reply ? { ...m, tools: [] } : m)) ?? [];
  const found = (await transcripts.recover(id, structuredClone(before) as never)).find((m) => m.id === turn.reply);
  assert.deepEqual(found?.tools?.map((tool) => tool.id).sort(), ['agent', 'read']);
});

test('a long answer goes over several pages, and one that cannot be written says the history is not whole', async (t) => {
  const { desk, id, call, read } = await opened(t);
  const long = 'é'.repeat(10_000);
  desk.says(id, { type: 'childWords', parent: 'agent', text: long });
  await until(() => call()?.transcript?.pages === 3);
  assert.equal((await read(3)).map((entry) => entry?.text).join(''), long);

  const broken = await opened(t, (store) => ({ ...store, appendPage: () => Promise.reject(new Error('disk full')) }));
  broken.desk.says(broken.id, { type: 'childWords', parent: 'agent', text: 'Lost.' });
  await until(() => broken.call()?.transcript?.failed);
  assert.equal(broken.call()?.transcript?.pages, 0);
  assert.equal(broken.desk.s.turns.current(broken.id)?.reply, broken.turn.reply, 'the turn goes on');
});

test('what a subagent does is saved every two seconds, and what the main agent does as soon as ever', async (t) => {
  const { desk, id, call } = await opened(t);
  const files = desk.s.store.conversations as { write: (c: never) => Promise<void> };
  const { write } = files;
  let writes = 0;
  files.write = (c) => {
    writes += 1;
    return write(c);
  };
  const during = async (ms: number): Promise<number> => {
    writes = 0;
    desk.clock.tick(ms);
    await settled();
    return writes;
  };
  let pages = 0;
  const child = async (event: EngineEvent): Promise<void> => {
    desk.says(id, event);
    pages += 1;
    await until(() => call()?.transcript?.pages === pages);
  };
  // Written once per reply, beside its beginning.
  await until(() => desk.lastOf(id).sent);
  await during(5_000);
  await child({ type: 'childWords', parent: 'agent', text: 'Looking.' });
  await child({ type: 'tool', id: 'read', name: 'Read', input: { file_path: 'a.txt' }, parent: 'agent' });
  assert.equal(await during(1_000), 0);
  await child({ type: 'toolResult', id: 'read', ok: true, declined: false, text: 'its lines', parts: [] });
  assert.equal(await during(999), 0);
  assert.equal(await during(1), 1, 'two seconds after the first of it');
  await child({ type: 'childWords', parent: 'agent', text: 'Found it.' });
  desk.says(id, { type: 'text', text: 'Mine.' });
  assert.equal(await during(100), 1);
  assert.equal(await during(5_000), 0, 'the words of the subagent went with it');
});

test('a step of the main agent has no pages, and a conversation deleted during a write leaves none on the disk', async (t) => {
  let release = (): void => {};
  let written = 0;
  let cleaned = 0;
  const { desk, id, transcripts } = await opened(t, (store) => ({
    ...store,
    async appendPage(...args) {
      await new Promise<void>((done) => (release = done));
      await store.appendPage(...args);
      written += 1;
    },
    async removeConversation(conversation) {
      await store.removeConversation(conversation);
      cleaned += 1;
    },
  }));
  desk.says(id, { type: 'tool', id: 'own', name: 'Bash', input: { command: 'run' } });
  desk.says(id, { type: 'toolResult', id: 'own', ok: true, declined: false, text: 'out', parts: [] });
  await settled();
  release();
  assert.equal(written, 0);

  desk.says(id, { type: 'childWords', parent: 'agent', text: 'One.' });
  desk.says(id, { type: 'childWords', parent: 'agent', text: 'Two.' });
  const nothing = release;
  await until(() => release !== nothing);
  desk.done(id);
  await settled();
  await desk.s.conversations.remove(id);
  release();
  await until(() => cleaned === 1);
  assert.deepEqual([written, await transcripts.readPage(id, 'agent', 0)], [1, undefined]);
});

test('what the agent read of a command stays with the agent, not in the work log', async (t) => {
  const { desk, id } = await opened(t);
  const output = (call: string) => desk.lastOf(id).tools?.find((tool) => tool.id === call)?.output;
  for (const [call, action] of [['results', ' command_results '], ['read', 'read']] as const) {
    desk.says(id, { type: 'tool', id: call, name: TOOL, input: { action } });
    desk.says(id, { type: 'toolResult', id: call, ok: true, declined: false, text: 'its output', parts: [] });
  }
  assert.deepEqual([output('results'), output('read')], ['', 'its output']);
});

test('the result of a call its helper settles changes nothing of the step, is still told, and lets the queue in', async (t) => {
  const { desk, id } = await opened(t);
  const told: string[] = [];
  desk.s.news.on('toolEnded', ({ call }) => void told.push(call));
  Object.assign(desk.s.helpers, { released: (_id: string, call: string) => call === 'freed' });
  const steered = (): number => desk.commands.filter(({ command }) => command.kind === 'steer').length;
  const runs = (call: string): void => desk.says(id, { type: 'tool', id: call, name: 'Bash', input: { command: 'run' } });
  const lets = (call: string): void => desk.says(id, { type: 'toolResult', id: call, ok: false, declined: false, text: 'let go', parts: [] });
  // The call of the subagent is over, so only the freed one keeps the message waiting.
  desk.says(id, { type: 'toolDetached', id: 'agent' });
  runs('freed');
  await desk.s.turns.send({ conversationId: id, area: 'project', projectId: 'p', text: 'And this', images: [], files: [], choice: { vendor: 'claude' } });
  await settled();
  assert.equal(steered(), 0);
  lets('freed');
  await until(() => steered() === 1);
  runs('other');
  lets('other');
  const step = (call: string) => desk.lastOf(id).tools?.find((tool) => tool.id === call);
  assert.deepEqual([step('freed')?.ok, step('freed')?.output, step('other')?.ok, told], [undefined, undefined, false, ['freed', 'other']]);
});
