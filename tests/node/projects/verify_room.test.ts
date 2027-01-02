// Room for the tests and builds an agent starts in its own shell (src/projects/verify/room.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { testClock } from '../../../src/lib/clock.ts';
import { LONGEST, room } from '../../../src/projects/verify/room.ts';

const GB = 2 ** 30;
const settle = (): Promise<void> => new Promise((go) => setImmediate(go));
const scene = (gb: number | undefined) => {
  const clock = testClock();
  const pc = { free: gb };
  const ask = room(clock, () => (pc.free === undefined ? undefined : pc.free * GB));
  const started: string[] = [];
  const start = (command: string): void => void ask(command).then(() => started.push(command));
  const pass = async (ms: number): Promise<void> => {
    for (let t = 0; t < ms; t += 1000) {
      clock.tick(1000);
      await settle();
    }
  };
  return { pc, started, start, pass };
};

test('with memory free, or none that can be read, every test and build starts at once', async () => {
  for (const free of [8, undefined]) {
    const { started, start } = scene(free);
    for (const command of ['npm test', 'cargo build', 'npx vitest run', 'npm run proof']) start(command);
    await settle();
    assert.equal(started.length, 4);
  }
});

test('with little memory left they start one by one', async () => {
  const { started, start, pass } = scene(3);
  for (const command of ['npm test', 'cargo build', 'npx vitest run']) start(command);
  await settle();
  const seen = [started.length];
  for (let i = 0; i < 2; i++) {
    await pass(3000);
    seen.push(started.length);
  }
  assert.deepEqual(seen, [1, 2, 3]);
});

test('without memory one waits until there is some, and never past the limit; nothing else waits', async () => {
  const { pc, started, start, pass } = scene(1);
  start('npm test');
  const others = ['git status', 'cat vitest.config.ts', 'git grep vitest', 'git commit -m "fix jest"'];
  for (const other of others) start(other);
  await pass(5000);
  assert.deepEqual(started, others);
  pc.free = 8;
  await pass(1000);
  assert.deepEqual(started.splice(0), [...others, 'npm test']);
  pc.free = 1;
  for (const late of ['cargo test', 'cd app && CI=1 npx vitest run', 'npm run dist']) start(late);
  await pass(LONGEST - 1000);
  assert.equal(started.length, 0);
  const seen: number[] = [];
  for (const ms of [1000, 3000, 3000]) {
    await pass(ms);
    seen.push(started.length);
  }
  assert.deepEqual(seen, [1, 2, 3], 'they run anyway, one by one');
});
