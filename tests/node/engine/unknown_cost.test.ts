// What runs while the price of an answer, or the quota of an account, is not known yet: it is counted once, and it holds
// nothing else back.
import assert from 'node:assert/strict';
import test from 'node:test';
import { load } from '../../../src/store/project_budget.ts';
import { newBooks, of } from '../../../src/store/ledger.ts';
import { DAY, NOW, routingDesk, settle } from './support/routing_desk.ts';

test('removing a chat with a request under way counts it once, as one of unknown cost', async () => {
  const d = await routingDesk();
  d.sent('c', 'Fix it.');
  d.turn('c', 'claude');
  await settle();
  assert.equal(load(d.disk.ledger).unbounded.claude, 1);
  for (let twice = 0; twice < 2; twice += 1) {
    d.s.news.say('gone', { conversation: 'c', removed: true });
    await settle();
    assert.equal(load(d.disk.ledger).unbounded.claude, 0);
    assert.equal(of(newBooks(d.disk.ledger), 'claude').saved.unmetered[Math.floor(NOW / DAY)], 1);
  }
});

test('turns, the router and summaries stay allowed while a request of unknown cost is in flight', async () => {
  const d = await routingDesk();
  d.subscribe('claude');
  const end = d.port.paying?.('claude');
  await settle();
  assert.equal(load(d.disk.ledger).unbounded.claude, 1);
  for (const [byHand, purpose] of [[true, 'turn'], [false, 'turn'], [false, 'background']] as const)
    assert.equal(d.port.whyNot('claude', undefined, byHand, purpose), null, `${purpose}, by hand ${byHand}`);
  end?.();
});

test('the subscription is known while a quota reading has not answered yet', async () => {
  // Claude's control protocol never answers, so its windows stay on their way; the test's clock never ends that wait.
  const d = await routingDesk({ answers: () => [], codexAccount: async () => [{ type: 'signals', signals: { billing: 'subscription', plan: 'pro' } }] });
  d.port.signals('claude', { billing: 'unknown' });
  let over = false;
  void d.port.checkPlans().then(() => (over = true));
  await settle();
  assert.deepEqual([d.port.snap('claude').billing, d.port.snap('codex').billing, over], ['subscription', 'subscription', false]);
  await d.module.stop?.();
});
