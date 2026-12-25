import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Ledger, newBooks, newLedger } from '../../../src/store/ledger.ts';
import { finishUnbounded, loadBudget, recoverUnbounded, startUnbounded } from '../../../src/store/project_budget.ts';
import { decode, encode } from '../../../src/shared/codec/json.ts';
import { ledger as ledgerCodec } from '../../../src/shared/codec/store.ts';

const NOW = 2 * 86_400 + 3600;
const holding = (missionBudget: unknown): Ledger => decode(ledgerCodec, JSON.stringify({ missionBudget }));
const kept = (ledger: Ledger) => (ledger as unknown as { missionBudget: Record<string, Record<string, unknown>> }).missionBudget;
const corrupt = { key: 'error.store.corrupt' };

test('a ledger written with missions still loads and keeps what it held', () => {
  const l = holding({
    schema: 1, allocations: {}, bases: {}, disabled: ['m0'], unbounded: { codex: 0 }, lastAt: 12,
    grants: { m1: { capMicros: 250_000, vendors: { codex: 250_000 }, paused: true } }, invocations: {}, calibrations: {}, futureField: { keep: true },
  });
  assert.equal(loadBudget(l).lastAt, 12);
  startUnbounded(l, 'codex', NOW);
  finishUnbounded(l, 'codex');
  const back = kept(decode(ledgerCodec, encode(ledgerCodec, l)));
  assert.deepEqual([back.grants?.m1, back.futureField, back.unbounded], [{ capMicros: 250_000, vendors: { codex: 250_000 }, paused: true }, { keep: true }, { codex: 0 }]);
});

test('a request of unknown cost is counted until it ends', () => {
  const l = newLedger();
  assert.deepEqual(loadBudget(l).unbounded, {});
  finishUnbounded(l, 'codex');
  startUnbounded(l, 'codex', NOW);
  startUnbounded(l, 'codex', NOW + 1);
  assert.deepEqual([loadBudget(l).unbounded, loadBudget(l).unboundedAt], [{ codex: 2 }, { codex: NOW + 1 }]);
  finishUnbounded(l, 'codex');
  assert.equal(loadBudget(l).unbounded.codex, 1);
  finishUnbounded(l, 'codex');
  finishUnbounded(l, 'codex');
  assert.equal(loadBudget(l).unbounded.codex, 0, 'never below none');
  for (const now of [Number.NaN, -1, Number.POSITIVE_INFINITY]) assert.throws(() => startUnbounded(l, 'codex', now), { key: 'reason.budget.clock' });
});

test('a request a dead engine left counted is settled once as spending of unknown size', () => {
  const books = newBooks();
  startUnbounded(books.ledger, 'codex', NOW);
  startUnbounded(books.ledger, 'local', NOW);
  const back = newBooks(decode(ledgerCodec, encode(ledgerCodec, books.ledger)));
  assert.ok(recoverUnbounded(back));
  assert.ok(!recoverUnbounded(back));
  assert.deepEqual(loadBudget(back.ledger).unbounded, { codex: 0, local: 0 });
  assert.deepEqual(back.ledger.codex.unmetered, { 2: 1 });
  assert.deepEqual(back.local.saved.unmetered, { 2: 1 });
});

test('a request with no time of its own counts on the day of the last reading', () => {
  const books = newBooks(holding({ schema: 1, unbounded: { claude: 1, gemini: 1 }, lastAt: 5 * 86_400 }));
  books.ledger.claude.readings = { a: { used: 0, resets_at: 1, read_at: 3 * 86_400 }, b: { used: 0, resets_at: 1, read_at: 4 * 86_400 } };
  assert.ok(recoverUnbounded(books));
  assert.deepEqual([books.ledger.claude.unmetered, books.ledger.gemini.unmetered], [{ 4: 1 }, { 5: 1 }]);
});

test('a damaged count is corrupt, and nothing is counted on it', () => {
  for (const value of [{}, { schema: 999 }, { schema: 2, unbounded: {}, lastAt: 0 }, { schema: 1, unbounded: 'x', lastAt: 0 }, { schema: 1, unbounded: { other: 1 }, lastAt: 0 }, { schema: 1, unbounded: {}, lastAt: -1 }, null]) {
    assert.throws(() => loadBudget(holding(value)), corrupt, JSON.stringify(value));
  }
  for (const value of [null, [], { unbounded: 1 }, { unbounded: { codex: -1 } }, { unbounded: { codex: 'a' } }, { unbounded: {}, unboundedAt: 1 }]) {
    const l = holding(value);
    assert.throws(() => startUnbounded(l, 'codex', NOW), corrupt, JSON.stringify(value));
    assert.deepEqual(kept(l), value);
  }
});
