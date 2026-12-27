import assert from 'node:assert/strict';
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { openCatalogFile } from '../../../src/native/index.ts';
import { change, fresh, listening, names, open, put, read, refuseWrites, shelf, skill } from './support/tool_depot.ts';
import { pinnedTree, saved, SKILL } from './support/tool_files.ts';

const RECEIPT = 'removed/careful/state.json';
const state = (root: string): Record<string, unknown> => JSON.parse(read(root, RECEIPT)) as Record<string, unknown>;

test('a removed tool waits outside what sessions read, and comes back as it was', async () => {
  const { root, store, item, sources } = await shelf();
  await store.remove('careful', 'person');
  assert.deepEqual([names(root, 'plugin/skills'), names(root, 'removed/careful')], [[], ['files', 'state.json']]);
  assert.equal(read(root, 'installed.json'), '{}');
  assert.deepEqual(state(root), { commit: '0123', enabled: true, agent: false, restoring: false, restored: false });
  assert.equal(await store.hasCopy('careful'), false);
  // A copy kept for Undo is not one an install may write over.
  await assert.rejects(store.installFrom(item, sources), /needs confirmation in Catalog/);
  await store.restore('careful');
  assert.deepEqual([...(await store.prune())!], ['careful']);
  assert.equal(read(root, 'plugin/skills/careful/SKILL.md'), SKILL);
  const receipt = read(root, RECEIPT);
  await store.restore('careful');
  assert.equal(read(root, RECEIPT), receipt, 'the answer to a lost reply writes nothing');
});

test('an old drive mark spares edits but lets a fresh removal expire', async () => {
  const { root, store, item, sources } = await shelf();
  const mark = join(root, 'locations/careful.forgotten');
  put(mark, '');
  await store.remove(item.id, 'person');
  await store.clearRemovedForCatalog();
  assert.deepEqual(names(root, 'forgotten'), []);
  assert.deepEqual(names(root, 'removed'), []);
  assert.ok(existsSync(mark));
  await store.installFrom(item, sources);
  await store.remove(item.id, 'person');
  put(join(root, 'removed/careful/files/SKILL.md'), 'mine');
  await store.clearRemoved();
  assert.equal(read(root, 'forgotten/careful/files/SKILL.md'), 'mine');
});

test('what changed while it was removed does not come back', async () => {
  const { root, store } = await shelf();
  await store.remove('careful', 'person');
  put(join(root, 'removed/careful/files/SKILL.md'), 'changed');
  await assert.rejects(store.restore('careful'), /does not match the catalog/);
  assert.equal((await store.installed()).size, 0);
  assert.deepEqual(names(root, 'plugin/skills'), []);
  assert.ok(existsSync(join(root, 'removed/careful/files')));
  assert.equal(state(root).restoring, false);
});

test('a newer pin does not take an older copy back', async () => {
  const { data, store, item } = await shelf();
  await store.remove('careful', 'person');
  const newer = open(data, { items: [{ ...item, commit: 'newer' }] });
  await assert.rejects(newer.restore('careful'), /does not match the catalog/);
  await store.restore('careful');
});

test('an older copy Faber checked is switched and listed as itself; an edited one is not', async () => {
  const { data, root, item } = await shelf();
  const newer = open(data, { items: [{ ...item, commit: 'newer', digest: 'other', earlier: [{ commit: item.commit, digest: item.digest }] }] });
  const kits = listening(newer);
  await newer.setEnabled('careful', false, 'agent');
  await newer.setEnabled('careful', true, 'person');
  assert.equal(read(root, 'plugin/skills/careful/SKILL.md'), SKILL);
  await kits.changed(true);
  assert.deepEqual([kits.older('careful'), kits.statusOf('careful')], [true, undefined]);
  await newer.remove('careful', 'agent');
  assert.equal(await newer.removedEnabled('careful'), true);
  await newer.restore('careful');
  await newer.restore('careful');
  assert.equal(read(root, 'plugin/skills/careful/SKILL.md'), SKILL);
  put(join(root, 'installed.json'), 'not a ledger');
  await newer.prune();
  await newer.setEnabled('careful', false, 'person');
  assert.deepEqual([...(await newer.installed())], [['careful', item.commit]], 'a ledger written again knows which copy it is');
  put(join(root, 'disabled/careful/SKILL.md'), 'edited');
  assert.notEqual(await newer.whyNotSwitch('careful'), undefined);
  await assert.rejects(newer.setEnabled('careful', true, 'person'), /does not match the catalog/);
});

