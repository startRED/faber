import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as b from '../../../src/core/budget.ts';

const DAY = 86_400;
const sub = (known: Partial<b.Snap> = {}) => b.snap({ billing: 'subscription', planOk: true, ...known });
const w = (used: number, resetsAt: number, length = 18_000, readAt = 0): b.Window => ({ used, resetsAt, readAt, length });

test('background work waits for a shared account but the person does not', () => {
  const s = b.snap({ billing: 'subscription', jumped: true });
  assert.equal(b.backgroundGate(s, null, { userTurn: { byHand: false } }, 0), 'window');
  assert.equal(b.gate(s, null, { userTurn: { byHand: false } }, false, 0), null);
  assert.equal(b.backgroundGate(s, null, { userTurn: { byHand: true } }, 0), null);
});

test('expiring quota needs a fresh, unused, expiring subscription window', () => {
  const now = 1_000_000;
  const five = w(0.4, now + 1800, 18_000, now - 120);
  const week = w(0.5, now + 3 * DAY, 7 * DAY, now - 120);
  const base = sub({ windows: [['five_hour', five], ['seven_day', week]] });
  const found = b.expiringQuotaCandidate(base, now)!;
  assert.equal(found.window, 'five_hour');
  assert.ok(Math.abs(found.unusedShare - 0.6) < 1e-9);
  for (const guard of [{ billing: 'usageBilled' }, { overageActive: true }, { paidFallback: true }, { counting: true }, { jumped: true }] as Partial<b.Snap>[]) {
    assert.equal(b.expiringQuotaCandidate({ ...base, ...guard }, now), null);
  }
  const with5 = (change: Partial<b.Window>) => ({ ...base, windows: [['five_hour', { ...five, ...change }], ['seven_day', week]] as [string, b.Window][] });
  for (const change of [{ resetsAt: now + 500 }, { resetsAt: now + 5000 }, { used: 0.75 }, { readAt: now - 4000 }]) {
    assert.equal(b.expiringQuotaCandidate(with5(change), now), null);
  }
  assert.equal(b.expiringQuotaCandidate({ ...base, windows: [['five_hour', five], ['seven_day', { ...week, used: 0.85 }]] }, now), null);
});

test('window names, multipliers and bins', () => {
  assert.equal(b.windowSecs('five_hour_opus'), 18_000);
  assert.equal(b.windowSecs('90_minutes'), 5400);
  assert.equal(b.windowSecs('_minutes'), null, 'an empty count is not zero');
  assert.equal(b.windowSecs('0x10_minutes'), null);
  assert.ok(b.vendorWide('300_minutes') && !b.vendorWide('seven_day_opus') && !b.vendorWide('1.5_minutes'));
  assert.ok(Math.abs(b.mOf(0.7, 1) - 1) < 1e-9);
  assert.equal(b.mOf(1, 0.5), 25);
  assert.equal(b.mOf(100, 0.5), 375);
  assert.equal(b.mOf(NaN, 1), 1);
  assert.equal(b.bin(0, 0), 3 * 24, '1970-01-01 was a Thursday');
  assert.equal(b.bin(-1, 0), 2 * 24 + 23);
  assert.equal(b.bin(0, -3 * 3600), 2 * 24 + 21);
  assert.ok(Math.abs(b.mass(b.uniform(), 1800, 1800 + 7200, 0) - 2 / 168) < 1e-12);
  assert.equal(b.dailyStart(7 * DAY, 1.5 * DAY), DAY);
  assert.equal(b.windowM(w(0.1, 100, 18_000, 0), 90_000, b.uniform(), 0, true), 1, 'a reset window says nothing');
});

test('what blocks a vendor and when it can answer again', () => {
  const s = sub({ windows: [['five_hour', w(0.995, 100)], ['seven_day_opus', w(1, 900)]] });
  assert.ok(b.exhausted(s, 0) && b.familyOut(s, 'opus', 0) && !b.usable(s, null, 0));
  assert.equal(b.recovery(s, 0), 100);
  assert.equal(b.recoveryFor(s, 'opus', 0), 900);
  assert.equal(b.recovery({ ...s, reach: { out: null } }, 0), null);
  assert.equal(b.recovery({ ...s, overageActive: true }, 0), null);
  assert.deepEqual(b.wait([s], 0), { queue: 100 });
  assert.deepEqual(b.wait([{ ...s, reach: { out: null } }], 0), { refuse: null });
  assert.deepEqual(b.wait([{ ...s, reach: { out: 30_000 } }], 0), { refuse: 30_000 });
  assert.equal(b.gate(b.snap(), null, 'router', false, 0), 'billing');
  assert.equal(b.gate(b.snap(), null, 'planCheck', false, 0), null);
  assert.equal(b.gate(s, null, 'router', false, 0), 'exhausted');
  assert.equal(b.gate(s, null, 'router', true, 0), null);
  assert.equal(b.gate(sub({ paidFallback: true, windows: [['five_hour', w(0.95, 100)]] }), null, 'summary', false, 0), 'paid');
  assert.equal(b.state(sub({ windows: [['five_hour', w(0.95, 100)]] }), b.uniform(), 0, 0), 'tight');
});
