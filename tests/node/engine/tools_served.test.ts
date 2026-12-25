// A catalog tool through the commands of the Catalog screen, over the real store and a real server of this computer.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Handler } from '../../../src/contract/handlers.ts';
import type { Services } from '../../../src/contract/ports.ts';
import { ownShop } from '../../../src/engine/tools/shop.ts';
import type { PreparedReplacement, ToolRow } from '../../../src/shared/host.ts';
import { open, skill } from '../projects/support/tool_depot.ts';
import { SKILL, still } from '../projects/support/tool_files.ts';
import { NODE } from '../projects/support/tool_store.ts';
import { served } from '../served.ts';
import { temporaryFolder } from '../temp.ts';
import { toolsBench } from './support/tools.ts';

// Nobody's own folders are read.
process.env['USERPROFILE'] = process.env['HOME'] = temporaryFolder('home');

test('tools_install, tools_replace and tools_restore change the files of a tool that a server gave', async () => {
  const dir = temporaryFolder('served');
  const newer = SKILL.replace('Be careful.', 'Be twice as careful.');
  const old = await skill(dir, { commit: '0123' });
  const now = await skill(dir, { commit: '4567' }, newer);
  const other = await skill(dir, { id: 'other', repo: 'owner/other', path: 'skills/other' });
  const site = await served(Object.fromEntries([old, now, other].map(({ item, sources }) => [`/${item.repo}/archive/${item.commit}.zip`, readFileSync(sources.archive)])));
  const computer = { withheld: async () => true, why: async () => undefined, launch: () => undefined, revoke: () => {}, endAll: () => {} };
  const options = { plugins: [], node: () => NODE, runtimes: still, source: site.source };
  const bench = await toolsBench({ computer, shop: (s) => ownShop(s, { ...options, items: [now.item, other.item] }, async () => undefined) }, {}, { version: '0.0.0-test', shell: (async () => undefined) as Services['shell'] });
  const ask = async (name: string, args: object): Promise<unknown> => (bench.engine.handlers as Record<string, Handler<never> | undefined>)[name]!(args as never, { outside: false, checkRevoked: () => {} });
  const row = async (id: string): Promise<unknown[]> => {
    const found = ((await ask('tools_list', {})) as ToolRow[]).find((one) => one.id === id)!;
    return [found.installed, found.enabled];
  };
  const text = (id: string): string => readFileSync(join(bench.data, 'tools', 'plugin', 'skills', id, 'SKILL.md'), 'utf8');

  await ask('tools_install', { id: 'other' });
  assert.deepEqual([text('other'), await row('other')], [SKILL, [true, true]]);
  await ask('tools_remove', { id: 'other' });
  assert.throws(() => text('other'), { code: 'ENOENT' });
  await ask('tools_restore', { id: 'other' });
  assert.deepEqual([text('other'), await row('other')], [SKILL, [true, true]]);

  // An earlier Faber installed the tool from its older pin.
  await open(bench.data, { ...options, items: [old.item], reach: { version: '0.0.0-test' } }).install(old.item, 'person');
  assert.equal(text('careful'), SKILL);
  const { plan, from, to } = (await ask('tools_prepare_replacement', { id: 'careful' })) as PreparedReplacement;
  assert.deepEqual([from, to], ['0123', '4567']);
  await ask('tools_replace', { plan });
  assert.deepEqual([text('careful'), await row('careful')], [newer, [true, true]]);
  assert.deepEqual(site.asked, ['/owner/other/archive/0123.zip', '/owner/repo/archive/0123.zip', '/owner/repo/archive/4567.zip']);
});
