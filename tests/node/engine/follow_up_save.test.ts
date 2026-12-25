// A follow-up task exists as a file only when its conversation could record it, and a retry leaves one.
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { CallEvent } from '../../../src/contract/driver.ts';
import { newMessage } from '../../../src/core/model.ts';
import { plans } from '../../../src/engine/plans.ts';
import { writeFollowUp } from '../../../src/store/project_memory.ts';
import { temporaryFolder } from '../temp.ts';
import { openDesk, settled, until } from './support/desk.ts';

test('a conclusion that cannot be saved removes the follow-up file it wrote, and the retries keep one task', async () => {
  const d = await openDesk({ folder: temporaryFolder('follow-up'), replaced: { plans } });
  Object.assign(d.s.store, { readAdoptedTasks: async () => undefined });
  const { id } = await d.working('project');
  const wrapUp = (input: unknown): Promise<[boolean, string]> =>
    new Promise((answered) => void d.s.answer(d.s.turns.current(id)!, { type: 'progressCall', id: 'call', tool: 'WrapUp', input } as unknown as CallEvent, (ok, words) => answered([ok, words])));
  const tasks = (): string[] => (existsSync(join(d.project, '.faber/tasks')) ? readdirSync(join(d.project, '.faber/tasks')) : []);
  const closed = { outcome: 'done', did: 'Fixed login', result: 'Login works', verified: 'Login test passes', follow_ups: [{ title: 'Fix export', done: 'Export test passes' }] };
  d.failing.saves = true;
  assert.equal((await wrapUp(closed))[0], false);
  assert.deepEqual([tasks(), d.s.conversations.get(id)!.followUps ?? []], [[], []]);
  d.failing.saves = false;
  for (const again of ['retry', 'same again']) {
    const [ok, words] = await wrapUp(closed);
    assert.ok(ok, `${again}: ${words}`);
  }
  assert.deepEqual([tasks().length, d.s.conversations.get(id)!.followUps!.length], [1, 1]);
});

test('Keep going waits for follow-up refusal', async () => {
  const d = await openDesk({ folder: temporaryFolder('refused-follow-up'), replaced: { plans } });
  Object.assign(d.s.store, { readAdoptedTasks: async () => [] });
  const { id } = await d.working('project');
  await d.call('keep_going', { id, on: true });
  const box = { outcome: 'done', did: 'Fixed login', result: 'Login works', verified: 'Login test passes', follow_ups: [{ title: 'Fix export', done: 'Export works' }] };
  d.says(id, { type: 'text', text: `Done.\n<|faber-wrap-up|>\n${JSON.stringify(box)}\n<|/faber-wrap-up|>` });
  d.done(id);
  await settled();
  const c = d.s.conversations.get(id)!;
  assert.match(c.messages[1]?.conclusionError ?? '', /read-only/);
  assert.ok(c.keepGoing);
});

for (const ending of ['failure', 'timeout', 'Stop'] as const) {
  test(`closing save ends once on ${ending}`, async () => {
    const d = await openDesk({ folder: temporaryFolder('closing-save'), replaced: { plans } });
    const estimate = { cents: 100, base: 0, economy: false };
    const { id } = await d.working('project', { estimate, messages: [newMessage('a', 'user', 'Fix export', 1)] });
    const task = await writeFollowUp(d.project, { title: 'Fix export', done: 'Export works' });
    d.s.conversations.edit(id, 'plans', (c) => void (c.followUps = [{ ...task, sent: true, message: 'a' }]));
    let cleanup = 0;
    Object.assign(d.s.store, { readAdoptedTasks: async () => void (cleanup += 1) });
    const save = Promise.withResolvers<void>();
    const saved = d.s.conversations.saved;
    d.s.conversations.saved = () => save.promise;
    const ends: boolean[] = [];
    d.s.news.on('turnEnded', (event) => void ends.push(event.ok));
    const box = { outcome: 'done', did: 'Fixed export', result: 'Export works', verified: 'Export test passes' };
    d.says(id, { type: 'text', text: `Done.\n<|faber-wrap-up|>\n${JSON.stringify(box)}\n<|/faber-wrap-up|>` });
    d.done(id);
    await settled();
    d.s.conversations.saved = saved;
    assert.equal(d.lastOf(id).status, 'streaming');
    assert.equal(d.s.conversations.get(id)?.estimate, undefined);
    if (ending === 'failure') save.reject(new Error('ENOSPC'));
    else if (ending === 'Stop') await d.call('interrupt', { id });
    else d.clock.tick(30_000);
    await settled();
    assert.deepEqual(ends, [false]);
    assert.deepEqual(d.s.conversations.get(id)?.estimate, estimate);
    assert.equal(d.lastOf(id).wrapUp, undefined);
    assert.equal(d.lastOf(id).status, ending === 'Stop' ? 'stopped' : 'error');
    assert.equal(d.lastOf(id).finishedAt, undefined);
    assert.equal(d.lastOf(id).took, undefined);
    if (ending !== 'Stop') assert.equal(d.lastOf(id).error, 'error.chat.saveFailed');
    save.resolve();
    d.clock.tick(30_000);
    await settled();
    assert.deepEqual([ends, cleanup, d.s.conversations.get(id)?.followUps?.length], [[false], 0, 1]);
  });
}

