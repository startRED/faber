// A follow-up task exists as a file only when its conversation could record it, and a retry leaves one.
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { CallEvent } from '../../../src/contract/driver.ts';
import { plans } from '../../../src/engine/plans.ts';
import { temporaryFolder } from '../temp.ts';
import { openDesk } from './support/desk.ts';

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
