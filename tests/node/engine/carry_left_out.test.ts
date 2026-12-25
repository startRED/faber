// What a closing box names as left outside the request is not work left.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { leftUndone } from '../../../src/engine/carry_on.ts';
import type { Conversation, Message } from '../../../src/shared/model.ts';

const reply = (notDone: string): Message =>
  ({ id: 'r', role: 'assistant', text: 'Done.', at: 2, status: 'done', tools: [{ id: 'w', name: 'Write', input: { file_path: 'a.html' }, ok: true }], wrapUp: { recap: 'All.', done: true, outcome: 'done', summary: { did: 'd', result: 'r', notDone, leftOut: 'No screen reader here; not committed, since it was not asked.' } } }) as Message;
const project = (last: Message): Conversation => ({ id: 'c', title: 'Film', area: 'project', createdAt: 0, updatedAt: 0, messages: [{ id: 'p', role: 'user', text: 'go', at: 1 }, last] }) as Conversation;

test('what was left out of the request never sends a finished turn on, and work left of it still does', () => {
  assert.equal(leftUndone(project(reply(''))), null);
  assert.equal(leftUndone(project(reply('the phone layout'))), 'the phone layout');
});
