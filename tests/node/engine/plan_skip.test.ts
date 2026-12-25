// Skipping the question a plan's size asks for is a plain no: nothing is queued to try again. Ported from
// `engine/tests/plan.rs`.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { plans } from '../../../src/engine/plans.ts';
import { temporaryFolder } from '../temp.ts';
import { openDesk, settled, until } from './support/desk.ts';

test('skipping the contract question declines the action and queues no retry', async () => {
  const d = await openDesk({ folder: join(temporaryFolder('plan-skip'), 'd'), settings: { permissions: 'ask' }, replaced: { plans } });
  Object.assign(d.s.store, { readAdoptedTasks: async () => undefined });
  const { id } = await d.working('project');
  await d.asks(id, 'outside', 'Write', { file_path: 'F:/elsewhere/a.ts', content: 'x' });
  d.s.answer(d.s.turns.current(id)!, { type: 'progressCall', id: 'c', tool: 'Plan', input: { steps: [{ text: 'Write' }] } } as never, () => {});
  await until(() => d.card(id, 'outside')?.tool === 'AskUserQuestion');
  await d.call('answer', { id, turnId: d.lastOf(id).id, requestId: 'outside', allow: false, always: false });
  await settled();
  assert.deepEqual(d.heard.map((h) => [h.id, h.allow, h.reply]), [['outside', false, undefined]], 'the CLI says the person declined');
  assert.deepEqual([d.waiting(id), d.s.conversations.get(id)?.queued ?? []], [[], []]);
});
