// The only good copy of a tool is never deleted: a fault the first engine has too, fixed here.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { plan, recover, removeOld, run } from '../../../src/projects/tools/moving.ts';
import { fresh, open, put, read, shelf, skill } from '../projects/support/tool_depot.ts';
import { SKILL } from '../projects/support/tool_files.ts';

const NOTES = 'plugin/skills/careful';
const disk = { free: async () => Infinity, flush: async () => {} };

/** An installed skill and a drive's storage, chosen for this data folder. */
async function installed() {
  const made = await shelf();
  const target = join(fresh(), 'Faber-storage');
  put(join(target, '.faber-owner'), made.data);
  const store = (): ReturnType<typeof open> => open(made.data, { items: [made.item], newStorage: target });
  return { ...made, target, store, copy: join(target, 'tools', NOTES), original: join(made.root, NOTES) };
}

test('a list that is gone is written again from the tools, whichever change asks first, and nothing is deleted', async () => {
  for (const first of ['prune', 'remove', 'install'] as const) {
    const { data, root, item } = await installed();
    const { item: other, sources } = await skill(join(data, 'two'), { id: 'other' });
    const { item: third, sources: more } = await skill(join(data, 'three'), { id: 'third' });
    const store = open(data, { items: [item, other, third] });
    await store.installFrom(other, sources);
    writeFileSync(join(root, NOTES, 'SKILL.md'), 'changed');
    rmSync(join(root, 'installed.json'));
    if (first === 'remove') await store.remove('other', 'person');
    if (first === 'install') await store.installFrom(third, more);
    await store.prune();
    assert.equal(read(root, NOTES, 'SKILL.md'), 'changed', first);
    const listed = JSON.parse(read(root, 'installed.json')) as Record<string, string>;
    assert.equal(listed['careful'], 'unknown', 'one that does not match its pin is kept');
    if (first !== 'remove') assert.equal(listed['other'], other.commit);
    await store.replaceFrom(await store.capture('careful'), (await skill(join(data, 'again'))).sources);
  }
});

test('a moved tool whose record was lost keeps its copy and gets the record back, and a wrong one stays too', async () => {
  const f = await installed();
  await run(f.data, f.target, undefined, disk);
  rmSync(join(f.root, 'locations/careful.json'));
  assert.deepEqual([...(await f.store().prune())!], ['careful']);
  assert.ok(existsSync(join(f.copy, 'SKILL.md')) && existsSync(join(f.root, 'locations/careful.json')));
  rmSync(join(f.root, 'locations/careful.json'));
  writeFileSync(join(f.copy, 'SKILL.md'), 'changed');
  await f.store().prune();
  assert.equal(read(f.copy, 'SKILL.md'), 'changed');
});

test('a copy left off on the drive keeps the tool from being moved over it', async () => {
  const f = await installed();
  put(join(f.target, 'tools/disabled/careful/SKILL.md'), 'forgotten');
  assert.deepEqual(await plan(f.data, f.target), []);
});

test('old copies stay while the drive of a moved tool is away', async () => {
  const f = await installed();
  await run(f.data, f.target, undefined, disk);
  renameSync(dirname(f.target), `${dirname(f.target)}.away`);
  await assert.rejects(removeOld(f.data));
  // Gone from the list, its record holds nothing back.
  writeFileSync(join(f.root, 'installed.json'), '{}');
  await removeOld(f.data);
});

test('a tool updated once moves as any other', async () => {
  const f = await installed();
  const { item, sources } = await skill(join(f.data, 'next'), { commit: '4567' }, 'newer');
  const store = open(f.data, { items: [item] });
  await store.replaceFrom(await store.capture('careful'), sources);
  assert.deepEqual((await plan(f.data, f.target)).map((p) => p.id), ['careful']);
});

test('a tool that wrote in its own folder during an update goes back to its place', async () => {
  const f = await installed();
  const { item, sources } = await skill(join(f.data, 'next'), { commit: '4567' }, 'newer');
  const store = open(f.data, {
    items: [item],
    fault: (step) => {
      if (step === 'journal') put(join(f.original, 'run.log'), 'written while it was updated');
    },
  });
  await assert.rejects(store.replaceFrom(await store.capture('careful'), sources));
  assert.ok(existsSync(join(f.original, 'run.log')));
  assert.deepEqual([...(await store.recover())], []);
});

test('a leftover settled on a drive leaves the staging another journal reads', async () => {
  const f = await installed();
  put(join(f.target, 'move-staging/careful/SKILL.md'), 'staged');
  put(join(f.copy, 'SKILL.md'), 'somebody else');
  put(join(f.data, 'storage-move/leftovers.json'), JSON.stringify([{ id: 'gone', target: join(f.target, 'tools'), folder: 'plugin/skills/gone' }]));
  put(join(f.data, 'storage-move/journal.json'), JSON.stringify({ attempt: 'a'.repeat(32), target: join(f.target, 'tools'), items: [{ id: 'careful', folder: NOTES, published: false, publishing: true }] }));
  await recover(f.data, disk);
  assert.equal(read(f.copy, 'SKILL.md'), 'somebody else');
});

/** A move cut after the original was set aside, with something else where it was. */
async function stranded() {
  const f = await installed();
  await assert.rejects(run(f.data, f.target, (step) => {
    if (step.at === 'retired') throw new Error('crash');
  }, disk), /crash/);
  put(join(f.original, 'other.txt'), 'not the tool');
  const held = join(f.data, 'storage-move/held', NOTES, 'SKILL.md');
  return { ...f, held, drive: dirname(f.target), journal: join(f.data, 'storage-move/journal.json') };
}

