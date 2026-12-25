// The rules of standing goals: what makes one, when it is due, what a failure is called, and the day's money.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import type { Seen } from '../../../src/projects/crash.ts';
import {
  add, addCrashes, BRIEF_CRASHES, BRIEF_LINES, crashSignature, DAILY_CAP_USD, dayOf, dueAt, EVERY, faberRepo, handledOf, MAX_GOALS, morningSummary, next, noGoals, noRoom, overCap,
  readGoals, RECHECK, remember, sawUpTo, signature, sortCrashes, STARTS_PER_DAY, undoStart, withGoals,
} from '../../../src/projects/project/goals.ts';
import type { Project } from '../../../src/shared/model.ts';
import type { CrashWatch, Goal, VerifyOutcome, VerifyVerdict } from '../../../src/shared/projects.ts';
import { temporaryFolder } from '../temp.ts';

const CHECK = 'cargo test';
const goal = (more: Partial<Goal> = {}): Goal => ({ id: 'a', words: 'no crashes', check: CHECK, state: 'holding', ...more });
const project = (more: object = {}): Project => ({ id: 'p', name: 'P', path: '/p', separateCopies: true, ...more }) as Project;
const ran = (summary: string, failures: string[], verdict: VerifyVerdict = 'failed'): VerifyOutcome => ({ level: 'full', checks: [{ command: CHECK, verdict, millis: 1, failures, summary }], millis: 1 });
const line = (at: number, message: string, more: Partial<Seen> = {}): Seen => ({ at, kind: 'panic', version: '0.1.0', commit: 'aaaaaaaaaaaa', thread: 'main', message, location: 'a.rs:3:9', ...more });
const key = (name: string) => ({ key: name });

test('only a confirmed check makes a goal, and the words are tidied', () => {
  const goals = noGoals();
  assert.throws(() => add(goals, 'a', 'no crashes', 'rm -rf /', [CHECK]), key('reason.goal.check'));
  assert.throws(() => add(goals, 'a', '   \n ', CHECK, [CHECK]), key('reason.goal.words'));
  assert.throws(() => add(goals, 'a', 'x', CHECK, []), key('reason.goal.check'), 'an unconfirmed list offers none');
  add(goals, 'a', 'no\n  crashes\u0007 ', CHECK, [CHECK]);
  assert.equal(goals.items[0]?.words, 'no crashes');
  for (let i = 1; i < MAX_GOALS; i += 1) add(goals, `g${i}`, 'again', CHECK, [CHECK]);
  assert.throws(() => add(goals, 'z', 'one more', CHECK, [CHECK]), key('reason.goal.many'));
  assert.throws(() => addCrashes(goals, 'z', 'one more', 1), key('reason.goal.many'), 'a crash goal counts toward the twelve');
});

test('a goal is due five minutes after start, then every six hours, and a failure again after ten minutes', () => {
  assert.equal(dueAt(goal(), 1000, false), 1300);
  assert.equal(dueAt(goal({ lastRun: 1400 }), 1000, false), 1400 + EVERY);
  assert.equal(dueAt(goal({ lastRun: -EVERY * 3 }), 1000, false), 1300, 'an old reading still waits the five minutes');
  const failed = { sig: 's', at: 2000 };
  assert.equal(dueAt(goal({ lastRun: 1400, failed }), 1000, false), 2600);
  assert.equal(dueAt(goal({ lastRun: 1400, failed }), 1000, true), 2600, 'not checked early, even after a fix');
  assert.equal(dueAt(goal({ lastRun: 1400 }), 1000, true), 1300, 'a goal whose fix ended is checked at once');
});

test('the same failure twice, ten minutes apart, breaks a goal, and once more after its fix it needs the person', () => {
  const failed = { sig: 's1', at: 100 };
  assert.equal(next(goal(), null, 0), 'holding');
  assert.equal(next(goal(), 's1', 100), 'wait');
  assert.equal(next(goal({ failed }), 's1', 99 + RECHECK), 'wait');
  assert.equal(next(goal({ failed }), 's1', 100 + RECHECK), 'start');
  assert.equal(next(goal({ failed }), 's2', 100 + RECHECK), 'wait', 'a different failure is not the same one twice');
  assert.equal(next(goal({ failed, state: 'needsYou' }), 's1', 100 + RECHECK), 'stay');
  assert.equal(next(goal({ failed, state: 'needsYou' }), null, 0), 'holding');
  const broke = goal({ state: 'broke', woke: 's1' });
  assert.deepEqual(next(broke, 's1', 9000), { needsYou: 'reason.goal.fixTried' });
  assert.equal(next(broke, 's2', 9000), 'wait', 'another failure after the fix is a new one');
  assert.equal(next({ ...broke, failed: { sig: 's2', at: 9000 } }, 's2', 9000 + RECHECK), 'start');
});

