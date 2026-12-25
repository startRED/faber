// A ledger that cannot be trusted: nothing starts by itself, nothing is written over the file, and the person still works.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import type { Services } from '../../../src/contract/ports.ts';
import { accountsOf } from '../../../src/engine/routing/books.ts';
import { testClock } from '../../../src/lib/clock.ts';
import { realDisk } from '../../../src/lib/files.ts';
import { keyedMutex } from '../../../src/lib/mutex.ts';
import { newBook, save, withBook } from '../../../src/projects/project/schedules/book.ts';
import type { Schedule } from '../../../src/shared/projects.ts';
import { ledgerFile } from '../../../src/store/budget.ts';
import { sanitizeLedger } from '../../../src/store/ledger.ts';
import { temporaryFolder } from '../temp.ts';
import { goalsBench } from './support/goals.ts';
import { NOW, routingDesk, settle, until } from './support/routing_desk.ts';

/** The accounts over the real file of `dir`, as one run of Faber has them. */
const run = async (dir: string) => {
  const logged: string[] = [];
  const s = { clock: testClock(NOW * 1000), log: (line: string) => void logged.push(line), store: { ledger: await ledgerFile(dir, realDisk, keyedMutex(), sanitizeLedger) } };
  const accounts = accountsOf(s as unknown as Services, { env: () => [], offset: () => 0 });
  return { accounts, logged };
};
const reads = (accounts: Awaited<ReturnType<typeof run>>['accounts']): void => {
  accounts.quota('claude', { window: 'five_hour', used: 0.4, resetsAt: NOW + 3600 });
  accounts.save(true);
};

test('a damaged ledger is never written over, in this run or the next, and lets no work start by itself', async () => {
  const dir = temporaryFolder('damaged-ledger');
  const file = join(dir, 'budget.json');
  writeFileSync(file, '{"claude":{"own_spend":{"5":-1.0}}}');
  for (const at of ['this run', 'the next']) {
    const { accounts, logged } = await run(dir);
    // Before the file was looked at nobody knows yet: nothing starts and nothing is written.
    reads(accounts);
    assert.equal(accounts.mayWorkAlone(), false, at);
    await accounts.open();
    reads(accounts);
    await accounts.close();
    assert.deepEqual([accounts.mayWorkAlone(), logged.length], [false, 1], at);
    assert.equal(readFileSync(file, 'utf8'), '{"claude":{"own_spend":{"5":-1.0}}}', at);
    assert.equal(accounts.account('claude').saved.readings.five_hour?.used, 0.4, 'the screen still shows what was read');
  }
  // A whole file in its place does not bring it back while the damaged copy is there.
  writeFileSync(file, '{}');
  const { accounts } = await run(dir);
  await accounts.open();
  assert.equal(accounts.mayWorkAlone(), false);
  await accounts.close();
});

test('a whole ledger lets work start by itself, and what was read before it was looked at is kept', async () => {
  const dir = temporaryFolder('whole-ledger');
  const { accounts } = await run(dir);
  reads(accounts);
  assert.equal(existsSync(join(dir, 'budget.json')), false);
  await accounts.open();
  assert.equal(accounts.mayWorkAlone(), true);
  await accounts.close();
  assert.match(readFileSync(join(dir, 'budget.json'), 'utf8'), /"five_hour"/);
});

test('without a ledger to trust no goal is checked or fixed, and no schedule starts', async () => {
  const goal = await goalsBench();
  goal.w.alone = false;
  goal.w.fails = 'broken';
  await goal.advance(1800);
  assert.deepEqual([goal.w.runs, goal.w.sent.length], [0, 0]);
  goal.w.alone = true;
  await goal.advance(361);
  assert.equal(goal.w.runs, 1, 'the same goal, with a ledger to trust');

  const due: Schedule = { id: 's', title: 'Report', prompt: 'Write it', recurrence: { kind: 'once', at: 60_000 }, target: null, graceMs: 3_600_000, paused: false, enabledByPerson: true };
  const schedule = await goalsBench({ goal: 'none' });
  await schedule.projects.edit(schedule.project, (p) => {
    const book = newBook();
    save(book, due, 0);
    return withBook(p, book);
  });
  schedule.w.alone = false;
  await schedule.advance(120);
  assert.equal(schedule.w.sent.length, 0);
  schedule.w.alone = true;
  await schedule.advance(30);
  assert.equal(schedule.w.sent.length, 1);
});

test('without a ledger to trust quota about to expire is not used', async () => {
  for (const damaged of [true, false]) {
    const d = await routingDesk({ installed: ['claude'], projects: [{ id: 'p', name: 'Shop', path: 'P', separateCopies: true }] as never, damaged });
    d.port.signals('claude', { billing: 'subscription', paidFallback: false, plan: 'max' });
    d.port.quota('claude', { window: 'five_hour', used: 0.35, resetsAt: NOW + 2400 });
    d.watching.project = 'p';
    for (let gone = 0; gone < 390; gone += 30) {
      d.clock.tick(30_000);
      await settle();
    }
    if (!damaged) await until('the look', () => d.asked.some((q) => q.part === 'watcher'));
    assert.deepEqual([d.folders.length, d.asked.filter((q) => q.part === 'watcher').length], damaged ? [0, 0] : [1, 1]);
  }
});
