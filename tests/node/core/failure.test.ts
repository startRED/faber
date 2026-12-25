import { test } from 'node:test';
import assert from 'node:assert/strict';
import { at } from '../../../src/core/at.ts';
import { readFileSync } from 'node:fs';
import * as f from '../../../src/core/failure.ts';

test('retry delays are bounded and other failures do not retry', () => {
  const delays = (kind: f.Failure) => [0, 1, 2, 3, 4, 5].map((n) => f.overloadRetryDelay(kind, n));
  assert.deepEqual(delays('overloaded'), [2000, 4000, 8000, 16000, 30000, null]);
  assert.deepEqual(delays('connection'), [5000, 15000, 60000, 120000, 300000, null]);
  for (const kind of ['limit', 'rateLimit', 'signIn', 'rejected', 'cliTooOld', 'contextFull'] as const) assert.equal(f.overloadRetryDelay(kind, 0), null);
});

test('only a family limit names a family', () => {
  for (const [words, family] of [
    ["You've hit your Opus limit · resets 3:45pm", 'opus'], ["You've hit your Sonnet limit", 'sonnet'],
    ['Fable 5.1 limit reached · continuing on Fable 5.1 uses usage credits', 'fable'], ["You've hit your session limit · resets 3:45pm", null],
    ["You've hit your limit", null], ['usage_limit_reached', null], ['out of credits', null],
  ] as const) {
    assert.ok(f.planLimit(words), words);
    assert.equal(f.limitedFamily(words), family, words);
  }
  for (const words of ["You've hit your rate limit", "You've hit your fast limit · resets in 5m", 'Context limit reached']) assert.ok(!f.planLimit(words), words);
});

test('the API names a failure before loose words do, and Codex names its own', () => {
  assert.equal(f.fromText('API Error: 400 invalid_request_error: network connection error is not supported'), 'rejected');
  assert.equal(f.fromText('API Error: 529 {"type":"overloaded_error"}'), 'overloaded');
  assert.equal(f.fromText('Server is temporarily limiting requests (not your usage limit)'), 'rateLimit');
  assert.equal(f.fromText('socket hang up'), 'connection');
  assert.equal(f.fromText('something else'), null);
  assert.equal(f.fromCodex('usageLimitExceeded'), 'limit');
  assert.equal(f.fromCodex({ responseStreamDisconnected: { httpStatusCode: 503 } }), 'overloaded');
  assert.equal(f.fromCodex({ httpConnectionFailed: {} }), 'connection');
  for (const other of ['other', 'constructor', {}, 3, null]) assert.equal(f.fromCodex(other), null);
  assert.equal(f.reason('reason.failed', 'signIn'), 'reason.fail.signIn');
  assert.equal(f.reason('reason.stopped', 'signIn'), 'reason.stopped');
  assert.equal(f.reason('reason.other', null), 'reason.other');
});

test('every phrase of the Rust source is in the lists', () => {
  const rust = readFileSync(new URL('../../../engine-core/src/failure.rs', import.meta.url), 'utf8').split('#[cfg(test)]', 1).join('');
  const ts = readFileSync(new URL('../../../src/core/failure.ts', import.meta.url), 'utf8');
  for (const m of rust.matchAll(/^\s+"([^"\\]*)",$/gm)) assert.ok(ts.includes(at(m, 1)), at(m, 1));
});
