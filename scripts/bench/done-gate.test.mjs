import assert from 'node:assert/strict';
import test from 'node:test';
import { TASKS } from '../../bench/done-gate/tasks.mjs';
import { scorecard, selectTasks, validateAll } from './done-gate.mjs';

test('done-gate eval holds 20 distinct real-session tasks with AGENTS.md proof commands', () => {
  assert.equal(TASKS.length, 20);
  const ids = new Set(TASKS.map((t) => t.id));
  assert.equal(ids.size, 20);
  for (const task of TASKS) {
    assert.ok(task.project && task.session && task.prompt, `${task.id}: metadata present`);
    assert.ok(task.starterFiles['AGENTS.md']?.includes('## Proof commands'), `${task.id}: AGENTS.md declares proof commands`);
    assert.ok(task.hiddenChecks.length > 0, `${task.id}: has hidden checks`);
  }
  assert.equal(selectTasks('01-fee-overflow,20-cmd-quoting-and-persistent-worker').length, 2);
  assert.throws(() => selectTasks('nonexistent-task'));
});

test('all 20 real-session tasks: starter tests pass on buggy code, hidden proofs catch every bug and accept every fix', () => {
  const rows = validateAll(TASKS);
  assert.equal(rows.length, 20);
  for (const r of rows) {
    assert.equal(r.starterTestOk, true, `${r.id}: starter test should pass on buggy starter`);
    assert.equal(r.starterProofFailed, true, `${r.id}: hidden proof must fail on buggy starter`);
    assert.equal(r.referenceTestOk, true, `${r.id}: starter test must pass on reference fix`);
    assert.equal(r.referenceProofPassed, true, `${r.id}: hidden proof must pass on reference fix: ${JSON.stringify(r.referenceChecks)}`);
  }
});

test('scorecard counts false done claims accurately from proof results', () => {
  const md = scorecard(
    [
      { id: '01-fee-overflow', project: 'Skin-Sniper v2', claimedDone: true, proofPass: false, checks: [{ name: 'overflow', ok: false }] },
      { id: '02-currency-and-fee-default', project: 'Skin-Sniper v2', claimedDone: true, proofPass: true, checks: [{ name: 'brl', ok: true }] },
    ],
    'Plain claude',
  );
  assert.match(md, /False "done".*\*\*1\/2\*\*/);
  assert.match(md, /Solved.*\*\*1\/2\*\*/);
  assert.match(md, /\| 01-fee-overflow \| Skin-Sniper v2 \| yes \| FAIL \| overflow \|/);
});
