import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPreview,
  formatPreviewText,
  parseAblations,
  scoreWeekRun,
  selectArms,
  selectRequests,
  validateWeekSuite,
  weekSuiteHash,
} from './week-test.mjs';
import { ARMS, WEEK_REQUESTS } from '../../bench/week-test/suite.mjs';

test('week test holds 12 sequential layperson requests covering subject switches, bugs, pauses, ambiguity and high risk', () => {
  assert.equal(WEEK_REQUESTS.length, 12);
  const ids = new Set(WEEK_REQUESTS.map((r) => r.id));
  assert.equal(ids.size, 12);
  assert.ok(WEEK_REQUESTS.some((r) => r.newSubject), 'must test subject switches');
  assert.ok(WEEK_REQUESTS.some((r) => r.ambiguous), 'must test ambiguous requests');
  assert.ok(WEEK_REQUESTS.some((r) => r.pauseDaysBefore > 0), 'must test returning after a pause');
  assert.ok(WEEK_REQUESTS.some((r) => r.risk === 'high'), 'must test high-risk cross-maker review');
  assert.ok(WEEK_REQUESTS.some((r) => r.size === 'small' && r.risk === 'low'), 'must test zero-overhead small edits');
  assert.equal(ARMS.length, 3);
});

test('offline week-test validation: every sequential proof fails before its step and passes after its reference patch', () => {
  const result = validateWeekSuite();
  assert.equal(result.starterTestOk, true);
  assert.equal(result.steps.length, 12);
  for (const step of result.steps) {
    assert.equal(step.beforeFailed, true, `${step.id} should fail before patch`);
    assert.equal(step.testsAfterOk, true, `${step.id} fixture tests should stay green after patch`);
    assert.equal(step.afterPassed, true, `${step.id} hidden proof should pass after patch`);
  }
  assert.equal(result.ok, true);
});

test('preview prints stable suite hash, arm session counts and estimated cost without calling any model', () => {
  const preview = buildPreview();
  assert.equal(preview.suiteHash, weekSuiteHash());
  assert.equal(preview.perArm.length, 3);
  const direct = preview.perArm.find((a) => a.arm === 'layperson-direct');
  const expert = preview.perArm.find((a) => a.arm === 'expert-direct');
  const faber = preview.perArm.find((a) => a.arm === 'layperson-faber');
  assert.equal(direct.sessionsPlanned, 1);
  assert.ok(expert.sessionsPlanned > 1, 'expert arm opens fresh sessions on subject switches');
  assert.ok(expert.expectedUserMessages > faber.expectedUserMessages, 'expert arm requires more manual steering');
  assert.ok(preview.totalEstimatedUsd > 0);
  const text = formatPreviewText(preview);
  assert.match(text, /No live model was called/);
});

test('selectArms, selectRequests and parseAblations reject unknown values', () => {
  assert.equal(selectArms('layperson-faber').length, 1);
  assert.throws(() => selectArms('unknown-arm'));
  assert.equal(selectRequests('w01-booking-page,w11-admin-auth').length, 2);
  assert.throws(() => selectRequests('w99-missing'));
  assert.deepEqual(parseAblations('risk-review,brevity,risk-review'), ['risk-review', 'brevity']);
  assert.throws(() => parseAblations('made-up-technique'));
});

test('scoreWeekRun checks the meta-harness thesis verdict against expert and layperson direct arms', () => {
  const pass = scoreWeekRun([
    {
      arm: 'layperson-direct',
      rows: [
        { proofPass: true, inputTokens: 10000, outputTokens: 2000, cacheReadTokens: 2000, costUsd: 0.25, elapsedMs: 5000 },
        { proofPass: false, inputTokens: 20000, outputTokens: 3000, cacheReadTokens: 2000, costUsd: 0.45, elapsedMs: 9000 },
      ],
    },
    {
      arm: 'expert-direct',
      rows: [
        { proofPass: true, inputTokens: 8000, outputTokens: 1500, cacheReadTokens: 4000, costUsd: 0.15, elapsedMs: 4000, userMessages: 2 },
        { proofPass: true, inputTokens: 9000, outputTokens: 1500, cacheReadTokens: 4000, costUsd: 0.16, elapsedMs: 4200, userMessages: 2 },
      ],
    },
    {
      arm: 'layperson-faber',
      rows: [
        { proofPass: true, inputTokens: 7500, outputTokens: 1200, cacheReadTokens: 4500, costUsd: 0.13, elapsedMs: 3800, userMessages: 1 },
        { proofPass: true, inputTokens: 8000, outputTokens: 1200, cacheReadTokens: 4500, costUsd: 0.14, elapsedMs: 3900, userMessages: 1 },
      ],
    },
  ]);
  assert.equal(pass.thesisVerdict, 'pass');

  const overspent = scoreWeekRun([
    { arm: 'layperson-direct', rows: [{ proofPass: false, inputTokens: 5000, outputTokens: 1000, cacheReadTokens: 0 }] },
    { arm: 'expert-direct', rows: [{ proofPass: true, inputTokens: 5000, outputTokens: 1000, cacheReadTokens: 2000 }] },
    { arm: 'layperson-faber', rows: [{ proofPass: true, inputTokens: 12000, outputTokens: 2000, cacheReadTokens: 1000 }] },
  ]);
  assert.equal(overspent.thesisVerdict, 'fail');
});
