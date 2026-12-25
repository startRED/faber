import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { gate } from '../../../src/core/budget.ts';
import { partRows } from '../../../src/core/usage_history.ts';
import { realDisk } from '../../../src/lib/files.ts';
import { keyedMutex } from '../../../src/lib/mutex.ts';
import { ledgerFile } from '../../../src/store/budget.ts';
import { load, recoverUnbounded, startUnbounded } from '../../../src/store/project_budget.ts';
import {
  type Account, PLAN_FRESH, RELEARN, askForPlan, canonicalReset, counting, learnWeights, sanitizeLedger, newAccount, newBooks, newLedger, of, outside, partTotals, planDetected,
  planFailed, planMissing, planOk, primary, record, relearning, sanitize, sanitizeVendor, settleLatePart, shape, snap, span, spendDays, spendPart, spendSaved, uncounted, worked,
} from '../../../src/store/ledger.ts';
import { decode, encode } from '../../../src/shared/codec/json.ts';
import { ledger as ledgerCodec, vendorLedger } from '../../../src/shared/codec/store.ts';
import type { LedgerWork } from '../../../src/shared/store.ts';
import { failingDisk } from './support.ts';

const HOUR = 3600;
const BASE = 345_600 + 2 * 86_400;
const RESET = BASE + 30 * 86_400;
const near = (got: number | null, want: number) => assert.ok(got !== null && Math.abs(got - want) < 1e-9, `${got} is not ${want}`);
const folder = (): Promise<string> => mkdtemp(path.join(process.env.FABER_TEST_TMP ?? tmpdir(), 'ledger-'));

test('readings that make no sense are dropped', () => {
  const l = newAccount();
  for (const used of [Number.NaN, -0.1, 7]) record(l, 'five_hour', used, RESET, BASE, 0);
  record(l, 'five_hour', 0.2, Number.POSITIVE_INFINITY, BASE, 0);
  record(l, 'five_hour', 0.2, BASE, BASE, 0);
  assert.deepEqual([l.saved.readings, l.saved.history], [{}, {}]);
  record(l, 'five_hour', 0.2, RESET, BASE, 0);
  assert.equal(l.saved.readings.five_hour?.used, 0.2);
});

test('the history is bounded', () => {
  const l = newAccount();
  for (let i = 0; i < 1000; i++) record(l, 'five_hour', 0.2, RESET, BASE + i * 60, 0);
  assert.equal(l.saved.history.five_hour?.length, 200);
  for (let i = 0; i < 1000; i++) span(l, { incomplete: false, start: i, end: i + 1, model: 'a', cost: null });
  assert.equal(l.saved.spans.length, 200);
});

test('abandoned windows expire without shrinking the history of the live ones', () => {
  const l = newAccount();
  for (let i = 0; i < 200; i++) record(l, 'seven_day_opus', 0.2, BASE + 7 * 86_400, BASE + i, 0);
  record(l, 'five_hour', 0.2, BASE + 10 * 86_400, BASE + 8 * 86_400, 0);
  assert.equal(l.saved.history.seven_day_opus?.length, 200, 'recent reset history remains available');
  const later = BASE + 32 * 86_400;
  for (let i = 0; i < 200; i++) record(l, 'five_hour', 0.2, later + 18_000, later + i, 0);
  assert.equal(l.saved.history.seven_day_opus, undefined);
  assert.equal(l.saved.history.five_hour?.length, 200);
});

test('other windows never shrink the history that pacing is learned from', () => {
  const l = newAccount();
  for (let i = 0; i < 250; i++) for (const window of ['five_hour', 'seven_day', 'seven_day_opus', 'seven_day_sonnet']) record(l, window, 0.2, RESET, BASE + i * 60, 0);
  assert.equal(Object.keys(l.saved.history).length, 4);
  for (const points of Object.values(l.saved.history)) assert.deepEqual([points.length, points[0]?.at], [200, BASE + 50 * 60]);
});

