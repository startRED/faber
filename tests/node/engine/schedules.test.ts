// A project's schedules on the engine's clock: claimed on the disk before the turn, one at a look, never twice.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { stateOf } from '../../../src/engine/schedules.ts';
import { newBook, readBook, save, withBook } from '../../../src/projects/project/schedules/book.ts';
import type { Message } from '../../../src/shared/model.ts';
import type { Schedule, ScheduleRun } from '../../../src/shared/projects.ts';
import { goalsBench, type GoalsBench } from './support/goals.ts';

const spec = (id: string, more: Partial<Schedule> = {}): Schedule => ({
  id, title: `Report ${id}`, prompt: 'Write a project report', recurrence: { kind: 'once', at: 60_000 }, target: null, graceMs: 3_600_000, paused: false, enabledByPerson: true, ...more,
});
const scheduled = async (...schedules: Schedule[]): Promise<GoalsBench> => {
  const b = await goalsBench({ goal: 'none' });
  await b.projects.edit(b.project, (p) => {
    const book = newBook();
    for (const one of schedules) save(book, one, 0);
    return withBook(p, book);
  });
  return b;
};
const runs = (b: GoalsBench): ScheduleRun[] => readBook(JSON.parse(readFileSync(b.file, 'utf8'))[0]).entries.flatMap((e) => e.runs);

test('a due schedule is claimed on the disk before its turn, and its run ends as the conversation did', async () => {
  const b = await scheduled(spec('s'));
  await b.advance(30);
  assert.equal(b.w.sent.length, 0, 'not due yet');
  await b.advance(30);
  const [sent] = b.w.sent;
  assert.deepEqual([b.w.sent.length, sent?.text, sent?.wake.why], [1, 'Write a project report', 'wake.schedule']);
  const c = b.s.conversations.get(sent!.id)!;
  assert.deepEqual([c.title, c.projectId, c.choice], ['Report s', b.project, { vendor: 'claude', model: 'sonnet', effort: 'medium' }]);
  const [run] = runs(b);
  assert.deepEqual([run?.state, run?.conversation, run?.id, run?.due], ['claimed', c.id, c.messages[0]?.id, 60_000], 'the message carries the name of the receipt');
  await b.advance(30);
  assert.deepEqual([runs(b)[0]?.state, b.w.sent.length], ['running', 1]);
  await b.finish(c.id, { stopped: true });
  await b.advance(30);
  assert.deepEqual([runs(b)[0]?.state, b.w.sent.length], ['stopped', 1]);
});

test('one starts at a look, and the next waits until the project is quiet', async () => {
  const b = await scheduled(spec('a'), spec('b'));
  await b.advance(60);
  assert.deepEqual([b.w.sent.length, runs(b).length], [1, 1]);
  await b.advance(300);
  assert.equal(b.w.sent.length, 1, 'the first still works');
  await b.finish(b.w.sent[0]!.id);
  await b.advance(30);
  assert.deepEqual(b.w.sent.map(({ id }) => b.s.conversations.get(id)?.title), ['Report a', 'Report b']);
});

test('one that was missed leaves a receipt and no turn', async () => {
  const b = await scheduled(spec('s', { graceMs: 0 }));
  b.w.full = true;
  await b.advance(400);
  b.w.full = false;
  await b.advance(30);
  assert.deepEqual(runs(b).map(({ state, reason, conversation }) => [state, reason, conversation]), [['skipped', 'reason.schedule.missed', null]]);
  assert.equal(b.w.sent.length, 0);
});

test('a claim that cannot be saved starts nothing and is tried again', async () => {
  const b = await scheduled(spec('s'));
  b.w.full = true;
  await b.advance(60);
  assert.deepEqual([b.w.sent.length, [...b.s.conversations.loaded()].length], [0, 0]);
  b.w.full = false;
  await b.advance(30);
  assert.equal(b.w.sent.length, 1);
});

test('nothing starts without git, copies, an account with room, a new conversation of its own or in a paused project', async () => {
  const cases: readonly ((b: GoalsBench) => unknown)[] = [
    (b) => (b.w.missing = true),
    (b) => (b.w.pick = null),
    (b) => (b.w.room = 'reason.keepGoing.quota'),
    (b) => (b.w.game = true),
    (b) => b.s.news.say('held', { on: true }),
    (b) => b.projects.edit(b.project, (p) => ({ ...p, separateCopies: false })),
    (b) => b.projects.edit(b.project, (p) => ({ ...p, paused: true })),
  ];
  for (const make of cases) {
    const b = await scheduled(spec('s'));
    await make(b);
    await b.advance(120);
    assert.deepEqual([b.w.sent.length, runs(b), [...b.s.conversations.loaded()].length], [0, [], 0], make.toString());
  }
  const b = await scheduled(spec('s', { target: 'c' }), spec('off', { enabledByPerson: false }));
  await b.advance(120);
  assert.deepEqual([b.w.sent.length, runs(b)], [0, []]);
});

test('a turn that is refused leaves a failed run with its reason, and no empty conversation', async () => {
  const b = await scheduled(spec('s'));
  b.w.sending = 'refused';
  await b.advance(60);
  assert.deepEqual(runs(b).map(({ state, reason }) => [state, reason]), [['failed', 'error.notConnected']]);
  assert.deepEqual([...b.s.conversations.loaded()], []);
  await b.advance(300);
  assert.equal(runs(b).length, 1, 'that occurrence was decided');
});

test('a refused schedule releases its copy before removal', async () => {
  const b = await scheduled(spec('s'));
  b.w.sending = 'refused';
  const calls: string[] = [];
  Object.assign(b.s.copies, { name: () => () => void calls.push('undo') });
  b.s.conversations.remove = async () => {
    calls.push('remove');
    throw new Error('ENOSPC');
  };
  await b.advance(60);
  assert.deepEqual(calls, ['undo', 'remove']);
  assert.equal(runs(b)[0]?.state, 'failed');
});

test('a schedule cannot start without a reserved copy', async () => {
  const b = await scheduled(spec('s'));
  Object.assign(b.s.copies, { name: () => undefined });
  await b.advance(60);
  assert.equal(b.w.sent.length, 0);
  assert.deepEqual(runs(b).map((run) => run.reason), ['error.copy.failed']);
});

test('a run is read from its own message and the reply after it', () => {
  const run = { id: 'r', state: 'claimed' } as ScheduleRun;
  const of = (reply: Partial<Message> | null, more: object = {}) => ({ messages: [{ id: 'r', role: 'user' }, ...(reply ? [{ id: 'a', role: 'assistant', text: 'x', status: 'done', ...reply }] : [])] as Message[], ...more });
  assert.equal(stateOf(run, undefined), 'interrupted');
  assert.equal(stateOf(run, { messages: [], queued: [{ id: 'r' }] as never }), 'running');
  assert.equal(stateOf(run, { messages: [] }), 'interrupted');
  assert.equal(stateOf(run, of(null)), 'interrupted');
  assert.equal(stateOf(run, of({ closed: true })), 'interrupted');
  assert.equal(stateOf(run, of({ status: 'streaming' })), 'running');
  assert.equal(stateOf(run, of({ status: 'stopped' })), 'stopped');
  assert.equal(stateOf(run, of({ error: 'error.quota' })), 'failed');
  assert.equal(stateOf(run, of({ wrapUp: { outcome: 'done' } as never })), 'done');
  assert.equal(stateOf(run, of({}, { area: 'project' })), 'done', 'words are an answer');
  assert.equal(stateOf(run, of({ text: '' }, { area: 'project' })), 'unconcluded', 'a process that ended without an error concluded nothing');
});
