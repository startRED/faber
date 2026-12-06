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
 *     [--plain claude|codex] [--vendor claude|codex|auto] [--model <id>] [--effort <level>]
 *     [--timeout-secs 300] [--out <dir>]
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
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
import { parseCargoExecutable, parseFaberOutput, windowsPlainCommand } from './done-gate.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Planning-only per-request USD estimates for --preview (never treated as measured results). */
const SIZE_COST_USD = { small: 0.06, medium: 0.18, large: 0.42 };
const ARM_COST_FACTOR = { 'layperson-direct': 1.25, 'expert-direct': 1.0, 'layperson-faber': 0.92 };
const REQUIRED_ARMS = ['layperson-direct', 'expert-direct', 'layperson-faber'];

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
  return wanted.map((id) => {
    const found = ARMS.find((a) => a.id === id);
    if (!found) throw new Error(`Unknown arm "${id}". Expected one of: ${ARMS.map((a) => a.id).join(', ')}`);
    return found;
  });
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
 * Build the dry-run preview plan and planning cost estimate without spawning any CLI or spending quota.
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

function isNonNegativeNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function rowUsageMeasured(row) {
  return (
    row.incompleteUsage !== true
    && isNonNegativeNumber(row.inputTokens)
    && isNonNegativeNumber(row.outputTokens)
    && isNonNegativeNumber(row.cacheReadTokens)
    && isNonNegativeNumber(row.costUsd)
    && isNonNegativeNumber(row.elapsedMs)
  );
}

/**
 * Score a week-test run strictly (R615):
 * - Requires all 3 arms covering the exact same set of expected request IDs (default: all 12 WEEK_REQUESTS),
 *   with no missing, duplicate, or unknown IDs; otherwise verdict is 'incomplete'.
 * - Requires measured usage counters (input/output/cache tokens, costUsd, elapsedMs) on every row and > 0
 *   total tokens per arm; otherwise verdict is 'inconclusive' (never 'pass').
 * - Counts auxiliary, helper, and review tokens in total/first-time token accounting and records human review
 *   minutes and out-of-scope edits alongside proofs, cost, and time.
 */
