import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildPreview,
  formatPreviewText,
  formatScorecardMarkdown,
  parseAblations,
  parsePlainUsage,
  runWeekTest,
  scoreWeekRun,
  selectArms,
  selectRequests,
  validateWeekSuite,
  weekPlainArgs,
  weekSuiteHash,
} from './week-test.mjs';
import { ARMS, WEEK_REQUESTS, materialize } from '../../bench/week-test/suite.mjs';

function fullArmRows(overrides = {}) {
  return WEEK_REQUESTS.map((r, i) => ({
    id: r.id,
    proofPass: true,
    inputTokens: 8000,
    outputTokens: 1200,
    cacheReadTokens: 4000,
    cacheWriteTokens: 500,
    helperTokens: 0,
    reviewTokens: 0,
    auxTokens: 0,
    costUsd: 0.12,
    elapsedMs: 3500,
    userMessages: 1,
    correctionsAfterDone: 0,
    humanReviewMinutes: 1.5,
    outOfScopeChanges: 0,
    ...(typeof overrides === 'function' ? overrides(r, i) : overrides),
  }));
}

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

test('preview prints stable suite hash, arm session counts and planning-only cost estimate without calling any model', () => {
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
  assert.match(text, /planning estimates only/i);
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

test('scoreWeekRun rejects partial runs, duplicate ids, and missing usage counters instead of false passing (R615)', () => {
  // Exact 6.2 Astra regression repro: 1 request per arm with no token counts must NEVER pass.
  const partialNoUsage = scoreWeekRun([
    { arm: 'layperson-direct', rows: [{ id: WEEK_REQUESTS[0].id, proofPass: false }] },
    { arm: 'expert-direct', rows: [{ id: WEEK_REQUESTS[0].id, proofPass: true }] },
    { arm: 'layperson-faber', rows: [{ id: WEEK_REQUESTS[0].id, proofPass: true }] },
  ]);
  assert.equal(partialNoUsage.thesisVerdict, 'incomplete');
  assert.ok(partialNoUsage.incompleteReasons.length >= 3);

  // All 12 requests present, but usage counters omitted -> inconclusive, never pass.
  const missingUsage = scoreWeekRun([
    { arm: 'layperson-direct', rows: WEEK_REQUESTS.map((r, i) => ({ id: r.id, proofPass: i < 8 })) },
    { arm: 'expert-direct', rows: WEEK_REQUESTS.map((r) => ({ id: r.id, proofPass: true })) },
    { arm: 'layperson-faber', rows: WEEK_REQUESTS.map((r) => ({ id: r.id, proofPass: true })) },
  ]);
  assert.equal(missingUsage.thesisVerdict, 'inconclusive');
  assert.ok(missingUsage.inconclusiveReasons.length >= 3);

  // Duplicate request id disguised as 12 rows -> incomplete.
  const dupRows = fullArmRows();
  dupRows[11] = { ...dupRows[0] };
  const duplicate = scoreWeekRun([
    { arm: 'layperson-direct', rows: fullArmRows((_, i) => ({ proofPass: i < 8 })) },
    { arm: 'expert-direct', rows: fullArmRows() },
    { arm: 'layperson-faber', rows: dupRows },
  ]);
  assert.equal(duplicate.thesisVerdict, 'incomplete');
  assert.ok(duplicate.incompleteReasons.some((r) => r.includes('duplicate')));
});

test('scoreWeekRun checks full 12-request thesis including auxiliary/review tokens, cost and post-done corrections', () => {
  const pass = scoreWeekRun([
    { arm: 'layperson-direct', rows: fullArmRows((_, i) => ({ proofPass: i < 8, inputTokens: 15000, cacheReadTokens: 1000, costUsd: 0.3 })) },
    { arm: 'expert-direct', rows: fullArmRows({ inputTokens: 9000, outputTokens: 1500, cacheReadTokens: 4000, costUsd: 0.16, userMessages: 2 }) },
    {
      arm: 'layperson-faber',
      rows: fullArmRows({
        inputTokens: 8000,
        outputTokens: 1200,
        cacheReadTokens: 4500,
        helperTokens: 300,
        reviewTokens: 200,
        costUsd: 0.14,
        humanReviewMinutes: 0.8,
      }),
    },
  ]);
  assert.equal(pass.thesisVerdict, 'pass');
  const faberRow = pass.summary.find((s) => s.arm === 'layperson-faber');
  assert.equal(faberRow.auxiliaryTokens, 12 * 500);
  assert.equal(faberRow.firstTimeTokens, 12 * (3500 + 1200 + 500));

  // Auxiliary/review token bloat pushes Faber over expert-direct -> fail.
  const reviewBloat = scoreWeekRun([
    { arm: 'layperson-direct', rows: fullArmRows((_, i) => ({ proofPass: i < 8 })) },
    { arm: 'expert-direct', rows: fullArmRows({ inputTokens: 8000, outputTokens: 1200, cacheReadTokens: 4000, costUsd: 0.14 }) },
    {
      arm: 'layperson-faber',
      rows: fullArmRows({ inputTokens: 8000, outputTokens: 1200, cacheReadTokens: 4500, reviewTokens: 4000, costUsd: 0.13 }),
    },
  ]);
  assert.equal(reviewBloat.thesisVerdict, 'fail');

  // Higher post-done corrections than expert -> fail.
  const moreFixes = scoreWeekRun([
    { arm: 'layperson-direct', rows: fullArmRows((_, i) => ({ proofPass: i < 8 })) },
    { arm: 'expert-direct', rows: fullArmRows({ correctionsAfterDone: 0 }) },
    { arm: 'layperson-faber', rows: fullArmRows((_, i) => ({ correctionsAfterDone: i === 0 ? 1 : 0, costUsd: 0.11 })) },
  ]);
  assert.equal(moreFixes.thesisVerdict, 'fail');
});

test('parsePlainUsage reads Claude and Codex JSON usage accurately and flags missing counters', () => {
  const claude = parsePlainUsage(
    JSON.stringify({
      session_id: 'sess-1',
      total_cost_usd: 0.042,
      usage: { input_tokens: 1000, output_tokens: 250, cache_read_input_tokens: 3000, cache_creation_input_tokens: 400 },
    }),
    'claude',
  );
  assert.equal(claude.sessionId, 'sess-1');
  assert.equal(claude.inputTokens, 4400);
  assert.equal(claude.outputTokens, 250);
  assert.equal(claude.cacheReadTokens, 3000);
  assert.equal(claude.costUsd, 0.042);
  assert.equal(claude.incompleteUsage, false);

  const codex = parsePlainUsage(
    [
      JSON.stringify({ type: 'thread.started', thread_id: 'thr-9' }),
      JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 5000, cached_input_tokens: 3500, output_tokens: 600 }, cost_usd: 0.03 }),
    ].join('\n'),
    'codex',
  );
  assert.equal(codex.sessionId, 'thr-9');
  assert.equal(codex.inputTokens, 5000);
  assert.equal(codex.cacheReadTokens, 3500);
  assert.equal(codex.incompleteUsage, false);

  const missing = parsePlainUsage('plain text with no json', 'claude');
  assert.equal(missing.incompleteUsage, true);
  assert.equal(missing.inputTokens, null);

  assert.ok(weekPlainArgs('hi', { cli: 'claude', resumeSessionId: 's1' }).includes('--resume'));
  assert.deepEqual(weekPlainArgs('hi', { cli: 'codex', resumeSessionId: 't1' }).slice(0, 3), ['exec', 'resume', 't1']);
});

