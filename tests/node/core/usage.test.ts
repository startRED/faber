import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as u from '../../../src/core/usage.ts';
import type { EngineEvent } from '../../../src/contract/driver.ts';

const near = (got: number | null, want: number) => assert.ok(got !== null && Math.abs(got - want) < 1e-9, `${got} is not ${want}`);

test('a turn costs the difference inside one session', () => {
  assert.deepEqual(u.settle(null, 's1', true, 0.00018326), { cost: 0.00018326, base: { session: 's1', total: 0.00018326 } });
  near(u.settle({ session: 's1', total: 0.00018326 }, 's1', false, 0.00023211).cost, 0.00004885);
  assert.deepEqual(u.settle({ session: 's1', total: 0.5 }, 's1', false, null), { cost: null, base: null });
  near(u.settle({ session: 's1', total: 0.5 }, 's2', false, 0.01).cost, 0.01);
  assert.deepEqual(u.settle({ session: 's1', total: 0.5 }, 's1', false, 0.2), { cost: null, base: { session: 's1', total: 0.2 } });
  assert.deepEqual(u.settle(null, 's1', false, 0.3), { cost: null, base: { session: 's1', total: 0.3 } });
  assert.equal(u.settle(null, 's', true, Number.NaN).base, null);
  assert.equal(u.settle(null, 's', true, -1).base, null);
});

test('all cache kinds are priced without counting them twice', () => {
  near(u.apiPrice('gpt-6.1-sol', 1_000_000, 100_000, 600_000, 200_000, 0), 3.42);
  near(u.apiPrice('gpt-6.1-sol', 100_000, 10_000, 60_000, 20_000, 0), 0.196);
  near(u.apiPrice('gpt-6.2-sol', 100_000, 10_000, 60_000, 20_000, 0), 0.196);
  near(u.apiPrice('gpt-6.1-terra', 1_000_000, 100_000, 600_000, 200_000, 0), 1.71);
  near(u.apiPrice('gpt-6.2-astra', 100_000, 10_000, 60_000, 0, 0), 0.744);
  near(u.apiPrice('claude-haiku-5-5', 3120, 73, 535, 2583, 2583), 0.00055865);
  near(u.apiPrice('gemini-4-neon-high', 1_000_000, 100_000, 0, 0, 0), 4.5);
  near(u.apiPrice('gemini-4-hydrogen-low', 1_000_000, 0, 0, 0, 0), 1.5);
  near(u.apiPrice('gemini-4-carbon-high', 0, 1_000_000, 0, 0, 0), 20);
  assert.equal(u.apiPrice('unknown', 100, 10, 0, 0, 0), null);
  assert.equal(u.apiPrice('gpt-6.1-sol', 100, 10, 101, 0, 0), null);
  assert.equal(u.apiPrice('gpt-6.1-sol', 0, 0, 0, 0, 0), null);
});

test('only a warm turn with a big prompt and a low share is logged', () => {
  assert.equal(u.cacheShare(0, 0), null);
  assert.equal(u.cacheShare(10_000, 8_400), 0.84);
  assert.ok(u.worthLogging(10_000, 7_999, false) && u.worthLogging(2_048, 0, false));
  for (const [input, read, cold] of [[10_000, 8_000, false], [10_000, 0, true], [2_047, 0, false], [0, 0, false]] as const) {
    assert.equal(u.worthLogging(input, read, cold), false);
  }
});

test('a fresh session is priced by its own total, a gpt one from its tokens', () => {
  const done: EngineEvent = {
    type: 'done', ok: true, reason: 'x', costTotalUsd: 0.5, inputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0,
    cacheWrite1hTokens: 0, incomplete: true,
  };
  assert.deepEqual(u.freshPrice(done, 'claude-opus-5-6'), { cost: 0.5, incomplete: false });
  assert.deepEqual(u.freshPrice(done, 'gpt-6.1-sol'), { cost: 0.5, incomplete: true });
  const { costTotalUsd: _, ...bare } = done;
  assert.deepEqual(u.freshPrice(bare, 'unknown'), { cost: null, incomplete: true });
  assert.deepEqual(u.freshPrice({ type: 'turnStarted' }, 'x'), { cost: null, incomplete: true });
});

test('part totals count calls once and keep unmetered apart', () => {
  const t = { calls: 0, apiValueUsd: 0, unmetered: 0 };
  u.addCall(t, 0.5, false);
  u.addCall(t, null, false);
  u.settleLateCost(t, 0.25);
  u.settleLateCost(t, -1);
  u.mergeTotals(t, { calls: 2, apiValueUsd: 1, unmetered: 1 });
  assert.deepEqual(t, { calls: 4, apiValueUsd: 1.75, unmetered: 2 });
  assert.equal(u.usagePartFromKey('secondOpinion'), 'secondOpinion');
  assert.equal(u.usagePartFromKey('nope'), null);
  assert.ok(!u.isOverhead('main') && u.isOverhead('lesson'));
});
