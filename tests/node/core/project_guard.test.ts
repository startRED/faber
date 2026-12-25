import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as g from '../../../src/core/project_guard.ts';

const KINDS: g.WorkerKind[] = ['helper', 'reviewHelper', 'childConversation', 'approvedChildConversation', 'schedule', 'standingGoal', 'autonomousWake'];

test('a paused project blocks every worker kind', () => {
  for (const kind of KINDS) assert.deepEqual(g.admitWorker(true, {}, 0, 0, kind), { kind: 'projectPaused' });
});

test('the concurrency cap and review queue hold extra work while allowing reviews', () => {
  const limits = { maxConcurrent: 2, maxPendingReviews: 2 };
  assert.equal(g.admitWorker(false, limits, 1, 0, 'childConversation'), null);
  const full = { kind: 'concurrencyCap', active: 2, limit: 2 };
  assert.deepEqual(g.admitWorker(false, limits, 2, 0, 'childConversation'), full);
  assert.deepEqual(g.admitWorker(false, limits, 2, 0, 'schedule'), full);
  assert.equal(g.admitWorker(false, limits, 2, 2, 'reviewHelper'), null);
  assert.deepEqual(g.admitWorker(false, limits, 0, 2, 'childConversation'), { kind: 'reviewQueueFull', pending: 2, limit: 2 });
});

test('propose before start blocks only automatic child spawns, and an approved child still obeys the rest', () => {
  const only = { proposeBeforeStart: true };
  assert.deepEqual(g.admitWorker(false, only, 0, 0, 'childConversation'), { kind: 'proposeBeforeStart' });
  assert.equal(g.admitWorker(false, only, 0, 0, 'helper'), null);
  const limits = { maxConcurrent: 2, proposeBeforeStart: true, maxPendingReviews: 1 };
  const kind = 'approvedChildConversation';
  assert.equal(g.admitWorker(false, limits, 0, 0, kind), null);
  assert.equal(g.admitWorker(false, limits, 2, 0, kind)?.kind, 'concurrencyCap');
  assert.equal(g.admitWorker(false, limits, 0, 1, kind)?.kind, 'reviewQueueFull');
});

test('refusals carry a screen key and words, limits are clamped and defaults recognised', () => {
  assert.equal(g.reasonKey({ kind: 'projectPaused' }), 'reason.project.paused');
  assert.equal(g.reasonKey({ kind: 'reviewQueueFull', pending: 1, limit: 1 }), 'reason.project.reviewQueueFull');
  assert.ok(g.message({ kind: 'proposeBeforeStart' }).startsWith('this project requires'));
  assert.deepEqual(g.normalized({ maxConcurrent: 0, maxPendingReviews: 99, proposeBeforeStart: false }), { maxConcurrent: 1, maxPendingReviews: 20 });
  assert.ok(g.isDefault({}));
  assert.ok(!g.isDefault({ requirePublishApproval: true }));
});

test('project rules accept whole directives and reject pasted examples', () => {
  const saved = g.parseProjectRules('Rode no máximo 2 fios por vez.\r\nProponha antes de começar\nNão publique sem aprovação\nSegure com 3 revisões pendentes');
  assert.ok(saved);
  assert.deepEqual(g.applyPatch({}, saved), { maxConcurrent: 2, proposeBeforeStart: true, maxPendingReviews: 3, requirePublishApproval: true });
  for (const text of [
    'Example: run at most 2 threads at a time', '> Ask before publishing', '"Proponha antes de começar"',
    'Ask before publishing\nExplain this example', 'Rode no máximo 17 fios por vez', 'hold at 0 pending reviews', '', 'run at most  threads at a time',
  ]) {
    assert.equal(g.parseProjectRules(text), null, text);
  }
  for (const text of ['Lance au plus 2 fils à la fois', 'Ejecuta como máximo 2 hilos a la vez', 'Starte höchstens 2 Stränge gleichzeitig']) {
    assert.ok(g.parseProjectRules(text), text);
  }
});

test('multilingual plain limits are read without false positives', () => {
  assert.deepEqual(g.parsePlainLimits('rode no máximo 2 fios por vez e proponha antes de começar'), { maxConcurrent: 2, proposeBeforeStart: true });
  assert.deepEqual(g.parsePlainLimits("Run at most 3 threads at a time and don't open a pull request until I see the plan"), {
    maxConcurrent: 3, requirePublishApproval: true,
  });
  assert.equal(g.parsePlainLimits('at most 500 bytes for the cache'), null);
});
