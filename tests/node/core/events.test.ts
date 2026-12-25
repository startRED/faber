import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as e from '../../../src/core/events.ts';

test('the subtype says why, and an unknown ending word is logged once, cut, in a bounded list', (t) => {
  const logged: string[] = [];
  t.mock.method(console, 'error', (line: string) => logged.push(line));
  assert.equal(e.failureReason('future_word', 'error_max_turns'), 'reason.turnLimit');
  assert.equal(e.failureReason('completed', 'error_max_budget_usd'), 'reason.budget');
  assert.equal(e.failureReason('completed', 'success'), 'reason.failed');
  assert.equal(e.failureReason(undefined, 'api_error'), 'reason.failed');
  assert.equal(logged.length, 0);
  assert.equal(e.failureReason('future_word', 'future_subtype'), 'reason.other');
  assert.equal(e.failureReason('future_word', ''), 'reason.other');
  assert.equal(logged.length, 2);
  e.failureReason('x'.repeat(200));
  e.failureReason('x'.repeat(201));
  assert.equal(logged.length, 3);
  assert.ok(!logged[2]?.includes('x'.repeat(81)));
  for (let n = 0; n < 128; n++) e.failureReason(`bounded_${n}`);
  assert.equal(logged.length, 64);
  assert.equal(e.terminalReason('constructor'), 'reason.other');
});
