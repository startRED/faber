// Which calls Faber's server takes, by what the session holds: the toolbox of a project's own agent and the drawing tools.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mcpWith, type Tools } from '../../../src/drivers/claude/faber_server.ts';
import { definitions } from '../../../src/host/tools.ts';

const NONE: Tools = { helper: false, team: false, browse: false, conversation: false, verify: false, map: false, progress: false, faber: false, views: false, pictures: false, servers: false };
const parts = { definitions, version: '1', freshId: () => 'fresh' };
const call = (name: string, tools: Tools) => mcpWith({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name, arguments: {} } }, tools, {} as never, parts);
const taken = (name: string, tools: Tools): boolean => {
  const said = call(name, tools);
  if ('call' in said) return said.call.tool === name;
  assert.ok('error' in said.answer, `${name} is answered with a refusal`);
  return false;
};

test('the quota, catalog, memory search, offer and judge tools come with a project agent and with no other session', () => {
  const project: Tools = { ...NONE, progress: true };
  const elsewhere: Tools = { ...NONE, verify: true, map: true };
  for (const name of ['settings', 'quota', 'catalog', 'memory_search', 'offer_bigger', 'judge_creative']) {
    assert.ok(taken(name, project), `${name} is offered with the progress tools`);
    assert.ok(!taken(name, elsewhere), `${name} is refused elsewhere`);
  }
  assert.ok(taken('wrap_up', project), 'calls of an older session remain answered');
  const listed = mcpWith({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, project, {} as never, parts);
  assert.ok('answer' in listed);
  const names = (listed.answer['result'] as { tools: { name: string }[] }).tools.map((tool) => tool.name);
  assert.deepEqual(names, ['review', 'plan', 'status', 'judge_creative', 'settings', 'quota', 'catalog', 'memory_search', 'offer_bigger']);
});

test('the drawing tools are called only by a session that draws, with or without the progress tools', () => {
  for (const name of ['show_view', 'view_guide']) {
    assert.ok(taken(name, { ...NONE, views: true }), name);
    assert.ok(!taken(name, { ...NONE, progress: true }), `${name} is not offered, so never called`);
  }
});
