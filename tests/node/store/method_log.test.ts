import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { join } from 'node:path';
import { test } from 'node:test';
import { MAX, counts, file, forget, note } from '../../../src/store/method_log.ts';
import { temporaryFolder } from '../temp.ts';

const folder = (): string => temporaryFolder('method');
/** The data folder's project list holding these ids. */
const listing = (dir: string, ...ids: string[]): void => writeFileSync(join(dir, 'projects.json'), JSON.stringify(ids.map((id) => ({ id, name: 'n', path: 'p' }))));
const textOf = (dir: string, id: string): string => readFileSync(file(dir, id)!, 'utf8');
const linesIn = (dir: string, id: string): string[] => textOf(dir, id).trimEnd().split('\n');
const logAtRotation = (dir: string, max: number): void => {
  const path = file(dir, 'p1')!;
  mkdirSync(dirname(path), { recursive: true });
  let text = '';
  for (let at = 0; text.length < max; at++) text += `{"at":${at},"event":"closed","secs":1}\n`;
  writeFileSync(path, text);
};

test('the counts follow the lines and skip what does not parse', async () => {
  const dir = folder();
  listing(dir, 'p1', 'p2');
  await note(dir, 'p1', 1, 'closed', 90);
  await note(dir, 'p1', 2, 'corrected', 0);
  await note(dir, 'p1', 3, 'closed', 30);
  await note(dir, 'p2', 4, 'closed', 5);
  appendFileSync(file(dir, 'p1')!, 'not json\n');
  assert.deepEqual(await counts(dir, 'p1'), { closed: 2, corrected: 1, closeSecs: 120 });
  assert.equal((await counts(dir, 'p2')).closed, 1);
  assert.deepEqual(await counts(dir, 'none'), { closed: 0, corrected: 0, closeSecs: 0 });
});

test('a line holds only the event, the seconds and the time', async () => {
  const dir = folder();
  listing(dir, 'p1');
  await note(dir, 'p1', 7, 'closed', 12);
  assert.equal(textOf(dir, 'p1'), '{"at":7,"event":"closed","secs":12}\n');
});

test('the same event at the same time is written once', async () => {
  const dir = folder();
  listing(dir, 'p1');
  for (let i = 0; i < 3; i++) await note(dir, 'p1', 7, 'corrected', 0);
  // Another conversation's line in between does not let the same message count again.
  await note(dir, 'p1', 8, 'closed', 5);
  await note(dir, 'p1', 7, 'corrected', 0);
  assert.equal((await counts(dir, 'p1')).corrected, 1);
});

test('the log stays bounded and drops the oldest lines', async () => {
  const dir = folder();
  listing(dir, 'p1');
  logAtRotation(dir, MAX);
  const newestOld = linesIn(dir, 'p1').at(-1)!;
  await note(dir, 'p1', 4_999, 'closed', 1);
  assert.ok(statSync(file(dir, 'p1')!).size < MAX + 100);
  const lines = linesIn(dir, 'p1');
  for (const line of lines) JSON.parse(line);
  assert.ok(lines.includes(newestOld), 'rotation must keep the recent part of the old log');
  assert.equal(lines.at(-1), '{"at":4999,"event":"closed","secs":1}');
  assert.ok(!textOf(dir, 'p1').includes('"at":0,'), 'the oldest is gone');
});

test('writers rotating at once keep every new line', async () => {
  const dir = folder();
  listing(dir, 'p1');
  logAtRotation(dir, 6_000);
  const expected: number[] = [];
  const writes: Promise<void>[] = [];
  for (let w = 1; w <= 8; w++) {
    for (let n = 0; n < 8; n++) {
      expected.push(1_000 * w + n);
      writes.push(note(dir, 'p1', 1_000 * w + n, 'closed', 1, 6_000));
    }
  }
  await Promise.all(writes);
  const written = linesIn(dir, 'p1').map((l) => (JSON.parse(l) as { at: number }).at).filter((at) => at >= 1_000);
  assert.deepEqual(written.sort((a, b) => a - b), expected);
});

test('a name that is not a plain id writes nothing, and a removed project takes its log', async () => {
  const dir = folder();
  listing(dir, 'keep', 'gone', '../x');
  await note(dir, '../x', 1, 'closed', 1);
  assert.ok(!existsSync(join(dir, 'method')));
  await note(dir, 'keep', 1, 'closed', 1);
  await note(dir, 'gone', 1, 'closed', 1);
  listing(dir, 'keep');
  await forget(dir, ['keep']);
  assert.deepEqual([(await counts(dir, 'keep')).closed, (await counts(dir, 'gone')).closed], [1, 0]);
  // A write queued before the project was removed runs after its log was deleted: it must not bring the log back.
  await note(dir, 'gone', 2, 'closed', 1);
  assert.ok(!existsSync(file(dir, 'gone')!));
});
