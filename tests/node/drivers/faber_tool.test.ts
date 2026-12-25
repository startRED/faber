import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_WORDS, MAX_WORDS_CHARS } from '../../../src/core/commands.ts';
import { codexTool, mcpTool, request } from '../../../src/drivers/faber_tool.ts';

test('one small definition stands for the whole table', () => {
  // Bytes, not tokens: the tool costs every turn of every conversation that has it.
  assert.ok(JSON.stringify(mcpTool()).length <= 1000);
  assert.deepEqual(codexTool().inputSchema, mcpTool().inputSchema);
  for (const never of ['signing in', 'money', 'permissions, trust and hooks']) assert.ok(mcpTool().description.includes(never), never);
});

test('a call is read, or refused with why', () => {
  assert.deepEqual(request({ action: 'find', words: ' rename ' }), { find: 'rename' });
  const long = request({ action: 'find', words: 'word '.repeat(500) });
  assert.equal(typeof long === 'object' && 'find' in long && long.find.split(' ').length, MAX_WORDS);
  assert.deepEqual(request({ action: 'find', words: 'x'.repeat(5000) }), { find: 'x'.repeat(MAX_WORDS_CHARS) });
  assert.deepEqual(request({ action: 'run', command: 'projects' }), { run: 'projects', args: {} });
  assert.deepEqual(request({ action: 'run', command: ' rename ', args: { id: 'c1' } }), { run: 'rename', args: { id: 'c1' } });
  for (const bad of [{ action: 'find' }, { action: 'run', command: 'rename', args: ['c1'] }, { action: 'run' }, { action: 'delete' }, null, 'find']) assert.equal(typeof request(bad), 'string', JSON.stringify(bad));
});