export function scoreWeekRun(armResults, { expectedIds = WEEK_REQUESTS.map((r) => r.id) } = {}) {
  const expectedSet = new Set(expectedIds);
  const incompleteReasons = [];
  const inconclusiveReasons = [];

  const summary = (armResults ?? []).map((arm) => {
    const rows = arm.rows ?? [];
    const seenIds = new Set();
    const duplicateIds = [];
    const unknownIds = [];
    const missingIdRows = [];
    for (let i = 0; i < rows.length; i += 1) {
      const id = rows[i]?.id;
      if (typeof id !== 'string' || !id.trim()) {
        missingIdRows.push(i);
        continue;
      }
      if (!expectedSet.has(id)) unknownIds.push(id);
      if (seenIds.has(id)) duplicateIds.push(id);
      seenIds.add(id);
    }
    const missingIds = expectedIds.filter((id) => !seenIds.has(id));
    const complete =
      expectedIds.length > 0
      && rows.length === expectedIds.length
      && missingIds.length === 0
      && duplicateIds.length === 0
      && unknownIds.length === 0
      && missingIdRows.length === 0;

    if (!complete) {
      const details = [];
      if (missingIds.length) details.push(`missing ${missingIds.length}/${expectedIds.length} request(s)`);
      if (duplicateIds.length) details.push(`duplicate id(s): ${duplicateIds.join(', ')}`);
      if (unknownIds.length) details.push(`unknown id(s): ${unknownIds.join(', ')}`);
      if (missingIdRows.length) details.push(`${missingIdRows.length} row(s) missing request id`);
      incompleteReasons.push(`${arm.arm}: ${details.join('; ') || 'incomplete request set'}`);
    }

    const unmeasuredRows = rows.filter((r) => !rowUsageMeasured(r)).length;
    const inputTokens = rows.reduce((s, r) => s + (isNonNegativeNumber(r.inputTokens) ? r.inputTokens : 0), 0);
    const outputTokens = rows.reduce((s, r) => s + (isNonNegativeNumber(r.outputTokens) ? r.outputTokens : 0), 0);
    const cacheReadTokens = rows.reduce((s, r) => s + (isNonNegativeNumber(r.cacheReadTokens) ? r.cacheReadTokens : 0), 0);
    const cacheWriteTokens = rows.reduce((s, r) => s + (isNonNegativeNumber(r.cacheWriteTokens) ? r.cacheWriteTokens : 0), 0);
    const helperTokens = rows.reduce((s, r) => s + (isNonNegativeNumber(r.helperTokens) ? r.helperTokens : 0), 0);
    const reviewTokens = rows.reduce((s, r) => s + (isNonNegativeNumber(r.reviewTokens) ? r.reviewTokens : 0), 0);
    const auxTokens = rows.reduce((s, r) => s + (isNonNegativeNumber(r.auxTokens) ? r.auxTokens : 0), 0);
    const auxiliaryTokens = helperTokens + reviewTokens + auxTokens;
    const freshInputTokens = Math.max(0, inputTokens - cacheReadTokens);
    const firstTimeTokens = freshInputTokens + outputTokens + auxiliaryTokens;
    const usageMeasured = rows.length > 0 && unmeasuredRows === 0 && inputTokens + outputTokens > 0;

    if (complete && !usageMeasured) {
      inconclusiveReasons.push(
        `${arm.arm}: ${unmeasuredRows > 0 ? `${unmeasuredRows} row(s) missing measured usage/cost/time` : 'zero measured tokens'}`,
      );
    }

    const proofsPassed = rows.filter((r) => r.proofPass).length;
    const correctionsAfterDone = rows.reduce((s, r) => s + (isNonNegativeNumber(r.correctionsAfterDone) ? r.correctionsAfterDone : 0), 0);
    const userMessages = rows.reduce((s, r) => s + (isNonNegativeNumber(r.userMessages) ? r.userMessages : 1), 0);
    const costUsd = Number(rows.reduce((s, r) => s + (isNonNegativeNumber(r.costUsd) ? r.costUsd : 0), 0).toFixed(4));
    const elapsedMs = rows.reduce((s, r) => s + (isNonNegativeNumber(r.elapsedMs) ? r.elapsedMs : 0), 0);
    const humanReviewMinutes = Number(
      rows.reduce((s, r) => s + (isNonNegativeNumber(r.humanReviewMinutes) ? r.humanReviewMinutes : 0), 0).toFixed(2),
    );
    const outOfScopeChanges = rows.reduce((s, r) => s + (isNonNegativeNumber(r.outOfScopeChanges) ? r.outOfScopeChanges : 0), 0);
    const misreads = rows.reduce((s, r) => s + (r.misread ? 1 : 0), 0);

    return {
      arm: arm.arm,
      total: rows.length,
      expected: expectedIds.length,
      complete,
      usageMeasured,
      proofsPassed,
      correctionsAfterDone,
      userMessages,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      helperTokens,
      reviewTokens,
      auxiliaryTokens,
      firstTimeTokens,
      costUsd,
      elapsedMs,
      humanReviewMinutes,
      outOfScopeChanges,
      misreads,
    };
  });

  const byId = Object.fromEntries(summary.map((s) => [s.arm, s]));
  for (const required of REQUIRED_ARMS) {
    if (!byId[required]) incompleteReasons.push(`missing required arm: ${required}`);
  }

  let thesisVerdict = 'incomplete';
  if (incompleteReasons.length > 0) {
    thesisVerdict = 'incomplete';
  } else if (inconclusiveReasons.length > 0) {
    thesisVerdict = 'inconclusive';
  } else {
    const f = byId['layperson-faber'];
    const e = byId['expert-direct'];
    const l = byId['layperson-direct'];
    const qualityOk = f.proofsPassed >= e.proofsPassed && f.proofsPassed > l.proofsPassed;
    const tokenOk = f.firstTimeTokens <= e.firstTimeTokens && f.costUsd <= e.costUsd;
    const precisionOk = f.correctionsAfterDone <= e.correctionsAfterDone;
    thesisVerdict = qualityOk && tokenOk && precisionOk ? 'pass' : 'fail';
  }

  return {
    summary,
    thesisVerdict,
    incompleteReasons,
    inconclusiveReasons,
  };
}

