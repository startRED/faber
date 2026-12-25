// Pinning a conversation and taking the pin off.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Conversation } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { keyOf, openDesk, settled } from './support/desk.ts';

test('a pin is stored once, survives a restart and leaves no value behind when taken off', async () => {
  const disk = new Map<string, Conversation>();
  const first = await openDesk({ folder: temporaryFolder('pinned'), disk });
  const { id } = first.s.conversations.create({ area: 'chat', title: 'Sky' });
  await first.s.conversations.saved(id);
  const before = first.s.conversations.get(id)!;
  assert.equal(before.pinnedAt, undefined);
  const updated = before.updatedAt;
  first.clock.tick(5000);
  await first.call('pin', { id, on: true } as never);
  const at = first.s.conversations.get(id)!.pinnedAt!;
  assert.ok(at >= before.createdAt);
  assert.equal(first.s.conversations.get(id)!.updatedAt, updated, 'pinning is no activity of the conversation');
  first.clock.tick(5000);
  await first.call('pin', { id, on: true } as never);
  assert.equal(first.s.conversations.get(id)!.pinnedAt, at);
  await first.s.conversations.saved(id);
  await first.engine.stop();
  assert.equal(disk.get(id)?.pinnedAt, at);

  const second = await openDesk({ folder: temporaryFolder('pinned'), disk });
  await second.engine.start();
  await settled();
  assert.equal((await second.s.conversations.open(id)).pinnedAt, at);
  assert.equal(second.s.conversations.listed().find((row) => row.id === id)?.pinnedAt, at);
  await second.call('pin', { id, on: false } as never);
  await second.s.conversations.saved(id);
  assert.equal(second.s.conversations.listed().find((row) => row.id === id)?.pinnedAt, undefined);
  assert.equal('pinnedAt' in disk.get(id)!, false, 'the key goes, rather than staying empty');
  await second.call('pin', { id, on: false } as never);
  assert.equal(await keyOf(Promise.resolve(second.call('pin', { id: 'gone', on: true } as never))), 'error.conversationGone');
  await second.engine.stop();
});
