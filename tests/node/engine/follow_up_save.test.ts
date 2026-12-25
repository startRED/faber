// A follow-up task exists as a file only when its conversation could record it, and a retry leaves one.
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { CallEvent } from '../../../src/contract/driver.ts';
import { newMessage } from '../../../src/core/model.ts';
import { plans, type PlansMore } from '../../../src/engine/plans.ts';
import { writeFollowUp } from '../../../src/store/project_memory.ts';
import { temporaryFolder } from '../temp.ts';
import { openDesk, settled } from './support/desk.ts';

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
  const saving = (d.s.plans as PlansMore).closed(turn, { ok: true, value: { outcome: 'done', did: 'Fixed export', result: 'Export works', verified: 'Export test passes' } });
  d.s.conversations.append(id, [newMessage('b', 'user', 'Next', 2)]);
  await saving;
  assert.deepEqual(d.s.conversations.get(id)?.followUps, []);
});
