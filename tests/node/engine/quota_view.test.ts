// What the screen and the routing are told while a reading may still rise, and which accounts are read at all. Ported from
// `engine/tests/quota_live.rs`.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LAG_CLAUDE, newBooks, newLedger, of, record, worked } from '../../../src/store/ledger.ts';
import { TICK } from '../../../src/core/cadence.ts';
import { DAY, NOW, type RoutingDesk, routingDesk, settle } from './support/routing_desk.ts';

const TEXT = 'You are currently using your subscription to power your Claude Code usage\n\nCurrent session: 10% used · resets Oct 10, 10:10am\nCurrent week (all models): 36% used · resets Oct 16, 8:00am';
const usage = (text = TEXT): string => JSON.stringify({ is_error: false, num_turns: 0, total_cost_usd: 0, usage: { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, result: text });
const reads = (d: RoutingDesk): number => d.ran.filter((r) => r.args.includes('/usage')).length;
const focus = async (d: RoutingDesk): Promise<void> => {
  d.module.handlers!.quota_attention!({ visible: true, focused: true }, { outside: false, checkRevoked: () => {} });
  await settle();
};

test('a CLI that is not installed is never read', async () => {
  const d = await routingDesk({ installed: ['codex'], prints: () => usage() });
  await focus(d);
  d.clock.tick(3600_000);
  await focus(d);
  assert.equal(reads(d), 0);
});

test('the screen is told the reading as it was, when it was taken, what is not counted yet and that it may rise', async () => {
  const ledger = newLedger();
  const account = of(newBooks(ledger), 'claude');
  Object.assign(account.saved, { billing: 'subscription', paid_fallback: false });
  account.saved.weights.raw = { m: 20 };
  account.live.lag = LAG_CLAUDE;
  record(account, 'five_hour', 0.1, NOW + 10_000, NOW - 300, 0);
  record(account, 'seven_day', 0.3, NOW + 4 * DAY, NOW - 300, 0);
  worked(account, { start: NOW - 200, finished: NOW - 100, model: 'm', cost: 0.5, incomplete: false }, NOW - 100);
  const d = await routingDesk({ installed: ['claude'], ledger, prints: () => '', status: '' });
  const view = d.port.usage().find((one) => one.vendor === 'claude')!;
  assert.ok(view.counting);
  const [five, week] = ['five_hour', 'seven_day'].map((name) => view.windows.find((w) => w.name === name)!);
  assert.deepEqual([five!.used, five!.readAt], [0.1, NOW - 300]);
  assert.ok(Math.abs((five!.uncounted ?? 0) - 0.1) < 1e-9);
  assert.equal(week!.uncounted, null);
});

test('a turn at work takes the spare quota away: the account is no longer called spare', async () => {
  const d = await routingDesk({ installed: ['claude'], prints: () => '', status: '' });
  d.port.signals('claude', { billing: 'subscription', paidFallback: false, plan: 'max' });
  d.port.quota('claude', { window: 'five_hour', used: 0.05, resetsAt: NOW + 9000 });
  d.port.quota('claude', { window: 'seven_day', used: 0.2, resetsAt: NOW + 3.5 * DAY });
  const state = () => d.port.usage().find((one) => one.vendor === 'claude')!.state;
  assert.equal(state(), 'spare');
  d.sent('c', 'hello', { area: 'chat' });
  d.turn('c', 'claude');
  assert.equal(state(), 'ok');
});

test('a focus right after the PC slept keeps what was read since as the start of the count, and reads once', async () => {
  let says = usage();
  const d = await routingDesk({ installed: ['claude'], prints: () => says });
  await settle();
  assert.equal(reads(d), 1);
  says = usage(TEXT.replace('36%', '86%'));
  const { now } = d.clock;
  d.clock.now = () => now() + 8 * 3600_000;
  await focus(d);
  assert.equal(d.disk.ledger.claude.readings.seven_day?.used, 0.86);
  d.clock.tick(TICK * 1000);
  await settle();
  assert.equal(reads(d), 2, 'the focus and the next look share the read');
  assert.equal(d.port.usage()[0]?.foreignUse, false);
});
