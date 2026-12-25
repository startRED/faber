// From engine/tests/budget.rs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as b from '../../../src/core/budget.ts';

/** 5 January 1970 00:00 UTC, a Monday. */
const MONDAY = 345_600;
const HOUR = 3600;
const DAY = 86_400;
const NOW = MONDAY + 2 * DAY;
const flat = b.uniform();
const near = (got: number, want: number, tolerance = 1e-9) => assert.ok(Math.abs(got - want) <= tolerance, `${got} is not ${want}`);
const window = (used: number, resetsIn: number, length: number): b.Window => ({ used, resetsAt: NOW + resetsIn, readAt: NOW - 60, length });
type Named = [string, b.Window];
const five = (used: number, resetsIn: number): Named => ['five_hour', window(used, resetsIn, 5 * HOUR)];
const seven = (used: number, resetsIn: number): Named => ['seven_day', window(used, resetsIn, 7 * DAY)];
const snap = (windows: Named[], known: Partial<b.Snap> = {}) => b.snap({ windows, billing: 'subscription', planOk: true, ...known });
const m = (s: b.Snap) => b.vendorM(s, flat, 0, NOW);
const price = (w: b.Window, ok = true, shape = flat, now = NOW) => b.windowM(w, now, shape, 0, ok);

test('the multiplier follows the projection', () => {
  const rows: [number, number, number, number?][] = [[0.7, 1, 1], [0.5, 1, 0.36], [0.4, 1, 0.25], [0.2, 1, 0.140625], [0.94, 1, 25, 1e-6],
    [1, 1, 25], [3, 0.2, 75], [0.45, 1 / 7, 0.1], [0.887, 1 / 7, 1, 0.02], [0.95, 1 / 7, 5.1, 0.1], [NaN, 1, 1], [-4, 1, 0.1]];
  for (const [p, left, want, tolerance] of rows) {
    near(b.mOf(p, left), want, tolerance);
  }
});

test('Antigravity Gemini windows pace the vendor and names tell windows apart', () => {
  assert.ok(!b.vendorWide('five_hour_agy_gemini') && b.familyOf('seven_day_agy_gemini') === 'gemini');
  assert.equal(b.familyOf('five_hour_agy_3p'), null);
  const full = snap([['five_hour_agy_gemini', window(0.995, HOUR, 5 * HOUR)]]);
  assert.ok(!b.usable(full, b.familyOf('gemini-4-neon'), NOW) && b.usable(full, b.familyOf('gpt-oss-120b'), NOW));
  const busy = snap([['seven_day_agy_gemini', window(0.95, DAY, 7 * DAY)]]);
  assert.ok(b.profileM(busy, b.familyOf('gemini-4-neon'), flat, 0, NOW) > 1);
  assert.deepEqual(['five_hour', 'seven_day', 'seven_day_opus', '300_minutes', '0_minutes', 'odd'].map(b.windowSecs), [18_000, 604_800, 604_800, 18_000, null, null]);
  assert.ok(b.vendorWide('five_hour') && b.vendorWide('10080_minutes') && !b.vendorWide('seven_day_opus') && !b.vendorWide('odd'));
  assert.deepEqual(['seven_day_opus', 'claude-sonnet-5-6', 'gpt-6.1-sol'].map(b.familyOf), ['opus', 'sonnet', null]);
});

test('the week starts on Monday in local time and elapsed time is weighted by the shape', () => {
  assert.equal(b.bin(MONDAY, 0), 0);
  assert.equal(b.bin(MONDAY + 6 * DAY + 23 * HOUR, 0), 167);
  assert.equal(b.bin(MONDAY + 3 * HOUR, -3 * 3600), 0);
  assert.equal(b.bin(MONDAY + 2 * HOUR, -3 * 3600), 167);
  const monday = flat.map((_, i) => (i < 24 ? 1 / 24 : 0));
  const end = MONDAY + 7 * DAY;
  near(b.elapsed(monday, MONDAY, MONDAY + 12 * HOUR, end, 0), 0.5);
  near(b.elapsed(monday, MONDAY, MONDAY + 5 * DAY, end, 0), 1);
  near(b.elapsed(flat, MONDAY, MONDAY + 3.5 * DAY, end, 0), 0.5);
  const sunday = MONDAY + 6 * DAY + 21 * HOUR;
  near(b.elapsed(flat, sunday, sunday + 2.5 * HOUR, sunday + 5 * HOUR, 0), 0.5);
  near(b.elapsed(flat.map(() => 0), 0, 250, 1000, 0), 0.25);
  assert.equal(b.elapsed(flat, 100, 50, 100, 0), 1, 'a window of no length is over');
});

