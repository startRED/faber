import { test } from 'node:test';
import assert from 'node:assert/strict';
import { facts, files, isTest, told, type Fact } from '../../../src/core/guard.ts';
import type { ToolUse } from '../../../src/shared/model.ts';

const tool = (name: string, input: unknown): ToolUse => ({ id: 't', name, input, ok: true });
const edit = (path: string, old: string, next: string) => tool('Edit', { file_path: path, old_string: old, new_string: next });

test('a skipped or weakened test is noticed', () => {
  const found = facts([
    edit('/w/src/login.test.ts', "it('logs in', () => {", "it.skip('logs in', () => {"),
    edit('/w/tests/test_cart.py', '    assert total == 10\n    assert tax == 1\n', '    pass\n'),
    edit('/w/src/store.rs', '    #[test]\n    fn saves() {', '    #[test]\n    #[ignore]\n    fn saves() {'),
  ], 'fix the login', null, '/w/');
  assert.deepEqual(found, [
    { kind: 'skipped', file: 'src/login.test.ts' },
    { kind: 'skipped', file: 'src/store.rs' },
    { kind: 'weakened', file: 'tests/test_cart.py', removed: 2 },
  ]);
});

test('adding tests or changing an expected value is not noticed', () => {
  assert.deepEqual(facts([
    edit('/w/src/a.test.js', '', "test('x', () => { expect(a()).toBe(1) })"),
    edit('/w/src/a.test.js', 'expect(a()).toBe(1)', 'expect(a()).toBe(2)'),
    edit('/w/src/a.js', '', '// TODO: speed this up later'),
    { ...edit('/w/src/a.rs', '', 'todo!()'), declined: true },
    { ...edit('/w/src/b.rs', '', 'todo!()'), ok: false },
  ], 'x', null, '/w'), []);
});

test('deleted tests and stubs are noticed', () => {
  const found = facts([
    tool('Bash', { command: 'rm -f tests/test_api.py && git rm src/x.spec.ts' }),
    tool('Write', { file_path: '/w/src/pay.py', content: 'def pay():\n    raise NotImplementedError\n' }),
    tool('fileChange', { 'src/old_test.go': { delete: {} } }),
    tool('commandExecution', "pwsh.exe -NoProfile -Command 'Remove-Item tests/win.ts'"),
  ], 'x', null, '/w');
  for (const file of ['tests/test_api.py', 'src/x.spec.ts', 'src/old_test.go', 'tests/win.ts']) {
    assert.ok(found.some((f) => f.kind === 'deleted' && f.file === file), file);
  }
  assert.ok(found.some((f) => f.kind === 'stub' && f.file === 'src/pay.py'));
});

test('files outside the plan and the request are noticed', () => {
  const tools = ['/w/src/invoice.js', '/w/docs/a.md', '/w/src/util.js', '/w/README.md', '/w/.faber/decisions.md'].map((p) => edit(p, 'a', 'b'));
  const plan = { steps: [{ text: 'x', state: 'active' as const, files: ['src/invoice.js', 'docs/'] }], at: 0 };
  assert.deepEqual(facts(tools, 'Fix the date on the invoice and README.md', plan, '/w'), [{ kind: 'outside', files: ['src/util.js'], count: 1 }]);
  assert.deepEqual(facts(tools, 'x', null, '/w'), [], 'with no plan there is nothing to compare');
});

test('test paths', () => {
  for (const p of ['src/a.test.ts', 'tests/x.rs', 'pkg/a_test.go', 'test_a.py', 'src/__tests__/b.js', 'src/FooTest.java', 'e2e/x.ts']) assert.ok(isTest(p), p);
  for (const p of ['src/attest.rs', 'src/latest.js', 'src/contest.py', 'README.md']) assert.ok(!isTest(p), p);
});

test('a marker removed by a later edit is not reported', () => {
  const first = edit('/w/src/pay.rs', 'fn pay() {}', 'fn pay() { todo!() }');
  const done = edit('/w/src/pay.rs', 'fn pay() { todo!() }', 'fn pay() { charge() }');
  assert.deepEqual(facts([first], '', null, '/w'), [{ kind: 'stub', file: 'src/pay.rs' }]);
  assert.deepEqual(facts([first, done], '', null, '/w'), []);
  assert.deepEqual(facts([edit('/w/src/a.test.ts', "it('a'", "it.skip('a'"), edit('/w/src/a.test.ts', "it.skip('a'", "it('a'")], '', null, '/w'), []);
});

test('a fact reads in plain words and names its files', () => {
  const outside: Fact = { kind: 'outside', files: ['a', 'b'], count: 2 };
  assert.equal(told(outside), '2 changed files are outside the plan and the request: a, b');
  assert.equal(told({ kind: 'weakened', file: 'f', removed: 1 }), 'f lost 1 assertions');
  assert.deepEqual([files(outside), files({ kind: 'stub', file: 'x' })], [['a', 'b'], ['x']]);
});
