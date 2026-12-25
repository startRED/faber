import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askBook } from '../../../src/host/asks.ts';

const book = () => {
  let now = 0;
  let ids = 0;
  return { asks: askBook(() => now, () => `ask${ids++}`), wait: (ms: number) => void (now += ms) };
};
const TEN_MINUTES = 600_000;

test('one yes is spent once, only by the same conversation, command and arguments, and only for ten minutes', () => {
  const { asks, wait } = book();
  const args = { id: 'other' };
  assert.ok(asks.answer(asks.record('one', 'interrupt', args), true));
  assert.equal(asks.spend('two', 'interrupt', args), false, 'another conversation');
  assert.equal(asks.spend('one', 'send', args), false, 'another command');
  assert.equal(asks.spend('one', 'interrupt', { id: 'else' }), false, 'other arguments');
  assert.equal(asks.spend('one', 'interrupt', { id: 'other' }), true);
  assert.equal(asks.spend('one', 'interrupt', args), false, 'a second time');
  assert.ok(asks.answer(asks.record('one', 'interrupt', args), true));
  wait(TEN_MINUTES);
  assert.equal(asks.spend('one', 'interrupt', args), false);
  assert.equal(asks.forConversation('one')[0]!.state, 'expired');
});

test('a denied request is never answered again or spent, and a pending one is gone after ten minutes', () => {
  const { asks, wait } = book();
  const denied = asks.record('one', 'remove_project', {});
  asks.record('one', 'remove_project', { id: 'x' });
  assert.ok(asks.answer(denied, false));
  assert.equal(asks.answer(denied, true), false);
  assert.equal(asks.spend('one', 'remove_project', {}), false);
  wait(TEN_MINUTES);
  assert.deepEqual(asks.pending(), []);
  assert.deepEqual(asks.forConversation('one').map((a) => a.state), ['denied', 'expired']);
});

test('the person sees the exact command and arguments of a pending request, and the agent’s list never carries them', () => {
  const { asks } = book();
  const id = asks.record('one', 'remove_project', { id: 'target' });
  assert.deepEqual(asks.pendingDetails(), [{ id, conversation: 'one', label: 'projects', state: 'pending', command: 'remove_project', args: { id: 'target' } }]);
  assert.ok(!('args' in asks.forConversation('one')[0]!) && !('args' in asks.pending()[0]!));
});
