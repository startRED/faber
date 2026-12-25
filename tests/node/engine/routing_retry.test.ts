// A limit a CLI reported with no reset is only known to be over by trying. Ported from
// `engine/tests/keep_going.rs` (the wait with no reset known).
import assert from 'node:assert/strict';
import test from 'node:test';
import { NOW, routingDesk, settle } from './support/routing_desk.ts';

test('trying again clears a limit nobody gave an end to, reads the accounts, and leaves a limit with a reset', async () => {
  let reads = 0;
  const d = await routingDesk({ codexAccount: async () => ((reads += 1), []) });
  await d.module.start?.();
  d.subscribe('claude');
  d.subscribe('codex');
  d.port.limited('claude', "You've hit your usage limit");
  d.port.signals('codex', { reach: { out: NOW + 3600 } });
  assert.deepEqual(d.port.snap('claude').reach, { out: null });
  await settle();
  // Past the pause between two readings of an account.
  d.clock.tick(600_000);
  await settle();
  const before = reads;
  d.port.retry();
  await settle();
  assert.equal(d.port.snap('claude').reach, 'clear');
  assert.deepEqual(d.port.snap('codex').reach, { out: NOW + 3600 });
  assert.equal(d.port.whyNot('claude', undefined, false, 'turn'), null);
  assert.ok(reads > before, 'a fresh reading may show room nobody knows of yet');
});
