// The account view of the screen, over the real ledger and the real routing.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bin } from '../../../src/core/budget.ts';
import { newAccount, newLedger, of, newBooks, record, spend } from '../../../src/store/ledger.ts';
import { NOW, routingDesk } from './support/routing_desk.ts';

/** What the first engine left on the disk for a subscription that spends no credits. */
const saved = (work: (account: ReturnType<typeof newAccount>) => void) => {
  const ledger = newLedger();
  const account = of(newBooks(ledger), 'claude');
  Object.assign(account.saved, { billing: 'subscription', paid_fallback: false });
  work(account);
  return ledger;
};
const claude = async (options: Parameters<typeof routingDesk>[0]) => {
  const desk = await routingDesk({ installed: ['claude'], prints: () => '', status: '', ...options });
  return { desk, view: () => desk.port.usage().find((v) => v.vendor === 'claude')! };
};

test('the view keeps own money apart from what another program used of the account', async () => {
  const ledger = saved((account) => {
    spend(account, 1.25, false, NOW, 0);
    record(account, 'five_hour', 0.3, NOW + 9000, NOW - 3600, 0);
    record(account, 'five_hour', 0.35, NOW + 9000, NOW, 0);
    account.saved.learned = newAccount().saved.learned;
  });
  const { view } = await claude({ ledger });
  const u = view();
  assert.deepEqual([u.ownSpendUsd, u.foreignUse, u.outsideShare, u.windows[0]?.used], [1.25, true, 1, 0.35]);
  assert.ok(Math.abs(u.windows[0]!.expected - 0.5) < 1e-9);
});

test('the mark on the bar is clock time, even when the learned hours are uneven', async () => {
  const ledger = saved((account) => {
    record(account, 'five_hour', 0.35, NOW + 9000, NOW, 0);
    // Every point this person ever moved fell in the hour before now: by habit, most of the window is gone.
    account.saved.learned.mass[bin(NOW - 3600, 0)] = 50;
    account.saved.learned.covered = 336 * 3600;
  });
  const { view } = await claude({ ledger });
  const [w] = view().windows;
  assert.ok(w!.elapsed > 0.6, `the weighted share stays for pacing: ${w!.elapsed}`);
  assert.ok(Math.abs(w!.expected - 0.5) < 1e-9, `the mark is half the window's time: ${w!.expected}`);
});

test('a plan the person typed does not make unknown billing usable, nor hide the hint to sign in', async () => {
  const { desk, view } = await claude({});
  await desk.module.handlers!.answer_plan!({ vendor: 'claude', plan: 'max20x' }, { outside: false, checkRevoked: () => {} });
  const u = view();
  assert.deepEqual([u.plan, u.billingUnknown, u.state, u.askForPlan, u.billedPerUse], ['max20x', true, 'unknown', false, false]);
});

test('signing out clears what was known of the subscription, and a plan with another name starts the learning again', async () => {
  const known = () => saved((account) => {
    account.saved.plan = 'pro';
    record(account, 'five_hour', 0.35, NOW + 9000, NOW, 0);
  });
  const out = await claude({ ledger: known(), status: JSON.stringify({ loggedIn: false }) });
  await out.desk.port.account('claude');
  assert.deepEqual([out.view().billingUnknown, out.view().state], [true, 'unknown']);
  assert.notEqual(out.desk.port.whyNot('claude', undefined, false, 'turn'), null, 'nothing goes there by itself');

  const status = (subscriptionType: string) => JSON.stringify({ loggedIn: true, subscriptionType, authMethod: 'claude.ai' });
  const same = await claude({ ledger: known(), status: status('pro') });
  await same.desk.port.account('claude');
  const other = await claude({ ledger: known(), status: status('max') });
  await other.desk.port.account('claude');
  assert.deepEqual([same.view().relearning, other.view().relearning, other.view().plan], [false, true, 'max']);
});
