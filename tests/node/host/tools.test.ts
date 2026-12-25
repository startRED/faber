import assert from 'node:assert/strict';
import test from 'node:test';
import type { Tools } from '../../../src/drivers/claude/faber_server.ts';
import { codexParts } from '../../../src/host/codex.ts';
import { definitions } from '../../../src/host/tools.ts';

const none: Tools = { helper: false, team: false, browse: false, conversation: false, verify: false, map: false, progress: false, faber: false, views: false };
const names = (tools: Partial<Tools>) => definitions({ ...none, ...tools }, {} as Parameters<typeof definitions>[1]).map((tool) => tool.name);

test('each session lists only its own tools, always in the same order', () => {
  assert.deepEqual(names({}), []);
  assert.deepEqual(names({ team: true }), ['team']);
  assert.deepEqual(names({ helper: true, browse: true, conversation: true, verify: true, map: true, faber: true }), ['helper', 'browse', 'conversation', 'verify', 'map', 'faber']);
  assert.deepEqual(names({ helper: true, progress: true }).slice(0, 2), ['helper', 'review']);
});

test('a model on this PC reads the shorter helper tool', () => {
  const [tool] = definitions({ ...none, helper: true }, { local: { port: 1, context: 4096, name: 'Qwen' } } as unknown as Parameters<typeof definitions>[1]);
  assert.ok(JSON.stringify(tool).includes('Only when the person asked for this AI by name'));
});

test('a Codex session in a project has the words of every tool it needs to start', () => {
  const { tools } = codexParts(() => false);
  assert.deepEqual([tools.helper.codexTool(), tools.helper.teamCodexTool(), tools.sibling.codexTool()].map((tool) => (tool as { name: string }).name), ['helper', 'team', 'conversation']);
});
