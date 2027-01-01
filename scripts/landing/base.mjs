// Is dev red? A commit pushed onto a red base waits behind the failure, and main cannot follow (R127), so a
// session sees the red run and its failing checks before it pushes (docs/dev/workflow.md#red-base).
//
//   node scripts/landing/base.mjs             prints the red base and what failed, or nothing when it is green or unknown
//   node scripts/landing/base.mjs pre-push    the git hook scripts/landing/lanes.mjs installs: refuses a push to dev while it is red,
//                                     or one that carries a number placeholder (scripts/numbers.mjs)
//
// It asks GitHub through `gh` and keeps the answer for three minutes in the shared git folder, one file per version of
// this script, so every worktree and every run of it reads it once. Offline, signed out or without `gh` it says nothing
// and never blocks: it is a warning light, not a gate. `FABER_PUSH_ON_RED=1 git push` pushes anyway, for the commit
// that fixes the base.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { GREP, placeholdersIn, SKIP } from '../numbers.mjs';
import { revertsOf } from './revert-red.mjs';
import { check as owedHere, message as owedMessage, onlyOwed } from './owed.mjs';

const BASE = 'dev';
// The shared answer is kept per version of this file: on 2026-11-05 worktrees on older branches judged the base with
// older rules and kept a red answer for three minutes at a time, so current checkouts warned of a green base for hours.
export const CACHE = `faber-base-${createHash('sha256').update(readFileSync(fileURLToPath(import.meta.url))).digest('hex').slice(0, 12)}.json`;
const KEEP_MS = 3 * 60 * 1000;
const RED = new Set(['failure', 'timed_out', 'startup_failure']);
const IGNORED = new Set(['cancelled', 'skipped', 'neutral', 'stale']);

/**
 * `{ run, since, newer, streak }` when the newest finished push or dispatched run of the base failed, `null` when it passed or nothing is known.
 * `runs` is `gh run list --json`, newest first; `streak` is every failure since the last pass, `since` the oldest of them, `newer` the runs still going.
 */
export function verdict(runs) {
  const finished = runs.filter((r) => r.status === 'completed' && !IGNORED.has(r.conclusion));
  const last = finished[0];
  if (!last || !RED.has(last.conclusion)) return null;
  const streak = finished.findIndex((r) => !RED.has(r.conclusion));
  const failed = streak === -1 ? finished : finished.slice(0, streak);
  const newer = runs.slice(0, runs.indexOf(last)).filter((r) => r.status !== 'completed');
  return { run: last, since: failed.at(-1), newer, streak: failed };
}

/** A later, complete queue check of the current tip supersedes an older failed base run. */
export function tipPassed(red, tip, runs, jobsFor) {
  if (!/^[a-f0-9]{40}$/.test(tip) || tip === red.run.headSha) return false;
  const required = [
    'changes', 'docs', 'gate', 'Lint, types, docs, build',
    ...Array.from({ length: 3 }, (_, i) => `Proofs (${i + 1}/3)`),
    ...Array.from({ length: 3 }, (_, i) => `Node tests (${i + 1}/3)`),
    ...Array.from({ length: 3 }, (_, i) => `Screen checks (${i + 1}/3)`),
    ...Array.from({ length: 8 }, (_, i) => `Screen scenarios (${i + 1}/8)`),
  ];
  for (const candidate of runs) {
    if (candidate.headSha !== tip || candidate.createdAt <= red.run.createdAt || candidate.status !== 'completed' ||
        candidate.event !== 'workflow_dispatch' || !candidate.headBranch?.startsWith('queue/')) continue;
    if (RED.has(candidate.conclusion)) return false;
    if (candidate.conclusion !== 'success') continue;
    const jobs = jobsFor(candidate.databaseId);
    if (!jobs.some((job) => job.name === 'gate' && job.conclusion !== 'skipped')) continue;
    return required.every((name) =>
      jobs.some((job) => job.name === name && job.status === 'completed' && job.conclusion === 'success'));
  }
  return false;
}

/** A red run that says nothing about the tip: its gate passed and only a job after it failed, such as moving main, or every
 * red commit since the last pass was taken out again. `messages` are the commit messages after the oldest red one. */
export const settled = (red, jobs, messages) => jobs.some((job) => job.name === 'gate' && job.conclusion === 'success')
  || red.streak.every((run) => revertsOf(messages, run.headSha));

/** Whether later evidence clears a red base. What cannot be read keeps it red. */
export function cleared(red, run) {
  const jobs = (id) => JSON.parse(run('gh', ['run', 'view', String(id), '--json', 'jobs'])).jobs;
  try {
    const messages = run('gh', ['api', `repos/{owner}/{repo}/compare/${red.since.headSha}...${BASE}`, '--jq', '.commits[].commit.message + "\\u0000"']);
    if (settled(red, jobs(red.run.databaseId), messages)) return true;
  } catch { /* The tip's own check may still say. */ }
  try {
    const tip = () => run('git', ['ls-remote', 'origin', `refs/heads/${BASE}`]).trim().split(/\s+/)[0];
    const sha = tip();
    const candidates = JSON.parse(run('gh', ['run', 'list', '--workflow', 'ci.yml', '--commit', sha, '--status', 'completed',
      '--limit', '20', '--json', 'status,conclusion,headSha,databaseId,createdAt,event,headBranch']));
    return tipPassed(red, sha, candidates, jobs) && tip() === sha;
  } catch { return false; }
}

