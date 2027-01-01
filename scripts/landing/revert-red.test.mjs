import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decide, failureAction, notice, pullRequest, revertMessage, revertsOf, parentGate } from './revert-red.mjs';

test('only a red commit on a green parent gate, not fixed later, is reverted', () => {
  const input = { subject: 'fix: a', parentGate: 'success', reverted: false, fixedLater: false, runnerUnavailable: false };
  assert.equal(decide(input), 'revert');
  for (const parentGate of [null, 'cancelled', 'failure']) assert.equal(decide({ ...input, parentGate }), 'wait');
  assert.equal(decide({ ...input, reverted: true }), 'stale');
  assert.equal(decide({ ...input, fixedLater: true }), 'stale');
  assert.equal(decide({ ...input, runnerUnavailable: true }), 'skip');
  assert.equal(decide({ ...input, subject: 'Revert previous' }), 'skip');
  assert.equal(decide({ ...input, subject: 'revert: previous' }), 'skip');
});
test('a revert is found by its trailer or by git revert\'s own line', () => {
  assert.equal(revertsOf('revert: x\n\nReverts: abc\n\0other\0', 'abc'), true);
  assert.equal(revertsOf('Revert "x"\n\nThis reverts commit abc.\n\0', 'abc'), true);
  assert.equal(revertsOf('fix: y\n\nReverts: abcd\n\0', 'abc'), false);
});
test('messages preserve the run, commit and optional pull request', () => {
  assert.equal(pullRequest('fix: a\n\nPull-request: #42\n'), '42');
  assert.equal(pullRequest('fix: a'), undefined);
  assert.equal(revertMessage('fix: a', 'abc', 'url'), 'revert: fix: a\n\nFailed run: url\n\nReverts: abc\n');
  assert.match(notice('abc', 'url'), /abc was reverted/);
  assert.match(notice('abc', 'url'), /node scripts\/ship\.mjs/);
});

test('only confirmed required failures identify a culprit', () => {
  const job = (name, conclusion = 'failure') => ({ name, conclusion, runner_id: 1, steps: [{ conclusion }] });
  assert.equal(failureAction([job('docs', 'cancelled')]), 'skip');
  assert.equal(failureAction([job('docs', 'timed_out')]), 'skip');
  assert.equal(failureAction([job('docs', null)]), 'skip');
  assert.equal(failureAction([{ ...job('docs'), runner_id: null, steps: [] }]), 'skip');
  assert.equal(failureAction([{ ...job('docs'), steps: [] }]), 'skip');
  assert.equal(failureAction([job('Screen scenarios (1/4)')]), 'revert');
  assert.equal(failureAction([job('Lint, types, docs, build')]), 'revert');
  assert.equal(failureAction([job('Lint, types, docs, build'), job('Screen scenarios (1/4)', 'cancelled')]), 'revert');
  assert.equal(failureAction([job('Screen scenarios (1/4)', 'cancelled'), job('docs', 'timed_out')]), 'skip');
});

test('a red job of ci.yml, whichever the gate waits for, names a culprit', () => {
  const ci = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const needs = /\n  gate:\n    needs: \[([^\]]+)\]/.exec(ci)[1].split(', ');
  for (const id of needs) {
    const block = new RegExp(`\\n  ${id}:\\n((?:    .*\\n|\\n)*)`).exec(ci)[1];
    const name = (/^    name: (.*)$/m.exec(block)?.[1] ?? id).replace('${{ matrix.part }}', '1');
    assert.equal(failureAction([{ name, conclusion: 'failure', runner_id: 1, steps: [{ conclusion: 'failure' }] }]), 'revert', name);
  }
});

test('a commit on top of a revert is judged by the green commit the revert went back to', () => {
  const gates = { good: 'success', bad: 'failure' };
  const gate = (sha) => gates[sha] ?? null;
  assert.equal(parentGate('back t1\nbad t2\ngood t1\n', gate), 'success');
  assert.equal(parentGate('back t3\nbad t2\ngood t1\n', gate), null, 'another landing in between was never checked');
  assert.equal(parentGate('bad t2\ngood t1\n', gate), 'failure');
});