test('the shortest vendor-wide window is the one learned from', () => {
  const l = newAccount();
  record(l, 'seven_day', 0.4, RESET, BASE, 0);
  assert.equal(primary(l, BASE), 'seven_day');
  record(l, 'five_hour', 0.1, RESET, BASE, 0);
  record(l, 'seven_day_opus', 0.1, RESET, BASE, 0);
  assert.equal(primary(l, BASE), 'five_hour');
  record(l, '5_minutes', 0.1, RESET, BASE, 0);
  assert.equal(primary(l, BASE), '5_minutes');
});

test('the snapshot carries windows with their length', () => {
  const l = newAccount();
  record(l, 'seven_day_opus', 0.9, RESET, BASE, 0);
  record(l, 'five_hour', 0.3, RESET, BASE, 0);
  Object.assign(l.live, { billing: 'subscription', reach: { out: RESET } });
  const got = snap(l, BASE + 60);
  assert.deepEqual(got.windows.map(([name, w]) => [name, w.length]), [['five_hour', 18_000], ['seven_day_opus', 7 * 86_400]]);
  assert.deepEqual([got.billing, got.reach], ['subscription', { out: RESET }]);
});

test('a discount needs a fresh plan or a typed one', () => {
  const l = newAccount();
  assert.ok(!planOk(l, BASE));
  planDetected(l, 'max', BASE);
  assert.ok(planOk(l, BASE + PLAN_FRESH - 1));
  assert.ok(!planOk(l, BASE + PLAN_FRESH + 1));
  assert.ok(!planOk(l, BASE - 10), 'a clock that went back');
  l.saved.typed_plan = 'pro';
  assert.ok(planOk(l, BASE + 10 * HOUR));
});

test('a failed check does not refresh, and three in a row ask the user', () => {
  const l = newAccount();
  planFailed(l);
  planFailed(l);
  assert.ok(!askForPlan(l), 'two failures ask nothing');
  assert.ok(!planOk(l, BASE));
  planFailed(l);
  assert.ok(askForPlan(l));
  l.saved.typed_plan = 'pro';
  assert.ok(!askForPlan(l), 'already answered');
  const nameless = newAccount();
  planMissing(nameless);
  assert.ok(askForPlan(nameless), 'the command worked but the field is missing');
  planDetected(nameless, null, BASE);
  assert.ok(askForPlan(nameless), 'still no name');
  planDetected(nameless, 'max', BASE);
  assert.ok(!askForPlan(nameless));
});

test('a different plan name restarts the learning and the same one does not', () => {
  const l = newAccount();
  planDetected(l, 'pro', BASE);
  l.saved.weights.capacity = 10;
  planDetected(l, 'pro', BASE + HOUR);
  assert.equal(l.saved.weights.capacity, 10);
  assert.ok(!relearning(l, BASE + HOUR));
  planDetected(l, 'max', BASE + 2 * HOUR);
  assert.equal(l.saved.weights.capacity, null);
  assert.ok(relearning(l, BASE + 3 * HOUR));
  assert.ok(!relearning(l, BASE + 2 * HOUR + RELEARN + 1), '48 hours is enough');
  assert.equal(l.saved.since, BASE + 2 * HOUR);
});

test('a typed plan does not survive a detection that disagrees', () => {
  const l = newAccount({ typed_plan: 'pro' });
  planDetected(l, 'max', BASE);
  assert.equal(l.saved.typed_plan, null);
});

/** Consecutive 15-second turns: every reading is a completion, starting from the preceding turn's baseline. */
const block = (l: Account, k: number, points: number, cost: number): void => {
  const t = BASE + 15 * k;
  const reset = BASE + 5 * HOUR;
  const used = 0.05 + (points * k) / 100;
  if (k === 0) record(l, 'five_hour', used, reset, t, 0);
  span(l, { incomplete: false, start: t, end: t + 15, model: 'a', cost });
  record(l, 'five_hour', used + points / 100, reset, t + 15, 0);
};