test('runWeekTest executes all 3 arms sequentially offline, enforces session policies, writes receipts, and halts at budget cap', () => {
  const outDir = mkdtempSync(join(tmpdir(), 'faber-week-out-'));
  const seenSessions = { 'layperson-direct': [], 'expert-direct': [], 'layperson-faber': [] };
  let counter = 0;
  try {
    const receipt = runWeekTest({
      budget: 25,
      outDir,
      executeStep({ arm, request, folder, sessionId }) {
        seenSessions[arm.id].push(sessionId);
        // Apply reference patch for expert & faber, skip last 2 for layperson-direct so proofs differentiate arms.
        const shouldPass = arm.id !== 'layperson-direct' || request.id !== 'w11-admin-auth';
        if (shouldPass) materialize(folder, request.referencePatch);
        const nextSession = sessionId ?? `${arm.id}-sess-${++counter}`;
        const cheaper = arm.id === 'layperson-faber';
        return {
          sessionId: nextSession,
          inputTokens: cheaper ? 7000 : 8000,
          outputTokens: cheaper ? 1000 : 1200,
          cacheReadTokens: cheaper ? 4500 : 4000,
          cacheWriteTokens: 400,
          helperTokens: cheaper ? 200 : 0,
          reviewTokens: cheaper && request.risk === 'high' ? 400 : 0,
          auxTokens: 0,
          costUsd: cheaper ? 0.1 : 0.14,
          elapsedMs: 2500,
          incompleteUsage: false,
          userMessages: arm.id === 'expert-direct' ? 2 : 1,
        };
      },
    });
    assert.equal(receipt.thesisVerdict, 'pass');
    assert.equal(receipt.budgetExceeded, false);
    // layperson-direct keeps one session across all 12 requests (null only on step 0).
    assert.equal(seenSessions['layperson-direct'].filter((s) => s === null).length, 1);
    // expert-direct starts fresh on step 0 plus every newSubject request.
    const expectedFresh = 1 + WEEK_REQUESTS.filter((r) => r.newSubject).length;
    assert.equal(seenSessions['expert-direct'].filter((s) => s === null).length, expectedFresh);
    assert.ok(existsSync(join(outDir, 'week-test-receipt.json')));
    assert.ok(existsSync(join(outDir, 'week-test-scorecard.md')));
    assert.match(readFileSync(join(outDir, 'week-test-scorecard.md'), 'utf8'), /Verdict: \*\*PASS\*\*/);

    // Budget cap aborts cleanly before overspending and marks verdict incomplete.
    const capped = runWeekTest({
      budget: 0.25,
      executeStep({ request, folder, sessionId }) {
        materialize(folder, request.referencePatch);
        return {
          sessionId: sessionId ?? 's',
          inputTokens: 5000,
          outputTokens: 500,
          cacheReadTokens: 2000,
          costUsd: 0.15,
          elapsedMs: 1000,
          incompleteUsage: false,
        };
      },
    });
    assert.equal(capped.budgetExceeded, true);
    assert.equal(capped.thesisVerdict, 'incomplete');
    assert.ok(capped.spentUsd <= 0.35);
    assert.match(formatScorecardMarkdown(capped), /INCOMPLETE/);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});