test('a moved pin offers an update and leaves the older copy and its switch alone', async () => {
  const { data, root, store, item } = await shelf();
  const newer = open(data, { items: [{ ...item, commit: 'newer' }] });
  const kits = listening(newer);
  await kits.changed(true);
  assert.deepEqual([...(await newer.prune())!], []);
  assert.equal(kits.statusOf('careful'), 'error.tools.update');
  assert.equal(read(root, 'plugin/skills/careful/SKILL.md'), SKILL);
  await store.setEnabled('careful', false, 'person');
  await newer.prune();
  assert.deepEqual([names(root, 'disabled'), names(root, 'replacements')], [['careful'], []]);
  await newer.remove('careful', 'person');
  assert.equal(state(root).commit, '0123');
  assert.equal(state(root).enabled, false);
  await store.restore('careful');
  assert.equal(await store.enabled('careful'), false);
});

test('only the last removal can be undone, and a start of Faber drops it', async () => {
  const { data, root, item, sources } = await shelf();
  const store = open(data, { items: [item, { ...item, id: 'other' }] });
  await store.installFrom({ ...item, id: 'other' }, sources);
  await store.remove('careful', 'person');
  await store.remove('other', 'person');
  assert.deepEqual(names(root, 'removed'), ['other']);
  await assert.rejects(store.restore('careful'), /not a plain directory/);
  await store.clearRemoved();
  assert.equal(existsSync(join(root, 'removed')), false);
  await assert.rejects(store.restore('other'), /not a plain directory/);
});

test('Catalog drops what the person removed and keeps what an agent did', async () => {
  const { root, store } = await shelf();
  await store.remove('careful', 'agent');
  assert.equal(await store.removedEnabled('careful'), true);
  await store.clearRemovedForCatalog();
  assert.deepEqual(names(root, 'removed'), ['careful']);
  await store.restore('careful');
  assert.equal(await store.removedEnabled('careful'), undefined);
  await store.remove('careful', 'person');
  assert.equal(await store.removedEnabled('careful'), undefined);
  await store.clearRemovedForCatalog();
  assert.deepEqual(names(root, 'removed'), []);
  put(join(root, 'removed/careful/state.json'), 'not a receipt');
  await assert.rejects(store.clearRemovedForCatalog(), /removal receipt/);
  assert.deepEqual(names(root, 'removed'), ['careful']);
});

test('a forgotten tool stays safe when its drive returns before the record is cleared', async () => {
  const { data, root, item, sources } = await shelf();
  const external = join(fresh(), 'Faber-storage');
  put(join(external, '.faber-owner'), data);
  const other = { ...item, id: 'other' };
  const store = open(data, { items: [item, other], newStorage: external });
  await store.installFrom(other, sources);
  put(join(root, 'locations/other.forgotten'), '');
  put(join(root, 'installed.json'), JSON.stringify({ careful: item.commit }));
  await store.remove('careful', 'person');
  assert.equal(read(external, 'tools/forgotten/other/SKILL.md'), SKILL);
});

test('a missing path outside storage cannot authorize removal', async () => {
  const { root, store } = await shelf();
  const before = read(root, 'installed.json');
  put(join(root, 'locations/careful.json'), JSON.stringify(join(root, 'missing/tools')));
  await assert.rejects(store.remove('careful', 'person'), /error\.storage\.unreachable/);
  assert.deepEqual(names(root, 'locations'), ['careful.json']);
  assert.equal(read(root, 'installed.json'), before);
});

