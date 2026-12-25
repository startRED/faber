// Where each part of a plugin reaches: its commands, roles and servers in projects only, its skill as text in a Chat.
// Ported from `engine/tests/plugins.rs`.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { agentOverrides, instructions, resources } from '../../../src/projects/tools/kits.ts';
import type { Permissions } from '../../../src/contract/driver.ts';
import type { Area, Vendor } from '../../../src/shared/model.ts';
import { fresh, listening, open } from './support/tool_depot.ts';
import { plugin } from './support/tool_files.ts';

const installed = async () => {
  const data = fresh();
  const { definition, archive, packages } = await plugin(join(data, 'made'));
  const store = open(data, { plugins: [definition] });
  await store.installFrom(store.items[0]!, { archive, packages });
  const kits = listening(store);
  await kits.changed(true);
  return (vendor: Vendor, area: Area, permissions: Permissions) =>
    kits.kit({ vendor, area, permissions, request: 'Use @fixture--careful on the failing behavior', disabled: [], folder: undefined, stacks: [], wait: true });
};

test('a Chat gets only the text of a picked skill, and an isolated session nothing of a plugin', async () => {
  const ask = await installed();
  for (const vendor of ['claude', 'codex'] as const) {
    const chat = await ask(vendor, 'chat', 'ask');
    assert.ok(chat.report.ids.includes('fixture--careful'), `${vendor}: ${chat.report.ids.join()}`);
    assert.deepEqual([chat.choice.plugins, chat.choice.servers, agentOverrides(chat.choice)], [[], [], []], vendor);
    const text = `${instructions(chat.choice).text ?? ''}\n${resources(chat.choice) ?? ''}`;
    assert.match(text, /careful/, vendor);
    assert.doesNotMatch(text, /Review the current change|Review the change without editing/, vendor);
    chat.release();
    const isolated = await ask(vendor, 'project', 'isolated');
    assert.deepEqual([isolated.choice.plugins, isolated.choice.servers, isolated.choice.skillIds, instructions(isolated.choice).text], [[], [], [], undefined], vendor);
    isolated.release();
  }
});

test('a Codex thread of a project carries the roles of the plugin, and one of a Chat none', async () => {
  const ask = await installed();
  const project = await ask('codex', 'project', 'ask');
  const roles = agentOverrides(project.choice);
  assert.deepEqual(roles.map(([key]) => key), ['agents.faber-fixture--reviewer.config_file', 'agents.faber-fixture--reviewer.description']);
  assert.ok(String(roles[0]?.[1]).endsWith('fixture--reviewer.toml'));
  assert.equal(roles[1]?.[1], 'Review a proposed change.');
  project.release();
  const chat = await ask('codex', 'chat', 'ask');
  assert.deepEqual(agentOverrides(chat.choice), []);
  chat.release();
});
