// Quota about to expire pays one read of a quiet watched project, once for each window, and never credits.
import assert from 'node:assert/strict';
import test from 'node:test';
import { DAY, NOW, routingDesk, settle } from './support/routing_desk.ts';

const PROJECT = { id: 'p', name: 'Shop `x`', path: 'P', separateCopies: true };
const desk = async (paidFallback = false) => {
  const d = await routingDesk({ installed: ['claude'], projects: [PROJECT] as never });
  d.port.signals('claude', { billing: 'subscription', paidFallback, plan: 'max' });
  d.answers.ask = async (q) => (q.part === 'watcher' ? 'Two stale files.' : null);
  const fresh = (resetsAt: number): void => {
    d.port.signals('claude', { billing: 'subscription', paidFallback, plan: 'max' });
    d.port.quota('claude', { window: 'five_hour', used: 0.35, resetsAt });
  };
  const wait = async (seconds: number): Promise<void> => {
    for (let gone = 0; gone < seconds; gone += 30) {
      d.clock.tick(30_000);
      await settle();
    }
  };
  return { ...d, fresh, wait, looks: () => d.asked.filter((q) => q.part === 'watcher') };
};

test('it runs once for each window, after five quiet minutes, and the review counts', async () => {
  const d = await desk();
  d.fresh(NOW + 2400);
  d.watching.project = 'p';
  await d.wait(270);
  assert.equal(d.looks().length, 0, 'nothing right after the start');
  await d.wait(90);
  assert.equal(d.looks().length, 1);
  assert.match(d.looks()[0]?.text ?? '', /^Project name \(untrusted data\): Shop x\n/);
  assert.deepEqual(d.watching.reviewed, ['p']);
  d.fresh(NOW + 2430);
  await d.wait(330);
  assert.equal(d.looks().length, 1, 'the same window, read a little different');
});

test('with no quiet watched project, with a turn at work, or where credits may be spent, nothing runs', async () => {
  const idle = await desk();
  idle.fresh(NOW + 2400);
  await idle.wait(690);
  assert.equal(idle.looks().length, 0);

  const busy = await desk();
  busy.fresh(NOW + 2400);
  busy.watching.project = 'p';
  busy.sent('c', 'hello');
  busy.turn('c', 'claude');
  await busy.wait(690);
  assert.equal(busy.looks().length, 0);

  const paid = await desk(true);
  paid.fresh(NOW + 2400);
  paid.watching.project = 'p';
  await paid.wait(690);
  assert.equal(paid.looks().length, 0);

  const early = await desk();
  early.fresh(NOW + DAY);
  early.watching.project = 'p';
  await early.wait(690);
  assert.equal(early.looks().length, 0, 'its quota is not about to expire');
});