/** What failed, from `gh run view --log-failed`: the runner's `FAIL` lines and compiler errors, each once, with its job. */
export function failures(log) {
  const found = [];
  for (const line of log.split('\n')) {
    const [job, , rest = ''] = line.split('\t');
    const text = rest.replace(/^﻿?\d{4}-\d\d-\d\dT[\d:.]+Z\s?/, '').trim();
    if (!/^FAIL\s|(^|\s)error(\[\w+\])?:/.test(text)) continue;
    const entry = `${job.trim()}: ${text.replace(/\s+\(\d+ ms\)$/, '').replace(/\s{2,}/g, ' ')}`;
    if (!found.includes(entry)) found.push(entry);
  }
  return found;
}

/** The lines a person reads. `checks` are the failures, or the failed jobs and steps when the log named none. */
export function message(red, checks) {
  const at = (r) => `${r.createdAt.slice(11, 16)} UTC`;
  const lines = [`${BASE} is red since ${at(red.since)}: ${red.run.displayTitle} (${red.run.headSha.slice(0, 7)}), ${red.run.url}`];
  for (const check of checks.slice(0, 6)) lines.push(`  ${check}`);
  if (checks.length > 6) lines.push(`  and ${checks.length - 6} more`);
  for (const run of red.newer) lines.push(`  still running: ${run.displayTitle} (${run.headSha.slice(0, 7)}); if it is the fix, wait for it`);
  lines.push('Fix the base first, or keep your commits until it is green: a push onto it only waits behind the failure.');
  return lines.join('\n');
}

/** Whether a pre-push hook's stdin (`<local ref> <local sha> <remote ref> <remote sha>` per line) updates the base. */
export function pushedToBase(stdin) {
  return stdin
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter(([, sha, ref]) => ref === `refs/heads/${BASE}` && sha && !/^0+$/.test(sha))
    .map(([, sha]) => sha);
}

const run = (cmd, args, timeout = 10_000) =>
  execFileSync(cmd, args, { encoding: 'utf8', timeout, maxBuffer: 256 << 20, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });

/** The red base's lines, or '' when it is green or nothing could be learned. Reads and fills the shared cache. */
function status() {
  let cache;
  try {
    cache = resolve(run('git', ['rev-parse', '--git-common-dir']).trim(), CACHE);
    const kept = JSON.parse(readFileSync(cache, 'utf8'));
    if (Date.now() - kept.at < KEEP_MS) return kept.text;
  } catch {
    // No cache yet, or an unreadable one: ask again.
  }
  let text;
  try {
    const fields = 'status,conclusion,headSha,databaseId,createdAt,displayTitle,url';
    // A push run, or the full check the land job starts after a change landed on a base that moved elsewhere.
    const list = (event) => JSON.parse(run('gh', ['run', 'list', '--workflow', 'ci.yml', '--branch', BASE, '--event', event, '--limit', '20', '--json', fields]));
    const runs = [...list('push'), ...list('workflow_dispatch')].sort((x, y) => (x.createdAt < y.createdAt ? 1 : -1));
    const red = verdict(runs);
    if (!red || cleared(red, run)) {
      text = '';
    } else {
      let checks = [];
      try {
        checks = failures(run('gh', ['run', 'view', String(red.run.databaseId), '--log-failed'], 30_000));
      } catch {
        // The log may be gone or too slow; the jobs still say where it broke.
      }
      if (checks.length === 0) {
        const jobs = JSON.parse(run('gh', ['run', 'view', String(red.run.databaseId), '--json', 'jobs'])).jobs;
        checks = jobs
          .filter((j) => RED.has(j.conclusion))
          .map((j) => `${j.name}: ${j.steps.filter((s) => RED.has(s.conclusion)).map((s) => s.name).join(', ') || 'failed'}`);
      }
      text = message(red, checks);
    }
  } catch {
    return ''; // Offline, signed out or no `gh`: nothing is known, and nothing is kept.
  }
  try {
    if (cache) writeFileSync(cache, JSON.stringify({ at: Date.now(), text }));
  } catch {
    // A read-only git folder only costs the next run another question.
  }
  return text;
}

function prePush() {
  let stdin = '';
  try {
    stdin = readFileSync(0, 'utf8');
  } catch {
    // No stdin: nothing is known about the refs, so nothing is refused.
  }
  const shas = pushedToBase(stdin);
  for (const sha of shas) {
    let found = [];
    try {
      found = placeholdersIn(run('git', ['grep', '-I', '-n', '-E', GREP, sha, '--', '.', ...SKIP.map((f) => `:!${f}`)]));
    } catch {
      // `git grep` exits 1 when nothing matches.
    }
    if (found.length) {
      console.error(`Placeholders cannot land on ${BASE}; run \`node scripts/numbers.mjs assign\` first:\n  ${found.join('\n  ')}`);
      return 1;
    }
  }
  const red = status();
  if (red) {
    console.error(red);
    if (shas.length > 0 && process.env.FABER_PUSH_ON_RED !== '1') {
      console.error(`Push refused. If this push is the fix, push it with FABER_PUSH_ON_RED=1.`);
      return 1;
    }
  }
  // A lane pushes only the fixes of what it queued while one is red or left unqueued (docs/dev/workflow.md#owed-work).
  const owed = owedHere();
  if (owed.length === 0 || onlyOwed(stdin, owed)) return 0;
  console.error(owedMessage(owed));
  console.error('Push refused: it is not one of those. FABER_IGNORE_OWED=1 pushes it anyway, for work those wait on.');
  return 1;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(join(import.meta.dirname, 'base.mjs'))) {
  if (process.argv[2] === 'pre-push') {
    process.exitCode = prePush();
  } else {
    const text = status();
    if (text) console.log(text);
    const owed = owedHere();
    if (owed.length) console.log(owedMessage(owed));
  }
}
