import { test } from 'node:test';
import assert from 'node:assert/strict';
import { at } from '../../../src/core/at.ts';
import * as l from '../../../src/core/learn.ts';

const HOUR = 3600;
const point = (at: number, used: number): l.Point => ({ at, used, resets_at: 1e9 });
const span = (start: number, end: number, cost: number | null = 1, model = 'm'): l.Span => ({ start, end, model, cost, incomplete: false });

test('a movement is spread over the hours of its gap and shapes the week', () => {
  const learned = l.learned();
  assert.deepEqual(l.shape(learned), l.shape(l.learned()));
  l.add(learned, point(1800, 0.1), point(1800 + 2 * HOUR, 0.12), 0);
  assert.deepEqual([learned.covered, learned.mass[72], learned.mass[73], learned.mass[74]], [2 * HOUR, 0.5, 1, 0.5]);
  l.add(learned, point(0, 0.5), point(13 * HOUR, 0.6), 0);
  assert.equal(learned.covered, 2 * HOUR, 'too far apart says nothing');
  const shape = l.shape(learned);
  assert.ok(Math.abs(shape.reduce((a, b) => a + b, 0) - 1) < 1e-9 && at(shape, 73) > at(shape, 10));
});

test('use from outside is what no turn of Faber explains', () => {
  const quiet = l.outside([point(0, 0.1), point(HOUR, 0.15)], [], HOUR);
  assert.deepEqual([quiet.outside, quiet.observed, quiet.foreign, l.share(quiet), l.jumped(quiet)], [5, 5, true, 1, true]);
  assert.equal(l.share(l.outside([], [], 0)), null);
  const covered = l.outside([point(0, 0.1), point(HOUR, 0.15)], [span(0, HOUR, null)], HOUR);
  assert.deepEqual([covered.outside, covered.foreign], [0, false]);
});

test('weights need enough stretches of one model with known costs', () => {
  const points: l.Point[] = [];
  const spans: l.Span[] = [];
  for (let i = 0; i <= 8; i++) points.push(point(i * HOUR, i * 0.03));
  for (let i = 0; i < 8; i++) spans.push(span(i * HOUR, (i + 1) * HOUR, 1.5));
  const found = l.stretches(points, spans);
  assert.equal(found.length, 8);
  assert.equal(at(found, 0).ppd, 2);
  assert.equal(l.stretches(points, spans.map((s) => ({ ...s, cost: null }))).length, 0);
  assert.equal(l.weights(found.slice(0, 7)).capacity, null);
  const two = found.concat(found.map((s) => ({ model: 'big', ppd: s.ppd * 10 })));
  const w = l.weights(two);
  assert.deepEqual([w.capacity, w.w.m, w.w.big, Object.keys(w.raw)], [11, 0.5, 20 / 11, ['big', 'm']]);
  assert.ok(l.capacityChanged(1, 3) && l.capacityChanged(3, 1) && !l.capacityChanged(1, 2) && !l.capacityChanged(0, 9));
  assert.ok(!l.sameModelsChanged(w, w) && !l.sameModelsChanged(w, l.weights([])));
  assert.ok(l.sameModelsChanged(w, { ...w, raw: { m: 10 } }));
});
