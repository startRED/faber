// What a deletion could not finish: the folders of a deleted conversation that were in use, or on their way when Faber closed.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { leftoversOf } from '../../../src/engine/conversations/leftovers.ts';
import { testClock } from '../../../src/lib/clock.ts';
import { allowRemovals, endRemovals } from '../../../src/store/removal.ts';
import { workIn } from '../projects/git_support.ts';
import { temporaryFolder } from '../temp.ts';

const root = temporaryFolder('leftovers');
const windows = process.platform === 'win32';
const MINUTE = 60_000;
let worlds = 0;
const world = (t: TestContext) => {
  const base = join(root, `w${++worlds}`);
  const [dataDir, chatDir] = [join(base, 'data'), join(base, 'chats')];
  const clock = testClock(1);
  const logged: string[] = [];
  const run = (limit?: number) => leftoversOf({ dataDir, chatDir, clock, log: (line) => void logged.push(line) }, limit);
  const put = (...path: string[]): string => {
    const file = join(base, ...path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, 'words');
    return file;
  };
  t.after(allowRemovals);
  return { dataDir, chatDir, clock, logged, run, put, notes: () => readdirSync(join(dataDir, 'attachments')).filter((name) => name.startsWith('.removing-')) };
};
const until = async (what: () => boolean, why: string): Promise<void> => {
  for (let i = 0; i < 1_000 && !what(); i++) await new Promise((done) => setTimeout(done, 5));
  assert.ok(what(), why);
};

test('both folders of a deleted conversation go, nothing is left of the note, and the others stay', async (t) => {
  const { chatDir, dataDir, run, put, notes } = world(t);
  put('chats', 'one', 'deep', 'work.txt');
  put('data', 'attachments', 'one', 'picture.png');
  const others = [put('chats', 'two', 'work.txt'), put('data', 'attachments', 'two', 'picture.png')];
  const leftovers = run();
  leftovers.remove('one');
  leftovers.remove('never-had-any');
  await leftovers.stop();
  assert.deepEqual([existsSync(join(chatDir, 'one')), existsSync(join(dataDir, 'attachments', 'one')), notes()], [false, false, []]);
  assert.ok(others.every((file) => existsSync(file)));
});

test('a folder in use is tried again in the same run, later each time', { skip: !windows }, async (t) => {
  const { chatDir, clock, logged, run, put, notes } = world(t);
  put('chats', 'one', 'busy', 'work.txt');
  const free = workIn(join(chatDir, 'one', 'busy'));
  try {
    const leftovers = run(50);
    leftovers.remove('one');
    await until(() => logged.length === 1, 'the first try did not end');
    assert.deepEqual([existsSync(join(chatDir, 'one', 'busy', 'work.txt')), notes()], [false, ['.removing-one']]);
    clock.tick(10 * MINUTE);
    await until(() => logged.length === 2, 'no second try');
    clock.tick(19 * MINUTE);
    free();
    await new Promise((done) => setTimeout(done, 50));
    assert.ok(existsSync(join(chatDir, 'one')), 'the third try comes after twice as long');
    clock.tick(MINUTE);
    await until(() => !existsSync(join(chatDir, 'one')) && notes().length === 0, 'it never went');
  } finally {
    free();
  }
});

test('closing does not wait for a folder in use, and the next start finishes it', { skip: !windows }, async (t) => {
  const { chatDir, run, put, notes, clock, logged } = world(t);
  put('chats', 'one', 'busy', 'work.txt');
  const free = workIn(join(chatDir, 'one', 'busy'));
  try {
    const first = run(60_000);
    first.remove('one');
    await until(() => !existsSync(join(chatDir, 'one', 'busy', 'work.txt')), 'the removal did not begin');
    const from = performance.now();
    endRemovals();
    await first.stop();
    assert.ok(performance.now() - from < 5_000, `closing waited ${performance.now() - from} ms`);
    assert.deepEqual([existsSync(join(chatDir, 'one')), notes(), logged], [true, ['.removing-one'], []]);
    clock.tick(60 * MINUTE);
    assert.ok(existsSync(join(chatDir, 'one')), 'nothing goes on in a Faber that closed');
  } finally {
    free();
  }
  allowRemovals();
  const second = run();
  await second.resume();
  await until(() => !existsSync(join(chatDir, 'one')) && notes().length === 0, 'the next start left it');
  await second.stop();
});

test('a start removes only what a note names and no conversation has', async (t) => {
  const { chatDir, run, put, notes } = world(t);
  put('data', 'attachments', '.removing-back');
  put('data', 'conversations', 'back.json');
  put('data', 'attachments', '.removing-..');
  const kept = [put('chats', 'back', 'work.txt'), put('chats', 'unnamed', 'work.txt'), put('data', 'attachments', 'back', 'picture.png'), put('data', 'keep.txt')];
  put('data', 'attachments', '.removing-gone');
  put('chats', 'gone', 'work.txt');
  const leftovers = run();
  await leftovers.resume();
  await leftovers.stop();
  assert.ok(kept.every((file) => existsSync(file)), 'a conversation that is there again keeps its folders, and a folder nobody noted stays');
  assert.deepEqual([existsSync(join(chatDir, 'gone')), notes()], [false, ['.removing-..']]);
});