test('a capacity that jumps is a plan change the name did not announce', () => {
  const l = newAccount();
  for (let k = 0; k < 8; k++) block(l, k, 3, 0.5);
  assert.ok(!learnWeights(l, BASE + 8 * 15));
  near(l.saved.weights.capacity, 6);
  for (let k = 8; k < 28; k++) block(l, k, 3, 2);
  const later = BASE + 28 * 15;
  assert.ok(learnWeights(l, later), '1.5 points per dollar against 6');
  assert.equal(l.saved.weights.capacity, null);
  assert.equal(l.saved.since, later);
  assert.ok(relearning(l, later + HOUR));
});

test('outside use shows in the snapshot as a jump', () => {
  const l = newAccount();
  const now = BASE + 10 * HOUR;
  record(l, 'five_hour', 0.1, RESET, now - 2 * HOUR, 0);
  record(l, 'five_hour', 0.16, RESET, now, 0);
  assert.ok(snap(l, now).jumped);
  assert.ok(outside(l, now).outside > 0);
});

test('work the counter may not hold yet raises the floor until every live window was read after it', () => {
  const l = of(newBooks(), 'claude');
  l.saved.weights.raw = { a: 2 };
  const work = (more: Partial<LedgerWork> = {}): LedgerWork => ({ start: BASE, finished: BASE + 60, model: 'a', cost: 1.5, incomplete: false, ...more });
  record(l, 'five_hour', 0.1, RESET, BASE - 60, 0);
  worked(l, work(), BASE + 60);
  assert.ok(counting(l, BASE + 61));
  near(uncounted(l, 'five_hour', BASE + 61), 0.03);
  near(snap(l, BASE + 61).windows[0]?.[1].used ?? null, 0.13);
  worked(l, work({ cost: null }), BASE + 61);
  near(uncounted(l, 'five_hour', BASE + 61), 0.03);
  record(l, 'five_hour', 0.12, RESET, BASE + 120, 0);
  near(uncounted(l, 'five_hour', BASE + 121), 0.03);
  record(l, 'five_hour', 0.13, RESET, BASE + 60 + 600, 0);
  assert.deepEqual([l.saved.work, counting(l, BASE + 700)], [[], false]);
});

test('what the reading already rose by is counted once, when all of the work is known', () => {
  const l = of(newBooks(), 'codex');
  l.saved.weights.raw = { a: 2 };
  record(l, 'five_hour', 0.1, RESET, BASE - 60, 0);
  worked(l, { start: BASE, finished: BASE + 60, model: 'a', cost: 1.5, incomplete: false }, BASE + 60);
  record(l, 'five_hour', 0.11, RESET, BASE + 90, 0);
  near(uncounted(l, 'five_hour', BASE + 91), 0.02);
});

test('too much pending work is folded, never forgotten', () => {
  const l = of(newBooks(), 'claude');
  l.saved.weights.raw = { a: 1 };
  record(l, 'five_hour', 0.1, RESET, BASE - 60, 0);
  for (let i = 0; i < 150; i++) worked(l, { start: BASE + i, finished: BASE + i + 1, model: i === 3 ? 'b' : 'a', cost: 0.1, incomplete: false }, BASE + i + 1);
  assert.equal(l.saved.work.length, 100);
  near(l.saved.folded?.points ?? null, 4.9);
  assert.deepEqual([l.saved.folded?.start, l.saved.folded?.finished, l.saved.folded?.unknown], [BASE, BASE + 50, true]);
  near(uncounted(l, 'five_hour', BASE + 200), 0.149);
});