test('only the last block closes a reply', async () => {
  const d = await openDesk({ folder: temporaryFolder('two-blocks'), replaced: { plans } });
  const { id } = await d.working('project');
  const save = Promise.withResolvers<void>();
  const { saved } = d.s.conversations;
  let writes = 0;
  d.s.conversations.saved = () => (++writes, save.promise);
  const block = (did: string) => d.says(id, { type: 'text', text: `Done.\n<|faber-wrap-up|>\n${JSON.stringify({ outcome: 'done', did, result: 'Works', verified: 'Tests pass' })}\n<|/faber-wrap-up|>` });
  block('First');
  d.says(id, { type: 'break', finalAnswer: true });
  block('Second');
  d.done(id);
  await settled();
  d.s.conversations.saved = saved;
  assert.equal(d.lastOf(id).wrapUp?.summary?.did, 'Second');
  await d.call('interrupt', { id });
  save.resolve();
  await settled();
  assert.equal(writes, 1);
  assert.equal(d.lastOf(id).status, 'stopped');
  assert.equal(d.lastOf(id).wrapUp, undefined);
});

for (const end of ['timeout', 'Stop', 'shutdown']) {
  test(`a late save keeps no new follow-ups after ${end}`, async () => {
    const d = await openDesk({ folder: temporaryFolder('late-tasks'), replaced: { plans } });
    Object.assign(d.s.store, { readAdoptedTasks: async () => undefined });
    const { id } = await d.working('project');
    const held = Promise.withResolvers<void>();
    const { saved } = d.s.conversations;
    d.s.conversations.saved = async () => {
      await saved(id);
      await held.promise;
    };
    const box = { outcome: 'done', did: 'Fixed login', result: 'Works', verified: 'Tests pass', follow_ups: [{ title: 'Export', done: 'Works' }, { title: 'Import', done: 'Works' }] };
    d.says(id, { type: 'text', text: `Done.\n<|faber-wrap-up|>\n${JSON.stringify(box)}\n<|/faber-wrap-up|>` });
    d.done(id);
    await until(() => d.disk.get(id)?.followUps?.length);
    d.s.conversations.saved = saved;
    assert.equal(d.disk.get(id)?.followUps?.length, 2);
    if (end === 'Stop') await d.call('interrupt', { id });
    else if (end === 'timeout') d.clock.tick(30_000);
    else await d.engine.stop();
    held.resolve();
    await settled();
    d.clock.tick(100);
    await settled();
    assert.deepEqual(d.s.conversations.get(id)?.followUps, []);
    assert.deepEqual(d.disk.get(id)?.followUps, []);
    assert.equal(d.disk.get(id)?.messages.at(-1)?.wrapUp, undefined);
    await until(() => readdirSync(join(d.project, '.faber/tasks')).length === 0);
  });
}