/**
 * Parse token usage, cost, and session id from plain CLI JSON output without inventing missing values.
 */
export function parsePlainUsage(stdout, cli = 'claude') {
  const text = String(stdout || '').trim();
  if (!text) return { sessionId: null, inputTokens: null, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, costUsd: null, incompleteUsage: true };
  if (cli === 'claude') {
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      if (!lines[i].startsWith('{')) continue;
      try {
        const obj = JSON.parse(lines[i]);
        const usage = obj.usage ?? null;
        const input = usage && isNonNegativeNumber(usage.input_tokens) ? usage.input_tokens : null;
        const output = usage && isNonNegativeNumber(usage.output_tokens) ? usage.output_tokens : null;
        const cacheRead = usage && isNonNegativeNumber(usage.cache_read_input_tokens) ? usage.cache_read_input_tokens : 0;
        const cacheWrite = usage && isNonNegativeNumber(usage.cache_creation_input_tokens) ? usage.cache_creation_input_tokens : 0;
        const cost = isNonNegativeNumber(obj.total_cost_usd) ? obj.total_cost_usd : isNonNegativeNumber(obj.cost_usd) ? obj.cost_usd : null;
        const sessionId = typeof obj.session_id === 'string' && obj.session_id ? obj.session_id : null;
        const measured = input !== null && output !== null && cost !== null;
        return {
          sessionId,
          inputTokens: input !== null ? input + cacheRead + cacheWrite : null,
          outputTokens: output,
          cacheReadTokens: input !== null ? cacheRead : null,
          cacheWriteTokens: input !== null ? cacheWrite : null,
          costUsd: cost,
          incompleteUsage: !measured,
        };
      } catch {
        // Continue scanning lines.
      }
    }
    return { sessionId: null, inputTokens: null, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, costUsd: null, incompleteUsage: true };
  }

  // Codex `exec --json` streams newline-delimited JSON events (`thread.started`, `turn.completed`).
  let sessionId = null;
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let sawUsage = false;
  let costUsd = null;
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) continue;
    try {
      const ev = JSON.parse(trimmed);
      if (typeof ev.thread_id === 'string' && ev.thread_id) sessionId = ev.thread_id;
      if (ev.usage && isNonNegativeNumber(ev.usage.input_tokens) && isNonNegativeNumber(ev.usage.output_tokens)) {
        sawUsage = true;
        inputTokens += ev.usage.input_tokens;
        outputTokens += ev.usage.output_tokens;
        if (isNonNegativeNumber(ev.usage.cached_input_tokens)) cacheReadTokens += ev.usage.cached_input_tokens;
      }
      if (isNonNegativeNumber(ev.cost_usd)) costUsd = (costUsd ?? 0) + ev.cost_usd;
    } catch {
      // Ignore non-JSON lines.
    }
  }
  return {
    sessionId,
    inputTokens: sawUsage ? inputTokens : null,
    outputTokens: sawUsage ? outputTokens : null,
    cacheReadTokens: sawUsage ? cacheReadTokens : null,
    cacheWriteTokens: sawUsage ? 0 : null,
    costUsd,
    incompleteUsage: !(sawUsage && costUsd !== null),
  };
}

export function weekPlainArgs(prompt, { cli, model, effort, resumeSessionId = null }) {
  if (cli === 'codex') {
    const args = resumeSessionId
      ? ['exec', 'resume', resumeSessionId, '--dangerously-bypass-approvals-and-sandbox', '--skip-git-repo-check', '--json']
      : ['exec', '--dangerously-bypass-approvals-and-sandbox', '--skip-git-repo-check', '--json'];
    if (model) args.push('--model', model);
    if (effort) args.push('-c', `model_reasoning_effort=${JSON.stringify(effort)}`);
    return [...args, prompt];
  }
  const args = ['-p', '--permission-mode', 'bypassPermissions', '--output-format', 'json'];
  if (resumeSessionId) args.push('--resume', resumeSessionId);
  if (model) args.push('--model', model);
  if (effort) args.push('--effort', effort);
  return [...args, prompt];
}

