// "Compact now" in a temporary chat whose process is gone: its CLI kept no session, so there is nothing to open again.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compaction } from '../../../src/engine/compact.ts';
import { temporaryFolder } from '../temp.ts';
import { keyOf, openDesk, settled } from './support/desk.ts';

const root = temporaryFolder('temporary-compact');

test('compacting a temporary chat with no process is refused and never opens an empty session in its place', async () => {
  const d = await openDesk({ folder: root });
  const compact = compaction(d.s, { betweenSteps: () => false, queue: () => {}, drain: () => {}, sendAsked: () => {}, ended: () => {} });
  const starts: string[] = [];
  const { start } = d.s.sessions;
  d.s.sessions.start = async (...asked) => (starts.push(asked[0]), start(...asked));
  const { id } = await d.working('chat', { temporary: true });
  d.done(id);
  await settled();
  d.live.delete(id);
  starts.length = 0;
  assert.equal(await keyOf(compact.now(id)), 'error.compact.busy');
  assert.deepEqual([starts, d.live.has(id), d.s.conversations.get(id)?.compacting ?? false], [[], false, false]);
});
