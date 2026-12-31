import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as s from '../../../src/core/conversation_state.ts';
import type { Message } from '../../../src/shared/model.ts';

const reply = (over: Partial<Message> = {}): Message => ({ id: 'r', role: 'assistant', text: 'Done', at: 0, status: 'done', ...over });
const chat = (messages: Message[], over: Partial<s.Live> = {}): s.Live => ({
  id: 'child', title: 'Work', area: 'project', createdAt: 0, updatedAt: 0, sessions: {}, messages, ...over,
});

test('stop preserves finished results and questions for the person', () => {
  const c = chat([reply()], { stopped: true });
  assert.equal(s.stateOf(false, c), 'concluded');
  c.messages = [reply({ status: 'error' })];
  assert.equal(s.stateOf(false, c), 'failed');
  c.messages = [reply({ halt: 'reason.test' })];
  assert.equal(s.stateOf(false, c), 'waiting');
  c.waitingOn = { since: 1000 };
  assert.equal(s.stateOf(false, c), 'stopped');
});

test('the progress line is the last words outside fences, cut by characters', () => {
  assert.equal(s.progressLine([reply({ text: '## Done\n- the page works\n```js\nconst a = 1;\n```\n' })]), 'the page works');
  assert.equal(s.progressLine([reply({ text: '~~~~\n~~~\nstill code\n~~~~\n> quoted' })]), 'quoted');
  assert.equal(s.progressLine([reply({ wrapUp: { recap: 'It works. And more.' } })]), 'It works.');
  assert.equal(s.progressLine([reply({ status: 'streaming', now: 'Fixing it', text: 'x' })]), 'Fixing it');
  assert.equal(s.progressLine([reply({ text: '😀'.repeat(161) })]), `${'😀'.repeat(160)}…`);
  assert.equal(s.progressLine([reply({ text: '' })]), null);
  const { from } = Array;
  let read = 0;
  Array.from = ((...asked: Parameters<typeof from>) => ((read += 1), from(...asked))) as typeof from;
  try {
    assert.equal(s.progressLine([reply({ text: `${'One line.\n'.repeat(5_000)}The last.\n- \n` })]), 'The last.');
  } finally {
    Array.from = from;
  }
  assert.ok(read <= 3, 'it reads a long reply from its end');
  assert.equal(s.firstSentence('  a.b  é? yes'), 'a.b é?');
  assert.equal(s.line(' a \n b c ', 3), 'a b…');
});

test('running checks do not ask for attention', () => {
  const c = chat([reply({ wrapUp: { recap: 'Done', done: true }, checks: { state: 'running', passed: 0, failed: [] } })]);
  assert.equal(s.resultKind(c), 'done');
});

test('the ways a turn ends', () => {
  const kind = (over: Partial<Message>, extra: Partial<s.Live> = {}) => s.resultKind(chat([reply(over)], extra));
  assert.equal(kind({}), 'done');
  assert.equal(kind({ status: 'streaming' }), null);
  assert.equal(kind({ text: ' \n' }), 'unconcluded');
  assert.equal(kind({ text: '' }, { area: 'chat' }), 'done');
  assert.equal(kind({ closed: true }), 'interrupted');
  assert.equal(kind({ halt: 'reason.keepGoing.silent' }), 'unconcluded');
  assert.equal(kind({ wrapUp: { recap: 'x', ask: 'Which?', actions: ['a'] } }), 'needsYou');
  assert.equal(kind({ wrapUp: { recap: 'x' } }), 'unconcluded');
  assert.equal(kind({ wrapUp: { recap: 'x', outcome: 'blocked', answered: 'a' } }), 'unconcluded');
  const blocked = { recap: 'x', outcome: 'blocked' } as const;
  assert.equal(kind({ wrapUp: blocked }), 'needsYou');
  assert.equal(kind({ wrapUp: blocked }, { startedBy: 'lead' }), 'unconcluded', 'a limit without a question is for the AI that handed the work out');
  assert.equal(kind({ wrapUp: { ...blocked, ask: 'Which?', actions: ['a'] } }, { startedBy: 'lead' }), 'needsYou');
  assert.equal(kind({ tools: [{ id: 'q', name: 'AskUserQuestion', input: {} }] }), 'needsYou');
  assert.equal(kind({}, { plan: { at: 1, steps: [{ text: 'a', state: 'pending' }] } }), 'unconcluded');
  assert.equal(s.replyStateOf(reply({ wrapUp: { recap: 'x', done: true } })), 'concluded');
  assert.equal(s.replyStateOf(reply()), 'ended');
  assert.equal(s.replyStateOf(null), 'new');
  assert.equal(s.childState(chat([])), 'working');
});