test('a baseline of the day comes from the last sample before it, or from one at its first second', () => {
  const l = newAccount();
  const day = RESET - 23 * 86_400 - 7 * 86_400;
  const reset = day + 7 * 86_400;
  spendPart(l, 'main', 1, false, day, 0);
  record(l, 'seven_day', 0.2, reset, day + 86_400 - 100, 0);
  assert.deepEqual(l.saved.day_baselines, {});
  record(l, 'seven_day', 0.3, reset, day + 86_400 + 50, 0);
  assert.deepEqual([l.saved.day_baselines.seven_day?.reading.used, Object.values(l.saved.day_baselines.seven_day?.own_spend ?? {})], [0.2, [1]]);
  record(l, 'seven_day', 0.4, reset, day + 2 * 86_400, 0);
  record(l, 'seven_day', 0.39, reset, day + 2 * 86_400, 0);
  assert.equal(l.saved.day_baselines.seven_day?.reading.used, 0.39);
  assert.equal(l.saved.daily_samples.seven_day?.reading.used, 0.39);
});

test('the week is remembered but the moment is not', () => {
  const books = newBooks();
  const claude = of(books, 'claude');
  record(claude, 'five_hour', 0.3, RESET, BASE, 0);
  planDetected(claude, 'max', BASE);
  Object.assign(claude.live, { reach: { out: null }, overageActive: true, billing: 'usageBilled' });
  const json = encode(ledgerCodec, books.ledger);
  const back = newBooks(decode(ledgerCodec, json));
  assert.equal(back.ledger.claude.readings.five_hour?.used, 0.3);
  assert.equal(back.ledger.claude.plan, 'max');
  const { reach, overageActive, billing, planSeenAt } = of(back, 'claude').live;
  assert.deepEqual([reach, overageActive, billing, planSeenAt], ['clear', false, 'unknown', null], 'a plan seen last week proves nothing now');
  assert.ok(json.length < 20_000 && !/billing|reach|lag|seen/i.test(json), json);
});

test('a full ledger stays small', () => {
  const books = newBooks();
  for (const vendor of ['claude', 'codex'] as const) {
    const l = of(books, vendor);
    for (const window of ['five_hour', 'seven_day', 'seven_day_opus']) {
      for (let i = 0; i < 500; i++) record(l, window, (i % 100) / 100, 1_791_627_000.5 + i, 1_791_000_000.123 + i * 60, -10_800);
    }
    for (let i = 0; i < 500; i++) span(l, { incomplete: false, start: 1_791_000_000.123 + i, end: 1_791_000_030.456 + i, model: 'claude-sonnet-5-6', cost: 0.123456 });
  }
  const size = encode(ledgerCodec, books.ledger).length;
  assert.ok(size > 60 * 1024 && size < 128 * 1024, `${size} bytes`);
});

test('a ledger read from a damaged file cannot hurt', () => {
  const ledger = decode(ledgerCodec, `{"claude": {
    "readings": {"five_hour": {"used": -3.0, "resets_at": 1.0, "read_at": 1.0}, "seven_day": {"used": 0.4, "resets_at": 5.0, "read_at": 1.0}},
    "history": {"five_hour": [{"at": 1.0, "used": 9.0, "resets_at": 5.0}]},
    "spans": [{"start": 9.0, "end": 1.0, "model": "a", "cost": 0.1}, {"start": 1.0, "end": 2.0, "model": "a", "cost": -4.0}],
    "learned": {"mass": [1.0, 2.0], "covered": 5.0},
    "weights": {"w": {"a": 99.0, "b": 0.01}, "capacity": -1.0},
    "stretches": [{"model": "a", "ppd": 0.0}]
  }}`);
  sanitize(ledger);
  const v = ledger.claude;
  assert.deepEqual(Object.keys(v.readings), ['seven_day']);
  assert.deepEqual([v.history, v.spans, v.stretches], [{}, [], []]);
  assert.equal(v.learned.mass.length, 168, 'a shape of the wrong length is reset');
  assert.deepEqual([v.weights.w.a, v.weights.w.b, v.weights.capacity], [2, 0.5, null]);
  assert.equal(shape({ ...newAccount(), saved: v }).length, 168);
});

test('names that every object has are names like any other', () => {
  const l = newAccount();
  for (const name of ['constructor', '__proto__']) {
    assert.equal(canonicalReset(l, name, 1500.4, 1000), 1500);
    record(l, name, 0.2, RESET, BASE, 0);
    record(l, name, 0.3, RESET, BASE + 60, 0);
  }
  assert.deepEqual(Object.keys(l.saved.history).sort(), ['__proto__', 'constructor']);
  assert.equal(snap(l, BASE + 61).windows.length, 2);
});