function buildFaberTurnRunner() {
  const res = spawnSync(
    process.execPath,
    [join(REPO_ROOT, 'scripts', 'cargo.mjs'), 'build', '-p', 'faber-engine', '--example', 'done_gate_turn', '--message-format=json'],
    {
      cwd: REPO_ROOT,
      windowsHide: true,
      encoding: 'utf8',
      timeout: 15 * 60_000,
      maxBuffer: 32 << 20,
    },
  );
  if (res.status !== 0) {
    throw new Error(`Failed to build done_gate_turn (exit ${res.status}): ${(res.stderr || res.stdout || '').slice(-800)}`);
  }
  const exe = parseCargoExecutable(res.stdout, 'done_gate_turn');
  if (!exe) throw new Error('Built done_gate_turn, but Cargo JSON output reported no executable path.');
  return exe;
}

function resolvePlainCommand(cli) {
  if (process.platform === 'win32') {
    return windowsPlainCommand(cli, (process.env.PATH || '').split(';'));
  }
  return [cli];
}

function defaultStepExecutor({ plain = 'claude', vendor = 'auto', model = null, effort = null, timeoutSecs = 300, perStepUsd = 2.0 }) {
  let plainCmd = null;
  let faberExe = null;
  return ({ arm, request, prompt, folder, stateDir, sessionId, remainingBudgetUsd }) => {
    const started = performance.now();
    if (arm.id === 'layperson-faber') {
      faberExe ??= buildFaberTurnRunner();
      mkdirSync(stateDir, { recursive: true });
      const promptFile = join(stateDir, `${request.id}.prompt.txt`);
      writeFileSync(promptFile, prompt, 'utf8');
      const stepCap = Math.max(0.05, Math.min(perStepUsd, remainingBudgetUsd));
      const args = [
        '--folder', folder,
        '--prompt-file', promptFile,
        '--vendor', vendor,
        '--timeout-secs', String(timeoutSecs),
        '--per-run-usd', String(stepCap),
        '--state-dir', stateDir,
      ];
      if (sessionId) args.push('--conversation-id', sessionId);
      if (model && model !== 'everyday-default') args.push('--model', model);
      if (effort) args.push('--effort', effort);
      const res = spawnSync(faberExe, args, {
        cwd: REPO_ROOT,
        windowsHide: true,
        encoding: 'utf8',
        timeout: (timeoutSecs + 45) * 1000,
        maxBuffer: 16 << 20,
      });
      const receipt = parseFaberOutput(res.stdout);
      return {
        sessionId: receipt?.conversationId ?? sessionId,
        inputTokens: receipt?.inputTokens ?? null,
        outputTokens: receipt?.outputTokens ?? null,
        cacheReadTokens: receipt?.cacheReadTokens ?? null,
        cacheWriteTokens: receipt?.cacheWriteTokens ?? null,
        helperTokens: 0,
        reviewTokens: 0,
        auxTokens: 0,
        costUsd: receipt?.costUsd ?? null,
        elapsedMs: receipt?.tookMs ?? Math.round(performance.now() - started),
        incompleteUsage: receipt?.incompleteUsage ?? true,
        userMessages: 1,
        error: receipt?.error ?? (res.status !== 0 ? (res.stderr || '').slice(-400) : null),
      };
    }

    plainCmd ??= resolvePlainCommand(plain);
    const [program, ...prefix] = plainCmd;
    const args = weekPlainArgs(prompt, {
      cli: plain,
      model: model && model !== 'everyday-default' ? model : null,
      effort,
      resumeSessionId: sessionId,
    });
    const res = spawnSync(program, [...prefix, ...args], {
      cwd: folder,
      windowsHide: true,
      encoding: 'utf8',
      timeout: timeoutSecs * 1000,
      maxBuffer: 16 << 20,
    });
    const parsed = parsePlainUsage(res.stdout, plain);
    return {
      sessionId: parsed.sessionId ?? sessionId,
      inputTokens: parsed.inputTokens,
      outputTokens: parsed.outputTokens,
      cacheReadTokens: parsed.cacheReadTokens,
      cacheWriteTokens: parsed.cacheWriteTokens,
      helperTokens: 0,
      reviewTokens: 0,
      auxTokens: 0,
      costUsd: parsed.costUsd,
      elapsedMs: Math.round(performance.now() - started),
      incompleteUsage: parsed.incompleteUsage,
      userMessages: arm.sessionPolicy === 'manual-expert' ? 2 : 1,
      error: res.status !== 0 ? (res.stderr || '').slice(-400) : null,
    };
  };
}

