import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Child, edits, FAILS, key, MAIN_REPEATS, QUIET, QUIET_COMMAND, REPEATS, root } from '../../../src/core/stuck.ts';
import { inputHash } from '../../../src/core/pending_a.ts';
import type { ToolUse } from '../../../src/shared/model.ts';

const step = (id: string, name: string, input: unknown, parent: string | null = 'call'): ToolUse => ({ id, name, input, ...(parent !== null && { parent }) });
const ended = (tool: ToolUse, ok: boolean): ToolUse => ({ ...tool, ok });

test('large inputs compare using the full input hash, whatever the key order', () => {
  const full = { content: 'x'.repeat(5000) };
  const preview = { ...step('a', 'Write', { content: 'x'.repeat(256) }), detail: { pages: 1, bytes: 5000, hash: inputHash(full) } };
  assert.equal(key(preview), key(step('b', 'Write', full)));
  assert.notEqual(key(preview), key(step('b', 'Write', { content: `${'x'.repeat(4999)}y` })));
  assert.equal(inputHash({ b: 1, a: [2] }), inputHash({ a: [2], b: 1 }));
  assert.equal(inputHash({ a: 1 }), '015abd7f5cc57a2dd94b7590f04ad8084273905ee33ec5cebeae62276a97f862');
});

test('the same step six times in a row is a repeat and another step ends it', () => {
  const child = new Child(0);
  const read = (n: number) => step(`r${n}`, 'Read', { file_path: 'a.rs' });
  for (let n = 1; n < REPEATS; n++) {
    child.started(read(n), n);
    child.ended(ended(read(n), true), n);
  }
  assert.equal(child.sign(10), null);
  child.started(read(REPEATS), 10);
  assert.equal(child.sign(10), 'repeat');
  child.started(step('g', 'Grep', { pattern: 'x' }), 11);
  assert.equal(child.sign(11), null);
});

test('a check fails three times unchanged but an edit between is work', () => {
  const run = (id: string) => step(id, 'Bash', { command: 'cargo test' });
  const child = new Child(0);
  const fail = (id: string, ok = false) => {
    child.started(run(id), 1);
    child.ended(ended(run(id), ok), 2);
  };
  fail('t1');
  fail('t2');
  assert.equal(child.sign(2), null);
  const edit = step('e', 'Edit', { file_path: 'src/lib.rs' });
  child.started(edit, 2);
  child.ended(ended(edit, true), 2);
  assert.ok(edits(ended(edit, true)) && !edits(ended(edit, false)));
  fail('t3');
  assert.equal(child.sign(2), null);
  fail('t4');
  fail('t5');
  assert.equal(child.sign(2), 'failing');
  fail('t6', true);
  assert.equal(child.sign(2), null);
});

test('the main agent shows the same step ten times or failing three times with nothing changed', () => {
  const main = new Child(0);
  const run = (n: number) => step(`t${n}`, 'Bash', { command: 'npm test' });
  const read = (n: number) => step(`r${n}`, 'Read', { file_path: 'a.rs' });
  for (let n = 1; n < MAIN_REPEATS; n++) {
    main.started(read(n), 1);
    main.ended(ended(read(n), true), 1);
    main.started(step(`g${n}`, 'Grep', { pattern: 'x' }), 1);
  }
  assert.equal(main.mainSign(), null);
  main.started(read(MAIN_REPEATS), 2);
  assert.equal(main.mainSign(), 'repeat');
  const edit = step('e', 'Edit', { file_path: 'src/lib.rs' });
  main.started(edit, 3);
  main.ended(ended(edit, true), 3);
  assert.equal(main.mainSign(), null);
  for (let n = 1; n <= FAILS; n++) {
    assert.equal(main.mainSign(), null);
    main.started(run(n), 4);
    main.ended(ended(run(n), false), 4);
  }
  assert.equal(main.mainSign(), 'failing');
});

test('a refused step is never a failure', () => {
  const child = new Child(0);
  for (const id of ['a', 'b', 'c']) child.ended({ ...ended(step(id, 'Bash', { command: 'rm -rf build' }), false), declined: true }, 1);
  assert.equal(child.sign(1), null);
});

test('silence counts longer while a command runs and an answer restarts the clock', () => {
  const child = new Child(0);
  assert.equal(child.sign(QUIET), null);
  assert.equal(child.sign(QUIET + 1), 'silent');
  child.asked(QUIET + 1);
  assert.equal(child.sign(QUIET + 2), null);
  const build = step('b', 'commandExecution', 'cargo build');
  child.started(build, 1000);
  assert.equal(child.sign(1000 + QUIET + 1), null);
  assert.equal(child.sign(1000 + QUIET_COMMAND + 1), 'silent');
  child.ended(ended(build, true), 1000 + QUIET_COMMAND + 2);
  assert.equal(child.sign(1000 + QUIET_COMMAND + 3), null);
});

test("a step of a subagent's own helper counts for the first call", () => {
  const call = step('call', 'Agent', {}, null);
  const deep = step('d', 'Read', {}, 'h');
  const tools = [call, step('h', 'Helper', {}), deep];
  assert.equal(root(tools, deep), 'call');
  assert.equal(root(tools, call), null);
});

test('the input hash writes numbers as serde does', () => {
  const sha = (text: string) => createHash('sha256').update(text).digest('hex');
  assert.equal(inputHash({ n: [1, 1.5, 0.000001, -0, 1e300] }), sha('{"n":[1,1.5,1e-6,-0.0,1e+300]}'));
});
