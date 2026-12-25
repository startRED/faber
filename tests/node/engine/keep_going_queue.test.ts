// What waits for a conversation whose turns fail or cannot start: the questions of other agents go out once each, in order.
// Ported from `engine/tests/keep_going.rs`.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { snap } from '../../../src/core/budget.ts';
import { newMessage } from '../../../src/core/model.ts';
import type { Conversation, Message } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { type Desk, type DeskOptions, openDesk, settled } from './support/desk.ts';

const root = temporaryFolder('keep-going-queue');
let count = 0;
const desk = (more: Partial<DeskOptions> = {}): Promise<Desk> => openDesk({ folder: join(root, `${(count += 1)}`), ...more });
const messages = (d: Desk, id: string): readonly Readonly<Message>[] => (d.s.conversations.get(id) ?? d.disk.get(id))?.messages ?? [];
const queued = (d: Desk, id: string) => d.s.conversations.get(id)?.queued ?? [];
const asked = (d: Desk, id: string): string[] => messages(d, id).filter((m) => m.role === 'user').map((m) => m.text);
const failed = (d: Desk, id: string): number => messages(d, id).filter((m) => m.role === 'assistant' && m.status === 'error').length;
/** The process of this conversation dies. */
const dies = async (d: Desk, id: string): Promise<void> => {
  const { sid } = d.live.get(id) as { sid: number };
  d.live.delete(id);
  d.says(id, { type: 'error', message: 'error.driverStopped', fatal: true }, sid);
  await settled();
  await settled();
};
const question = (d: Desk, id: string, n: number | string) => d.s.turns.sendByItself(id, `Question ${n}`, { why: 'wake.asked' });

test('after a failed turn the waiting questions go out in order, once each, and the message of the person stays', async () => {
  const d = await desk();
  const { id } = await d.working('project');
  for (const n of [0, 1, 2]) {
    await question(d, id, n);
    if (n === 0) await d.s.turns.send({ conversationId: id, area: 'project', projectId: null, text: 'Also the footer', images: [], files: [], choice: { vendor: 'claude' } } as never);
  }
  assert.equal(queued(d, id).length, 4);
  for (let n = 0; n < 3; n += 1) {
    await dies(d, id);
    assert.equal(asked(d, id).at(-1), `Question ${n}`);
    assert.equal(queued(d, id).length, 3 - n);
  }
  await dies(d, id);
  await settled();
  assert.deepEqual(asked(d, id), ['Do the work.', 'Question 0', 'Question 1', 'Question 2'], 'none is sent twice');
  assert.deepEqual(queued(d, id).map((q) => [q.text, q.held]), [['Also the footer', true]]);
});

test('a new question after an error waits behind the older ones, also in a conversation read from disk', async () => {
  const older = (n: number) => ({ id: `q${n}`, text: `Question ${n}`, choice: { vendor: 'claude' }, at: n, wake: { why: 'wake.asked' } });
  const reply: Message = { ...newMessage('r', 'assistant', '', 2), vendor: 'claude', status: 'error', error: 'error.driverStopped' };
  const saved = { id: 'c', area: 'project', projectId: 'p', title: 'Work', choice: { vendor: 'claude' }, createdAt: 1, updatedAt: 1, messages: [newMessage('u', 'user', 'Do it.', 1), reply], queued: [older(0), older(1)] } as unknown as Conversation;
  const d = await desk({ disk: new Map([['c', saved]]) });
  await d.s.conversations.open('c');
  await question(d, 'c', 'newest');
  await settled();
  for (const expected of ['Question 0', 'Question 1', 'Question newest']) {
    assert.equal(asked(d, 'c').at(-1), expected);
    await dies(d, 'c');
  }
  assert.deepEqual(asked(d, 'c').slice(1), ['Question 0', 'Question 1', 'Question newest']);
  assert.equal(queued(d, 'c').length, 0);
});

test('waiting questions that cannot start fail once each and leave the queue, with no loop', async () => {
  const d = await desk();
  const { id } = await d.working('project');
  for (const n of [0, 1, 2]) await question(d, id, n);
  d.around.snaps.claude = snap({ billing: 'usageBilled' });
  const sends = d.commands.filter((c) => c.command.kind === 'send').length;
  await dies(d, id);
  for (let i = 0; i < 4; i += 1) await settled();
  assert.deepEqual([queued(d, id).length, asked(d, id).length, failed(d, id)], [0, 4, 4]);
  d.clock.tick(3_600_000);
  await settled();
  assert.deepEqual([messages(d, id).length, d.commands.filter((c) => c.command.kind === 'send').length], [8, sends]);
});
