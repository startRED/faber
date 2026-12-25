// The line about a cold cache is a courtesy: a disk that refuses it changes nothing of the turn.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { temporaryFolder } from '../temp.ts';
import { openDesk, settled, until } from './support/desk.ts';

test('a cache-health log that cannot be written never breaks the turn', async () => {
  const d = await openDesk({ folder: temporaryFolder('cache-disk') });
  let tried = 0;
  Object.assign(d.s.store, { logCacheHealth: async () => (tried++, Promise.reject(new Error('a folder sits there'))) });
  const { id } = await d.working();
  const ends = (): void => d.says(id, { type: 'done', ok: true, reason: '', inputTokens: 10_000, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0, incomplete: false });
  ends();
  await settled();
  // The second turn of a process that read nothing is the one worth a line.
  await d.s.turns.sendByItself(id, 'Go on.', { why: 'wake.asked' });
  await until(() => d.s.turns.current(id)?.sid === d.live.get(id)?.sid);
  ends();
  await settled();
  assert.equal(tried, 1);
  assert.equal(d.lastOf(id).status, 'done');
  assert.ok(d.logged.some((line) => line.includes('cache use')), d.logged.join());
});
