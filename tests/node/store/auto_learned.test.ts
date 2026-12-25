import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decode, encode } from '../../../src/shared/codec/json.ts';
import { autoLearned } from '../../../src/shared/codec/store.ts';
import { DOWN_AT, FORGET_AFTER, type Learned, type Signal, UP_AT, WINDOW, forget, isEmpty, kindOf, lifted, note, sanitized } from '../../../src/store/auto_learned.ts';

const T = 1_000_000;
const empty = (): Learned => ({ kinds: {} });
const times = (l: Learned, n: number, kind: string, signal: Signal, at = T): void => {
  for (let i = 0; i < n; i++) note(l, kind, signal, at);
};

test('the kind is read from the reason key and nothing else counts', () => {
  assert.equal(kindOf('reason.route.code.hard'), 'code');
  assert.equal(kindOf('reason.route.research.easy'), 'research');
  for (const other of ['reason.chosen', 'reason.autoDefault', 'reason.route.poetry.easy', 'reason.route.', '']) assert.equal(kindOf(other), undefined, other);
});

test('a kind is lifted after three redo points that are half of what was marked', () => {
  const l = empty();
  times(l, 2, 'code', 'redo');
  assert.ok(!lifted(l, 'code', T), 'two redos are not a habit');
  note(l, 'code', 'redo', T);
  assert.ok(lifted(l, 'code', T));
  assert.ok(!lifted(l, 'writing', T), 'another kind is untouched');
});

test('taking the step up counts twice', () => {
  const l = empty();
  note(l, 'math', 'stepUp', T);
  assert.ok(!lifted(l, 'math', T));
  note(l, 'math', 'redo', T);
  assert.ok(lifted(l, 'math', T));
});

test('redos among many kept answers are not a habit', () => {
  const l = empty();
  for (let i = 0; i < 3; i++) {
    note(l, 'writing', 'redo', T);
    assert.ok(!lifted(l, 'writing', T), 'a redo in every four answers stays under half');
    times(l, 3, 'writing', 'kept');
  }
  // Old redos fall out of the window as new answers are kept.
  times(l, WINDOW, 'writing', 'kept');
  times(l, 2, 'writing', 'redo');
  assert.ok(!lifted(l, 'writing', T));
});

test('a lift is one rung and goes back down after eight kept answers in a row', () => {
  const l = empty();
  times(l, UP_AT, 'code', 'redo');
  // More redos change nothing: the bound is one rung.
  times(l, 5, 'code', 'redo');
  assert.ok(lifted(l, 'code', T));
  // Seven kept answers are not enough, and a redo between them starts the count again.
  times(l, DOWN_AT - 1, 'code', 'kept');
  assert.ok(lifted(l, 'code', T));
  note(l, 'code', 'redo', T);
  times(l, DOWN_AT - 1, 'code', 'kept');
  assert.ok(lifted(l, 'code', T));
  note(l, 'code', 'kept', T);
  assert.ok(!lifted(l, 'code', T), 'eight kept in a row bring it back');
  // And it starts from nothing: one redo does not lift it again.
  note(l, 'code', 'redo', T);
  assert.ok(!lifted(l, 'code', T));
});

test('a kind not marked for sixty days is forgotten', () => {
  const l = empty();
  times(l, UP_AT, 'code', 'redo');
  assert.ok(lifted(l, 'code', T + FORGET_AFTER));
  assert.ok(!lifted(l, 'code', T + FORGET_AFTER + 1), 'stale at read time');
  note(l, 'code', 'redo', T + FORGET_AFTER + 1);
  assert.ok(!lifted(l, 'code', T + FORGET_AFTER + 1), 'and the old redos do not count toward a new lift');
});

test('an unknown kind is never stored, and forgetting clears everything', () => {
  const l = empty();
  note(l, 'poetry', 'redo', T);
  note(l, 'constructor', 'redo', T);
  assert.ok(isEmpty(l) && !lifted(l, 'constructor', T));
  times(l, UP_AT, 'code', 'redo');
  forget(l);
  assert.ok(isEmpty(l) && !lifted(l, 'code', T));
});

test('a file with unknown kinds or too many marks is cut down to what can mean something', () => {
  const marks = Array.from({ length: 40 }, () => '"kept"').join(',');
  const file = decode(autoLearned, `{"kinds":{"poetry":{"marks":["redo"],"lifted":true,"at":1},"code":{"marks":[${marks}],"at":${T + 500}}}}`);
  const l = sanitized(file, T);
  assert.deepEqual(Object.keys(l.kinds), ['code']);
  assert.equal(l.kinds.code!.marks.length, WINDOW);
  assert.equal(l.kinds.code!.at, T, 'a stamp from the future is read as now');
  l.kinds.code!.marks = ['redo'];
  assert.equal(encode(autoLearned, l), `{"kinds":{"code":{"marks":["redo"],"lifted":false,"at":${T}}}}`);
});
