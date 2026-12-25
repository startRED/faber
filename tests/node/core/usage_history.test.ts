import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromMessage, Meter, partRows, start, type SavedUsage } from '../../../src/core/usage_history.ts';

const HOUR = 3_600_000;

test('the range is exact and the cache share is weighted over replies that reported counts', () => {
  const end = 100 * HOUR;
  const meter = new Meter('24h', end, null);
  meter.add({ id: 'project-thread', projectId: 'p1', messages: [
    { role: 'assistant', at: end - 24 * HOUR - 1, inputTokens: 800 },
    { role: 'assistant', at: end - 24 * HOUR, vendor: 'claude', inputTokens: 100, outputTokens: 10, cacheReadTokens: 100, costUsd: 0.03 },
    { role: 'assistant', at: end, vendor: 'claude', inputTokens: 900, outputTokens: 10, cacheReadTokens: 0, costUsd: 0.07 },
    { role: 'assistant', at: end, vendor: 'claude', inputTokens: 1400, outputTokens: 20 },
    { role: 'user', at: end, inputTokens: 1000 },
  ] });
  const report = meter.finish();
  assert.deepEqual([report.total.inputTokens, report.total.cacheHitShare, report.total.unpricedReplies, report.total.partialReplies], [2400, 0.1, 1, 1]);
  assert.equal(report.rows[0]?.projectId, 'p1');
  assert.ok(!('parts' in report));
});

const blended: SavedUsage = { id: 'c1', messages: [{ role: 'assistant', at: 76 * HOUR, vendor: 'claude', inputTokens: 100, costUsd: 0.5,
  acts: [{ kind: 'helper', actor: { who: 'ai', vendor: 'codex', role: 'helper' } }] }] };

test('old cross-provider totals appear once as unattributed instead of being split by guess', () => {
  const all = new Meter('7d', 100 * HOUR, null);
  all.add(blended);
  const report = all.finish();
  assert.deepEqual([report.total.apiValueUsd, report.total.mixedReplies, report.rows[0]?.vendor, report.rows[0]?.projectId], [0.5, 1, null, null]);
  const claude = new Meter('7d', 100 * HOUR, 'claude');
  claude.add(blended);
  assert.equal(claude.finish().total.replies, 0);
});

test('rows come in the order Rust keeps them, and a range never starts before zero', () => {
  const meter = new Meter('90d', 10, null);
  assert.equal(start('90d', 10), 0);
  for (const [vendor, projectId] of [['codex', null], ['claude', '\u{1F600}'], ['claude', '\uE000'], ['claude', null], [null, 'z']] as const) {
    const by = vendor ? { vendor } : {};
    meter.add({ id: 'x', projectId, messages: [{ role: 'assistant', at: 5, ...by }, { role: 'assistant', at: 0, ...by }] });
  }
  assert.deepEqual(meter.finish().rows.map((r) => [r.vendor, r.projectId]),
    [[null, 'z'], ['claude', null], ['claude', '\uE000'], ['claude', '\u{1F600}'], ['codex', null]]);
});

test('a reply with counts but no cost is priced from the table', () => {
  const meter = new Meter('24h', HOUR, null);
  meter.add({ id: 'a', messages: [{ role: 'assistant', at: 1, model: 'gemini-4-neon', inputTokens: 1_000_000, outputTokens: 100_000, costUsd: -1 }] });
  assert.equal(meter.finish().total.apiValueUsd, 4.5);
});

test('only helper acts are kept, and parts sort by cost then calls', () => {
  const kept = fromMessage({ id: 'm', role: 'assistant', text: '', at: 1, acts: [
    { kind: 'helper', actor: { who: 'faber' }, what: 'x' },
    { kind: 'route', actor: { who: 'faber' }, what: 'y' },
  ] });
  assert.equal(kept.acts!.length, 1);
  const [rows, overhead] = partRows({
    review: { calls: 1, apiValueUsd: 1, unmetered: 0 },
    main: { calls: 1, apiValueUsd: 5, unmetered: 0 },
    title: { calls: 2, apiValueUsd: 1, unmetered: 1 },
    plan: { calls: 0, apiValueUsd: 9, unmetered: 0 },
    router: { calls: 1, apiValueUsd: 1, unmetered: 0 },
  });
  assert.deepEqual(rows.map((r) => r.part), ['main', 'title', 'router', 'review']);
  assert.equal(overhead, 3);
});
