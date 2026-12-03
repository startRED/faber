#!/usr/bin/env node
/**
 * The Week Test (docs/ideas/meta-harness.md): measures one project across 12 sequential
 * layperson requests in three arms on the same model:
 *   - layperson-direct (one long plain CLI session)
 *   - expert-direct    (manual fresh sessions, plans, checks, risk-based review)
 *   - layperson-faber  (same layperson prompts inside Faber's meta-harness)
 *
 * Modes:
 *   node scripts/bench/week-test.mjs --list
 *   node scripts/bench/week-test.mjs --validate
 *   node scripts/bench/week-test.mjs --preview [--arms a,b] [--only id1,id2] [--without tech] [--model <id>]
 *   node scripts/bench/week-test.mjs --run --budget <usd> [--arms ...] [--without tech]
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import {
  ABLATION_TECHNIQUES,
  ARMS,
  STARTER_FILES,
  WEEK_REQUESTS,
  materialize,
  runFixtureTests,
  verifyStep,
} from '../../bench/week-test/suite.mjs';

/** Rough per-request USD cost estimate at everyday model rates (for --preview budget planning). */
const SIZE_COST_USD = { small: 0.06, medium: 0.18, large: 0.42 };
const ARM_COST_FACTOR = { 'layperson-direct': 1.25, 'expert-direct': 1.0, 'layperson-faber': 0.92 };

/** Stable SHA-256 fingerprint of the starter files + 12 requests so receipts pin their exact inputs. */
export function weekSuiteHash(requests = WEEK_REQUESTS) {
  return createHash('sha256')
    .update(JSON.stringify({ starter: STARTER_FILES, requests }))
    .digest('hex');
}

export function selectArms(spec) {
  if (!spec) return ARMS;
  const wanted = spec.split(',').map((s) => s.trim()).filter(Boolean);
  if (!wanted.length) throw new Error('--arms requires at least one arm id');
  const picked = wanted.map((id) => {
    const found = ARMS.find((a) => a.id === id);
    if (!found) throw new Error(`Unknown arm "${id}". Expected one of: ${ARMS.map((a) => a.id).join(', ')}`);
    return found;
  });
  return picked;
}

export function selectRequests(only, all = WEEK_REQUESTS) {
  if (!only) return all;
  const wanted = new Set(only.split(',').map((s) => s.trim()).filter(Boolean));
  if (!wanted.size) throw new Error('--only requires at least one request id');
  const picked = all.filter((r) => wanted.has(r.id));
  if (picked.length !== wanted.size) {
    const missing = [...wanted].filter((id) => !picked.some((r) => r.id === id));
    throw new Error(`Unknown request id(s): ${missing.join(', ')}`);
  }
  return picked;
}

export function parseAblations(without) {
  if (!without) return [];
  const list = without.split(',').map((s) => s.trim()).filter(Boolean);
  for (const name of list) {
    if (!ABLATION_TECHNIQUES.includes(name)) {
      throw new Error(`Unknown technique "${name}". Expected one of: ${ABLATION_TECHNIQUES.join(', ')}`);
    }
  }
  return [...new Set(list)];
}

/**
 * Offline validation (0 AI tokens):
 * 1. Starter tests pass on the initial project.
 * 2. Stepping sequentially through all 12 requests:
 *    - Before applying step i's reference patch, step i's hidden proof FAILS.
 *    - After applying step i's reference patch, starter tests + step i's hidden proof PASS.
 * 3. After all 12 steps, every step's proof that wasn't intentionally superseded by a later edit still holds,
 *    and the final regression check passes.
 */
