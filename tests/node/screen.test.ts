import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deltas } from '../screen/scenarios/homes.ts';
import { tutorialTiming } from '../screen/scenarios/sentinel.ts';

test('idle CPU attributes each interval to the right process even after PID reuse', () => {
  const app = { pid: 1, parent: 0, born: 10, name: 'app', role: 'main', renderer: false, privateMb: 0, cpuMs: 30 };
  const view = { ...app, pid: 2, parent: 1, role: 'renderer', renderer: true, cpuMs: 500 };
  assert.deepEqual(deltas([
    { at: 100, rows: [app, view] },
    { at: 1100, rows: [{ ...app, cpuMs: 35 }, { ...view, role: 'app', cpuMs: 750 }] },
    { at: 2120, rows: [{ ...app, cpuMs: 37 }, { ...view, born: 20, cpuMs: 1 }] },
  ]), [
    { elapsedMs: 1000, cpuMs: ['main#1:5.0', 'renderer#2:250.0'] },
    { elapsedMs: 2020, cpuMs: ['main#1:2.0', 'renderer#2:new', 'app#2:exit'] },
  ]);
});

test('tutorial timing distinguishes repeated timestamps from a stall before the card is visible', () => {
  const before = [12, 1, 0, 0, 100, 50, 0];
  const after = [152, 1, 0, 0, 100, 50, 1];
  const task = { at: 5, ms: 70 };
  const timing = tutorialTiming({
    samples: { 'tutorial.card': [[0, 0, 0, 0, 0, 0, 0], before, before, after] },
    longTasks: [task, { at: 152, ms: 60 }],
  });
  assert.equal(timing.first, 0);
  assert.equal(timing.firstVisible, 152);
  assert.deepEqual(timing.nonpositive, [{ i: 2, ms: 0, from: 12, to: 12 }]);
  assert.deepEqual(timing.maxGap, { ms: 140, before, after });
  assert.deepEqual(timing.longTasks, [task]);
});
