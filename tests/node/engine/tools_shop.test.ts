import assert from 'node:assert/strict';
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { Handler } from '../../../src/contract/handlers.ts';
import type { Services } from '../../../src/contract/ports.ts';
import type { WithInstalled } from '../../../src/engine/plans/batch.ts';
import { tools } from '../../../src/engine/tools.ts';
import { type OwnShop, ownShop, type WithRuntime } from '../../../src/engine/tools/shop.ts';
import type { ToolRow } from '../../../src/shared/host.ts';
import { net, SKILL, still } from '../projects/support/tool_files.ts';
import { skill } from '../projects/support/tool_depot.ts';
import { heldClock, NODE } from '../projects/support/tool_store.ts';
import { temporaryFolder } from '../temp.ts';
import { toolsBench } from './support/tools.ts';

// Nobody's own folders are read.
process.env['USERPROFILE'] = process.env['HOME'] = temporaryFolder('home');
const base = realpathSync(temporaryFolder('shop'));

/** What a shop needs of the engine, over a data folder of its own. */
const world = (name: string): { s: Services; data: string } => {
  const data = join(base, name);
  mkdirSync(data);
  return { data, s: { dataDir: data, version: '0.0.0-test', test: false, clock: heldClock(), log: () => {}, tell: () => {} } as unknown as Services };
};

test('the engine’s own module answers the Catalog screen and the agent from the real catalog, with nothing installed', async () => {
  const { engine, data } = await toolsBench({}, {}, { version: '0.0.0-test' });
  const own = tools({ ...engine.services, dataDir: data });
  after(() => own.stop?.());
  await own.start?.();
  assert.equal(typeof own.tools?.['Catalog'], 'function');
  const list = own.handlers?.tools_list as Handler<'tools_list'> | undefined;
  const rows = (await list!({}, { outside: false, checkRevoked: () => {} })) as ToolRow[];
  assert.ok(rows.length > 50, `${rows.length} rows`);
  assert.deepEqual(rows.filter((row) => row.installed || row.hasCopy || row.enabled).map((row) => row.id), []);
  // Dictation asks the same catalog for its kit.
  const { runtime } = own.port as WithRuntime;
  const speech = rows.find((row) => row.id === 'faster-whisper');
  assert.deepEqual(await runtime?.facts('faster-whisper'), { available: speech?.runtimeAvailable, uv: speech?.uvAvailable, size: speech?.runtimeDownloadSize });
  assert.ok((speech?.runtimeDownloadSize ?? 0) > 0);
  assert.equal(await runtime?.place('faster-whisper'), undefined, 'not installed');
});

test('what is installed goes to the drive chosen last, and the kits hear of it in either place', async () => {
  const { s, data } = world('data');
  const [first, second] = [await skill(join(data, 'made')), await skill(join(data, 'made too'), { id: 'second', path: 'skills/second' }, `${SKILL}\nmore`)];
  // A real choice is refused inside a checkout, where tests keep their files.
  let place: string | undefined;
  const shop = ownShop(s, { items: [first.item, second.item], plugins: [], reach: net({}, null), node: () => NODE, runtimes: still }, async () => place);
  after(async () => {
    shop.kits.close();
    await shop.kits.prepare();
  });
  await shop.open();
  await shop.installer.installFrom(first.item, first.sources);
  assert.ok(existsSync(join(data, 'tools', 'plugin', 'skills', 'careful', 'SKILL.md')));

  place = join(base, 'drive', 'Faber-storage');
  mkdirSync(place, { recursive: true });
  writeFileSync(join(place, '.faber-owner'), data);
  await shop.installer.installFrom(second.item, second.sources);
  assert.ok(existsSync(join(place, 'tools', 'plugin', 'skills', 'second', 'SKILL.md')));
  assert.ok(!existsSync(join(data, 'tools', 'plugin', 'skills', 'second')));
  assert.deepEqual([...(await shop.kits.installed()).keys()].sort(), ['careful', 'second']);

  await shop.kits.prepare();
  // Nobody else tells the kits: the store does, before it answers.
  await shop.installer.setEnabled('second', false, 'person');
  const kit = await shop.kits.kit({ vendor: 'codex', area: 'project', permissions: 'ask', request: 'hello', disabled: [], folder: undefined, stacks: [], wait: true });
  kit.release();
  assert.deepEqual(kit.choice.ready?.items.map(({ id }) => id), ['careful'], 'what is off is not in the copy a session reads');
});

test('a plan hears which tools are installed by the ids of the catalog', async () => {
  const made = await skill(realpathSync(temporaryFolder('planned')));
  let shop: OwnShop | undefined;
  const { tools: port } = await toolsBench({ shop: (s) => (shop = ownShop(s, { items: [made.item], plugins: [], reach: net({}, null), node: () => NODE, runtimes: still }, async () => undefined)) });
  after(() => shop?.kits.close());
  const { installed } = port as unknown as WithInstalled;
  await shop!.open();
  assert.deepEqual(await installed(), []);
  await shop!.installer.installFrom(made.item, made.sources);
  assert.deepEqual(await installed(), ['careful']);
});

test('Catalog opening keeps the Undo of what an agent removed; the next start drops it', async () => {
  const { s, data } = world('undo');
  const { item, sources } = await skill(join(data, 'made'));
  const options = { items: [item], plugins: [], reach: net({}, null), node: () => NODE, runtimes: still };
  const shop = ownShop(s, options);
  after(() => shop.kits.close());
  await shop.installer.installFrom(item, sources);
  await shop.kits.prepare();
  await shop.installer.remove('careful', 'agent');
  await shop.installer.clearRemovedForCatalog();
  assert.equal(await shop.installer.removedEnabled('careful'), true);
  shop.kits.close();
  const again = ownShop(s, options);
  after(async () => {
    again.kits.close();
    await again.kits.prepare();
  });
  await again.open();
  assert.equal(await again.installer.removedEnabled('careful'), undefined);
});
