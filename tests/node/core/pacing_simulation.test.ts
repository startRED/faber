// Four weeks of a made-up account, pacing on against pacing off, on a few seeds. No clock, no process. It guards the
// constants of the budget: they change only if this fails. Ported from `engine/tests/simulation.rs`.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { familyOf, profileM, type Shape, snap, stepOk, usable } from '../../../src/core/budget.ts';
import { candidates, choose, choosePaced, type Profile } from '../../../src/core/route.ts';

const MONDAY = 345_600;
const HOUR = 3600;
const WEEKS = 4;
const SEEDS = [0n, 1n, 2n, 12n];
/** Weekly synthetic quota in US$: Claude is the small plan, Codex the large one. */
const QUOTA = [190.1, 760.4] as const;
/** The mix of 22 real requests, as (kind, level, share in percent). */
const MIX = [
  ['chat', 'easy', 20], ['writing', 'medium', 15], ['code', 'medium', 25], ['code', 'hard', 10],
  ['math', 'medium', 5], ['research', 'medium', 15], ['research', 'hard', 5], ['other', 'easy', 5],
] as const;

const random = (seed: bigint) => {
  let state = BigInt.asUintN(64, seed * 0x9e3779b97f4a7c15n) ^ 0xd1b54a32d192ed03n;
  const next = (): number => {
    state = BigInt.asUintN(64, state * 6364136223846793005n + 1442695040888963407n);
    return Number(state >> 11n) / 2 ** 53;
  };
  const poisson = (lambda: number): number => {
    const limit = Math.exp(-lambda);
    let [k, p] = [0, 1];
    for (;;) {
      p *= next();
      if (p <= limit) return k;
      k += 1;
    }
  };
  return { next, poisson };
};
/** Busy on weekdays 9 to 18, quiet otherwise; sums to 1. */
const weekShape = (): Shape => {
  const slots = Array.from({ length: 168 }, (_, i) => (Math.floor(i / 24) < 5 && i % 24 >= 9 && i % 24 < 18 ? 1 : 0.15));
  const sum = slots.reduce((a, b) => a + b, 0);
  return slots.map((v) => v / sum);
};

const run = (seed: bigint, paced: boolean) => {
  const shape = weekShape();
  const rows = candidates(['claude', 'codex'], ['gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna']);
  const rng = random(seed);
  const meanCost = MIX.reduce((all, [kind, level, share]) => all + (choose(kind, level, 'glance', 0.9, rows)!.profile.cost * share) / 100, 0);
  const tasksPerWeek = (0.65 * (QUOTA[0] + QUOTA[1])) / meanCost;
  const burst = seed % 2n === 0n;
  const out = { exhausted: false, exhaustedHours: 0, unused: 0, quality: 0, matters: 0, dropped: 0, tasks: 0 };
  for (let week = 0; week < WEEKS; week += 1) {
    const resetsAt = MONDAY + (week + 1) * 7 * 24 * HOUR;
    const used = [0, 0];
    const seen: ([number, number] | null)[] = [null, null];
    const see = (i: number, now: number): void => void (seen[i] = [Math.round(Math.min(used[i]!, 1) * 100) / 100, now]);
    let exhaustedThisWeek = false;
    for (let h = 0; h < 168; h += 1) {
      const now = MONDAY + (week * 168 + h) * HOUR;
      // Use from outside Faber: 20% of the combined capacity over a week, with a burst.
      for (let i = 0; i < 2; i += 1) used[i]! += 0.2 * shape[h]! * (0.5 + rng.next()) * (burst && week === 1 && h >= 58 && h < 64 ? 3 : 1);
      const count = rng.poisson(tasksPerWeek * shape[h]!);
      for (let task = 0; task < count; task += 1) {
        out.tasks += 1;
        const r = Math.floor(rng.next() * 100);
        let total = 0;
        const [kind, level] = MIX.find(([, , share]) => r < (total += share)) ?? MIX[0];
        see(0, now);
        see(1, now);
        const snaps = [0, 1].map((i) => snap({ windows: [['seven_day', { used: seen[i]![0], resetsAt, readAt: seen[i]![1], length: 7 * 24 * HOUR }]], billing: 'subscription', planOk: true }));
        const at = (p: Profile): number => (p.vendor === 'claude' ? 0 : 1);
        const open = rows.filter((p) => used[at(p)]! < 1 && usable(snaps[at(p)]!, familyOf(p.model), now));
        if (open.length === 0) {
          out.dropped += 1;
          continue;
        }
        const factor = (p: Profile) => ({ m: profileM(snaps[at(p)]!, familyOf(p.model), shape, 0, now), w: 1, stepOk: stepOk(snaps[at(p)]!, now), read: 0 });
        const routed = (paced ? choosePaced(kind, level, 'glance', 0.9, open, factor) : choose(kind, level, 'glance', 0.9, open))!;
        const i = at(routed.profile);
        used[i]! += (routed.profile.cost / QUOTA[i]!) * (0.7 + 0.6 * rng.next());
        see(i, now);
        if ((kind === 'code' && level !== ('easy' as string)) || kind === 'math' || (kind === 'research' && level !== ('easy' as string))) {
          out.quality += routed.profile.iq + routed.profile.agent;
          out.matters += 1;
        }
      }
      const exhausted = used.some((u) => u >= 1);
      exhaustedThisWeek ||= exhausted;
      out.exhaustedHours += exhausted ? 1 : 0;
    }
    out.exhausted ||= exhaustedThisWeek;
    out.unused += (1 - Math.min(used[1]!, 1)) / WEEKS;
  }
  out.quality /= Math.max(out.matters, 1);
  return out;
};

test('over four weeks, pacing runs out for fewer hours than none, drops almost nothing and never trades away quality', () => {
  const on = SEEDS.map((seed) => run(seed, true));
  const off = SEEDS.map((seed) => run(seed, false));
  const mean = (all: typeof on, of: (one: (typeof on)[number]) => number): number => all.reduce((sum, one) => sum + of(one), 0) / all.length;
  const share = (all: typeof on) => mean(all, (o) => (o.exhausted ? 1 : 0));
  const median = (all: typeof on) => all.map((o) => o.unused).sort((a, b) => a - b)[Math.floor(all.length / 2)]!;
  assert.ok(mean(on, (o) => o.exhaustedHours) < mean(off, (o) => o.exhaustedHours), 'pacing must reduce exhausted hours');
  assert.ok(mean(on, (o) => o.dropped) / mean(on, (o) => o.tasks) <= 0.01, 'too many tasks found both AIs closed');
  assert.ok(share(on) <= 0.05 && share(on) <= share(off), 'an AI ran out before its reset in too many seeds');
  assert.ok(median(on) < 0.25, 'too much of the larger quota expired unused');
  assert.ok(mean(on, (o) => o.quality) >= mean(off, (o) => o.quality), 'quality of the tasks that matter');
});