test('a window is priced from its projection, and only up when the reading is doubtful', () => {
  near(price(window(0.1, 2.5 * HOUR, 5 * HOUR)), 0.1);
  assert.equal(price(window(0.8, 2.5 * HOUR, 5 * HOUR)), 40);
  const spare = window(0.1, 2.5 * HOUR, 5 * HOUR);
  assert.equal(price(spare, false), 1);
  assert.equal(price({ ...spare, readAt: NOW - 7 * HOUR }), 1);
  assert.equal(price({ ...spare, readAt: NOW + 100 }), 1);
  assert.equal(price({ ...window(0.8, 2.5 * HOUR, 5 * HOUR), readAt: NOW - 7 * HOUR }), 40);
  assert.equal(price(window(0.1, -10, 5 * HOUR)), 1);
  assert.equal(price(window(NaN, 100, 5 * HOUR)), 1);
  assert.equal(price(window(0.1, 100, 0)), 1);
});

test('the vendor takes its worst window, a family window only its family, doubt only removes discounts', () => {
  near(m(snap([five(0.1, 2.5 * HOUR), seven(0.56, 3.5 * DAY)])), 25, 1e-6);
  assert.equal(m(snap([])), 1);
  const s = snap([five(0.1, 2.5 * HOUR), ['seven_day_opus', window(0.56, 3.5 * DAY, 7 * DAY)]]);
  assert.equal(m(s), 0.1);
  near(b.profileM(s, 'opus', flat, 0, NOW), 25, 1e-6);
  assert.equal(b.profileM(s, 'sonnet', flat, 0, NOW), 0.1);
  assert.equal(b.profileM(s, null, flat, 0, NOW), 0.1);
  for (const doubt of [{ jumped: true }, { relearning: true }, { planOk: false }, { billing: 'unknown' }] as Partial<b.Snap>[]) {
    assert.equal(m(snap([five(0.1, 2.5 * HOUR)], doubt)), 1);
  }
  near(m(snap([seven(0.56, 3.5 * DAY)], { jumped: true })), 25, 1e-6);
  const state = (x: b.Snap) => b.state(x, flat, 0, NOW);
  assert.deepEqual(
    [snap([five(0.1, 2.5 * HOUR)]), snap([five(0.4, 2.5 * HOUR)]), snap([seven(0.56, 3.5 * DAY)]), snap([seven(0.92, 6 * DAY)]),
      snap([five(0.1, 2.5 * HOUR)], { planOk: false })].map(state),
    ['spare', 'normal', 'fast', 'tight', 'normal'],
  );
});

test('what is exhausted, usable, steppable and when it recovers', () => {
  assert.ok(b.exhausted(snap([seven(0.99, DAY)]), NOW) && !b.exhausted(snap([seven(0.99, -5)]), NOW) && !b.exhausted(snap([seven(0.97, DAY)]), NOW));
  assert.ok(b.exhausted(snap([], { reach: { out: null } }), NOW) && b.exhausted(snap([], { reach: { out: NOW + 60 } }), NOW));
  assert.ok(!b.exhausted(snap([], { reach: { out: NOW - 60 } }), NOW) && b.exhausted(snap([], { overageActive: true }), NOW));
  const opus = snap([five(0.2, HOUR), ['seven_day_opus', window(1, DAY, 7 * DAY)]]);
  assert.ok(!b.exhausted(opus, NOW) && !b.usable(opus, 'opus', NOW) && b.usable(opus, 'sonnet', NOW) && b.usable(opus, null, NOW));
  assert.ok(b.usable(snap([five(0.98, HOUR)]), null, NOW) && !b.usable(snap([five(0.985, HOUR)]), null, NOW));
  assert.ok(b.stepOk(snap([five(0.9, HOUR), seven(0.5, DAY)]), NOW) && !b.stepOk(snap([five(0.5, HOUR), seven(0.91, DAY)]), NOW));
  const out: Named[] = [five(1, 1800), seven(1, 2 * DAY)];
  assert.equal(b.recovery(snap(out), NOW), NOW + 2 * DAY);
  assert.equal(b.recovery(snap(out, { reach: { out: null } }), NOW), null);
  assert.equal(b.recovery(snap(out, { overageActive: true }), NOW), null);
  assert.equal(b.recovery(snap([five(1, 1800), seven(0.3, 2 * DAY)]), NOW), NOW + 1800);
  const soon = snap([five(1, 2 * HOUR)]);
  const late = snap([seven(1, 2 * DAY)]);
  const unknown = snap([], { reach: { out: null } });
  assert.deepEqual(b.wait([soon, late], NOW), { queue: NOW + 2 * HOUR });
  assert.deepEqual(b.wait([unknown, soon], NOW), { queue: NOW + 2 * HOUR });
  assert.deepEqual(b.wait([unknown, late], NOW), { refuse: NOW + 2 * DAY });
  assert.deepEqual(b.wait([unknown], NOW), { refuse: null });
  assert.deepEqual(b.wait([snap([five(1, 7 * HOUR)])], NOW), { refuse: NOW + 7 * HOUR });
});

