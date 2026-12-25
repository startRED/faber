// The words of a waiting message, changed by the person.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Conversation, QueuedTurn } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { keyOf, openDesk } from './support/desk.ts';

const waiting = [
  { id: 'first', text: 'Original', choice: { vendor: 'claude' }, at: 1, attachments: ['notes.txt'], images: [{ mediaType: 'image/png', base64: 'aW1hZ2U=' }] },
  { id: 'second', text: 'Next', choice: { vendor: 'claude' }, at: 2 },
] as unknown as QueuedTurn[];

test('editing a waiting message changes its text alone, keeping the order, the id and the attachments', async () => {
  const disk = new Map<string, Conversation>([['c', { id: 'c', area: 'chat', title: 'T', createdAt: 1, updatedAt: 1, sessions: {}, messages: [], queued: structuredClone(waiting) } as Conversation]]);
  const d = await openDesk({ folder: temporaryFolder('edit-queued'), disk });
  const refused = (id: string, turnId: string, text: string) => keyOf(Promise.resolve(d.call('edit_queued', { id, turnId, text })));
  await d.call('edit_queued', { id: 'c', turnId: 'first', text: 'Edited\nwords' });
  await d.s.conversations.saved('c');
  const expected = [{ ...waiting[0]!, text: 'Edited\nwords' }, waiting[1]!];
  assert.deepEqual(disk.get('c')?.queued, expected);
  assert.ok(d.told.some((e) => e.type === 'queue' && e.conversationId === 'c' && e.queued[0]?.text === 'Edited\nwords'));
  for (const text of ['', ' \n\t']) assert.equal(await refused('c', 'first', text), 'error.queueEmpty');
  assert.deepEqual(d.s.conversations.get('c')?.queued, expected);
  await d.call('remove_queued', { id: 'c', turnId: 'second' } as never);
  assert.equal(await refused('c', 'second', 'Too late'), 'error.queueChanged');
  assert.equal(await refused('c', 'missing', 'Too late'), 'error.queueChanged');
  assert.equal(await refused('missing', 'first', 'Words'), 'error.conversationGone');
  await d.engine.stop();
  assert.deepEqual(disk.get('c')?.queued, expected.slice(0, 1));
});
