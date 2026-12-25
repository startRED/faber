// From engine/tests/route_pacing.rs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as r from '../../../src/core/route.ts';
import { uniform, windowM } from '../../../src/core/budget.ts';
import type { Vendor } from '../../../src/shared/model.ts';

const BOTH: Vendor[] = ['claude', 'codex'];
const all = () => r.candidates(BOTH, ['gpt-6.2-sol', 'gpt-6-luna']);
const byVendor = (claude: number, codex: number): r.FactorOf => (p) => ({ ...r.NEUTRAL, m: p.vendor === 'claude' ? claude : codex });
const of = (p: r.Profile) => `${p.model} ${p.effort}`;
const row = (name: string) => r.PROFILES.find((p) => of(p) === name)!;
const paced = (kind: string, level: string, from: r.Profile[], f: r.FactorOf): [string, string | null] => {
  const x = r.choosePaced(kind, level, 'glance', 0.9, from, f)!;
  return [of(x.profile), x.pace && `${x.pace.kind} ${x.pace.vendor}`];
};
const pick = (kind: string, level: string, from: r.Profile[], f: r.FactorOf) => paced(kind, level, from, f)[0];

const sonnet = 'claude-sonnet-5-6 low';
const opus = 'claude-opus-5-6 medium';
const solLow = 'gpt-6.2-sol low';
const sol = 'gpt-6.2-sol xhigh';

test('spare quota steps up, and each step names why', () => {
  for (const [kind, level, claude, codex, want] of [
    ['code', 'medium', 0.14, 1, opus], ['code', 'medium', 0.36, 1, opus], ['code', 'medium', 0.5625, 1, solLow], ['code', 'medium', 0.1, 1.29, opus],
    ['code', 'hard', 0.14, 1, opus], ['code', 'hard', 0.3, 1, opus], ['code', 'hard', 0.75, 1, sol], ['code', 'hard', 0.14, 0.14, opus],
    ['math', 'medium', 0.18, 1, opus], ['chat', 'easy', 0.14, 1, solLow],
  ] as const) {
    assert.equal(pick(kind, level, all(), byVendor(claude, codex)), want, `${kind} ${level} ${claude} ${codex}`);
  }
  const terra = r.candidates(BOTH, ['gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna']);
  assert.equal(pick('chat', 'easy', terra, byVendor(0.14, 1)), 'gpt-6.1-terra low');
  assert.equal(paced('code', 'hard', all(), byVendor(0.14, 1))[1], 'step claude');
});

test('a vendor ahead of its line is fast, near its limit low', () => {
  assert.deepEqual(paced('code', 'medium', all(), byVendor(1, 25)), [sonnet, 'fast codex']);
  const [chat, note] = paced('chat', 'easy', all(), byVendor(1, 25));
  assert.ok(chat.startsWith('claude-haiku-5-5 '));
  assert.equal(note, 'fast codex');
  const day = 86_400;
  const price = (used: number) => byVendor(1, windowM({ used, resetsAt: 7 * day, readAt: day, length: 7 * day }, day, uniform(), 0, false));
  assert.deepEqual(paced('code', 'medium', all(), price(0.24)), [solLow, null]);
  assert.deepEqual(paced('code', 'medium', all(), price(0.28)), [sonnet, 'fast codex']);
  const near: r.FactorOf = (p) => ({ ...r.NEUTRAL, m: p.vendor === 'claude' ? 1 : 25, stepOk: p.vendor === 'claude' });
  assert.deepEqual(paced('code', 'medium', all(), near), [sonnet, 'low codex']);
});

test('time caps, the step limit and learned weights', () => {
  const codex = r.candidates(['codex'], ['gpt-6.2-sol', 'gpt-6-luna']);
  assert.equal(pick('research', 'hard', codex, byVendor(1, 0.14)), sol);
  assert.equal(pick('research', 'hard', r.candidates(['claude'], []), byVendor(0.14, 1)), opus);
  const capped = [row('claude-opus-5-6 xhigh'), row(sol)];
  assert.equal(pick('research', 'hard', capped, byVendor(0.3, 1)), sol);
  assert.equal(pick('code', 'hard', capped, byVendor(0.3, 1)), 'claude-opus-5-6 xhigh');
  const noStep: r.FactorOf = (p) => ({ ...r.NEUTRAL, m: p.vendor === 'claude' ? 0.1 : 1, stepOk: p.vendor !== 'claude' });
  assert.equal(pick('code', 'hard', all(), noStep), opus);
  const weighted: r.FactorOf = (p) => ({ ...r.NEUTRAL, w: p.vendor === 'claude' ? 0.5 : 2 });
  assert.deepEqual(paced('code', 'medium', all(), weighted), [sonnet, null]);
  const terra = r.candidates(BOTH, ['gpt-6.1-terra']);
  assert.equal(pick('chat', 'easy', terra, byVendor(1, 1)), 'gpt-6.1-terra low');
  assert.deepEqual(paced('chat', 'easy', terra, (p) => ({ ...r.NEUTRAL, w: p.vendor === 'claude' ? 0.1 : 2 })), ['claude-haiku-5-5 medium', null]);
});

