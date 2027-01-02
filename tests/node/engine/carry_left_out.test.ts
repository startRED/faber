// What a closing box names as left outside the request is not work left.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assess } from '../../../src/core/proof.ts';
import { leftUndone } from '../../../src/engine/carry_on.ts';
import type { Conversation, Message } from '../../../src/shared/model.ts';

const reply = (notDone: string): Message =>
  ({ id: 'r', role: 'assistant', text: 'Done.', at: 2, status: 'done', tools: [{ id: 'w', name: 'Write', input: { file_path: 'a.html' }, ok: true }], wrapUp: { recap: 'All.', done: true, outcome: 'done', summary: { did: 'd', result: 'r', notDone, leftOut: 'No screen reader here; not committed, since it was not asked.' } } }) as Message;
const project = (last: Message): Conversation => ({ id: 'c', title: 'Film', area: 'project', createdAt: 0, updatedAt: 0, messages: [{ id: 'p', role: 'user', text: 'go', at: 1 }, last] }) as Conversation;

test('what was left out of the request never sends a finished turn on, and work left of it still does', () => {
  assert.equal(leftUndone(project(reply(''))), null);
  assert.equal(leftUndone(project(reply('the phone layout'))), 'the phone layout');
});

test('a test file deleted on purpose is explained where neither the refusal nor the carry-on sends the agent back (#777)', () => {
  const tools = [
    { id: 'd', name: 'Bash', input: { command: 'git rm tests/old.test.ts' }, ok: true },
    { id: 't', name: 'Bash', input: { command: 'npm test' }, ok: true },
  ];
  const summary = { did: 'd', result: 'r', verified: 'npm test', requirements: [{ asked: 'remove the old export', proof: 'npm test' }] };
  const closed = (leftOut?: string): Conversation => {
    const last = reply('');
    return project({ ...last, tools, wrapUp: { ...last.wrapUp!, summary: { ...summary, leftOut } } });
  };
  const problems = (c: Conversation) => assess(c, c.messages[1]!.wrapUp!.summary!, '/w')?.problems;
  assert.deepEqual(problems(closed()), ['the test file tests/old.test.ts was deleted; restore it, or say why in left_out']);
  const told = closed('old.test.ts went with the export the person asked to remove');
  assert.deepEqual(problems(told), []);
  assert.equal(leftUndone(told), null);
});