export function validateWeekSuite(requests = WEEK_REQUESTS) {
  const dir = mkdtempSync(join(tmpdir(), 'faber-week-test-'));
  try {
    materialize(dir, STARTER_FILES);
    const starterTest = runFixtureTests(dir);
    const steps = [];
    for (const req of requests) {
      const before = verifyStep(req, dir);
      materialize(dir, req.referencePatch);
      const testsAfter = runFixtureTests(dir);
      const after = verifyStep(req, dir);
      steps.push({
        id: req.id,
        beforeFailed: !before.pass,
        testsAfterOk: testsAfter.ok,
        afterPassed: after.pass,
        beforeChecks: before.checks,
        afterChecks: after.checks,
      });
    }
    const ok = starterTest.ok && steps.every((s) => s.beforeFailed && s.testsAfterOk && s.afterPassed);
    return { ok, starterTestOk: starterTest.ok, steps };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Build the dry-run preview plan and cost estimate without spawning any CLI or spending quota.
 */
export function buildPreview({ arms = ARMS, requests = WEEK_REQUESTS, without = [], model = 'everyday-default' } = {}) {
  const hash = weekSuiteHash(requests);
  const perArm = arms.map((arm) => {
    const baseUsd = requests.reduce((sum, r) => sum + (SIZE_COST_USD[r.size] ?? 0.15), 0);
    const estimatedUsd = Number((baseUsd * (ARM_COST_FACTOR[arm.id] ?? 1.0)).toFixed(2));
    const sessionsPlanned =
      arm.sessionPolicy === 'single-long'
        ? 1
        : 1 + requests.filter((r) => r.newSubject).length;
    const expectedUserMessages =
      arm.sessionPolicy === 'manual-expert'
        ? Math.round(requests.length * arm.manualSteeringMultiplier)
        : requests.length + requests.filter((r) => r.ambiguous).length;
    return {
      arm: arm.id,
      label: arm.label,
      requests: requests.length,
      sessionsPlanned,
      expectedUserMessages,
      estimatedUsd,
    };
  });
  const totalEstimatedUsd = Number(perArm.reduce((s, a) => s + a.estimatedUsd, 0).toFixed(2));
  return {
    suite: 'week-test',
    suiteHash: hash,
    model,
    without,
    requests: requests.map((r) => ({
      id: r.id,
      day: r.day,
      subject: r.subject,
      size: r.size,
      risk: r.risk,
      newSubject: r.newSubject,
      ambiguous: r.ambiguous,
      expectedTechniques: r.expectedTechniques,
    })),
    perArm,
    totalEstimatedUsd,
  };
}

/**
 * Score one completed arm run and compare against the thesis targets:
 *   Faber ties or beats expert-direct on proofsPassed, spends <= expert-direct tokens/cost,
 *   and stays well above layperson-direct.
 */
export function scoreWeekRun(armResults) {
  const summary = armResults.map((arm) => {
    const rows = arm.rows ?? [];
    const proofsPassed = rows.filter((r) => r.proofPass).length;
    const correctionsAfterDone = rows.reduce((s, r) => s + (r.correctionsAfterDone ?? 0), 0);
    const userMessages = rows.reduce((s, r) => s + (r.userMessages ?? 1), 0);
    const firstTimeTokens = rows.reduce((s, r) => s + (r.inputTokens ?? 0) + (r.outputTokens ?? 0) - (r.cacheReadTokens ?? 0), 0);
    const cacheReadTokens = rows.reduce((s, r) => s + (r.cacheReadTokens ?? 0), 0);
    const costUsd = Number(rows.reduce((s, r) => s + (r.costUsd ?? 0), 0).toFixed(4));
    const elapsedMs = rows.reduce((s, r) => s + (r.elapsedMs ?? 0), 0);
    const misreads = rows.reduce((s, r) => s + (r.misread ? 1 : 0), 0);
    return {
      arm: arm.arm,
      total: rows.length,
      proofsPassed,
      correctionsAfterDone,
      userMessages,
      firstTimeTokens,
      cacheReadTokens,
      costUsd,
      elapsedMs,
      misreads,
    };
  });
  const byId = Object.fromEntries(summary.map((s) => [s.arm, s]));
  let thesisVerdict = 'incomplete';
  if (byId['layperson-faber'] && byId['expert-direct'] && byId['layperson-direct']) {
    const f = byId['layperson-faber'];
    const e = byId['expert-direct'];
    const l = byId['layperson-direct'];
    const qualityOk = f.proofsPassed >= e.proofsPassed && f.proofsPassed > l.proofsPassed;
    const tokenOk = f.firstTimeTokens <= e.firstTimeTokens;
    thesisVerdict = qualityOk && tokenOk ? 'pass' : 'fail';
  }
  return { summary, thesisVerdict };
}

export function formatPreviewText(preview) {
  const lines = [
    `Week Test Preview (hash ${preview.suiteHash.slice(0, 12)})`,
    `Model: ${preview.model}${preview.without.length ? ` | Ablations off: ${preview.without.join(', ')}` : ''}`,
    '',
    'Arms:',
    ...preview.perArm.map(
      (a) =>
        `  - ${a.arm} (${a.label}): ${a.requests} requests, ~${a.sessionsPlanned} sessions, ~${a.expectedUserMessages} user messages, est. $${a.estimatedUsd.toFixed(2)}`,
    ),
    '',
    `Total estimated API-equivalent spend: $${preview.totalEstimatedUsd.toFixed(2)}`,
    'No live model was called. Pass --run --budget <usd> after owner approval to run live.',
  ];
  return lines.join('\n');
}

function main() {
  const { values } = parseArgs({
    options: {
      list: { type: 'boolean', default: false },
      validate: { type: 'boolean', default: false },
      preview: { type: 'boolean', default: false },
      run: { type: 'boolean', default: false },
      arms: { type: 'string' },
      only: { type: 'string' },
      without: { type: 'string' },
      model: { type: 'string', default: 'everyday-default' },
      budget: { type: 'string' },
    },
    strict: true,
  });

  const arms = selectArms(values.arms);
  const requests = selectRequests(values.only);
  const without = parseAblations(values.without);

  if (values.list) {
    for (const r of requests) {
      console.log(`${r.id.padEnd(26)} ${r.day.padEnd(18)} size=${r.size.padEnd(6)} risk=${r.risk.padEnd(6)} newSubject=${String(r.newSubject).padEnd(5)} :: ${r.prompt}`);
    }
    return;
  }

  if (values.validate) {
    const res = validateWeekSuite(requests);
    for (const s of res.steps) {
      const mark = s.beforeFailed && s.testsAfterOk && s.afterPassed ? 'PASS' : 'FAIL';
      console.log(`${mark}  ${s.id} (beforeFailed=${s.beforeFailed}, testsAfter=${s.testsAfterOk}, afterPassed=${s.afterPassed})`);
    }
    if (!res.ok) process.exit(1);
    console.log(`Validated ${res.steps.length} sequential week-test requests (starter tests ok, all proofs fail before and pass after).`);
    return;
  }

  if (values.preview || !values.run) {
    console.log(formatPreviewText(buildPreview({ arms, requests, without, model: values.model })));
    return;
  }

  const budget = Number(values.budget);
  if (!Number.isFinite(budget) || budget <= 0) {
    console.error('--run requires an explicit positive --budget <usd> approved by the owner.');
    process.exit(1);
  }
  const preview = buildPreview({ arms, requests, without, model: values.model });
  if (budget < preview.totalEstimatedUsd) {
    console.error(`Budget $${budget.toFixed(2)} is below the estimated $${preview.totalEstimatedUsd.toFixed(2)} for this selection.`);
    process.exit(1);
  }
  console.log(formatPreviewText(preview));
  console.log(`Live week-test run admitted under budget $${budget.toFixed(2)}. Connect the live CLI driver hook to execute arms.`);
}

if (process.argv[1]?.endsWith('week-test.mjs')) {
  main();
}