const TURN: b.Purpose = { userTurn: { byHand: false } };
const HAND: b.Purpose = { userTurn: { byHand: true } };

test('the gate', () => {
  const gate = (s: b.Snap, purpose: b.Purpose, approved = false, family: string | null = null) => b.gate(s, family, purpose, approved, NOW);
  for (const p of [TURN, 'router', 'summary', 'planCheck'] as const) assert.equal(gate(snap([]), p), null);
  for (const p of [TURN, 'router', 'summary'] as const) {
    assert.equal(gate(b.snap(), p), 'billing');
    assert.equal(gate(b.snap(), p, true), 'billing');
    assert.equal(gate(snap([], { billing: 'usageBilled' }), p), 'billing');
    assert.equal(gate(snap([five(0.91, HOUR)], { paidFallback: true }), p), 'paid');
  }
  for (const s of [b.snap(), snap([], { billing: 'usageBilled' })]) {
    assert.equal(gate(s, 'planCheck'), null);
    assert.equal(gate(s, HAND), null);
  }
  assert.equal(gate(snap([seven(1, DAY)]), TURN), 'exhausted');
  const opus = snap([five(0.2, HOUR), ['seven_day_opus', window(1, DAY, 7 * DAY)]]);
  assert.equal(gate(opus, TURN, false, 'opus'), 'exhausted');
  assert.equal(gate(opus, TURN, false, 'sonnet'), null);
  assert.equal(gate(snap([five(0.985, HOUR)]), 'summary'), 'window');
  assert.equal(gate(snap([five(0.91, HOUR)]), TURN), null);
  assert.equal(gate(snap([five(0.9, HOUR)], { paidFallback: true }), TURN), null);
  const out = snap([seven(1, DAY)], { paidFallback: true });
  assert.equal(gate(out, TURN), 'exhausted');
  assert.equal(gate(out, TURN, true), null);
});

test('expired windows do not mask spare live quota; the weekly line', () => {
  const live = snap([seven(0.05, DAY)]);
  const mixed = snap([...live.windows, five(1, -HOUR), ['seven_day_opus', window(1, -HOUR, 7 * DAY)]]);
  near(m(mixed), m(live));
  near(b.profileM(mixed, 'opus', flat, 0, NOW), m(live));
  assert.ok(m(mixed) < 1);
  near(m(snap([seven(1 / 7, 6.5 * DAY)])), 25);
  near(m(snap([seven(2 / 7, 6.5 * DAY)])), 50);
  const allowance = 2 / 7;
  const before = window(allowance * 0.89, 6 * DAY, 7 * DAY);
  const skewed = flat.map((_, i) => (i === 47 ? 1 : 0));
  assert.ok(price(before, true, skewed, NOW - 1) > 25);
  near(price(before, true, skewed), 1);
  near(price({ ...before, used: allowance * 0.9 }, true, skewed), 1);
  assert.ok(price({ ...before, used: allowance * 0.91 }, true, skewed) > 1);
});

test('fresh readings with room overrule a limit reported without a reset', () => {
  const now = 1_000_000;
  const w = (used: number, readAt: number): b.Window => ({ used, resetsAt: now + 3600, readAt, length: 0 });
  const room = (a: number, readAt: number) => b.windowsShowRoom(b.snap({ windows: [['five_hour', w(0.1, now - 60)], ['seven_day', w(a, readAt)]] }), now);
  assert.ok(room(0.5, now - 60) && !room(0.99, now - 60) && !room(0.5, now - 3600) && !b.windowsShowRoom(b.snap(), now));
});
