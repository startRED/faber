// The list of what runs now, as the screen hears it. Ported from `engine/tests/running.rs`.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import type { RunningItem } from '../../../src/shared/model.ts';
import type { AppEvent } from '../../../src/shared/screen.ts';
import { temporaryFolder } from '../temp.ts';
import { type Desk, openDesk, settled } from './support/desk.ts';

const root = temporaryFolder('running-list');
let desks = 0;
const desk = () => openDesk({ folder: join(root, String((desks += 1))), settings: { permissions: 'ask' } });
type Running = Extract<AppEvent, { type: 'running' }>;
const lists = (d: Desk): Running[] => d.told.filter((e): e is Running => e.type === 'running');
const rows = (d: Desk): readonly RunningItem[] => d.s.turns.running().items;
/** Past the beat of the screen. */
const beat = async (d: Desk): Promise<void> => {
  d.clock.tick(100);
  await settled();
};

test('a list is told only when it differs from the one before, and each counts one up', async () => {
  const d = await desk();
  const { id } = await d.working('chat');
  for (const text of ['One.', ' Two.', ' Three.']) {
    d.says(id, { type: 'text', text });
    await beat(d);
  }
  d.done(id);
  await beat(d);
  const told = lists(d);
  assert.deepEqual(told.map((l) => l.revision), told.map((_, i) => i + 1));
  assert.ok(told.length >= 2 && told.length <= 4, JSON.stringify(told.map((l) => l.items.length)));
  assert.ok(told.every((l, i) => i === 0 || JSON.stringify(l.items) !== JSON.stringify(told[i - 1]?.items)));
});

test('a reply of 1500 steps beside others tells the list only on a change', async () => {
  const d = await desk();
  await d.working('chat');
  const { id } = await d.working('chat');
  const before = lists(d).length;
  for (let n = 0; n < 1500; n += 1) {
    d.says(id, { type: 'tool', id: `t${n}`, name: 'Read', input: {} });
    d.says(id, { type: 'toolResult', id: `t${n}`, ok: true, text: 'x', parts: [], declined: false } as never);
    if (n % 100 === 99) await beat(d);
  }
  d.done(id);
  await beat(d);
  assert.equal(d.s.conversations.get(id)?.messages.at(-1)?.tools?.length, 1500);
  assert.ok(lists(d).length - before <= 6, `${lists(d).length - before} lists`);
});

test('a reply reads as settled when the agent stops writing, before the CLI closes its turn', async () => {
  const d = await desk();
  const { id } = await d.working('chat');
  d.says(id, { type: 'text', text: 'Done.' });
  await beat(d);
  assert.equal(rows(d)[0]?.settled, undefined);
  d.says(id, { type: 'settled' });
  await beat(d);
  assert.equal(d.lastOf(id).status, 'streaming');
  assert.equal(typeof d.lastOf(id).finishedAt, 'number');
  assert.equal(rows(d)[0]?.settled, true);
  assert.equal(lists(d).at(-1)?.items[0]?.settled, true);
  d.done(id);
  await beat(d);
  assert.equal(rows(d).length, 0);
});

test('blocks with a question come first, then the order of the sidebar with the Chat last, and a question leads its block', async () => {
  const d = await desk();
  await d.s.store.projects.change((all) => [...all, { id: 'q', name: 'Second', path: d.project, separateCopies: true }]);
  const start = async (area: 'chat' | 'project', projectId?: string) => {
    d.clock.tick(1000);
    const { id } = d.s.conversations.create({ area, ...(projectId ? { projectId } : {}), choice: { vendor: 'claude' } });
    await d.s.turns.sendByItself(id, 'Do it.', { why: 'wake.asked' });
    await settled();
    return id;
  };
  const alpha = await start('project', 'p');
  const bravo = await start('project', 'q');
  const charlie = await start('project', 'q');
  const delta = await start('chat');
  await d.asks(charlie, 'c', 'Bash', { command: 'rm -rf build' });
  await d.asks(delta, 'd', 'Bash', { command: 'rm -rf build' });
  await beat(d);
  assert.deepEqual(rows(d).map((r) => [r.conversationId, r.state]), [[charlie, 'needsYou'], [bravo, 'working'], [delta, 'needsYou'], [alpha, 'working']]);
});

test('renaming a running conversation tells the list again with the new title, and nothing else changes', async () => {
  const d = await desk();
  const { id } = await d.working('chat');
  await d.asks(id, 'w', 'Bash', { command: 'rm -rf build' });
  await beat(d);
  const before = lists(d).at(-1) as Running;
  await d.call('rename', { id, title: 'Quarterly report' });
  await beat(d);
  const after = lists(d).at(-1) as Running;
  assert.deepEqual([after.revision, after.items[0]?.title, after.items[0]?.state], [before.revision + 1, 'Quarterly report', 'needsYou']);
});

test('removing a running conversation drops its row', async () => {
  const d = await desk();
  const { id } = await d.working('chat');
  await d.asks(id, 'w', 'Bash', { command: 'rm -rf build' });
  await beat(d);
  await d.call('remove', { id });
  await beat(d);
  assert.deepEqual([rows(d), lists(d).at(-1)?.items], [[], []]);
});

test('a run that ends is marked with its last line until the person sees it, and stays seen', async () => {
  const d = await desk();
  const { id } = await d.working('chat');
  await beat(d);
  d.says(id, { type: 'text', text: 'The report is ready.' });
  d.done(id);
  await beat(d);
  const ended = () => d.s.conversations.listed().find((row) => row.id === id)?.ended;
  assert.deepEqual([ended()?.kind, ended()?.line], ['done', 'The report is ready.']);
  await d.call('seen', { id });
  await beat(d);
  assert.equal(ended(), undefined);
  assert.equal(d.s.conversations.get(id)?.ended, undefined);
});