test('a failure keeps its name when only numbers and spacing change', () => {
  const one = signature(ran('failed (exit 101): 2 errors', ["thread 'main' panicked at src/lib.rs:12:5\nassertion failed in 3.4 s\n"]));
  const two = signature(ran('failed (exit 101): 3 errors', ["thread 'main' panicked at src/lib.rs:40:9\nassertion   failed in 11.9 s\n"]));
  const other = signature(ran('failed (exit 101): 2 errors', ["thread 'main' panicked at src/main.rs:1:1\nsomething else\n"]));
  assert.ok(one && two && other);
  assert.equal(one.sig, two.sig);
  assert.notEqual(one.sig, other.sig);
  assert.match(one.shown, /^cargo test\nfailed \(exit 101\)/);
  // The names in the records of the first engine must stay the same: this one is what it gives.
  assert.match(one.sig, /^[0-9a-f]{16}$/);
  assert.equal(signature(ran('x', [], 'notFinished')), null, 'a check that did not finish says nothing about the code');
  assert.equal(signature(ran('failed', ['x\n'.repeat(60)]))?.shown.split('\n').length, BRIEF_LINES);
});

test("the day's money and its two starts stop a fix, and a new day starts over", () => {
  const goals = noGoals();
  assert.equal(noRoom(goals, 10, 0), null);
  dayOf(goals, 10).usd = DAILY_CAP_USD - 0.01;
  assert.equal(noRoom(goals, 10, 0), null);
  assert.equal(noRoom(goals, 10, 0.02), 'reason.goal.cap', 'what could not be written counts');
  dayOf(goals, 10).usd += 0.02;
  assert.equal(noRoom(goals, 10, 0), 'reason.goal.cap');
  assert.equal(noRoom(goals, 11, 0), null);
  dayOf(goals, 11).started = STARTS_PER_DAY;
  assert.equal(noRoom(goals, 11, 0), 'reason.goal.daily');
  assert.equal(goals.day.usd, 0);
  // A clock set back is still the stored day: it never gives the money back.
  dayOf(goals, 11).usd = DAILY_CAP_USD;
  assert.ok(overCap(goals, 10, 0) && overCap(goals, 11, 0));
  dayOf(goals, 9).usd += 0.5;
  assert.deepEqual([goals.day.n, goals.day.usd], [11, DAILY_CAP_USD + 0.5]);
});

test('the morning line never says that all passed while a goal is broken or waits for the person', () => {
  const goals = noGoals();
  goals.items.push(goal());
  assert.equal(morningSummary(goals, 5), undefined);
  Object.assign(dayOf(goals, 5), { passed: 3 });
  assert.deepEqual(morningSummary(goals, 5), { key: 'away.summary.clean', n: 3 });
  assert.equal(morningSummary(goals, 6), undefined, 'another day');
  goals.day.reviewed = 1;
  assert.deepEqual(morningSummary(goals, 5), { key: 'away.summary.reviewed', n: 1 });
  goals.day.fixed = 2;
  assert.deepEqual(morningSummary(goals, 5), { key: 'away.summary.fixed', n: 2 });
  goals.items.push(goal({ id: 'b', state: 'needsYou' }));
  assert.deepEqual(morningSummary(goals, 5), { key: 'away.summary.reviewed', n: 1 });
  goals.day.reviewed = 0;
  assert.equal(morningSummary(goals, 5), undefined);
});

test('a record that is there but cannot be read is an error and never an empty list', () => {
  const corrupt = key('error.store.corrupt');
  assert.throws(() => readGoals(project({ goals: { auto: 'yes' } })), corrupt);
  assert.throws(() => readGoals(project({ goals: { items: [{ id: 'g', words: 'w', check: 'c', state: 'fromTheFuture' }] } })), corrupt, 'a state of a newer Faber is not guessed');
  assert.deepEqual(readGoals(project()), noGoals());
});

test('the project keeps the goals and every field Faber does not know', () => {
  const saved = JSON.parse(`{"id":"p1","name":"P","path":"/p","separateCopies":true,"future":{"a":1},
    "goals":{"auto":true,"capSeen":true,"later":7,"day":{"n":5,"usd":0.5,"started":1},
    "items":[{"id":"g1","words":"no crashes","check":"cargo test","state":"needsYou","lastRun":12.5,
      "failed":{"sig":"s","at":3.0},"woke":"s","conversation":"c1","reason":"reason.goal.fixTried","kept":"yes"}]}}`) as Project;
  const goals = readGoals(saved);
  assert.deepEqual([goals.auto, goals.capSeen, goals.items[0]?.state, goals.items[0]?.conversation], [true, true, 'needsYou', 'c1']);
  Object.assign(goals.items[0] ?? {}, { lastRun: 99 });
  const back = JSON.parse(JSON.stringify(withGoals(saved, goals))) as { future: unknown; goals: { later: number; items: Record<string, unknown>[] } };
  assert.deepEqual([back.future, back.goals.later, back.goals.items[0]?.['kept'], back.goals.items[0]?.['lastRun']], [{ a: 1 }, 7, 'yes', 99]);
  // A project that never had goals gains no key, and one emptied loses it.
  assert.ok(!('goals' in withGoals(project(), noGoals())));
  assert.ok(!('goals' in withGoals(saved, noGoals())));
});