test('spending over thirty days fills the gaps', () => {
  const l = newAccount({ own_spend: { 70: 9, 71: 1.25, 100: 2.5 }, unmetered: { 72: 3 } });
  const days = spendDays(l, 100);
  assert.deepEqual([days.length, days[0], days[1], days[29]], [30, [71, 1.25, 0], [72, 0, 3], [100, 2.5, 0]]);
});

test('spending by part tells what Faber added, and forgets after thirty-one days', () => {
  const l = newAccount();
  const at = (day: number) => day * 86_400 + 3600;
  spendPart(l, 'router', 0.02, false, at(60), 0);
  spendPart(l, 'main', 1.5, false, at(100), 0);
  spendPart(l, 'router', 0.03, false, at(100), 0);
  spendPart(l, 'review', 0.25, false, at(100), 0);
  spendPart(l, 'title', null, true, at(100), 0);
  assert.ok(!(60 in l.saved.part_spend));
  const [rows, overhead] = partRows(partTotals(l, 70, 100));
  assert.deepEqual([rows[0]?.part, rows[0]?.overhead], ['main', false]);
  near(overhead, 0.28);
  assert.equal(rows.find((r) => r.part === 'title')?.unmetered, 1);
  assert.deepEqual(partTotals(l, 105, 100), {}, 'a range that ends before it starts is empty');
  settleLatePart(l, 'title', 0.5, at(100), 0);
  assert.deepEqual(partTotals(l, 100, 100).title, { calls: 1, apiValueUsd: 0.5, unmetered: 1 });

  const legacy = decode(vendorLedger, '{"own_spend":{"100":1.0}}');
  assert.deepEqual(legacy.part_spend, {});
  const future = decode(vendorLedger, '{"part_spend":{"100":{"futurePart":{"calls":2,"apiValueUsd":0.5},"router":{"calls":1,"apiValueUsd":-3.0}}}}');
  for (let day = 1; day <= 40; day++) (future.part_spend[day] ??= {}).main = { calls: 1, apiValueUsd: 0.1, unmetered: 0 };
  sanitizeVendor(future);
  assert.equal(Object.keys(future.part_spend).length, 31);
  assert.deepEqual(Object.keys(future.part_spend[100] ?? {}), ['futurePart'], 'what a newer Faber wrote stays, what is below zero goes');
});

test('two reads share only the reset of a window that is still open', () => {
  const l = newAccount({ readings: { five_hour: { used: 0.1, resets_at: 1200, read_at: 900 } } });
  for (const [incoming, now, expected] of [[1080, 1000, 1200], [1079, 1000, 1079], [990, 1000, 990], [1200, 1200, 1200], [1250, 1200, 1250]] as const) {
    assert.equal(canonicalReset(l, 'five_hour', incoming, now), expected);
  }
  assert.equal(canonicalReset(l, 'seven_day', 1500.4, 1000), 1500);
});

test('paid use survives a restart, and not knowing stays careful', () => {
  for (const flag of [true, null]) {
    const l = newAccount({ paid_fallback: flag });
    record(l, 'seven_day', 0.95, RESET, BASE, 0);
    const back = newAccount(decode(vendorLedger, encode(vendorLedger, l.saved)));
    back.live.billing = 'subscription';
    assert.equal(back.saved.paid_fallback, flag);
    assert.equal(gate(snap(back, BASE), null, 'summary', false, BASE), 'paid');
  }
});

test('expired readings leave the live window and are removed by the next one', () => {
  const l = newAccount();
  record(l, 'five_hour', 1, BASE + HOUR, BASE, 0);
  record(l, 'seven_day', 0.05, RESET, BASE, 0);
  assert.equal(primary(l, BASE + 2 * HOUR), 'seven_day');
  assert.equal(snap(l, BASE + 2 * HOUR).windows.length, 1);
  record(l, 'seven_day', 0.06, RESET, BASE + 2 * HOUR, 0);
  assert.equal(l.saved.readings.five_hour, undefined);
});

