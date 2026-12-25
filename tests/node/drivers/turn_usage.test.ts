// What a turn is said to have used and cost: nothing is invented, counted twice or called complete when it is not. Ported
// from `engine/tests/turn_usage.rs`.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseClaudeMessage } from '../../../src/drivers/claude/reader.ts';
import { parseCodexNotification } from '../../../src/drivers/codex/notifications.ts';
import { turnState } from '../../../src/drivers/codex/turn-state.ts';
import type { EngineEvent } from '../../../src/drivers/contract.ts';
import { rules } from './codex-rules.ts';

type Done = Extract<EngineEvent, { type: 'done' }>;
const done = (events: readonly EngineEvent[]): Done => {
  const found = events.find((event): event is Done => event.type === 'done');
  assert.ok(found);
  return found;
};

test('work by a sub-model marks a Claude result\'s tokens incomplete and keeps its cost', () => {
  const main = { inputTokens: 4, cacheReadInputTokens: 4537, cacheCreationInputTokens: 5391, outputTokens: 483 };
  const end = done(parseClaudeMessage({
    type: 'result', subtype: 'success', total_cost_usd: 0.4,
    usage: { input_tokens: 4, cache_read_input_tokens: 4537, cache_creation_input_tokens: 5391, output_tokens: 483 },
    modelUsage: { main, fetch: { inputTokens: 25620, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, outputTokens: 1557 } },
  }));
  assert.deepEqual([end.incomplete, end.costTotalUsd, end.inputTokens], [true, 0.4, 9932]);
});

test('an aborted Claude result has no counters, and no cost is never a cost of zero', () => {
  const end = done(parseClaudeMessage({ type: 'result', subtype: 'error_during_execution', is_error: true, total_cost_usd: 0, usage: {} }));
  assert.deepEqual([end.ok, end.costTotalUsd, end.inputTokens, end.incomplete], [false, undefined, 0, false]);
  assert.equal(done(parseClaudeMessage({ type: 'result', subtype: 'success' })).costTotalUsd, undefined);
});

const codex = (model?: string) => {
  const state = turnState(false);
  if (model) state.model = model;
  const heard = (message: object) => parseCodexNotification(message, state, rules);
  const start = () => heard({ method: 'turn/started', params: { turn: { id: 't' } } });
  const end = (status = 'completed') => done(heard({ method: 'turn/completed', params: { turn: { status } } }));
  return { heard, start, end };
};
const update = (input: number, cached: number, output: number, writes = 0, prompt?: number) => ({
  method: 'thread/tokenUsage/updated',
  params: { tokenUsage: { total: { inputTokens: input, cachedInputTokens: cached, cacheWriteInputTokens: writes, outputTokens: output } as Record<string, number>, ...(prompt === undefined ? {} : { last: { inputTokens: prompt } }) } },
});
const priced = (end: Done, usd: number, partial: boolean): void => {
  assert.ok(Math.abs((end.costTotalUsd ?? Number.NaN) - usd) < 1e-10, `${end.costTotalUsd}, expected ${usd}`);
  assert.equal(end.incomplete, partial);
};

test('an interrupted Codex turn reports what arrived, and the next one does not pay for it again', () => {
  const t = codex();
  t.start();
  t.heard(update(1000, 0, 10));
  const cut = t.end('interrupted');
  assert.deepEqual([cut.ok, cut.inputTokens], [false, 1000]);
  t.start();
  t.heard(update(1800, 900, 14));
  const next = t.end();
  assert.deepEqual([next.inputTokens, next.cacheReadTokens, next.outputTokens], [800, 900, 4]);
});

test('Codex cache writes are counted for each turn, and a counter that is absent marks the turn incomplete', () => {
  const t = codex();
  t.start();
  t.heard(update(1000, 400, 10, 200));
  const first = t.end();
  assert.deepEqual([first.cacheWriteTokens, first.incomplete], [200, false]);
  t.start();
  const next = update(1500, 600, 20, 300);
  t.heard(next);
  assert.equal(t.end().cacheWriteTokens, 100);
  t.start();
  delete next.params.tokenUsage.total['cacheWriteInputTokens'];
  t.heard(next);
  assert.equal(t.end().incomplete, true);
});

test('Codex requests are priced one by one, and a repeated update or a new turn charges nothing twice', () => {
  const t = codex('gpt-6.1-sol');
  t.start();
  for (const n of [1, 2, 3]) {
    const usage = update(n * 100_000, 0, n * 1000, 0, 100_000);
    t.heard(usage);
    t.heard(usage);
  }
  priced(t.end(), 0.63, false);
  t.start();
  t.heard(update(400_000, 0, 4000, 0, 100_000));
  priced(t.end(), 0.21, false);
});

test('a long Codex request prices its cached reads, writes and output at the long tier', () => {
  const t = codex('gpt-6.1-sol');
  t.start();
  t.heard(update(100_000, 0, 1000, 0, 100_000));
  t.heard(update(400_000, 200_000, 2000, 50_000, 300_000));
  priced(t.end(), 0.715, false);
});

test('a Codex update without the size of its request gives a lower bound, marked incomplete', () => {
  const t = codex('gpt-6.1-sol');
  t.start();
  t.heard(update(300_000, 0, 1000));
  priced(t.end(), 0.61, true);
});

test('a malformed or shrunk Codex update never charges again what was already counted', () => {
  for (const bad of ['missing', 'regressed']) {
    const t = codex('gpt-6.1-sol');
    t.start();
    t.heard(update(100_000, 0, 1000, 0, 100_000));
    const invalid = update(100_000, 0, 1000, 0, 100_000);
    if (bad === 'missing') delete invalid.params.tokenUsage.total['inputTokens'];
    else invalid.params.tokenUsage.total['inputTokens'] = 0;
    t.heard(invalid);
    t.heard(update(100_000, 0, 1000, 0, 100_000));
    priced(t.end(), 0.21, true);
  }
});
