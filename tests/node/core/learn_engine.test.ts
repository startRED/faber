// From engine/tests/learn.rs. Its ledger assertions belong to the store.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as l from '../../../src/core/learn.ts';
import { at as nth } from '../../../src/core/at.ts';
import { uniform } from '../../../src/core/budget.ts';
import { apiPrice } from '../../../src/core/pending_a.ts';

const MONDAY = 345_600;
const HOUR = 3600;
const DAY = 86_400;
const near = (got: number | undefined, want: number) => assert.ok(got !== undefined && Math.abs(got - want) <= 1e-9, `${got} is not ${want}`);
const at = (t: number, points: number, resets: number): l.Point => ({ at: t, used: points / 100, resets_at: resets });
const span = (start: number, end: number, model: string, cost: number | null): l.Span => ({ start, end, model, cost, incomplete: false });
const sum = (v: readonly number[]) => v.reduce((a, b) => a + b, 0);

test('flat without data; movement spread over the hours; gaps that say nothing left out', () => {
  assert.deepEqual(l.shape(l.learned()), uniform());
  const x = l.learned();
  l.add(x, at(MONDAY + 9.5 * HOUR, 10, 1), at(MONDAY + 11.5 * HOUR, 14, 1), 0);
  [1, 2, 1].forEach((want, i) => near(x.mass[9 + i], want));
  near(x.covered, 2 * HOUR);
  const y = l.learned();
  l.add(y, at(MONDAY, 10, 1), at(MONDAY + 13 * HOUR, 20, 1), 0);
  l.add(y, at(MONDAY, 10, 1), at(MONDAY + HOUR, 20, 2), 0);
  l.add(y, at(MONDAY, 10, 1), at(MONDAY + HOUR, 5, 1), 0);
  l.add(y, at(MONDAY + HOUR, 10, 1), at(MONDAY, 10, 1), 0);
  assert.ok(y.covered === 0 && y.mass.every((v) => v === 0));
  l.add(y, at(MONDAY, 10, 1), at(MONDAY + HOUR, 10, 1), 0);
  assert.equal(y.covered, HOUR, 'an idle night is information');
});

test('two weeks of weekday use teach the shape, a little data only a little', () => {
  const x = l.learned();
  for (let week = 0; week < 2; week++) {
    const from = MONDAY + week * 7 * DAY;
    let used = 0;
    let previous = at(from, used, from + 7 * DAY);
    for (let h = 1; h <= 168; h++) {
      const hourOfDay = (h - 1) % 24;
      if (Math.floor((h - 1) / 24) < 5 && hourOfDay >= 9 && hourOfDay < 17) used += 2;
      const now = at(from + h * HOUR, used, from + 7 * DAY);
      l.add(x, previous, now, 0);
      previous = now;
    }
  }
  const shape = l.shape(x);
  assert.ok(nth(shape, 10) > 4 * nth(shape, 5 * 24 + 10) && nth(shape, 10) > 4 * nth(shape, 3));
  near(sum(shape), 1);
  const y = l.learned();
  l.add(y, at(MONDAY, 0, 1), at(MONDAY + HOUR, 8, 1), 0);
  const little = l.shape(y);
  assert.ok(nth(little, 0) > 1 / 168 && nth(little, 0) < 2 / 168);
  near(sum(little), 1);
});

test('movement with no turn in it is outside use, and a burst of it is a jump', () => {
  const now = MONDAY + 2 * DAY;
  const points = [at(now - 20 * HOUR, 10, 9), at(now - 18 * HOUR, 16, 9), at(now - 16 * HOUR, 25, 9), at(now - 14 * HOUR, 25.5, 9)];
  const o = l.outside(points, [span(now - 17 * HOUR, now - 16.5 * HOUR, 'm', 1)], now);
  near(o.outside, 6);
  near(o.observed, 15.5);
  near(l.share(o)!, 6 / 15.5);
  assert.ok(l.jumped(l.outside([at(now - 2 * HOUR, 10, 9), at(now, 15, 9)], [], now)));
  assert.ok(!l.jumped(l.outside([at(now - 3 * HOUR, 10, 9), at(now - HOUR, 12, 9)], [], now)));
  const steady = Array.from({ length: 13 }, (_, i) => at(now - (26 - 2 * i) * HOUR, 10 + 2 * i, 9));
  const calm = l.outside([...steady, at(now, 39, 9)], [], now);
  near(calm.rate, 1);
  assert.ok(!l.jumped(calm));
  assert.ok(l.jumped(l.outside([...steady, at(now, 42, 9)], [], now)));
  const night = l.outside([at(now - 9 * HOUR, 40, 9), at(now, 45, 9)], [], now);
  near(night.recent, (5 * 2) / 9);
  near(night.rate, 5 / 9);
  assert.ok(!l.jumped(night));
  const idle = [at(MONDAY, 10, MONDAY + DAY), at(MONDAY + HOUR, 11, MONDAY + DAY)];
  const one = l.outside(idle, [], MONDAY + HOUR);
  assert.ok(one.foreign && one.outside === 0);
  assert.deepEqual([l.stretches(idle, []), l.weights([]).raw], [[], {}]);
});

