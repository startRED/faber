// A reading that may still rise is treated as a floor until its own window was read after the work. Ported from
// `engine/tests/quota_live.rs`.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { discountOk, gate } from '../../../src/core/budget.ts';
import { LAG_CLAUDE, counting, newAccount, newBooks, of, planDetected, record, sanitize, snap, uncounted, worked } from '../../../src/store/ledger.ts';

const T0 = 1_791_620_000;
/** A subscription read just now, where a dollar of model "m" is 20 points of the five-hour window. */
const calibrated = () => {
  const books = newBooks();
  const account = of(books, 'claude');
  Object.assign(account.live, { billing: 'subscription', lag: LAG_CLAUDE });
  account.saved.paid_fallback = false;
  account.saved.weights.raw = { m: 20 };
  planDetected(account, 'max', T0);
  record(account, 'five_hour', 0.1, T0 + 10_000, T0, 0);
  record(account, 'seven_day', 0.3, T0 + 400_000, T0, 0);
  return { books, account };
};
const work = (account: ReturnType<typeof newAccount>, model: string, cost: number | null): void =>
  worked(account, { start: T0 + 20, finished: T0 + 60, model, cost, incomplete: false }, T0 + 60);
const used = (account: ReturnType<typeof newAccount>, now: number): number | undefined => snap(account, now).windows.find(([name]) => name === 'five_hour')?.[1].used;

test('a model with no conversion, or a request with no cost, gives only the mark and never a number', () => {
  const { account } = calibrated();
  work(account, 'never-measured', 0.5);
  assert.ok(counting(account, T0 + 120));
  assert.deepEqual([uncounted(account, 'five_hour', T0 + 120), used(account, T0 + 120)], [null, 0.1]);
  const costless = calibrated().account;
  work(costless, 'm', null);
  assert.equal(uncounted(costless, 'five_hour', T0 + 120), null);
});

test('time alone never makes a reading final: while every refresh fails the floor and the refusal stay', () => {
  const { account } = calibrated();
  record(account, 'five_hour', 0.9, T0 + 10_000, T0 + 5, 0);
  work(account, 'm', 0.5);
  const late = T0 + 60 + LAG_CLAUDE + 3600;
  assert.ok(counting(account, late));
  assert.ok(Math.abs((used(account, late) ?? 0) - 1) < 1e-9, '90% and the 10% not counted');
  assert.notEqual(gate(snap(account, late), null, { userTurn: { byHand: false } }, false, late), null);
});

test('a window is settled only by its own reading, taken after the work and the lag', () => {
  const { account } = calibrated();
  work(account, 'm', 0.5);
  const settled = T0 + 60 + LAG_CLAUDE;
  record(account, 'five_hour', 0.14, T0 + 10_000, settled - 1, 0);
  record(account, 'seven_day', 0.31, T0 + 400_000, settled - 1, 0);
  assert.ok(counting(account, settled), 'read before the counter could catch up');
  record(account, 'seven_day', 0.32, T0 + 400_000, settled, 0);
  assert.ok(counting(account, settled + 1));
  assert.notEqual(uncounted(account, 'five_hour', settled + 1), null, "another window's reading clears nothing here");
  assert.ok((used(account, settled + 1) ?? 0) > 0.14);
  record(account, 'five_hour', 0.19, T0 + 10_000, settled + 5, 0);
  assert.deepEqual([counting(account, settled + 6), used(account, settled + 6)], [false, 0.19]);
});

test('a ledger read from the disk with too much pending work folds the oldest instead of dropping it', () => {
  const { books, account } = calibrated();
  account.saved.work = Array.from({ length: 150 }, (_, i) => ({ start: T0 + i, finished: T0 + 30 + i, model: 'm', cost: 0.01, incomplete: false }));
  sanitize(books.ledger);
  const { saved } = of(books, 'claude');
  assert.equal(saved.work.length, 100);
  assert.ok(Math.abs((saved.folded?.points ?? 0) - 50 * 0.2) < 1e-9 && saved.folded?.unknown === false);
  assert.ok(counting(of(books, 'claude'), T0 + 200));
});

test('no discount is believed while the reading may still rise, with or without a number to add', () => {
  const { account } = calibrated();
  assert.ok(discountOk(snap(account, T0 + 60)));
  work(account, 'never-measured', 0.01);
  assert.ok(!discountOk(snap(account, T0 + 120)));
});
