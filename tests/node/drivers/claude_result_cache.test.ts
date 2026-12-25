// How the prompt of a finished Claude turn splits between the cache and the rest.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseClaudeMessage } from '../../../src/drivers/claude/reader.ts';

test('a Claude result splits the cache numbers and keeps the cumulative cost', () => {
  const usage = {
    input_tokens: 4, cache_read_input_tokens: 4537, cache_creation_input_tokens: 5391, output_tokens: 483,
    cache_creation: { ephemeral_1h_input_tokens: 5391, ephemeral_5m_input_tokens: 0 },
  };
  const modelUsage = { main: { inputTokens: 4, cacheReadInputTokens: 4537, cacheCreationInputTokens: 5391, outputTokens: 483 } };
  const done = parseClaudeMessage({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.0123, usage, modelUsage }).find((e) => e.type === 'done');
  assert.ok(done?.type === 'done');
  assert.deepEqual([done.inputTokens, done.cacheReadTokens, done.cacheWriteTokens, done.cacheWrite1hTokens], [9932, 4537, 5391, 5391]);
  assert.deepEqual([done.costTotalUsd, done.incomplete], [0.0123, false]);
});
