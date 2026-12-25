import assert from 'node:assert/strict';
import { test } from 'node:test';
import { temporaryFolder } from '../temp.ts';
import { openDesk } from './support/desk.ts';

test('going back drops a native fork still to be made, so the next turn cannot resume the history that was undone', async () => {
  const d = await openDesk({ folder: temporaryFolder('rewound-state') });
  const nativeFork = { vendor: 'codex', point: { session: 'thread-before', cursor: { entry: null, turn: 'turn-before' } } } as const;
  const { id } = d.s.conversations.create({ area: 'chat', nativeFork, sessions: { codex: 'thread-after' }, messages: [{ id: 'm', role: 'user', text: 'Hi', at: 1 }] });
  assert.ok(d.s.conversations.get(id)?.nativeFork);
  assert.ok(d.s.conversations.restored(id, { messages: [], piece_values: [], sessions: {}, tentative: {}, choice: null, plan: null, context: null, summary: null, queued: [] }));
  const now = d.s.conversations.get(id)!;
  assert.equal(now.nativeFork, undefined);
  assert.deepEqual(now.sessions, {});
});