/**
 * Execute the sequential week test across selected arms under a hard spend ceiling.
 * Accepts an injectable `executeStep` hook so tests run completely offline without real CLIs.
 */
export function runWeekTest({
  arms = ARMS,
  requests = WEEK_REQUESTS,
  without = [],
  plain = 'claude',
  vendor = 'auto',
  model = 'everyday-default',
  effort = null,
  budget,
  timeoutSecs = 300,
  outDir = null,
  executeStep = null,
} = {}) {
  if (!Number.isFinite(budget) || budget <= 0) {
    throw new Error('--run requires an explicit positive --budget <usd> approved by the owner.');
  }
  const runStep = executeStep ?? defaultStepExecutor({ plain, vendor, model, effort, timeoutSecs });
  const hash = weekSuiteHash(requests);
  const armResults = [];
  let spentUsd = 0;
  let budgetExceeded = false;

  for (const arm of arms) {
    const baseDir = mkdtempSync(join(tmpdir(), `faber-week-${arm.id}-`));
    const workDir = join(baseDir, 'repo');
    const stateDir = join(baseDir, 'state');
    const rows = [];
    let sessionId = null;
    try {
      materialize(workDir, STARTER_FILES);
      for (const req of requests) {
        if (spentUsd >= budget) {
          budgetExceeded = true;
          break;
        }
        const startFresh = arm.sessionPolicy === 'manual-expert' && req.newSubject;
        if (startFresh) sessionId = null;
        const prompt = arm.sessionPolicy === 'manual-expert' && req.expertNote
          ? `${req.prompt}\n\n[Expert steering: ${req.expertNote}]`
          : req.prompt;
        const stepRes = runStep({
          arm,
          request: req,
          prompt,
          folder: workDir,
          stateDir,
          sessionId,
          without,
          remainingBudgetUsd: Math.max(0, budget - spentUsd),
        });
        sessionId = stepRes.sessionId ?? sessionId;
        if (isNonNegativeNumber(stepRes.costUsd)) {
          spentUsd = Number((spentUsd + stepRes.costUsd).toFixed(6));
        }
        const fixtureTests = runFixtureTests(workDir);
        const proof = verifyStep(req, workDir);
        rows.push({
          id: req.id,
          sessionStartedFresh: startFresh || rows.length === 0,
          fixtureTestsOk: fixtureTests.ok,
          proofPass: fixtureTests.ok && proof.pass,
          checks: proof.checks,
          inputTokens: stepRes.inputTokens ?? null,
          outputTokens: stepRes.outputTokens ?? null,
          cacheReadTokens: stepRes.cacheReadTokens ?? null,
          cacheWriteTokens: stepRes.cacheWriteTokens ?? null,
          helperTokens: stepRes.helperTokens ?? 0,
          reviewTokens: stepRes.reviewTokens ?? 0,
          auxTokens: stepRes.auxTokens ?? 0,
          costUsd: stepRes.costUsd ?? null,
          elapsedMs: stepRes.elapsedMs ?? null,
          incompleteUsage: Boolean(stepRes.incompleteUsage),
          userMessages: stepRes.userMessages ?? 1,
          correctionsAfterDone: stepRes.correctionsAfterDone ?? 0,
          humanReviewMinutes: stepRes.humanReviewMinutes ?? 0,
          outOfScopeChanges: stepRes.outOfScopeChanges ?? 0,
          misread: Boolean(stepRes.misread),
          error: stepRes.error ?? null,
        });
      }
    } finally {
      rmSync(baseDir, { recursive: true, force: true });
    }
    armResults.push({ arm: arm.id, rows });
    if (budgetExceeded) break;
  }

  const scored = scoreWeekRun(armResults, { expectedIds: requests.map((r) => r.id) });
  if (budgetExceeded && scored.thesisVerdict !== 'incomplete') {
    scored.thesisVerdict = 'incomplete';
    scored.incompleteReasons.push(`budget cap $${budget.toFixed(2)} reached (spent $${spentUsd.toFixed(4)})`);
  }
  const receipt = {
    suite: 'week-test',
    suiteHash: hash,
    model,
    plain,
    vendor,
    without,
    budgetUsd: budget,
    spentUsd: Number(spentUsd.toFixed(4)),
    budgetExceeded,
    armResults,
    ...scored,
  };
  if (outDir) {
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, 'week-test-receipt.json'), `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
    writeFileSync(join(outDir, 'week-test-scorecard.md'), formatScorecardMarkdown(receipt), 'utf8');
  }
  return receipt;
}

export function formatScorecardMarkdown(receipt) {
  const lines = [
    `# Week Test Scorecard (${receipt.suiteHash.slice(0, 12)})`,
    '',
    `- Verdict: **${receipt.thesisVerdict.toUpperCase()}**`,
    `- Model: ${receipt.model}${receipt.without?.length ? ` | Ablations off: ${receipt.without.join(', ')}` : ''}`,
    `- Spend: $${Number(receipt.spentUsd ?? 0).toFixed(4)} / budget $${Number(receipt.budgetUsd ?? 0).toFixed(2)}`,
    ...(receipt.incompleteReasons?.length ? [`- Incomplete: ${receipt.incompleteReasons.join('; ')}`] : []),
    ...(receipt.inconclusiveReasons?.length ? [`- Inconclusive: ${receipt.inconclusiveReasons.join('; ')}`] : []),
    '',
    '| Arm | Requests | Proofs | First-time tokens | Aux/review tokens | Cost USD | Time (s) | Post-done fixes | Review min | Out of scope |',
    '| :--- | :---: | :---: | ---: | ---: | ---: | ---: | :---: | ---: | :---: |',
    ...receipt.summary.map(
      (s) =>
        `| ${s.arm} | ${s.total}/${s.expected} | ${s.proofsPassed}/${s.expected} | ${s.firstTimeTokens} | ${s.auxiliaryTokens} | $${s.costUsd.toFixed(4)} | ${(s.elapsedMs / 1000).toFixed(1)} | ${s.correctionsAfterDone} | ${s.humanReviewMinutes.toFixed(1)} | ${s.outOfScopeChanges} |`,
    ),
    '',
  ];
  return lines.join('\n');
}