test('a removal that cannot write the ledger puts the files back', async () => {
  const { root, store } = await shelf();
  const free = refuseWrites('installed.json');
  await assert.rejects(store.remove('careful', 'person'), /error\.store/);
  free();
  assert.deepEqual([...(await store.prune())!], ['careful']);
  assert.deepEqual(names(root, 'removed'), [], 'a receipt left there would refuse the next update');
});

test('a tool in use stays installed, and can be updated after the removal that failed', { skip: process.platform !== 'win32' && 'only Windows refuses to move a file that is open' }, async () => {
  const { root, store } = await shelf();
  for (const by of ['person', 'agent'] as const) {
    const file = await openCatalogFile(join(root, 'plugin/skills/careful'), 'SKILL.md');
    await assert.rejects(store.remove('careful', by));
    file.close();
    assert.deepEqual(names(root, 'removed'), []);
    await store.capture('careful');
  }
});

test('a switch that cannot be saved changes nothing', async () => {
  const { store } = await shelf();
  for (const on of [false, true]) {
    if (on) await store.setEnabled('careful', false, 'person');
    const free = refuseWrites('selection.json');
    await assert.rejects(store.setEnabled('careful', on, 'person'));
    free();
    assert.equal(await store.enabled('careful'), !on);
  }
});

test('a damaged list costs the person no tool: it is kept aside and written again', async () => {
  const { data, root, item, sources } = await shelf();
  const both = open(data, { items: [item, { ...item, id: 'other' }] });
  await both.installFrom({ ...item, id: 'other' }, sources);
  const right = read(root, 'installed.json');
  for (const wrong of ['\0'.repeat(right.length), '', '{"careful":']) {
    put(join(root, 'installed.json'), wrong);
    assert.deepEqual([...(await both.prune())!].sort(), ['careful', 'other']);
    assert.deepEqual(names(root, 'plugin/skills'), ['careful', 'other']);
    assert.equal(read(root, 'installed.json'), right);
    assert.ok(names(root).some((name) => name.startsWith('installed.json.damaged-') && read(root, name) === wrong));
  }
  await both.remove('other', 'person');
  assert.deepEqual([...(await both.installed()).keys()], ['careful']);
});

test('a tool on another drive survives a record nobody can read', async () => {
  const base = fresh();
  const [data, external] = [join(base, 'profile'), join(base, 'Faber-storage')];
  put(join(external, '.faber-owner'), data);
  mkdirSync(data);
  const { item, sources } = await skill(base);
  const store = open(data, { items: [item], newStorage: external });
  await store.installFrom(item, sources);
  const record = join(data, 'tools/locations/careful.json');
  const right = read(record);
  for (const wrong of ['', '\0\0\0', '{}']) {
    put(record, wrong);
    await store.prune();
    assert.deepEqual(names(external, 'tools/plugin/skills'), ['careful'], JSON.stringify(wrong));
  }
  put(record, right);
  assert.deepEqual([...(await store.prune())!], ['careful']);
});

// Each cut leaves the wish in the receipt; the files either waited or had moved already.
for (const on of [true, false]) {
  for (const moved of [true, false]) {
    for (const start of ['restore', 'clearRemoved', 'prune'] as const) {
      test(`an Undo cut ${moved ? 'after' : 'before'} the files moved ends ${on ? 'on' : 'off'} (${start})`, async () => {
        const { data, root, store, item } = await shelf();
        if (!on) await store.setEnabled('careful', false, 'person');
        await store.remove('careful', 'person');
        change(join(root, RECEIPT), { restoring: true });
        const dest = join(root, on ? 'plugin/skills' : 'disabled', 'careful');
        if (moved) {
          mkdirSync(join(root, 'disabled'), { recursive: true });
          renameSync(join(root, 'removed/careful/files'), dest);
        }
        const next = open(data, { items: [item] });
        await next[start]('careful');
        assert.deepEqual([...(await next.installed()).keys()], ['careful']);
        assert.equal(await next.enabled('careful'), on);
        assert.equal(read(dest, 'SKILL.md'), SKILL);
      });
    }
  }
}

