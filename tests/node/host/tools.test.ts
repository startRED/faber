import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import type { Tools } from '../../../src/drivers/claude/faber_server.ts';
import { codexParts } from '../../../src/host/codex.ts';
import { definitions, shortRun } from '../../../src/host/tools.ts';
import { temporaryFolder } from '../temp.ts';

const none: Tools = { helper: false, team: false, browse: false, conversation: false, verify: false, map: false, progress: false, faber: false, views: false, pictures: false, servers: false };
const names = (tools: Partial<Tools>) => definitions({ ...none, ...tools }, {} as Parameters<typeof definitions>[1]).map((tool) => tool.name);

test('each session lists only its own tools, always in the same order', () => {
  assert.deepEqual(names({}), []);
  assert.deepEqual(names({ team: true }), ['team']);
  assert.deepEqual(names({ helper: true, browse: true, conversation: true, verify: true, map: true, faber: true }), ['helper', 'browse', 'conversation', 'verify', 'map', 'faber']);
  assert.deepEqual(names({ helper: true, progress: true }).slice(0, 2), ['helper', 'review']);
  assert.deepEqual(names({ progress: true, views: true, faber: true }).slice(-3), ['show_view', 'view_guide', 'faber']);
});

test('a model on this PC reads the shorter helper tool', () => {
  const [tool] = definitions({ ...none, helper: true }, { local: { port: 1, context: 4096, name: 'Qwen' } } as unknown as Parameters<typeof definitions>[1]);
  assert.ok(JSON.stringify(tool).includes('Only when the person asked for this AI by name'));
});

test('a Codex session in a project has the words of every tool it needs to start', () => {
  const { tools } = codexParts(() => false);
  assert.deepEqual([tools.helper.codexTool(), tools.helper.teamCodexTool(), tools.sibling.codexTool(), ...tools.showView.codexTools()].map((tool) => (tool as { name: string }).name), ['helper', 'team', 'conversation', 'show_view', 'view_guide']);
});

test('a long test run of the AI’s own shell comes back short, its whole output in the folder', async () => {
  const folder = temporaryFolder('short-run');
  const whole = readFileSync(new URL('../../fixtures/check-output/cargo-run-pass.txt', import.meta.url), 'utf8');
  const jobs = { run: () => assert.fail('a small output needs no worker') } as unknown as Parameters<typeof shortRun>[0];
  const short = await shortRun(jobs)('cargo test', whole, folder, 7);
  assert.ok(short !== undefined && short.length < whole.length / 2);
  assert.equal(readFileSync(join(folder, '.faber/verify/7-run.log'), 'utf8'), whole);
  assert.equal(await shortRun(jobs)('cargo build', whole, folder, 8), undefined);
});
