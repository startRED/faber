import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rowsOf } from '../../../src/engine/conversations/rows.ts';
import type { Summary } from '../../../src/shared/model.ts';

test('empty family and project filters still filter', () => {
  const row = { id: 'test', title: 'Test', area: 'chat', updatedAt: 1 } as Summary;
  for (const filter of [{ family: '' }, { projectId: '' }]) assert.deepEqual(rowsOf([row], new Map(), filter), []);
  assert.deepEqual(rowsOf([row], new Map(), { family: null, projectId: null }), rowsOf([row], new Map(), {}));
});

test('an exact state filter drops a row that runs now, and a row that has no ending', () => {
  const summary = { id: 'test', title: 'Test', area: 'chat', updatedAt: 1, replyState: 'failed' } as unknown as Summary;
  const running = new Map([['test', 'working' as const]]);
  const failed = { state: ['failed' as const] };
  assert.deepEqual(rowsOf([summary], running, failed), []);
  assert.equal(rowsOf([summary], running, {})[0]!.state, 'working');
  const { replyState: _replyState, ...quiet } = summary as Summary & { replyState?: unknown };
  assert.deepEqual(rowsOf([quiet as Summary], new Map(), failed), []);
  assert.equal(rowsOf([quiet as Summary], new Map(), {})[0]!.state, 'idle');
  assert.equal(rowsOf([summary], new Map(), failed)[0]!.state, 'failed');
});
