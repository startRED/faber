// node --test scripts: a red dev is told with what failed, and only a push to it is refused.

import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { CACHE, failures, message, pushedToBase, settled, tipPassed, verdict } from './base.mjs';

const run = (conclusion, n, status = 'completed') => ({
  status,
  conclusion,
  headSha: `${n}`.repeat(40),
  databaseId: n,
  createdAt: `2026-10-16T1${n}:14:00Z`,
  displayTitle: `commit ${n}`,
  url: `https://github.com/o/r/actions/runs/${n}`,
});

test('a base whose newest finished run passed, or that has none, is not red', () => {
  assert.equal(verdict([run('success', 5), run('failure', 4)]), null);
  assert.equal(verdict([run('cancelled', 5), run('success', 4), run('failure', 3)]), null, 'a cancelled run says nothing');
  assert.equal(verdict([]), null);
  assert.equal(verdict([run('', 5, 'in_progress')]), null);
});

test('a red base says since when, and which runs still going may be the fix', () => {
  const red = verdict([run('', 9, 'in_progress'), run('failure', 8), run('cancelled', 7), run('failure', 6), run('success', 5)]);
  assert.equal(red.run.databaseId, 8);
  assert.equal(red.since.databaseId, 6);
  assert.deepEqual(red.newer.map((r) => r.databaseId), [9]);
  const text = message(red, ['check (macos-15, lints rust ui): FAIL ui projects home: text sits on the veil']);
  assert.match(text, /^dev is red since 16:14 UTC: commit 8 \(8888888\)/);
  assert.match(text, /projects home: text sits on the veil/);
  assert.match(text, /still running: commit 9/);
});

test('a red run stops nobody once its gate passed or every red commit was taken out again', () => {
  const red = verdict([run('failure', 8), run('failure', 7), run('success', 6)]);
  const gate = (conclusion) => [{ name: 'gate', conclusion }, { name: 'main', conclusion: 'failure' }];
  const back = (n) => `revert: x\n\nReverts: ${`${n}`.repeat(40)}\n\0`;
  assert.equal(settled(red, gate('success'), ''), true, 'only moving main failed, as when the network fell');
  assert.equal(settled(red, gate('failure'), ''), false);
  assert.equal(settled(red, gate('failure'), back(8)), false, 'the older red commit is still there');
  assert.equal(settled(red, gate('failure'), back(8) + back(7)), true);
});

test('only a complete, later queue check of the current tip clears an older red base', () => {
  const red = verdict([run('failure', 1)]);
  const tip = '2'.repeat(40);
  const candidate = { ...run('success', 2), event: 'workflow_dispatch', headBranch: 'queue/pr-2' };
  const names = [
    'changes', 'preflight', 'docs', 'gate', 'Lint, types, docs, build',
    ...Array.from({ length: 2 }, (_, i) => `Proofs (${i + 1}/2)`),
    ...Array.from({ length: 3 }, (_, i) => `Node tests (${i + 1}/3)`),
    ...Array.from({ length: 3 }, (_, i) => `Screen checks (${i + 1}/3)`),
    ...Array.from({ length: 8 }, (_, i) => `Screen scenarios (${i + 1}/8)`),
  ];
  const jobs = names.map((name) => ({ name, status: 'completed', conclusion: 'success' }));
  const passed = (sha, runs, list = jobs) => tipPassed(red, sha, runs, () => list);
  assert.equal(passed(tip, [candidate]), true);
  assert.equal(passed(red.run.headSha, [candidate]), false, 'a failed current tip stays red');
  assert.equal(passed('3'.repeat(40), [candidate]), false, 'an older tip proves nothing about a newer one');
  assert.equal(passed(tip, [{ ...candidate, createdAt: red.run.createdAt }]), false);
  assert.equal(passed(tip, [{ ...candidate, headBranch: 'main' }]), false);
  assert.equal(passed(tip, [{ ...candidate, event: 'pull_request' }]), false);
  assert.equal(passed(tip, [candidate], jobs.filter((job) => job.name !== 'Screen scenarios (8/8)')), false);
  assert.equal(passed(tip, [candidate], jobs.map((job) => job.name === 'Screen checks (1/3)' ? { ...job, conclusion: 'skipped' } : job)), false);
  assert.equal(passed(tip, [{ ...candidate, conclusion: 'failure' }, candidate]), false, 'a newer failed check wins');
  assert.equal(tipPassed(red, tip, [{ ...candidate, databaseId: 3, conclusion: 'failure' }, candidate], (id) => id === 3 ? [] : jobs), false,
    'a newer failure without a gate also wins');
  assert.equal(tipPassed(red, tip, [{ ...candidate, databaseId: 3, conclusion: 'cancelled' }, candidate], () => jobs), true,
    'a cancelled run says nothing');
  assert.equal(passed(tip, [candidate], [{ name: 'train', status: 'completed', conclusion: 'success' }]), false, 'a waiting train is not a gate');
  assert.equal(tipPassed(red, tip, [{ ...candidate, databaseId: 3 }, candidate], (id) => id === 3 ? [] : jobs), true);
});

test('the failing checks are read from the failed log, each once, with their job', () => {
  const job = 'check (macos-15, lints rust ui)\tRun cargo t --suite ui\t';
  const log = [
    `${job}2026-10-16T17:49:28.6170920Z   CACHE_ON_FAILURE: false`,
    `${job}2026-10-16T17:54:18.5507060Z FAIL  ui      projects home: text sits only on the faint veil (645 ms)`,
    `${job}2026-10-16T17:54:18.5507060Z FAIL  ui      projects home: text sits only on the faint veil (645 ms)`,
    `${job}2026-10-16T17:54:18.5519530Z 243 passed, 1 failed, 0 not run, 0 skipped.`,
    `check (windows-latest, lints rust ui)\tRun cargo t --suite rust\t2026-10-16T17:50:00.0Z engine/src/a.rs:3:5: error[E0425]: cannot find value`,
  ].join('\n');
  assert.deepEqual(failures(log), [
    'check (macos-15, lints rust ui): FAIL ui projects home: text sits only on the faint veil',
    'check (windows-latest, lints rust ui): engine/src/a.rs:3:5: error[E0425]: cannot find value',
  ]);
});

test('only a push that updates dev counts, never a deletion or another branch', () => {
  const a = 'a'.repeat(40);
  const zero = '0'.repeat(40);
  assert.deepEqual(pushedToBase(`HEAD ${a} refs/heads/dev ${zero}\n`), [a]);
  assert.deepEqual(pushedToBase(`refs/heads/x ${a} refs/heads/lane ${zero}\n`), []);
  assert.deepEqual(pushedToBase(`(delete) ${zero} refs/heads/dev ${a}\n`), []);
  assert.deepEqual(pushedToBase(''), []);
});

test('the shared answer is kept per version of the checker, so an older checkout never lends its verdict', () => {
  const own = createHash('sha256').update(readFileSync(new URL('./base.mjs', import.meta.url))).digest('hex').slice(0, 12);
  assert.equal(CACHE, `faber-base-${own}.json`);
  assert.notEqual(CACHE, 'faber-base.json');
});
