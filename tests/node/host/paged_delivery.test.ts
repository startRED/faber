// What the screen is sent of a long conversation, over the engine's own wire (docs/design/reading.md): the newest forty of 300
// messages of 50 KB, then the older ones page by page. The times are said, not judged.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Conversation, Message } from '../../../src/shared/model.ts';
import { openArchive } from '../../../src/store/archive.ts';
import { started, worldOf } from '../engine/support/live.ts';
import { exported, said } from '../store/support.ts';

const PAGE = 40;

test('of 300 messages the newest forty are sent, and the older ones follow without a gap', { timeout: 120_000 }, async (t) => {
  const world = worldOf('paged');
  const whole = exported({ id: 'paged', messages: Array.from({ length: 300 }, (_, n) => said(`m${n}`, 'x'.repeat(50_000), n + 1, { role: n % 2 ? 'assistant' : 'user' })) });
  await openArchive(`${world}/data`).saveChecked(whole);
  const engine = await started(world, (end) => t.after(end), []);
  const open = async (): Promise<{ shown: Conversation; ms: number }> => {
    const from = performance.now();
    const { ok } = await engine.call('open', { id: 'paged' });
    return { shown: ok as Conversation, ms: performance.now() - from };
  };
  const cold = await open();
  const warm = Math.min((await open()).ms, (await open()).ms, (await open()).ms);
  const [bytes, all] = [cold.shown, whole].map((c) => Buffer.byteLength(JSON.stringify(c))) as [number, number];
  t.diagnostic(`whole ${all} bytes; newest ${PAGE}: ${bytes} bytes in ${warm.toFixed(0)} ms, first opening ${cold.ms.toFixed(0)} ms`);
  assert.deepEqual([cold.shown.messages.length, cold.shown.earlier], [PAGE, 300 - PAGE]);
  assert.ok(bytes * 7 < all, 'the screen is sent only its window');
  const seen = cold.shown.messages.map((m) => m.id);
  for (;;) {
    const { ok } = await engine.call('messages_before', { id: 'paged', messageId: seen[0] });
    const older = ok as Message[];
    if (older.length === 0) break;
    assert.ok(older.length <= PAGE);
    seen.unshift(...older.map((m) => m.id));
  }
  assert.deepEqual(seen, whole.messages.map((m) => m.id));
});
