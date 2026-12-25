// The ledger's count of requests of unknown cost, and the old mission records that share its place on the ledger.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { json } from '../../../src/shared/codec/codec.ts';
import { decode, encode } from '../../../src/shared/codec/json.ts';
import { ledger as codec } from '../../../src/shared/codec/store.ts';
import type { Ledger } from '../../../src/shared/store.ts';
import { finishUnbounded, load, recoverUnbounded, startUnbounded } from '../../../src/store/project_budget.ts';

const NOW = 2 * 86_400 + 3600;
const ledger = (extra = ''): Ledger => decode(codec, `{${extra}}`);
const kept = (l: Ledger): string => encode(json, (l as unknown as Record<string, unknown>).missionBudget);
/** What a version with missions wrote under `missionBudget`: grants, receipts and calibrations beside the counts. */
const OLD =
  '{"allocations":{},"disabled":["m0"],"futureField":{"big":18446744073709551615,"half":5.0,"keep":true},"grants":{"m1":{"capMicros":250000,"paused":true}},"lastAt":12.0,"schema":1,"unbounded":{"codex":0}}';

test('a ledger written with missions still loads and keeps what it held, to the byte', () => {
  const l = ledger(`"missionBudget":${OLD}`);
  assert.equal(load(l).lastAt, 12);
  startUnbounded(l, 'codex', NOW);
  finishUnbounded(l, 'codex');
  assert.equal(kept(l), OLD.replace('{"codex":0}', '{"codex":0},"unboundedAt":{"codex":176400.0}'));
});

test('a new record is written as the first engine wrote it', () => {
  const l = ledger();
  startUnbounded(l, 'codex', 7);
  assert.equal(kept(l), '{"lastAt":0.0,"schema":1,"unbounded":{"codex":1},"unboundedAt":{"codex":7.0}}');
});

test('a request of unknown cost is counted until it ends', () => {
  const l = ledger();
  assert.deepEqual(load(l).unbounded, {});
  finishUnbounded(l, 'codex');
  startUnbounded(l, 'codex', NOW);
  startUnbounded(l, 'codex', NOW + 1);
  assert.equal(load(l).unbounded.codex, 2);
  finishUnbounded(l, 'codex');
  assert.equal(load(l).unbounded.codex, 1);
  assert.throws(() => startUnbounded(l, 'codex', NaN), { key: 'reason.budget.clock' });
});

test('a request a dead engine left counted is reconciled once as unknown spend', () => {
  const l = ledger();
  startUnbounded(l, 'codex', NOW);
  startUnbounded(l, 'local', NOW);
  const saved = decode(codec, encode(codec, l));
  const spent: unknown[][] = [];
  const spend = (v: unknown, ...rest: unknown[]): void => void spent.push([v === saved.codex, ...rest]);
  assert.equal(recoverUnbounded(saved, spend), true);
  assert.equal(recoverUnbounded(saved, spend), false);
  assert.equal(load(saved).unbounded.codex, 0);
  assert.deepEqual(spent, [[true, null, true, NOW, 0]]);
});

test('a count with no date takes the newest reading, else the record time', () => {
  const reading = '"readings":{"a":{"used":1,"resets_at":2,"read_at":30},"b":{"used":1,"resets_at":2,"read_at":40}}';
  const at = (codex: string): number => {
    const l = ledger(`"codex":{${codex}},"missionBudget":{"schema":1,"unbounded":{"codex":1},"lastAt":5}`);
    let seen = -1;
    recoverUnbounded(l, (_l, _u, _i, now) => (seen = now));
    return seen;
  };
  assert.equal(at(reading), 40);
  assert.equal(at(''), 5);
});

test('a damaged count is corrupt', () => {
  for (const value of ['{}', '{"schema":999}', '{"schema":1,"unbounded":"x","lastAt":0.0}', 'null', '{"schema":1,"unbounded":{},"lastAt":-1}']) {
    const l = ledger(`"missionBudget":${value}`);
    assert.throws(() => load(l), { key: 'error.store.corrupt' }, value);
  }
  for (const value of ['{}', 'null', '{"unbounded":{"codex":-1}}']) {
    assert.throws(() => startUnbounded(ledger(`"missionBudget":${value}`), 'codex', 1), { key: 'error.store.corrupt' }, value);
  }
});