test('a crash goal has no check, starts at the time it was added, and a project keeps one', () => {
  const goals = noGoals();
  addCrashes(goals, 'c', '  no\n new crashes ', 5000);
  assert.deepEqual(goals.items[0], { id: 'c', words: 'no new crashes', check: '', crashes: { since: 5000 }, state: 'holding' });
  assert.throws(() => addCrashes(goals, 'd', '  ', 1), key('reason.goal.words'));
  assert.throws(() => addCrashes(goals, 'e', 'a second', 1), key('reason.goal.crashesOne'));
  assert.deepEqual(readGoals(withGoals(project(), goals)).items[0]?.crashes?.since, 5000);
});

test('crash lines are named by the crash, not by when or which build', () => {
  const one = crashSignature([line(1, 'index 7 out of range')]);
  const newer = { commit: 'bbbbbbbbbbbb' };
  assert.equal(one?.sig, crashSignature([line(9, 'index 12 out of range', newer), line(10, 'index 12 out of range', newer)])?.sig);
  assert.notEqual(one?.sig, crashSignature([line(1, 'something else')])?.sig);
  assert.match(one?.shown ?? '', /build aaaaaaaaaaaa .*index 7 out of range/);
  assert.equal(crashSignature([]), null);
  const shown = crashSignature(Array.from({ length: 15 }, (_, n) => line(n, `m${n}`)))?.shown ?? '';
  assert.equal(shown.split('\n').length, BRIEF_CRASHES + 1);
  assert.ok(shown.startsWith('(5 older new lines not shown)') && shown.includes('m14') && !shown.includes('| m4'));
});

test('a crash handled is news only from a newer build, and an unclean exit is never one to fix', () => {
  const watch: CrashWatch = { since: 0 };
  const first = line(1, 'boom');
  assert.deepEqual(sortCrashes(watch, [first, line(2, '', { kind: 'unclean-exit' })]), { fresh: [first], again: [] });
  remember(watch, [handledOf(first)]);
  const newer = line(5, 'boom', { version: '0.1.1', commit: 'cccccccccccc' });
  const other = line(6, 'another');
  assert.deepEqual(sortCrashes(watch, [line(3, 'boom'), line(4, 'boom', { commit: 'bbbbbbbbbbbb' }), newer, other]), { fresh: [other], again: [newer] });
  remember(watch, [handledOf(newer), handledOf(newer)]);
  assert.equal(watch.fixed?.length, 2, 'no duplicate');
  assert.deepEqual(sortCrashes(watch, [newer]), { fresh: [], again: [] });
  remember(watch, Array.from({ length: 60 }, (_, n) => ({ sig: `s${n}`, version: 'v', commit: 'c' })));
  assert.deepEqual([watch.fixed?.length, watch.fixed?.[0]?.sig, watch.fixed?.at(-1)?.sig], [50, 's10', 's59']);
  // The mark follows the newest line but never goes past now, and never back.
  const mark: CrashWatch = { since: 0 };
  for (const [newest, now, want] of [[5000, 1000, 1000], [400, 9000, 1000], [2000, 9000, 2000]] as const) {
    sawUpTo(mark, newest, now);
    assert.equal(mark.since, want);
  }
});

test('a fix that could not be launched gives the crash lines back', () => {
  const before = goal({ check: '', crashes: { since: 5000 } });
  const started = goal({ check: '', conversation: 'c', woke: 's', crashes: { since: 9000, fixed: [{ sig: 's', version: 'v', commit: 'c' }] } });
  undoStart(started, before);
  assert.deepEqual(started, before);
});

test("only a folder with Faber's engine and shell crates is Faber's own repository", async () => {
  const dir = temporaryFolder('repo');
  const write = (file: string, text: string): void => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  };
  assert.equal(await faberRepo(dir), false);
  write('engine/Cargo.toml', '[package]\nname = "faber-engine"\n');
  assert.equal(await faberRepo(dir), false, 'the shell crate is missing');
  write('src-tauri/Cargo.toml', '[package]\nname = "faber"\n[dependencies]\n');
  assert.equal(await faberRepo(dir), true);
  write('src-tauri/Cargo.toml', '[package]\nname = "other"\n[dependencies]\nname = "faber"\n');
  assert.equal(await faberRepo(dir), false, 'a name outside the package table does not count');
});

test("the package faber with the engine's entry is Faber's own repository too", async () => {
  const dir = temporaryFolder('repo');
  mkdirSync(join(dir, 'src/host'), { recursive: true });
  writeFileSync(join(dir, 'package.json'), '{ "name": "faber" }');
  assert.equal(await faberRepo(dir), false, "the engine's entry is missing");
  writeFileSync(join(dir, 'src/host/main.ts'), '//');
  assert.equal(await faberRepo(dir), true);
  writeFileSync(join(dir, 'package.json'), '{ "name": "other", "dependencies": { "faber": "1" } }');
  assert.equal(await faberRepo(dir), false);
});
