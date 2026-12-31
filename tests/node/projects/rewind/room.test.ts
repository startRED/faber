// The room the history takes: what is let go to make a capture fit, what never is, and what the accounting counts.
import assert from 'node:assert/strict';
import { existsSync, ftruncateSync, mkdirSync, openSync, closeSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { during } from './cuts.ts';
import { randomBytes } from 'node:crypto';
import { Budget, FOLDER_LIMIT, RECOVERY_RESERVE, RETENTION, TOTAL_LIMIT } from '../../../../src/projects/rewind/budget.ts';
import { hexName, uuidName } from '../../../../src/projects/rewind/store.ts';
import type { Journal, Point } from '../../../../src/projects/rewind/records.ts';
import { CONVERSATION, Desk, emptySaved, key, newFolder } from './support.ts';

const MIB = 1024 * 1024;

/** A history with one small point of this project, taken after every other, and the means to fill it with more. */
const filled = async () => {
  const s = await Desk.start();
  s.write('file', 'x');
  s.git.names = ['file'];
  const first = await s.capture('m1', 1_000);
  await s.seal(1_001);
  const template = s.history.points.get(first.id)!;
  let made = 0;
  /** A point whose saved version is a pack of `bytes`, which only takes its length on the disk. */
  const point = (at: number, bytes: number, folder = template.folder): string => {
    const id = `00000000-0000-4000-8000-${String(++made).padStart(12, '0')}`;
    const pack = String(made).padStart(64, '0');
    for (const below of ['points', 'journals', 'staging', 'objects/pack']) mkdirSync(join(s.data, 'rewind', folder, below), { recursive: true });
    writeFileSync(join(s.data, 'rewind', folder, 'points', `${id}.json`), '{}');
    const file = openSync(join(s.data, 'rewind', folder, 'objects/pack', `pack-${pack}.pack`), 'w');
    ftruncateSync(file, bytes);
    closeSync(file);
    const image = { oid: 'a'.repeat(64), bytes: 1, protection: '', identity: '', pack, offset: 12 };
    s.history.points.set(id, { ...template, info: { ...template.info, id, at }, folder, sequence: at, before: { ...template.before, files: new Map([['file', image]]) }, after: null } as Point);
    return id;
  };
  const pin = (id: string): void => {
    const { folder, root, root_identity } = s.history.points.get(id)!;
    const journal: Journal = {
      id: '99999999-0000-4000-8000-000000000001', conversation: CONVERSATION, point: id, message_id: 'm', mode: 'both', folder, root, root_identity, at: 1, expires: RETENTION,
      operations: [], before: emptySaved(), after: emptySaved(), files_done: false, conversation_done: false, redo: false, retained: [], partial: false,
    };
    s.history.journals.set(journal.id, journal);
  };
  const packOf = (id: string): string => join(s.data, 'rewind', s.history.points.get(id)!.folder, 'objects/pack', `pack-${s.history.points.get(id)!.before.files.get('file')!.pack}.pack`);
  return { s, first: first.id, point, pin, packOf };
};
/** The history holds gigabytes in length here: nothing of it is left for the tests after. */
const emptied = (t: TestContext, s: Desk): void => void t.after(() => {
  s.history.close();
  rmSync(s.data, { recursive: true, force: true });
});

test('making room for a capture lets go of the oldest point that no open turn and no restore holds, and of nothing more', async (t) => {
  const { s, point, pin, packOf } = await filled();
  emptied(t, s);
  const held = point(1, 20 * MIB);
  pin(held);
  const active = point(2, 20 * MIB);
  s.history.active.add(active);
  const oldest = point(3, 110 * MIB);
  const gone = packOf(oldest);
  const newer = point(4, 41 * MIB);
  // Older than all, but of another folder: it gives this folder no room back.
  const foreign = point(0, 10 * MIB, 'e'.repeat(64));
  await s.history.cleanup(5);
  assert.ok(s.history.points.has(oldest), 'all of them fit until a capture asks for room');
  await s.capture('m2', 1_002);
  assert.equal(s.history.points.has(oldest), false);
  assert.equal(existsSync(gone), false);
  for (const id of [held, active, newer, foreign]) assert.ok(s.history.points.has(id), id);
});

for (const given of ['kept', 'given up']) test(`what was only read ahead makes room before any point does: ${given}`, async (t) => {
  const { s, first, point } = await filled();
  emptied(t, s);
  const ready = newFolder('ready');
  const names = ['a', 'b', 'c'];
  for (const name of names) writeFileSync(join(ready, name), randomBytes(7 * MIB));
  s.git.names = names;
  await s.history.prime(ready);
  const points = [1, 2, 3, 4, 5].map((at) => point(at, 170 * MIB, String(at).repeat(64)));
  await s.history.cleanup(6);
  const before = (await s.history.usage()).total;
  assert.ok(before > 870 * MIB, 'the reading is counted, and a capture no longer fits');
  if (given === 'given up') s.history.unprime(ready);
  s.git.names = ['file'];
  await s.capture('m2', 1_002);
  for (const id of [first, ...points]) assert.ok(s.history.points.has(id), id);
  assert.ok((await s.history.usage()).total < before - 20 * MIB);
});

test('when only held points remain the capture is refused and nothing is deleted', async (t) => {
  const { s, first, point, pin, packOf } = await filled();
  emptied(t, s);
  s.history.active.add(first);
  const held = point(1, 95 * MIB);
  pin(held);
  const active = point(2, 96 * MIB);
  s.history.active.add(active);
  await s.history.cleanup(3);
  s.history.resetWork();
  await assert.rejects(s.capture('m2', 1_002), key('budget'));
  for (const id of [first, held, active]) assert.ok(s.history.points.has(id), id);
  assert.ok(existsSync(packOf(held)) && existsSync(packOf(active)));
  assert.equal(s.history.work.filesDeleted, 0);
});

test('another folder loses a point only when the room of the whole history is what is missing', async (t) => {
  const { s, point } = await filled();
  emptied(t, s);
  const others = [1, 2, 3, 4, 5, 6].map((n) => point(n, 159 * MIB, String(n).padStart(64, 'f')));
  await s.history.cleanup(10);
  const elsewhere = newFolder('elsewhere');
  writeFileSync(join(elsewhere, 'file'), 'y');
  const { messages: _messages, piece_values: _values, queued: _queued, ...saved } = emptySaved();
  await s.history.capture({ root: elsewhere, conversation: CONVERSATION, saved, message: 'm2', turn: 't2', at: 1_002, unknownAuthor: false });
  assert.deepEqual(others.map((id) => s.history.points.has(id)), [false, true, true, true, true, true]);
});

test('a record that is let go loses its name before its versions, so a cut in between never brings the point back', async () => {
  const s = await Desk.start();
  s.write('file', 'before');
  s.git.names = ['file'];
  const { id } = await s.capture('m1', 1);
  await s.seal(2);
  const [store, packs] = [s.store, s.packs()];
  const over = (): Promise<never> => Promise.reject(new Error('the process ended'));
  await assert.rejects(during((name, real, asked) => (name === 'removeOwned' ? over() : real(...asked)), () => s.history.cleanup(RETENTION + 10)));
  assert.equal(existsSync(join(store, 'points', `${id}.json`)), false);
  assert.deepEqual(s.packs(), packs, 'the versions were not reached');
  await s.reopen(RETENTION + 11);
  assert.deepEqual(s.history.list(CONVERSATION), []);
  assert.deepEqual(readdirSync(join(store, 'staging')), []);
});

test('a hundred points that are all held refuse a capture, and too little free disk refuses it without spending anything', () => {
  const budget = new Budget(TOTAL_LIMIT);
  assert.throws(() => budget.capture('folder', 1, 100), key('budget'));
  budget.free = TOTAL_LIMIT - 1;
  assert.throws(() => budget.capture('folder', 1, 99), key('space'));
  assert.equal(budget.total, 0);
  budget.free = TOTAL_LIMIT;
  budget.capture('folder', 1, 99);
  assert.equal(budget.total, 0, 'asking takes no room');
});

test('what is staged counts inside both limits, the part kept for recovery is only for recovery, and recovery has no other', () => {
  const budget = new Budget(TOTAL_LIMIT, TOTAL_LIMIT - RECOVERY_RESERVE, new Map([['folder', FOLDER_LIMIT - RECOVERY_RESERVE]]));
  assert.throws(() => budget.reserve('folder', 1, false), key('budget'));
  budget.reserve('folder', RECOVERY_RESERVE, true);
  assert.deepEqual([budget.total, budget.of('folder')], [TOTAL_LIMIT, FOLDER_LIMIT]);
  assert.throws(() => budget.reserve('folder', 1, true), key('budget'));
  budget.change('folder', RECOVERY_RESERVE, 4096);
  assert.equal(budget.total, TOTAL_LIMIT - RECOVERY_RESERVE + 4096);
  assert.throws(() => budget.reserve('folder', RECOVERY_RESERVE - 4096 + 1, true), key('budget'));
});

test('a record being replaced counts both its old bytes and the new ones until the new one takes its name', () => {
  const budget = new Budget(TOTAL_LIMIT);
  budget.change('folder', 0, FOLDER_LIMIT - RECOVERY_RESERVE - 4096);
  assert.throws(() => budget.reserve('folder', 8192, false), key('budget'));
  budget.reserve('folder', 4096, false);
  budget.change('folder', 8192, 1024);
  assert.equal(budget.of('folder'), FOLDER_LIMIT - RECOVERY_RESERVE - 7168);
});

test('only the history’s own names are taken as its own, and the recovery part lies inside the limits', () => {
  assert.ok(hexName('a'.repeat(64), 64) && !hexName(`../${'a'.repeat(61)}`, 64) && !hexName('A'.repeat(64), 64) && !hexName('a'.repeat(63), 64));
  assert.ok(uuidName('3611dcb7-6387-47c6-8b25-1b6f20903171') && !uuidName('../outside') && !uuidName('3611dcb7-6387-47c6-8b25-1b6f20903171.json'));
  assert.deepEqual([TOTAL_LIMIT - RECOVERY_RESERVE, FOLDER_LIMIT], [960 * MIB, 256 * MIB]);
});
