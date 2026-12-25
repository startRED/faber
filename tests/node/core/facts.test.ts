import assert from 'node:assert/strict';
import { test } from 'node:test';
import { factsOf as of, names } from '../../../src/core/facts.ts';
import type { ToolUse } from '../../../src/shared/model.ts';

const tool = (id: string, name: string, input: unknown, parent?: string, ok?: boolean): ToolUse => ({
  id, name, input, ...(parent === undefined ? {} : { parent }), ...(ok === undefined ? {} : { ok }),
});

test('a subagent counts its changed files, its checks and the files its brief never named', () => {
  const call = tool('a', 'Agent', { prompt: 'Fix the parser in src/parser.rs and run the tests.' }, undefined, true);
  const edit = (id: string, path: string) => tool(id, 'Edit', { file_path: path }, 'a', true);
  const tools = [
    call, edit('e1', 'src/parser.rs'), edit('e2', 'src/Parser.rs'), tool('e3', 'Write', { file_path: 'C:\\repo\\build.rs' }, 'a', true),
    edit('e1b', 'src/parser.rs'), tool('t1', 'Bash', { command: 'cargo test' }, 'a', false), tool('t2', 'Bash', { command: 'cargo test' }, 'a', true),
    tool('l', 'Bash', { command: 'ls' }, 'a', true), tool('own', 'Edit', { file_path: 'README.md' }, undefined, true),
  ];
  assert.deepEqual(of(tools, call), {
    edited: ['src/parser.rs', 'src/Parser.rs', 'C:\\repo\\build.rs'], checks: 2, failed: 1, unnamed: ['C:\\repo\\build.rs'],
  });
});

test('a name counts only as a whole word, and only a change that ended well counts', () => {
  assert.ok(names('Fix src/a.rs.', 'src/a.rs'));
  assert.ok(names('look at a.rs, then', 'C:\\repo\\src\\A.rs'));
  assert.ok(names('in (src/a.rs)', 'C:/repo/src/a.rs'));
  assert.ok(!names('Fix data.rs', 'src/a.rs'));
  assert.ok(!names('see a.rs.bak', 'a.rs') && !names('see my-a.rs', 'a.rs') && !names('see lib/a.rs', 'src/a.rs.x'));
  assert.ok(names('Edit .gitignore.', '.gitignore'));
  const call = tool('a', 'Agent', { prompt: 'x' }, undefined, true);
  const edit = (id: string, ok?: boolean) => tool(id, 'Edit', { file_path: `${id}.rs` }, 'a', ok);
  assert.deepEqual(of([call, edit('open'), edit('failed', false), { ...edit('declined', false), declined: true }], call), { checks: 0, failed: 0 });
});

test('a subagent with no brief names nothing and a plain step has no facts', () => {
  const call = tool('c', 'Agent', { description: 'read docs' }, undefined, true);
  const tools = [call, tool('f', 'fileChange', [{ path: 'docs/a.md' }], 'c', true)];
  assert.deepEqual(of(tools, call), { edited: ['docs/a.md'], checks: 0, failed: 0 });
  assert.equal(of(tools, tools[1] as ToolUse), null);
});
