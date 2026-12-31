import assert from 'node:assert/strict';
import { constants, getPriority, setPriority } from 'node:os';
import { test } from 'node:test';
import { lower, ownPlace } from '../../../src/lib/priority.ts';

const { PRIORITY_BELOW_NORMAL: BELOW, PRIORITY_LOW: LOW, PRIORITY_NORMAL: NORMAL } = constants.priority;

// Only on Windows may a process take its place back, which this one must do in the end.
test('a program gives way without being raised, and Faber takes its own place back', { skip: process.platform !== 'win32' }, (t) => {
  const before = getPriority();
  t.after(() => setPriority(before));
  setPriority(NORMAL);
  lower(process.pid);
  assert.equal(getPriority(), BELOW);
  setPriority(LOW);
  lower(process.pid);
  assert.equal(getPriority(), LOW, 'one that chose the lowest place keeps it');
  ownPlace();
  assert.equal(getPriority(), NORMAL);
});
