import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toolsUsed } from '../../../src/shared/tools_used.ts';
import { toolsUsedIn } from '../../../src/engine/tools/used.ts';
import type { Message, ToolUse } from '../../../src/shared/model.ts';

const reply = (text: string, tools: Partial<ToolUse>[]): Message =>
  ({ id: 'm', role: 'assistant', text, at: 0, tools: tools.map((tool, i) => ({ id: `t${i}`, name: 'Bash', input: {}, ok: true, ...tool })) }) as Message;

test('each tool says how often it ran and why, in the words the AI wrote before it', () => {
  const text = 'I will look for the **panel** first.\n\nNow I run the tests.\n\n';
  const first = text.indexOf('Now');
  const rows = toolsUsed([
    { id: 'u', role: 'user', text: 'go', at: 0 } as Message,
    reply(text, [{ name: 'Grep', at: first }, { at: text.length }, { at: text.length + 1, ok: false }, { name: 'Plan', at: 3 }, { name: 'system/session_metadata' }, { name: 'Read', parent: 't0' }, { name: 'Write', declined: true }]),
  ]);
  assert.deepEqual(rows, [
    ['Bash', '', 2, 1, ['Now I run the tests.']],
    ['Grep', '', 1, 0, ['I will look for the panel first.']],
  ]);
});

test('a reason belongs to its own call: a later one says its own or none', () => {
  const at = 14;
  const tools: Partial<ToolUse>[] = [
    { name: 'Status', at, started: 0, ended: 0 }, { name: 'ShowView', at, started: 0, ended: 0 }, { name: 'Read', at, started: 1, ended: 5 }, { name: 'Grep', at, started: 2, ended: 6 },
    { name: 'Edit', at, started: 7, ended: 8 }, { name: 'Bash', at, started: 9, input: { description: 'Run the tests' } },
  ];
  assert.deepEqual(toolsUsed([reply('I look at it.\n', tools)]).map(([name, , , , why]) => [name, ...why]), [['Bash', 'Run the tests'], ['Edit'], ['Grep', 'I look at it.'], ['Read', 'I look at it.']]);
  assert.deepEqual(toolsUsed([reply('', [{ name: 'Artifact', input: { action: 'list' } }, { name: 'Artifact', input: { file_path: 'a' } }])]).map((row) => row.slice(0, 3)), [['Artifact', '', 1], ['Artifact', 'list', 1]]);
});

test("the maker's own tools are named only where this session has them", async () => {
  const on = async (live: object, codex = true): Promise<string[]> => (await toolsUsedIn({
    conversations: { open: async () => ({ messages: [] }) }, sessions: { live: () => live }, launcher: { cli: () => (codex ? {} : undefined) },
  } as never)({ id: 'c' }))[1];
  assert.deepEqual(await on({ vendor: 'claude', permissions: 'ask', pages: true }), ['pages', 'pictures']);
  assert.deepEqual(await on({ vendor: 'claude', permissions: 'ask', pages: true }, false), ['pages']);
  assert.deepEqual(await on({ vendor: 'claude', permissions: 'ask', pages: false }), ['pictures'], 'the person turned pages off');
  assert.deepEqual(await on({ vendor: 'claude', permissions: 'plan', pages: true }), ['pages'], 'Plan makes no picture');
  assert.deepEqual(await on({ vendor: 'codex', permissions: 'dontAsk' }), ['pictures', 'apps']);
  assert.deepEqual(await on({ vendor: 'local', permissions: 'ask' }), []);
});

test('skills stand apart, the newest reasons come first, and no reason is made up', () => {
  const rows = toolsUsed([
    reply('Old words.', [{ at: 10 }]),
    reply('', [{ name: 'Skill', input: { skill: 'pdf' }, at: 0 }, { name: 'Skill', input: { skill: 'docx' }, at: 0 }, { input: { description: 'List the files' }, at: 0 }]),
    reply('| a | b |', [{ at: 9 }]),
  ]);
  assert.deepEqual(rows, [['Bash', '', 3, 0, ['List the files', 'Old words.']], ['Skill', 'docx', 1, 0, []], ['Skill', 'pdf', 1, 0, []]]);
  const long = toolsUsed([reply('é'.repeat(500), [{ at: 500 }])])[0]![4][0]!;
  assert.ok(long.length === 240 && long.endsWith('…'));
  assert.equal(toolsUsed([reply('', Array.from({ length: 90 }, (_, i) => ({ name: `tool${i}` })))]).length, 60);
});
