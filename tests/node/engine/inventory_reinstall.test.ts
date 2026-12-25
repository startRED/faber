// A catalog tool whose files changed shows as needing a new install in every AI's list, and stays on. Ported from
// `engine/tests/tool_inventory.rs`.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ToolInventoryList } from '../../../src/shared/projects.ts';
import { item, NODE, shop } from '../projects/support/tool_store.ts';
import { temporaryFolder } from '../temp.ts';
import { fakeInstaller } from './support/installer.ts';
import { toolsBench } from './support/tools.ts';

// Nobody's own folders are read.
process.env['USERPROFILE'] = process.env['HOME'] = temporaryFolder('home');

test('a damaged tool is listed for each AI as needing a reinstall, still switched on, with where it comes from', async () => {
  const store = await shop([[item('careful'), { 'SKILL.md': 'x' }]]);
  writeFileSync(join(store.folder('careful'), 'SKILL.md'), 'changed');
  (await store.ask('@careful')).release();
  const bench = await toolsBench({ shop: () => ({ kits: store.kits, installer: fakeInstaller(store).installer, node: () => NODE, vram: async () => null }) });
  const lists = (await bench.engine.handlers.tools_inventory!({ projectId: null }, { outside: false, checkRevoked: () => {} })) as ToolInventoryList[];
  assert.ok(lists.length >= 3);
  for (const list of lists) {
    const row = list.rows.find((one) => one.catalogId === 'careful');
    assert.deepEqual([row?.status, row?.enabled], ['error.tools.reinstall', true], list.vendor);
    assert.match(row?.location ?? '', /^https:\/\/github\.com\//);
  }
});
