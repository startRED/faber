// The local line of a turn whose prompt cache was hardly used, written at the end of the real turn.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { temporaryFolder } from '../temp.ts';
import { openDesk, settled, until } from './support/desk.ts';

const root = temporaryFolder('cache-health');

test('a turn that read little from the cache leaves a line, but not the first one of a fresh process', async () => {
  const d = await openDesk({ folder: root });
  const lines: Record<string, unknown>[] = [];
  Object.assign(d.s.store, { logCacheHealth: async (line: Record<string, unknown>) => void lines.push(line) });
  const { id } = await d.working();
  const ends = (read: number): void => d.says(id, { type: 'done', ok: true, reason: '', inputTokens: 10_000, outputTokens: 1, cacheReadTokens: read, cacheWriteTokens: 5000, cacheWrite1hTokens: 4000, incomplete: false });
  const again = async (): Promise<void> => {
    await settled();
    await d.s.turns.sendByItself(id, 'Go on.', { why: 'wake.asked' });
    await until(() => d.live.has(id) && d.s.turns.current(id)?.sid === d.live.get(id)?.sid);
  };
  ends(0);
  assert.deepEqual(lines, [], 'its cache is empty by definition');
  await again();
  ends(9000);
  assert.deepEqual(lines, [], 'most of it came from the cache');
  await again();
  ends(1234);
  const [first] = lines;
  assert.deepEqual(lines, [{ at: d.clock.now(), conv: id, vendor: 'claude', model: first?.['model'], effort: first?.['effort'], input: 10_000, read: 1234, written: 5000, written1h: 4000, share: 0.123, resumed: false }]);
  // Another process that goes on from the saved session starts from what the cache still holds.
  d.s.sessions.retire(id, true);
  await again();
  Object.assign(d.live.get(id) as object, { resumed: true });
  ends(0);
  assert.deepEqual([lines.length, lines[1]?.['resumed']], [2, true]);
});
