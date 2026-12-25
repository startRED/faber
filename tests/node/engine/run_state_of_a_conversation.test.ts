// Where a conversation stands: one answer for the sidebar, the running list and what another agent reads.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runState } from '../../../src/core/conversation_state.ts';
import type { Conversation, Message, WrapUp } from '../../../src/shared/model.ts';

const person: Message = { id: 'q', role: 'user', text: 'Fix the login page', at: 1 };
const reply = (more: Partial<Message> = {}): Message => ({ id: 'r', role: 'assistant', text: 'Done.', at: 2, status: 'done', tools: [{ id: 't', name: 'Edit', input: { file_path: 'a.html' }, ok: true }], ...more }) as Message;
const box = (outcome: 'done' | 'blocked'): WrapUp => ({ recap: 'r', done: outcome === 'done', outcome }) as WrapUp;
const talk = (messages: Message[], more: Partial<Conversation> = {}): Conversation => ({ id: 'c', title: 'T', area: 'project', createdAt: 0, updatedAt: 0, messages, ...more }) as Conversation;

test('each way a turn can stand has its own word', () => {
  const cases: [string, Message[], string, Partial<Conversation>?, boolean?][] = [
    ['work nobody concluded', [person, reply()], 'unconcluded'],
    ['concluded done', [person, reply({ wrapUp: box('done') })], 'concluded'],
    ['blocked waits for the person', [person, reply({ wrapUp: box('blocked') })], 'waiting'],
    ['a saved streaming reply is a turn in progress', [person, reply({ status: 'streaming' })], 'working'],
    ['spending without a result is never working', [person, reply()], 'stuck', { stuck: { noticedAt: 1, since: 1, turns: 3, wallMs: 0, usd: 0, askTurns: 0 } as never }, true],
    ['cut by closing Faber', [person, reply({ status: 'stopped', closed: true })], 'interrupted'],
    ['stopped', [person, reply({ status: 'stopped' })], 'stopped'],
    ['failed', [person, reply({ status: 'error', error: 'error.turnFailed' })], 'failed'],
    ['a request nothing answered', [person], 'unconcluded'],
    ['its first turn is being made', [], 'working'],
  ];
  for (const [what, messages, state, more, busy] of cases) assert.equal(runState(talk(messages, more), busy ?? false), state, what);
});