test('what is and is not a stretch', () => {
  const points = Array.from({ length: 10 }, (_, i) => at(MONDAY + i * 20, 5 + i * 3, MONDAY + 5 * HOUR));
  const spans = Array.from({ length: 9 }, (_, i) => span(MONDAY + i * 20 + 5, MONDAY + (i + 1) * 20, 'a', 0.5));
  const found = l.stretches(points, spans);
  assert.equal(found.length, 9);
  for (const s of found) near(s.ppd, 6);
  assert.equal(l.stretches(points, spans.slice(1)).length, 7);
  const week = Array.from({ length: 8 }, (_, i) => at(MONDAY + i * HOUR, i * 5, 9));
  nth(week, 2).used = nth(week, 1).used + 0.005;
  nth(week, 4).used = nth(week, 3).used + 0.005;
  const s = (from: number, to: number, model: string, cost: number | null) => span(MONDAY + from * HOUR, MONDAY + to * HOUR, model, cost);
  for (const spans of [[s(2.1, 2.6, 'a', 0.5), s(2.4, 2.9, 'a', 0.5)], [s(2.1, 2.3, 'a', 0.5), s(2.4, 2.9, 'b', 0.5)], [s(2.1, 2.5, 'a', null)], [s(2.1, 2.5, 'a', 0)]]) {
    assert.deepEqual(l.stretches(week, spans), []);
  }
  nth(week, 3).used = nth(week, 2).used + 0.02;
  assert.deepEqual(l.stretches(week, [s(2.1, 2.5, 'a', 0.5)]), []);
});

const run = (model: string, values: number[]): l.Stretch[] => values.map((ppd) => ({ model, ppd }));
const of = (ppd: number, n = 8): number[] => new Array(n).fill(ppd);

test('weights', () => {
  const w = l.weights([...run('cheap', of(10)), ...run('dear', of(20)), ...run('middle', of(14))]);
  near(w.capacity!, 14);
  near(w.w.middle, 1);
  near(w.w.cheap, 10 / 14);
  near(w.w.dear, 20 / 14);
  assert.deepEqual(l.weights(run('a', of(10, 7))), { raw: {}, w: {}, capacity: null });
  assert.equal(l.weights([...run('a', of(10)), ...run('b', of(100)), ...run('c', of(11))]).w.b, 2);
  near(l.weights([...run('a', [...of(10, 12), 30, 35, 40]), ...run('b', of(10))]).w.a, 1);
  const spread = l.weights([...run('a', [5, 5, 12, 12, 13, 13, 14, 14]), ...run('b', of(10))]);
  assert.deepEqual(Object.keys(spread.w), ['b']);
  near(l.weights(run('a', [...of(100, 30), ...of(10, 20)])).capacity!, 10);
  assert.deepEqual(([[10, 25], [10, 4], [10, 19], [10, 6], [0, 6]] as const).map(([a, b]) => l.capacityChanged(a, b)), [true, true, false, false, false]);
  const old = l.weights(run('haiku', of(50)));
  const more = l.weights([...run('haiku', of(50)), ...run('sonnet', of(10)), ...run('opus', of(12))]);
  assert.ok(l.capacityChanged(old.capacity!, more.capacity!) && !l.sameModelsChanged(old, more));
  assert.ok(l.sameModelsChanged(old, l.weights(run('haiku', of(150)))));
});

test('a foreign drop on a shared account does not teach weights', () => {
  const reset = MONDAY + 5 * HOUR;
  const points = Array.from({ length: 9 }, (_, i): l.Point => ({ at: MONDAY + i * 60, used: 0.01 + i * 0.03, resets_at: reset }));
  const measured = apiPrice('gpt-6.1-sol', 100_000, 10_000, 0, 0, 0)!;
  const spans = points.slice(1).map((p, i) => span(nth(points, i).at, p.at, 'gpt-6.1-sol', measured));
  const honest = l.stretches(points, spans);
  assert.equal(honest.length, 8);
  const last = points.at(-1)!;
  const changed = [...points, { at: last.at + 60, used: last.used + 0.09, resets_at: reset }];
  const all = [...spans, span(last.at, last.at + 60, 'gpt-6.1-sol', apiPrice('gpt-6.1-sol', 50_000, 0, 0, 0, 0))];
  assert.equal(l.weights(l.stretches(changed, all)).capacity, l.weights(honest).capacity);
  const foreign = l.outside(changed, all, last.at + 60);
  assert.ok(foreign.foreign && foreign.outside >= 7.9);
  const idle = l.outside([...points, { at: last.at + HOUR, used: last.used + 0.06, resets_at: reset }], spans, last.at + HOUR);
  assert.ok(idle.foreign && idle.outside >= 5.9);
});
