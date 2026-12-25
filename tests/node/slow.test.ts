import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { systemClock } from '../../src/lib/clock.ts';
import { type Beats, FILE, loopWatch, MAX_BYTES, named, slowLine, watchLoop, writeSlow } from '../../src/lib/slow.ts';
import { temporaryFolder } from './temp.ts';

/** A loop that moves only when told: `busy` is work that keeps it, `turn` lets the timers that are due run. */
const loop = () => {
  let at = 0;
  let waiting: { due: number; then: () => void }[] = [];
  const beats: Beats = { now: () => at, after: (ms, then) => void waiting.push({ due: at + ms, then }) };
  const told: string[] = [];
  const watch = loopWatch((waited, held, name) => told.push(`waited=${waited} held=${held} at=${name}`), beats);
  const turn = (): void => {
    const due = waiting.filter((one) => one.due <= at);
    waiting = waiting.filter((one) => one.due > at);
    for (const one of due) one.then();
  };
  return { watch, told, busy: (ms: number) => void (at += ms), turn, timers: () => waiting.length };
};

test('work that keeps the loop is told by name, once, and quick work is not', () => {
  const { watch, told, busy, turn } = loop();
  watch.run('command quick', () => busy(199));
  assert.deepEqual(told, []);
  busy(50);
  turn();
  watch.run('command open', () => busy(2310));
  turn();
  assert.deepEqual(told, ['waited=0 held=2310 at=command open']);
});

test('work inside other work makes one line, and what is left of the outer one another only when slow itself', () => {
  const { watch, told, busy, turn } = loop();
  watch.run('command send', () => {
    busy(100);
    watch.run('timer save', () => busy(300));
  });
  turn();
  assert.deepEqual(told, ['waited=0 held=300 at=timer save']);
  watch.run('command send', () => {
    busy(200);
    watch.run('timer save', () => busy(300));
  });
  assert.deepEqual(told.slice(1), ['waited=0 held=300 at=timer save', 'waited=0 held=200 at=command send']);
});

test('after an await the loop is still watched, and the line names what was under way, the newest first', async () => {
  const { watch, told, busy, turn } = loop();
  let finish = (): void => {};
  const answered = watch.run('command open', () => new Promise<void>((done) => { finish = done; }));
  watch.run(() => 'timer save', () => busy(1));
  for (let i = 0; i < 4; i += 1) {
    busy(50);
    turn();
  }
  assert.deepEqual(told, []);
  busy(450);
  turn();
  assert.deepEqual(told, ['waited=400 held=0 at=command open']);
  finish();
  await answered;
});

test('a quiet engine keeps no timer, and one command that waits for a person does not either', async () => {
  const { watch, busy, turn, timers } = loop();
  await watch.run('command state', async () => busy(3));
  busy(50);
  turn();
  busy(50);
  turn();
  assert.equal(timers(), 0);
  void watch.run('command pick_folder', () => new Promise(() => {}));
  for (let i = 0; i < 202; i += 1) {
    busy(50);
    turn();
  }
  assert.equal(timers(), 0);
});

test('a failure goes through as it is', async () => {
  const { watch } = loop();
  assert.throws(() => watch.run('command a', () => { throw new Error('no'); }), /no/);
  await assert.rejects(watch.run('command b', () => Promise.reject(new Error('later'))), /later/);
});

test('the log says a slow timer in the data folder, and nothing is kept after the watch ends', async () => {
  const dir = temporaryFolder('slow-log');
  const stop = watchLoop(dir);
  const keep = setInterval(() => {}, 1000);
  await new Promise<void>((done) => systemClock.after(1, function saveEverything() {
    const until = performance.now() + 220;
    while (performance.now() < until);
    done();
  }));
  stop();
  named('command after', () => {
    const until = performance.now() + 220;
    while (performance.now() < until);
  });
  clearInterval(keep);
  const lines = readFileSync(join(dir, FILE), 'utf8').trim().split('\n');
  assert.equal(lines.length, 1);
  assert.match(lines[0]!, /^\d{10} waited=0ms held=2\d\dms at=timer function saveEverything\(\) \{ const until/);
});

test('a big log starts over and keeps its older lines once', () => {
  const dir = temporaryFolder('slow-big');
  const file = join(dir, FILE);
  writeFileSync(file, 'x'.repeat(MAX_BYTES + 1));
  writeSlow(dir, slowLine(1, 0, 250.4, 'command\nopen'));
  assert.equal(readFileSync(file, 'utf8'), '1 waited=0ms held=250ms at=command open\n');
  assert.equal(statSync(join(dir, 'engine-slow.old.log')).size, MAX_BYTES + 1);
  writeSlow(join(dir, 'missing'), 'x');
  assert.ok(!existsSync(join(dir, 'missing')));
});
