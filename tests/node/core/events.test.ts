import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as e from '../../../src/core/events.ts';

test('an unknown ending word is logged once and the list is bounded', () => {
  const unseen = e.unseenWords();
  assert.ok(unseen('a_word') && !unseen('a_word'));
  assert.ok(unseen('x'.repeat(200)) && !unseen('x'.repeat(200)));
  for (let n = 0; n < 128; n++) unseen(`bounded_${n}`);
  assert.equal(unseen('one_more'), false);
});

test('the subtype says why when the terminal reason is unknown', () => {
  const logged: string[] = [];
  const why = (a: string | null, b: string | null) => e.failureReason(a, b, (w) => logged.push(w));
  assert.equal(why('future_word', 'error_max_turns'), 'reason.turnLimit');
  assert.equal(why('completed', 'error_max_budget_usd'), 'reason.budget');
  assert.equal(why('completed', 'success'), 'reason.failed');
  assert.equal(why(null, 'api_error'), 'reason.failed');
  assert.deepEqual(logged, []);
  assert.equal(why('future_word', 'future_subtype'), 'reason.other');
  assert.equal(why(null, ''), 'reason.other');
  assert.deepEqual(logged, ['future_word', 'future_subtype']);
  assert.equal(e.terminalReason('constructor'), 'reason.other');
});

test('capabilities come only from a whole init message', () => {
  assert.deepEqual(e.capabilitiesFromInit({ type: 'system', subtype: 'init', capabilities: ['a'] }), ['a']);
  assert.equal(e.capabilitiesFromInit({ type: 'system', subtype: 'init', capabilities: ['a', 1] }), null);
  assert.equal(e.capabilitiesFromInit({ type: 'system', capabilities: [] }), null);
});
