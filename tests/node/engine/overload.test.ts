// A turn a busy service or a lost connection cut goes on in the same session, a few times, and never on money nobody approved.
import assert from 'node:assert/strict';
import test from 'node:test';
import { load } from '../../../src/store/project_budget.ts';
import { DAY, NOW, routingDesk, settle } from './support/routing_desk.ts';

const BUSY = 'reason.fail.overloaded';
const desk = async (words = 'Conserte o login, por favor, que não está abrindo') => {
  const d = await routingDesk();
  d.subscribe('claude');
  const reply = d.sent('c', words);
  Object.assign(d.last('c'), { vendor: 'claude', model: 'claude-haiku-5-5', effort: 'low', reason: 'reason.route.code.easy' });
  d.turn('c', 'claude');
  return { ...d, reply, turn: { conversation: 'c', reply, sid: 1 } };
};

test('it rests longer each time, asks only to go on, and gives up after the last rest', async () => {
  const d = await desk();
  Object.assign(d.last('c'), { status: 'stopped', error: BUSY, selfCheck: true });
  assert.equal(d.port.overloaded(d.turn, BUSY), true);
  const { status, error, selfCheck, overloadRetry } = d.last('c');
  assert.deepEqual([status, error, selfCheck, overloadRetry], ['streaming', undefined, undefined, 1]);
  d.clock.tick(1999);
  assert.equal(d.wrote.length, 0, 'not before its rest is over');
  d.clock.tick(1);
  assert.match(d.wrote[0] ?? '', /^Continue from where you stopped/);
  assert.match(d.wrote[0] ?? '', /Portuguese/, 'the reply keeps the language of the person');
  for (const rest of [4000, 8000, 16_000, 30_000]) {
    assert.equal(d.port.overloaded(d.turn, BUSY), true);
    d.clock.tick(rest);
  }
  assert.equal(d.wrote.length, 5);
  assert.equal(d.port.overloaded(d.turn, BUSY), false, 'the turn has ended for good');
});

test('the answer that goes on counts as in flight in the ledger again', async () => {
  const d = await desk();
  d.port.spent({ part: 'main', conversation: d.turn.conversation, vendor: 'claude', model: 'm', startedAt: 2, costUsd: 0.1, incomplete: false });
  const inFlight = () => load(d.disk.ledger).unbounded.claude ?? 0;
  await settle();
  const before = inFlight();
  d.port.overloaded(d.turn, BUSY);
  d.clock.tick(2000);
  await settle();
  assert.equal(inFlight(), before + 1);
});

test('nothing else goes on by itself: another failure, a session that is replaced, an account with no room', async () => {
  const d = await desk();
  assert.equal(d.port.overloaded(d.turn, 'reason.fail.signIn'), false);
  assert.equal(d.port.overloaded(d.turn, undefined), false);
  Object.assign(d.live.get('c') ?? {}, { retiring: true });
  assert.equal(d.port.overloaded(d.turn, BUSY), false);
  Object.assign(d.live.get('c') ?? {}, { retiring: false });
  d.port.quota('claude', { window: 'seven_day', used: 1, resetsAt: NOW + DAY });
  d.running.set('c', d.turn);
  assert.equal(d.port.overloaded(d.turn, BUSY), false);
});

test('an account that lost its room during the rest ends the reply with the reason, and nothing is sent', async () => {
  const d = await desk();
  assert.equal(d.port.overloaded(d.turn, BUSY), true);
  d.live.delete('c');
  d.port.quota('claude', { window: 'seven_day', used: 1, resetsAt: NOW + DAY });
  d.live.set('c', { sid: 1, vendor: 'claude' });
  d.clock.tick(2000);
  assert.equal(d.last('c').error, 'error.quotaOut');
  assert.equal(d.wrote.length, 0);
});

test('a session marked for replacement during the rest ends the reply saying why it was cut', async () => {
  const d = await desk();
  d.port.overloaded(d.turn, BUSY);
  Object.assign(d.live.get('c') ?? {}, { retiring: true });
  d.clock.tick(2000);
  assert.equal(d.last('c').error, BUSY);
  assert.equal(d.wrote.length, 0);
});

test('a Stop during the rest says that nobody else will end the reply, and sends nothing', async () => {
  const d = await desk();
  d.port.overloaded(d.turn, BUSY);
  assert.equal(d.port.stopRest('c'), true);
  assert.equal(d.port.stopRest('c'), false);
  d.clock.tick(60_000);
  assert.equal(d.wrote.length, 0);
});

test('a queued reply gets its own retries', async () => {
  const d = await desk();
  assert.ok(d.port.overloaded(d.turn, BUSY));
  d.clock.tick(2000);
  const reply = d.sent('c', 'Next');
  assert.ok(d.port.overloaded({ ...d.turn, reply }, BUSY));
  assert.equal(d.last('c').overloadRetry, 1);
});
