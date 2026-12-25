// What a moved reply says about why it moved. Ported from `engine/tests/keep_going.rs`.
import assert from 'node:assert/strict';
import test from 'node:test';
import { routingDesk } from './support/routing_desk.ts';

test('a move from an account that bills per use says so, and one not confirmed yet does not', async () => {
  for (const [billing, said] of [['usageBilled', 'reason.moved.billed.full'], ['unknown', 'reason.moved.full']] as const) {
    const d = await routingDesk();
    d.subscribe('claude');
    d.subscribe('codex');
    d.port.signals('claude', { billing });
    d.sent('c', 'fix it', { area: 'chat' });
    assert.equal(await d.out('c', 'claude', { text: 'Half of it' }), true, billing);
    assert.equal(d.last('c').reason, said);
  }
});
