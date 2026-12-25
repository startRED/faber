// What one answer changed: exactly its turn's two saved versions, whatever came after.
import assert from 'node:assert/strict';
import { mkdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { DIFF_WORK, shortestEdits } from '../../../../src/projects/rewind/review.ts';
import { CONVERSATION, Desk, key } from './support.ts';

type Files = Readonly<Record<string, string | Uint8Array>>;
const put = (desk: Desk, files: Files): void => {
  for (const name of desk.git.names) rmSync(desk.path(name), { force: true });
  for (const [name, bytes] of Object.entries(files)) desk.write(name, bytes);
  desk.git.names = Object.keys(files);
};
/** One turn for `message`, that found and left these files. */
const turn = async (desk: Desk, message: string, at: number, before: Files, after: Files): Promise<void> => {
  put(desk, before);
  await desk.capture(message, at);
  put(desk, after);
  await desk.seal(at);
};
const only = (desk: Desk) => {
  const [point] = desk.history.points.values();
  assert.ok(point);
  return point;
};
const review = (desk: Desk, message = 'first', offset = 0) => desk.history.review(CONVERSATION, message, offset);
const patch = (desk: Desk, path: string, message = 'first', offset = 0) => desk.history.reviewPatch(CONVERSATION, message, path, offset);
const signed = (lines: readonly string[], sign: string): string[] => lines.filter((line) => line.startsWith(sign) && !line.startsWith(sign.repeat(3)));

test('empty files and changed properties are named without reading what the files hold', async () => {
  const desk = await Desk.start();
  await turn(desk, 'first', 1, { properties: 'same\n', 'empty-removed': '' }, { properties: 'same\n', 'empty-added': '' });
  const point = only(desk);
  const image = point.after?.files.get('properties');
  assert.ok(image && point.after);
  const files = new Map(point.after.files).set('properties', { ...image, protection: `${image.protection}\u0001` });
  desk.history.points.set(point.info.id, { ...point, after: { ...point.after, files } });
  desk.history.resetWork();
  for (const [path, notice] of [['properties', 'properties'], ['empty-added', 'emptyAdded'], ['empty-removed', 'emptyDeleted']] as const) {
    assert.deepEqual(await patch(desk, path), { lines: [], total: 0, binary: false, tooLarge: false, notice: `answerChanges.${notice}` });
  }
  assert.deepEqual(review(desk).files.map(({ path, status }) => [path, status]), [['empty-added', 'added'], ['empty-removed', 'deleted'], ['properties', 'modified']]);
  assert.equal(desk.history.work.objectReads, 0);
});

test('a point whose record could not be saved shows nothing, now and after a restart', async () => {
  const desk = await Desk.start();
  put(desk, { file: 'before\n' });
  const { id } = await desk.capture('first', 1);
  assert.deepEqual([review(desk).sealed, review(desk).coverage.unavailable, review(desk).coverage.incomplete], [false, false, true], 'the turn still runs');
  put(desk, { file: 'after\n' });
  const record = join(desk.store, 'points', `${id}.json`);
  renameSync(record, join(desk.data, 'kept.json'));
  mkdirSync(record);
  await assert.rejects(desk.seal(2));
  const failed = review(desk);
  assert.deepEqual([failed.sealed, failed.files.length, failed.coverage.unavailable, failed.coverage.incomplete], [false, 0, true, true]);
  await assert.rejects(patch(desk, 'file'), key('unavailable'));
  rmSync(record, { recursive: true });
  renameSync(join(desk.data, 'kept.json'), record);
  await desk.reopen(3);
  const cut = review(desk);
  assert.deepEqual([cut.sealed, cut.files.length, cut.coverage.unavailable, cut.coverage.incomplete], [false, 0, true, true]);
});

test('an answer shows its own turn alone, after a restart and over what the person wrote since', async () => {
  const desk = await Desk.start();
  await turn(desk, 'first', 1, { file: 'before\n' }, { file: 'first answer\n' });
  await turn(desk, 'second', 2, { file: 'first answer\n' }, { file: 'second answer\n' });
  desk.write('file', 'personal edits\n');
  await desk.reopen(3);
  const listed = review(desk);
  assert.deepEqual([listed.total, listed.files], [1, [{ path: 'file', added: 0, removed: 0, binary: false, countsKnown: false, tooLarge: false, status: 'modified' }]]);
  assert.deepEqual((await patch(desk, 'file')).lines, ['--- a/file', '+++ b/file', '@@ -1,1 +1,1 @@', '-before', '+first answer']);
  assert.equal(desk.read('file'), 'personal edits\n');
  assert.throws(() => desk.history.review('other', 'first', 0), key('unavailable'));
  await assert.rejects(patch(desk, '../outside'), key('unavailable'));
  await assert.rejects(patch(desk, 'missing'), key('unavailable'));
});

test('the list comes in pages, from the records alone', async () => {
  const desk = await Desk.start();
  await turn(desk, 'first', 1, {}, Object.fromEntries(Array.from({ length: 73 }, (_, i) => [`file-${String(i).padStart(3, '0')}`, 'saved\n'])));
  desk.history.resetWork();
  const [first, second] = [review(desk), review(desk, 'first', 50)];
  assert.deepEqual([first.files.length, second.files.length, first.total, desk.history.work.objectReads], [50, 23, 73, 0]);
  assert.equal(review(desk, 'first', Number.MAX_SAFE_INTEGER).files.length, 0);
});

test('a patch leaves out the equal middle, and says when the last line has no end', async () => {
  const desk = await Desk.start();
  const before = Array.from({ length: 100 }, (_, i) => `line ${i + 1}\n`).join('');
  await turn(desk, 'first', 1, { file: before, end: 'old' }, { file: before.replace('line 2\n', 'changed 2\n').replace('line 99\n', 'changed 99\n'), end: 'new\n' });
  const { lines } = await patch(desk, 'file');
  assert.deepEqual([signed(lines, '+').length, signed(lines, '-').length], [2, 2]);
  assert.deepEqual(lines.filter((line) => line.startsWith('@@')), ['@@ -1,5 +1,5 @@', '@@ -96,5 +96,5 @@']);
  assert.ok(!lines.some((line) => line.includes('line 50')));
  assert.deepEqual((await patch(desk, 'end')).lines.slice(3), ['-old', '\\ No newline at end of file', '+new']);
});

test('a patch comes in pages of a bounded size, and one too large or binary says so', async () => {
  const desk = await Desk.start();
  const many = (word: string): string => Array.from({ length: 5000 }, (_, i) => `${word} ${i}\n`).join('');
  const long = Array.from({ length: 60 }, (_, i) => `${i}:${'word '.repeat(1600)}\n`).join('');
  await turn(desk, 'first', 1, { dense: many('old') }, { dense: many('new'), long, binary: Uint8Array.of(0, 255), wide: `${'x'.repeat(16_385)}\n` });
  const all: string[] = [];
  for (let total = 1; all.length < total; ) {
    const page = await patch(desk, 'long', 'first', all.length);
    assert.ok(page.lines.length > 0 && page.lines.length <= 200 && Buffer.byteLength(page.lines.join('')) <= 128 * 1024);
    all.push(...page.lines);
    ({ total } = page);
  }
  assert.equal(signed(all, '+').length, 60);
  assert.equal((await patch(desk, 'binary')).binary, true);
  for (const path of ['dense', 'wide']) assert.deepEqual(await patch(desk, path), { lines: [], total: 0, binary: false, tooLarge: true });
});

test('turns that ran at the same time say so, also after a restart', async () => {
  const desk = await Desk.start();
  put(desk, { file: 'old' });
  await desk.capture('first', 1);
  await desk.capture('second', 2);
  put(desk, { file: 'new' });
  await desk.seal(3);
  await turn(desk, 'third', 4, { file: 'new' }, { file: 'newer' });
  await desk.reopen(5);
  assert.deepEqual(['first', 'second', 'third'].map((message) => review(desk, message).shared), [true, true, false]);
  // A record of an earlier version does not say it: two points that saw the very same files were together.
  for (const point of desk.history.points.values()) delete point.review_shared;
  assert.deepEqual(['first', 'second', 'third'].map((message) => review(desk, message).shared), [true, true, false]);
});

test('small diffs give both versions back with the fewest edits', () => {
  const sequences = Array.from({ length: 6 }, (_, length) => Array.from({ length: 1 << length }, (_, bits) => Array.from({ length }, (_, bit) => (bits & (1 << bit) ? 'b\n' : 'a\n')))).flat();
  for (const old of sequences) {
    for (const now of sequences) {
      const common = Array.from({ length: old.length + 1 }, () => Array.from({ length: now.length + 1 }, () => 0));
      const at = (i: number, j: number): number => common[i]?.[j] ?? 0;
      old.forEach((a, i) => now.forEach((b, j) => void ((common[i + 1] as number[])[j + 1] = a === b ? at(i, j) + 1 : Math.max(at(i, j + 1), at(i + 1, j)))));
      const edits = shortestEdits(old, now, DIFF_WORK) ?? [];
      assert.equal(edits.filter(([sign]) => sign !== ' ').length, old.length + now.length - 2 * at(old.length, now.length));
      assert.deepEqual(edits.filter(([sign]) => sign !== '+').map(([, line]) => line), old);
      assert.deepEqual(edits.filter(([sign]) => sign !== '-').map(([, line]) => line), now);
    }
  }
});