for (const end of ['Stop', 'failure', 'removal', 'removal after a failure', 'shutdown', 'success']) {
  test(`the closing saves of replies a message followed: ${end}`, async () => {
    const d = await openDesk({ folder: temporaryFolder('steered-close'), replaced: { plans } });
    const { id } = await d.working('project');
    Object.assign(d.live.get(id)!, { effort: 'medium' });
    const signals: AbortSignal[] = [];
    const held = Promise.withResolvers<void>();
    Object.assign(d.s.plans, { closed: (_turn: unknown, _block: unknown, signal: AbortSignal) => (signals.push(signal), held.promise) });
    for (const tag of ['second', 'third']) {
      await d.s.turns.sendByItself(id, tag, { why: 'wake.asked' }, tag);
      await settled();
      d.says(id, { type: 'text', text: 'Done.\n<|faber-wrap-up|>\n{"outcome":"done"}\n<|/faber-wrap-up|>' });
      if (end === 'success' && tag === 'third') {
        d.done(id);
        d.says(id, { type: 'injected', tag: 'stale' });
        assert.equal(d.s.conversations.get(id)?.queued?.[0]?.id, tag);
      }
      d.says(id, { type: 'injected', tag });
    }
    const statuses = () => d.s.conversations.get(id)?.messages.filter((m) => m.role === 'assistant').map((m) => m.status);
    assert.deepEqual(statuses(), ['done', 'done', 'streaming']);
    if (end === 'Stop') await d.call('interrupt', { id });
    else if (end === 'failure') d.says(id, { type: 'error', fatal: true, message: 'failed' });
    else if (end.startsWith('removal')) {
      if (end !== 'removal') d.says(id, { type: 'error', fatal: true, message: 'failed' });
      await d.s.conversations.remove(id);
    } else if (end === 'shutdown') await d.engine.stop();
    else {
      d.done(id);
      assert.ok(d.s.turns.current(id));
    }
    const over = end.startsWith('removal') || end === 'shutdown';
    assert.deepEqual(signals.map((signal) => signal.aborted), [over, over]);
    held.resolve();
    await settled();
    d.clock.tick(30_000);
    if (end === 'success') assert.equal(d.s.turns.current(id), undefined);
    if (!end.startsWith('removal')) assert.deepEqual(statuses()?.slice(0, 2), ['done', 'done']);
  });
}

test('deletion draining a closing write rolls back its task file', async () => {
  const d = await openDesk({ folder: temporaryFolder('deleting-close'), replaced: { plans } });
  Object.assign(d.s.store, { readAdoptedTasks: async () => undefined });
  const { id } = await d.working('project');
  const held = Promise.withResolvers<void>();
  const deleting = Promise.withResolvers<void>();
  const files = d.s.store.conversations;
  const { write, remove } = files;
  files.write = async (c) => {
    await write(c);
    await held.promise;
  };
  files.remove = async () => {
    await deleting.promise;
    await remove(id);
  };
  const box = { outcome: 'done', did: 'Fixed login', result: 'Works', verified: 'Tests pass', follow_ups: [{ title: 'Export', done: 'Works' }] };
  d.says(id, { type: 'text', text: `Done.\n<|faber-wrap-up|>\n${JSON.stringify(box)}\n<|/faber-wrap-up|>` });
  d.done(id);
  await until(() => d.disk.get(id)?.followUps?.length);
  const removed = d.s.conversations.remove(id);
  await settled();
  held.resolve();
  await settled();
  deleting.resolve();
  await removed;
  await d.engine.stop();
  assert.deepEqual(readdirSync(join(d.project, '.faber/tasks')), []);
});

test('a stalled closing save releases the turn', async () => {
  const d = await openDesk({ folder: temporaryFolder('stalled-follow-up'), replaced: { plans } });
  const { id } = await d.working('project');
  const save = Promise.withResolvers<void>();
  Object.assign(d.s.plans, { closed: () => save.promise });
  d.says(id, { type: 'text', text: 'Done.\n<|faber-wrap-up|>\n{"outcome":"done"}\n<|/faber-wrap-up|>' });
  d.done(id);
  d.clock.tick(30_000);
  await settled();
  save.resolve();
  assert.equal(d.s.turns.current(id), undefined);
  assert.equal(d.lastOf(id).error, 'error.chat.saveFailed');
});

test('cleanup remembers the completed question', async () => {
  const d = await openDesk({ folder: temporaryFolder('sent-follow-up'), replaced: { plans } });
  Object.assign(d.s.store, { readAdoptedTasks: async () => undefined });
  const task = await writeFollowUp(d.project, { title: 'Fix export', done: 'Export works' });
  const { id, turn } = await d.working('project', {
    messages: [newMessage('a', 'user', 'Fix export', 1)],
    followUps: [{ ...task, sent: true, message: 'a' }],
  });
  const saving = d.s.plans.closed(turn, { ok: true, value: { outcome: 'done', did: 'Fixed export', result: 'Export works', verified: 'Export test passes' } });
  d.s.conversations.append(id, [newMessage('b', 'user', 'Next', 2)]);
  await saving;
  assert.deepEqual(d.s.conversations.get(id)?.followUps, []);
});