test('chat buys slower quality within fifteen percent and 450 seconds', () => {
  const terra = r.candidates(['codex'], ['gpt-6.1-terra']);
  for (const [level, weight, tooCostly, baseline] of [['easy', 0.27, 0.3, 'low'], ['medium', 0.7, 0.8, 'medium']] as const) {
    const weighted = (w: number): r.FactorOf => (p) => ({ ...r.NEUTRAL, w: p.effort === 'high' ? w : 1 });
    const base = terra.find((p) => p.effort === baseline)!;
    for (const seconds of [250, 450, 451]) {
      const pool = terra.map((p) => (p.effort === 'high' ? { ...p, secs: seconds } : p));
      const x = r.choosePaced('chat', level, 'glance', 0.9, pool, weighted(weight))!;
      assert.equal(x.profile.effort, seconds <= 450 ? 'high' : baseline, `${level} ${seconds}`);
      if (seconds <= 450) {
        assert.ok(x.profile.iq > base.iq && x.profile.agent > base.agent && x.profile.secs > base.secs);
        assert.ok(x.price > Math.fround(base.cost) && x.price <= Math.fround(base.cost) * 1.15);
      }
      assert.equal(pick('chat', level, pool, weighted(tooCostly)), `gpt-6.1-terra ${baseline}`);
    }
  }
});

test('neutral factors give exactly the unpaced table', () => {
  const sets = [all(), r.candidates(['claude'], []), r.candidates(['codex'], ['gpt-6.2-sol', 'gpt-6-luna']), r.candidates(['codex'], ['gpt-6-luna']), r.candidates(BOTH, ['gpt-6.2-sol'])];
  for (const set of sets) for (const kind of ['chat', 'writing', 'code', 'math', 'research', 'image', 'other']) for (const level of r.LEVELS) {
    for (const confidence of [0.2, 0.9]) {
      const neutral = r.choosePaced(kind, level, 'glance', confidence, set, () => r.NEUTRAL)!;
      assert.equal(neutral.profile, r.choose(kind, level, 'glance', confidence, set)!.profile);
      assert.equal(neutral.pace, null);
    }
  }
});

test('the minimum price never rises and extra quality stays within fifteen percent', () => {
  const rows = all();
  for (const [kind, level] of [['code', 'medium'], ['code', 'hard'], ['math', 'medium'], ['research', 'hard'], ['writing', 'medium'], ['chat', 'easy']] as const) {
    for (const codex of [0.1, 0.5, 1, 4]) {
      let lastMin = Infinity;
      let last: r.Routed | null = null;
      for (const claude of [25, 12, 6, 3, 1.5, 1, 0.8, 0.6, 0.45, 0.3, 0.2, 0.14, 0.1]) {
        const f = byVendor(claude, codex);
        const x = r.choosePaced(kind, level, 'glance', 0.9, rows, f)!;
        const floor: [number, number] = kind === 'code' ? (level === 'medium' ? [22, 32] : [50, 48]) : kind === 'math' || kind === 'research' ? [50, 0] : kind === 'writing' ? [34, 0] : [22, 0];
        const min = Math.min(...rows.filter((p) => p.iq >= floor[0] && p.agent >= floor[1]).map((p) => r.choosePaced(kind, level, 'glance', 0.9, [p], f)!.price));
        assert.ok(min <= lastMin + 1e-12, `${kind} ${level}: minimum price rose`);
        assert.ok(x.price <= min * 1.15 + 1e-12, `${kind} ${level}: premium exceeds 15%`);
        if (last && x.price > last.price + 1e-12) {
          assert.ok(x.profile.iq >= last.profile.iq && x.profile.agent >= last.profile.agent);
          assert.ok(x.profile.iq > last.profile.iq || x.profile.agent > last.profile.agent);
        }
        [lastMin, last] = [min, x];
      }
    }
  }
});

test('the router line is read without the table', () => {
  assert.deepEqual(r.asked('Sure.\n{"kind":"code","difficulty":"hard","confidence":0.8}'), { kind: 'code', difficulty: 'hard', check: 'glance', scope: 'tight', confidence: 0.8 });
  assert.equal(r.asked('no verdict'), null);
  assert.equal(row('gpt-6-luna medium').iq, 16);
});

test('what a model holds is read from its cache, and a long read weighs', () => {
  const solMedium = row('gpt-6.2-sol medium');
  const opusRow = row(opus);
  const long = r.readingOf(0, 0, 0, 600_000, 'gpt-6.2-sol');
  assert.ok(r.readCost(solMedium, long) * 10 < r.readCost(opusRow, long));
  const empty = { fresh: 0, held: 0, on: null };
  assert.equal(r.readCost(solMedium, empty), 0);
  assert.ok(Math.abs(r.readCost(solMedium, { ...empty, fresh: 1000 }) - 0.0025) < 1e-12);
  assert.deepEqual(r.readingOf(0, 0, 0, 600_000, 'sonnet'), empty);
  assert.ok(r.readCost(opusRow, r.readingOf(4000, 0, 0, 0, null)) < opusRow.cost / 100);
  assert.ok(r.readCost(opusRow, r.readingOf(0, 0, 2_000_000, 0, null)) > opusRow.cost);
  const haiku = r.PROFILES.find((p) => p.model === 'claude-haiku-5-5')!;
  assert.ok(r.readCost(haiku, r.readingOf(0, 0, 1_200_000, 0, null)) > r.readCost(haiku, r.readingOf(0, 0, 360_000, 0, null)) * 3 * 4);
  const two = [opusRow, row('gpt-6.2-sol high')];
  assert.ok(pick('research', 'hard', two, byVendor(0.4, 1)).startsWith('claude-opus-5-6 '));
  const held = r.readingOf(200, 0, 0, 600_000, 'gpt-6.2-sol');
  const [model, note] = paced('research', 'hard', two, (p) => ({ ...byVendor(0.4, 1)(p), read: r.readCost(p, held) }));
  assert.ok(model.startsWith('gpt-6.2-sol '));
  assert.equal(note, null);
});