// ---- The file, through the rules this module gives it ----

const opened = (dir: string, disk = realDisk) => ledgerFile(dir, disk, keyedMutex(), sanitizeLedger);

test('a damaged ledger blocks what spends and stays set aside after Chat rewrites it', async () => {
  for (const damaged of ['{"claude": {"readings": ', '{"claude":{"own_spend":{"5":-1.0}}}', '{"claude":{"own_spend":{"soon":1.0}}}', '{"missionBudget":{}}', '{"codex":{"unmetered":{"1":4294967296}}}']) {
    const dir = await folder();
    await writeFile(path.join(dir, 'budget.json'), damaged);
    const store = await opened(dir);
    await assert.rejects(store.forSpending(), { key: 'error.store.corrupt' }, damaged);
    const chat = store.now();
    assert.deepEqual(chat, newLedger());
    await store.change(() => ({ ...chat }));
    await assert.rejects(store.forSpending(), { key: 'error.store.corrupt' }, 'a rewrite does not turn damaged safety data into an empty budget');
    assert.equal(await readFile(path.join(dir, 'budget.json.quarantine'), 'utf8'), damaged);
  }
});

test('the first damaged copy is the one kept', async () => {
  const dir = await folder();
  for (const text of ['first', 'second']) {
    await writeFile(path.join(dir, 'budget.json'), text);
    await opened(dir);
  }
  assert.equal(await readFile(path.join(dir, 'budget.json.quarantine'), 'utf8'), 'first');
});

test('a missing ledger is an empty one and a good one reads back', async () => {
  const dir = await folder();
  const store = await opened(dir);
  assert.deepEqual(await store.forSpending(), newLedger());
  const books = newBooks();
  record(of(books, 'claude'), 'five_hour', 0.3, RESET, BASE, 0);
  await store.change(() => books.ledger);
  assert.equal((await store.forSpending()).claude.readings.five_hour?.used, 0.3);
});

test('a ledger that cannot be saved says why and keeps the old file', async () => {
  const dir = await folder();
  const books = newBooks();
  record(of(books, 'codex'), 'five_hour', 0.1, RESET, BASE, 0);
  await opened(dir).then((store) => store.change(() => books.ledger));
  record(of(books, 'codex'), 'five_hour', 0.9, RESET, BASE + HOUR, 0);
  const full = await opened(dir, failingDisk(1));
  await assert.rejects(full.change(() => ({ ...books.ledger })), { key: 'error.store.full' });
  assert.equal((await full.forSpending()).codex.readings.five_hour?.used, 0.1);
  assert.deepEqual(await readdir(dir), ['budget.json']);
});

test('fields a newer Faber wrote survive in the ledger', async () => {
  const dir = await folder();
  await writeFile(path.join(dir, 'budget.json'), '{"daily": {"day": 3, "spent": 1.0}, "claude": {"since": 1.0, "grants": [{"id": "g1"}]}}');
  const store = await opened(dir);
  await store.change((now) => ({ ...now }));
  const text = await readFile(path.join(dir, 'budget.json'), 'utf8');
  const back = JSON.parse(text) as { daily: unknown; claude: { grants: unknown; since: number } };
  assert.deepEqual([back.daily, back.claude.grants, back.claude.since], [{ day: 3, spent: 1 }, [{ id: 'g1' }], 1]);
  assert.match(text, /"spent":1\.0/, 'even the way its number was written');
});

test('a request a dead engine left counted becomes spending of unknown size', () => {
  const ledger = newLedger();
  startUnbounded(ledger, 'codex', BASE);
  assert.equal(recoverUnbounded(ledger, spendSaved), true);
  assert.deepEqual([ledger.codex.unmetered, load(ledger).unbounded.codex], [{ [Math.floor(BASE / 86_400)]: 1 }, 0]);
});
