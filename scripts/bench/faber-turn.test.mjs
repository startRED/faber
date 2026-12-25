import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spentSince } from './faber.mjs';
import { receiptOf, replyMs, sumTokens, turnOptions } from './faber-turn.mjs';

const options = (...more) => turnOptions(['--folder', '.', '--prompt-file', 'prompt', ...more]);

test('a limit or an option nobody meant starts no run', () => {
  for (const cap of ['NaN', 'inf', '0', '-1', '--check-only']) assert.throws(() => options(`--per-run-usd=${cap}`), undefined, cap);
  for (const wrong of [['--per-run-usd'], ['--timeout-secs', '0'], ['--per-run-usdd', '1'], ['extra'], ['--per-run-usd', '10', '--per-run-usd', '0'], ['--vendor', 'other'], ['--effort', 'max']]) {
    assert.throws(() => options(...wrong), undefined, wrong.join(' '));
  }
  assert.throws(() => turnOptions(['--folder', '.']), /--prompt-file/);
  assert.equal(options('--per-run-usd', '0.50').capUsd, 0.5);
  assert.equal(options('--conversation-id', 'conv-42').conversationId, 'conv-42');
});

test('missing counts and times leave the sum unknown, never low, and a zero stays a zero', () => {
  const whole = { inputTokens: 1200, outputTokens: 300, cacheReadTokens: 800, cacheWriteTokens: 100, took: 250 };
  assert.deepEqual(sumTokens([whole, { inputTokens: 1, outputTokens: 0 }]), { inputTokens: 1201, outputTokens: 300, cacheReadTokens: 800, cacheWriteTokens: 100, incompleteUsage: false });
  for (const replies of [[], [whole, { inputTokens: 500 }]]) assert.deepEqual([sumTokens(replies).inputTokens, sumTokens(replies).incompleteUsage], [null, true]);
  assert.deepEqual([replyMs([]), replyMs([{ took: 0 }]), replyMs([whole, { took: 500 }]), replyMs([whole, {}])], [null, 0, 750, null]);
  assert.equal(spentSince({ usd: 1, unpriced: 0 }, { usd: 1.5, unpriced: 0 }), 0.5);
  assert.equal(spentSince({ usd: 1, unpriced: 0 }, { usd: 1.5, unpriced: 1 }), null, 'work with no price is unknown, never free');
});

test('done is claimed only by a finished, unlabelled conclusion that nothing cut', () => {
  const done = { status: 'done', text: 'x'.repeat(1200), wrapUp: { recap: '', outcome: 'done' }, proofAsks: 1 };
  const free = { capped: false, timedOut: false };
  assert.equal(receiptOf([done], free).claimedDone, true);
  assert.equal(receiptOf([done], free).replyTail.length, 1000);
  assert.equal(receiptOf([done, done], free).proofAsks, 2);
  assert.equal(receiptOf([done], { ...free, capped: true }).claimedDone, false);
  assert.equal(receiptOf([done], { ...free, timedOut: true }).claimedDone, false);
  assert.equal(receiptOf([{ ...done, wrapUp: { ...done.wrapUp, proof: { labelled: true } } }], free).claimedDone, false);
  const stuck = receiptOf([{ ...done, checks: { state: 'needsYou' } }], free);
  assert.deepEqual([stuck.claimedDone, stuck.needsYou, stuck.checksState], [false, true, 'needs_you']);
  assert.deepEqual([receiptOf([], free).status, receiptOf([], free).turns], ['none', 0]);
});