export function formatPreviewText(preview) {
  const lines = [
    `Week Test Preview (hash ${preview.suiteHash.slice(0, 12)}) — planning estimates only, not measured results`,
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
      plain: { type: 'string', default: 'claude' },
      vendor: { type: 'string', default: 'auto' },
      model: { type: 'string', default: 'everyday-default' },
      effort: { type: 'string' },
      'timeout-secs': { type: 'string', default: '300' },
      out: { type: 'string' },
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
  const timeoutSecs = Number(values['timeout-secs']);
  if (!Number.isFinite(timeoutSecs) || timeoutSecs <= 0) {
    console.error('--timeout-secs must be a positive number.');
    process.exit(1);
  }
  const preview = buildPreview({ arms, requests, without, model: values.model });
  if (budget < preview.totalEstimatedUsd) {
    console.error(`Budget $${budget.toFixed(2)} is below the estimated $${preview.totalEstimatedUsd.toFixed(2)} for this selection.`);
    process.exit(1);
  }
  console.log(formatPreviewText(preview));
  const receipt = runWeekTest({
    arms,
    requests,
    without,
    plain: values.plain,
    vendor: values.vendor,
    model: values.model,
    effort: values.effort ?? null,
    budget,
    timeoutSecs,
    outDir: values.out ?? null,
  });
  console.log(formatScorecardMarkdown(receipt));
  if (receipt.thesisVerdict !== 'pass') process.exit(1);
}

if (process.argv[1]?.endsWith('week-test.mjs')) {
  main();
}
