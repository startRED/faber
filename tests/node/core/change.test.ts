import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KEPT, of } from '../../../src/core/change.ts';

const shown = (name: string, input: unknown) => of(name, input)!.lines.map((l) => [l.added, l.text]);

test('an edit step counts the lines it added and removed', () => {
  const edit = of('Edit', { file_path: 'a.rs', old_string: 'fn a() {\n  1\n}', new_string: 'fn a() {\n  2\n  3\n}' })!;
  assert.deepEqual([edit.added, edit.removed], [2, 1]);
  assert.deepEqual(edit.lines, [{ added: false, text: '  1' }, { added: true, text: '  2' }, { added: true, text: '  3' }]);
  assert.equal(of('Write', { content: '# B\r\n\r\nText\r\n' })!.added, 3);
  assert.equal(of('MultiEdit', { edits: [{ old_string: 'a', new_string: 'b' }, { old_string: 'c\nd', new_string: 'c' }] })!.removed, 2);
  assert.deepEqual(shown('fileChange', [{ path: 'n.txt', diff: '--- a/n.txt\n+++ b/n.txt\n@@ -1 +1 @@\n-baseline\n+escaped' }]), [[false, 'baseline'], [true, 'escaped']]);
  const keyed = of('fileChange', { 'n.txt': { update: { unified_diff: '@@ -1 +1 @@\n-a\n+b\n+c' } }, 'new.txt': { add: { content: 'x' } } })!;
  assert.equal(keyed.added, 3);
  assert.deepEqual(
    shown('fileChange', { b: { content: 'b' }, '10': { content: 'ten' }, '2': { content: 'two' } }).map((l) => l[1]),
    ['two', 'ten', 'b'],
  );
  assert.deepEqual(shown('Edit', { old_string: 'old A\nkeep\nold B', new_string: 'new A\nkeep\nnew B' }).map((l) => l[1]), ['old A', 'old B', 'new A', 'new B']);
  assert.equal(of('fileChange', [{ path: 'x', diff: '--- a/x\n+++ b/x\n@@ -1 +1 @@\n--- old\n+++ new' }])!.added, 1);
  const whole = (type: string, diff: string) => shown('fileChange', [{ path: 'x', kind: { type }, diff }]);
  assert.deepEqual(whole('add', '# List\n- one\n+ two\n'), [[true, '# List'], [true, '- one'], [true, '+ two']], 'a new file comes as its text');
  assert.deepEqual(whole('delete', 'a\n- b'), [[false, 'a'], [false, '- b']]);
  assert.deepEqual(whole('add', '@@ -0,0 +1 @@\n+harmless\nrun me').map(([, line]) => line), ['@@ -0,0 +1 @@', '+harmless', 'run me'], 'no line of it is left out');
  assert.deepEqual(whole('delete', '--- a\nb'), [[false, '--- a'], [false, 'b']]);
  assert.equal(of('Edit', { old_string: 'same', new_string: 'same' }), null);
  assert.equal(of('Read', { file_path: 'a.rs' }), null);
});

test('a big edit keeps its counts and only the first short lines', () => {
  const body = Array.from({ length: 500 }, (_, i) => `${i} ${'😀'.repeat(300)}`);
  const change = of('Write', { content: body.join('\n') })!;
  assert.deepEqual([change.added, change.removed, change.lines.length], [500, 0, KEPT]);
  assert.ok(change.lines.every((l) => Array.from(l.text).length === 200 && l.text.isWellFormed()));
  const before = body.join('\n');
  const middle = body.with(250, 'changed').join('\n');
  const one = of('Edit', { old_string: before, new_string: middle })!;
  assert.deepEqual([one.added, one.removed], [1, 1]);
  const wide = of('Edit', { old_string: `a\n${before}`, new_string: `b\n${before}\nc` })!;
  assert.deepEqual([wide.added, wide.removed], [502, 501]);
});
