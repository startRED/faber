import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countChanges, facing, lineDiff, nearChanges } from '../../ui/line-diff.ts';

const show = (before: string, after: string) => lineDiff(before, after).map(({ kind, text }) => `${kind === 'add' ? '+' : kind === 'del' ? '-' : ' '}${text}`);

test('a changed line leaves and comes in its place, and line endings are no change', () => {
  assert.deepEqual(show('a\nb\nc\n', 'a\nx\nc'), [' a', '-b', '+x', ' c']);
  assert.deepEqual(show('a\r\nb\r\n', 'a\nb'), [' a', ' b']);
  assert.deepEqual(show('a\nb\nc\nd', 'b\nc\ne\nd'), ['-a', ' b', ' c', '+e', ' d']);
  assert.deepEqual(countChanges(lineDiff('a\nb', 'a\nb\nc\nd')), { add: 2, del: 0 });
});

test('either side can be rebuilt from the difference', () => {
  const lines = (seed: number) => Array.from({ length: 40 }, (_, i) => `line ${(i * seed) % 7}`);
  const before = lines(3), after = [...lines(5).slice(0, 20), ...lines(3).slice(10)];
  const made = lineDiff(before.join('\n'), after.join('\n'));
  assert.deepEqual(made.filter((line) => line.kind !== 'add').map((line) => line.text), before);
  assert.deepEqual(made.filter((line) => line.kind !== 'del').map((line) => line.text), after);
});

test('only what is near a change is kept, with one gap for each part left out', () => {
  const before = Array.from({ length: 30 }, (_, i) => String(i));
  const near = nearChanges(lineDiff(before.join('\n'), before.with(15, 'x').join('\n')));
  assert.deepEqual(near.map((line) => (line.kind === 'gap' ? '…' : line.text)), ['…', '12', '13', '14', '15', 'x', '16', '17', '18', '…']);
  assert.deepEqual(nearChanges(lineDiff('same', 'same')), []);
});

test('two texts face each other: what each side says in a place, and how many equal lines are left out', () => {
  const before = Array.from({ length: 12 }, (_, i) => String(i));
  const { rows, places } = facing(nearChanges(lineDiff(before.join('\n'), [...before.slice(0, 5), 'x', 'y', ...before.slice(6), 'end'].join('\n'))));
  assert.equal(places, 2);
  assert.deepEqual(rows.map((row) => (row.gap ? `(${row.gap})` : row.same ? row.left : `${row.left ?? '·'}|${row.right ?? '·'}`)),
    ['(2)', '2', '3', '4', '5|x', '·|y', '6', '7', '8', '9', '10', '11', '·|end']);
  assert.deepEqual(facing(nearChanges(lineDiff('same', 'same'))), { rows: [], places: 0 });
});