for (const damaged of [false, true]) {
  for (const away of [false, true]) {
    test(`an original that cannot go back is held${damaged ? ', journal damaged' : ''}${away ? ', drive away' : ''}`, async () => {
      const f = await stranded();
      if (damaged) writeFileSync(f.journal, '{');
      if (away) renameSync(f.drive, `${f.drive}.away`);
      const outcome = await recover(f.data, disk);
      assert.equal(outcome?.stopped, 'error.storage.moveUnrecovered');
      assert.ok(existsSync(f.held) && !existsSync(f.journal));
      if (away) renameSync(`${f.drive}.away`, f.drive);
      await recover(f.data, disk);
      await removeOld(f.data);
      assert.ok(existsSync(f.held), 'removing old copies never takes it');
      assert.ok(existsSync(join(f.copy, 'SKILL.md')), 'and the drive keeps its copy');
      rmSync(f.original, { recursive: true });
      await recover(f.data, disk);
      assert.ok(existsSync(join(f.original, 'SKILL.md')) && !existsSync(f.held));
    });
  }
}

test('a held original ends with its tool, and nothing stays blocked meanwhile', async () => {
  const f = await stranded();
  await recover(f.data, disk);
  assert.equal(await recover(f.data, disk), undefined);
  writeFileSync(join(f.root, 'installed.json'), '{}');
  await recover(f.data, disk);
  assert.ok(!existsSync(f.held));
  await removeOld(f.data);
});

test('at every step of a move, with its place then taken or free and the drive here or away, the tool is never lost', async () => {
  for (const at of ['item', 'copied', 'staged', 'published', 'checking', 'retired', 'switched'] as const) {
    for (const taken of [false, true]) {
      for (const away of [false, true]) {
        const f = await installed();
        const bytes = read(f.original, 'SKILL.md');
        await assert.rejects(run(f.data, f.target, (step) => {
          if (step.at === at) throw new Error('crash');
        }, disk)).catch(() => {});
        if (taken && !existsSync(f.original)) put(join(f.original, 'other.txt'), 'not the tool');
        if (away) renameSync(dirname(f.target), `${dirname(f.target)}.away`);
        await recover(f.data, disk);
        if (away) renameSync(`${dirname(f.target)}.away`, dirname(f.target));
        await recover(f.data, disk);
        await removeOld(f.data).catch(() => {});
        const places = [f.original, join(f.data, 'storage-move/held', NOTES), f.copy];
        assert.ok(places.some((place) => existsSync(join(place, 'SKILL.md')) && read(place, 'SKILL.md') === bytes), `${at} taken=${taken} away=${away}`);
      }
    }
  }
});

test('a list written again names a tool on a drive that is away, and its folder is there when the drive returns', async () => {
  for (const others of [1, 2]) {
    const f = await installed();
    await run(f.data, f.target, undefined, disk);
    const extra = await Promise.all(['other', 'third'].slice(0, others).map((id) => skill(join(f.data, id), { id })));
    const store = (): ReturnType<typeof open> => open(f.data, { items: [f.item, ...extra.map((e) => e.item)], newStorage: f.target });
    for (const e of extra) await open(f.data, { items: [f.item, ...extra.map((x) => x.item)] }).installFrom(e.item, e.sources);
    put(join(f.copy, 'mine.txt'), 'the person\'s');
    rmSync(join(f.root, 'installed.json'));
    renameSync(dirname(f.target), `${dirname(f.target)}.away`);
    await store().prune();
    assert.equal((JSON.parse(read(f.root, 'installed.json')) as Record<string, string>)['careful'], 'unknown');
    renameSync(`${dirname(f.target)}.away`, dirname(f.target));
    await store().prune();
    assert.ok(existsSync(join(f.copy, 'mine.txt')), `${others} at home`);
  }
});

test('a list written again judges a tool where its record says it lives', async () => {
  const f = await installed();
  const { item: other, sources } = await skill(join(f.data, 'two'), { id: 'other' });
  await open(f.data, { items: [f.item, other] }).installFrom(other, sources);
  put(join(f.original, 'SKILL.md'), 'changed by the person');
  put(join(f.copy, 'SKILL.md'), SKILL);
  rmSync(join(f.root, 'installed.json'));
  await open(f.data, { items: [f.item, other], newStorage: f.target }).prune();
  assert.equal(read(f.original, 'SKILL.md'), 'changed by the person');
});

test('nothing is listed while a shelf cannot be read', async () => {
  const f = await installed();
  rmSync(join(f.root, 'installed.json'));
  put(join(f.root, 'servers'), 'not a folder');
  assert.equal(await f.store().prune(), undefined);
  assert.ok(!existsSync(join(f.root, 'installed.json')) && existsSync(join(f.original, 'SKILL.md')));
});

test('a held original stays held when the list is lost and written again', async () => {
  const f = await stranded();
  await recover(f.data, disk);
  rmSync(join(f.root, 'installed.json'));
  await f.store().prune();
  await recover(f.data, disk);
  await removeOld(f.data).catch(() => {});
  assert.ok(existsSync(join(f.original, 'SKILL.md')) || existsSync(f.held));
});

test('with no list, a move cut before its switch still puts the original back', async () => {
  const f = await installed();
  await assert.rejects(run(f.data, f.target, (step) => {
    if (step.at === 'retired') throw new Error('crash');
  }, disk), /crash/);
  rmSync(join(f.root, 'installed.json'));
  renameSync(dirname(f.target), `${dirname(f.target)}.away`);
  await recover(f.data, disk);
  await removeOld(f.data).catch(() => {});
  assert.ok(existsSync(join(f.original, 'SKILL.md')));
});
