// What is saved of a project's schedules: a claim is never played twice, and an edit loses no receipt.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { busy, dueOf, newBook, nextOf, readBook, record, save, update, withBook } from '../../../src/projects/project/schedules/book.ts';
import type { Project } from '../../../src/shared/model.ts';
import type { Schedule, ScheduleBook, ScheduleEntry } from '../../../src/shared/projects.ts';

const NOW = 1_800_000_000_000;
const spec = (more: Partial<Schedule> = {}): Schedule => ({
  id: 's1', title: 'Daily report', prompt: 'Write a project report', recurrence: { kind: 'every', from: NOW, minutes: 60 }, target: null, graceMs: 60_000, paused: false, enabledByPerson: true, ...more,
});
const project = { id: 'p', name: 'P', path: '/p' } as Project;
const saved = (schedule = spec()): { book: ScheduleBook; entry: ScheduleEntry } => {
  const book = newBook();
  save(book, schedule, NOW);
  return { book, entry: book.entries[0] ?? assert.fail('nothing saved') };
};

test('a saved claim prevents a replay, and a run by hand leaves the calendar alone', () => {
  const { book, entry: first } = saved();
  const at = { at: NOW, missed: false };
  assert.ok(record(first, 'r1', at, NOW, 'c1'));
  const entry = readBook(JSON.parse(JSON.stringify(withBook(project, book)))).entries[0] ?? assert.fail('lost');
  assert.equal(record(entry, 'r2', at, NOW, 'c2'), null, 'one at a time');
  assert.ok(update(entry, 'r1', 'interrupted', null));
  assert.equal(record(entry, 'r2', at, NOW, 'c2'), null, 'that occurrence was decided');
  assert.ok(record(entry, 'r3', undefined, NOW, 'c3'));
  assert.equal(entry.cursor, NOW + 1);
  assert.equal(update(entry, 'r1', 'done', null), false, 'a run that ended stays as it ended');
  assert.equal(update(entry, 'r3', 'skipped', null), false);
});

test('an edit does not discard active or finished receipts', () => {
  const { book, entry } = saved();
  record(entry, 'r1', undefined, NOW, 'c1');
  save(book, spec({ recurrence: { kind: 'once', at: NOW + 100 } }), NOW + 1);
  assert.deepEqual([book.entries.length, entry.cursor, entry.runs[0]?.id, busy(entry)], [1, NOW + 1, 'r1', true]);
});

test('saving a draft does not arm the clock', () => {
  const { entry } = saved(spec({ enabledByPerson: false }));
  assert.deepEqual([nextOf(entry), dueOf(entry, NOW), record(entry, 'r', { at: NOW, missed: false }, NOW, 'c')], [undefined, undefined, null]);
});

test('a missed occurrence keeps a receipt without a conversation', () => {
  const { entry } = saved();
  const run = record(entry, 'r', { at: NOW, missed: true }, NOW + 60_001, 'c');
  assert.deepEqual([run?.state, run?.conversation, run?.reason, busy(entry)], ['skipped', null, 'reason.schedule.missed', false]);
});

test('a schedule or a book that is not whole is refused and never replaced', () => {
  const corrupt = { key: 'error.store.corrupt' };
  for (const bad of [spec({ title: ' ' }), spec({ graceMs: -1 }), spec({ prompt: 'x'.repeat(32_001) }), spec({ id: '' })]) assert.throws(() => save(newBook(), bad, NOW), { key: 'error.schedule.invalid' });
  assert.throws(() => readBook({ ...project, schedules: { version: 2, entries: [] } } as Project), corrupt);
  assert.throws(() => readBook({ ...project, schedules: 'x' } as unknown as Project), corrupt);
  const { book } = saved();
  for (let i = 2; i <= 40; i += 1) save(book, spec({ id: `s${i}` }), NOW);
  assert.throws(() => save(book, spec({ id: 'one-more' }), NOW), { key: 'error.schedule.full' });
});
