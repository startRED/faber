import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as b from '../../../src/core/batch.ts';
import type { Live } from '../../../src/core/conversation_state.ts';
import type { BatchItem, PreflightEnv, RunningItem } from '../../../src/shared/model.ts';

const item = (id: string, over: Partial<BatchItem> = {}): BatchItem => ({
  id, title: id, requiredTools: [], requiredAccounts: [], dependsOn: [], repeatedPattern: false, failureCostHigh: false, ...over,
});
const env: PreflightEnv = { folderPresent: true, availableTools: [], availableAccounts: [] };

test('preflight groups one missing account and releases independent work', () => {
  const items = [
    item('dependent', { dependsOn: ['second'] }), item('second', { requiredAccounts: ['design'] }),
    item('first', { requiredAccounts: ['design'] }), item('independent'),
  ];
  const result = b.preflightBatch(items, env);
  assert.deepEqual(result.ready, [item('independent')]);
  assert.deepEqual(result.blocked, ['dependent', 'second', 'first']);
  assert.deepEqual(result.sharedBlockers, [
    { kind: 'account', prerequisite: 'design', itemIds: ['first', 'second'] },
    { kind: 'dependency', prerequisite: 'second', itemIds: ['dependent'] },
  ]);
  const admitted = b.preflightBatch(items, { ...env, availableAccounts: ['design'] });
  assert.deepEqual([admitted.blocked, admitted.sharedBlockers], [[], []]);
  assert.deepEqual(admitted.ready.map((i) => i.id), ['second', 'first', 'independent', 'dependent']);
});

test('preflight blocks missing tools, folders and unresolvable dependencies', () => {
  const items = [
    item('first', { requiredTools: ['edit'], dependsOn: ['second'] }), item('second', { requiredTools: ['edit'], dependsOn: ['first'] }),
    item('third', { dependsOn: ['unknown'] }), item('independent'),
  ];
  const missing = b.preflightBatch(items, { ...env, folderPresent: false });
  assert.deepEqual(missing.ready, []);
  assert.deepEqual(missing.sharedBlockers.slice(0, 2), [
    { kind: 'folder', prerequisite: null, itemIds: ['first', 'independent', 'second', 'third'] },
    { kind: 'tool', prerequisite: 'edit', itemIds: ['first', 'second'] },
  ]);
  const cyclic = b.preflightBatch(items, { ...env, availableTools: ['edit'] });
  assert.deepEqual(cyclic.ready, [item('independent')]);
  assert.deepEqual(cyclic.blocked, ['first', 'second', 'third']);
  assert.deepEqual(cyclic.sharedBlockers.map((x) => x.prerequisite), ['first', 'second', 'unknown']);
});

test('only independent costly repeated work is piloted', () => {
  const ready = ['one', 'two', 'three', 'four'].map((id) => item(id, { repeatedPattern: true }));
  assert.equal(b.chooseExecutionMode(ready), 'parallel');
  (ready[1] as BatchItem).failureCostHigh = true;
  (ready[3] as BatchItem).repeatedPattern = false;
  assert.deepEqual(b.chooseExecutionMode(ready), { pilotFirst: { pilotId: 'two', restIds: ['one', 'three', 'four'] } });
  assert.equal(b.chooseExecutionMode(ready.slice(0, 2)), 'parallel');
  assert.equal(b.chooseExecutionMode(ready.slice(0, 1)), 'serial');
  (ready[2] as BatchItem).dependsOn = ['one'];
  assert.equal(b.chooseExecutionMode(ready), 'serial');
});

test('proof requires individual passes and a fresh integrated pass', () => {
  const proof = b.newBatchProof(['a', 'b']);
  b.pieceChanged(proof, 'a');
  assert.equal(proof.integratedStale, false);
  b.recordPieceProof(proof, 'a', true);
  b.recordPieceProof(proof, 'b', true);
  b.recordPieceProof(proof, 'constructor', false);
  assert.equal(b.isComplete(proof), false);
  b.recordIntegratedProof(proof, false);
  assert.equal(b.isComplete(proof), false);
  b.pieceChanged(proof, 'a');
  assert.equal(proof.integratedStale, true);
  b.recordIntegratedProof(proof, true);
  assert.equal(b.isComplete(proof), false);
  b.recordPieceProof(proof, 'a', true);
  assert.equal(b.isComplete(proof), true);
  b.pieceChanged(proof, 'b');
  b.recordPieceProof(proof, 'b', true);
  assert.equal(b.isComplete(proof), false);
  b.recordIntegratedProof(proof, true);
  assert.equal(b.isComplete(proof), true);
});

function running(): [Live, RunningItem] {
  const c: Live = {
    id: 'session', title: '', area: 'project', createdAt: 1, updatedAt: 2, sessions: {},
    messages: [{ id: 'reply', role: 'assistant', text: 'Preflight finished.', at: 2, status: 'streaming' }],
  };
  return [c, { conversationId: c.id, turnId: 'reply', title: '', area: 'project', state: 'working', since: 2, permissions: [] }];
}
const kind = (c: Live, i: RunningItem, paused = false) => {
  const d = b.diagnoseRunning(c, i, paused);
  return d && [d.kind, d.unblockedBy, d.missingOrBlocker];
};

test('diagnosis leaves healthy streaming empty and puts the person first', () => {
  const [c, item] = running();
  const reply = c.messages[0] as Live['messages'][number];
  assert.equal(b.diagnoseRunning(c, item, false), null);
  item.waitUntil = 1;
  item.permissions.push({ requestId: 'ask', tool: 'tool', input: {} });
  assert.deepEqual(b.diagnoseRunning(c, item, false), {
    lastProgress: 'Preflight finished.', missingOrBlocker: 'run.needsYou', unblockedBy: 'person', kind: 'pendingApproval',
  });
  item.permissions.length = 0;
  item.parkedMore = 1;
  assert.equal(kind(c, item)?.[0], 'parkedAction');
  item.parkedMore = 0;
  reply.checks = { state: 'needsYou', passed: 1 };
  assert.deepEqual(kind(c, item)?.slice(0, 2), ['failedChecks', 'person']);
  delete reply.checks;
  assert.deepEqual(kind(c, item)?.slice(0, 2), ['quotaWait', 'quota']);
});

test('diagnosis distinguishes children, commands, loops and a project pause', () => {
  const [c, item] = running();
  (c.messages[0] as Live['messages'][number]).status = 'done';
  item.waitingOn = { ids: ['child'], since: 1, until: 2 };
  assert.deepEqual(kind(c, item), ['waitingOnChildren', 'childWork', 'run.waitingOn']);
  assert.deepEqual(kind(c, item, true), ['projectPaused', 'person', 'reason.project.paused']);
  item.waitingOn = { note: 'the build' };
  assert.deepEqual(kind(c, item), ['waitingOnChildren', 'engine', 'the build']);
  delete item.waitingOn;
  item.keepWait = { why: 'command', until: 3, timerId: 0 };
  assert.deepEqual(kind(c, item), ['backgroundCommand', 'engine', 'run.kg.wait.command']);
  delete item.keepWait;
  item.stall = { kind: 'repeat' };
  assert.deepEqual(kind(c, item), ['stuckLoop', 'person', 'stall.repeat']);
  item.stall = { kind: 'compacting', minutes: 8 };
  assert.deepEqual(kind(c, item), ['stuckLoop', 'engine', 'stall.compacting']);
});