test('an Undo whose ledger cannot be written keeps the copy and is finished later', async () => {
  const { root, store } = await shelf();
  await store.remove('careful', 'person');
  const free = refuseWrites('installed.json');
  await assert.rejects(store.restore('careful'));
  await assert.rejects(store.clearRemoved());
  free();
  assert.equal(state(root).restoring, true);
  assert.equal(read(root, 'plugin/skills/careful/SKILL.md'), SKILL);
  await store.restore('careful');
  assert.deepEqual([...(await store.prune())!], ['careful']);
});

test('an Undo cut after its files moved, which then changed, is taken back', async () => {
  const { root, store } = await shelf();
  await store.remove('careful', 'person');
  const free = refuseWrites('installed.json');
  await assert.rejects(store.restore('careful'));
  free();
  put(join(root, 'plugin/skills/careful/SKILL.md'), 'changed');
  await assert.rejects(store.restore('careful'), /does not match the catalog/);
  assert.equal(state(root).restoring, false);
  assert.deepEqual([names(root, 'plugin/skills'), names(root, 'removed/careful')], [[], ['files', 'state.json']]);
  assert.equal((await store.installed()).size, 0);
});

test('a receipt that says restored is believed only while all of it is still true', async () => {
  for (const [over, plant] of [[{ commit: 'other' }], [{ enabled: false }], [{ restored: false }], [{ restoring: true }], [{}, true]] as const) {
    const { root, store } = await shelf();
    await store.remove('careful', 'person');
    await store.restore('careful');
    change(join(root, RECEIPT), over);
    if (plant) put(join(root, 'removed/careful/files/SKILL.md'), SKILL);
    await assert.rejects(store.restore('careful'), /already installed/, JSON.stringify(over));
  }
});

test('a disabled copy that changed is not turned on', async () => {
  const { root, store } = await shelf();
  await store.setEnabled('careful', false, 'person');
  put(join(root, 'disabled/careful/SKILL.md'), 'changed');
  assert.deepEqual([...(await store.prune())!], []);
  assert.deepEqual(names(root, 'disabled'), ['careful'], 'a check leaves it for the person');
  await assert.rejects(store.setEnabled('careful', true, 'agent'), /./);
  assert.deepEqual(names(root, 'disabled'), ['careful'], 'an agent throws nothing out');
  await assert.rejects(store.setEnabled('careful', true, 'person'), /disabled tool does not match/);
  assert.deepEqual([names(root, 'disabled'), names(root, 'plugin/skills')], [[], []]);
});

test('a removed copy in the way stops an agent, never one that was brought back', async () => {
  const { root, store } = await shelf();
  put(join(root, 'removed/careful/files/SKILL.md'), 'of another day');
  await assert.rejects(store.remove('careful', 'agent'), /needs attention/);
  assert.equal(read(root, 'removed/careful/files/SKILL.md'), 'of another day');
  rmSync(join(root, 'removed'), { recursive: true });
  await store.remove('careful', 'agent');
  await store.restore('careful');
  assert.equal(await store.whyNotRemove('careful'), undefined);
  await store.remove('careful', 'agent');
  assert.equal(state(root).agent, true);
});

test('a server is thrown out with one changed file, and its removed copy comes back whole', async () => {
  const data = fresh();
  const { item, archives } = await pinnedTree(join(data, 'made'));
  const store = open(data, { items: [item] });
  const files = item.server!.tree!.map(({ path, url }) => [path, saved(data, archives[new URL(url).pathname]!)] as const);
  const sources = { archive: files[0]![1], packages: new Map(files) };
  await store.installFrom(item, sources);
  await store.remove('measure', 'person');
  await store.restore('measure');
  assert.deepEqual([...(await store.prune())!], ['measure']);
  put(join(data, 'tools/servers/measure/node_modules/middle/run.js'), 'changed');
  assert.deepEqual([...(await store.prune())!], []);
  await store.clearRemovedForCatalog();
  await store.installFrom(item, sources);
  assert.deepEqual([...(await store.prune())!], ['measure']);
});
