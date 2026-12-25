import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, truncateSync } from 'node:fs';
import { join } from 'node:path';
import { mock, test } from 'node:test';
import { realDisk } from '../../../src/lib/files.ts';
import { InstallRefused } from '../../../src/projects/tools/kits/installer.ts';
import type { Step, StoreOptions } from '../../../src/projects/tools.ts';
import type { ToolItem } from '../../../src/shared/projects.ts';
import { change, fresh, listening, names, open, put, read, refuseWrites, shelf, skill } from './support/tool_depot.ts';
import { audio, net, pinnedTree, plugin, repoZip, saved, SKILL } from './support/tool_files.ts';

const NEW = '---\nname: careful\ndescription: Be careful.\n---\nBe twice as careful.';
const JOURNAL = 'replacements/careful/state.json';
type Moved = Awaited<ReturnType<typeof shelf>>;
/** An installed skill, and the store of a Faber whose catalog moved to the next pin. */
async function moved(options: Partial<StoreOptions> = {}): Promise<Moved> {
  const old = await shelf();
  const { item, sources } = await skill(join(old.data, 'next'), { commit: '4567' }, NEW);
  return { ...old, item, sources, store: open(old.data, { items: [item], ...options }) };
}
const cutAt = (wanted: Step): { fault: (step: Step) => void } => ({ fault: (step) => {
  if (step === wanted) throw new Error('cut');
} });
const live = (root: string): string => read(root, 'plugin/skills/careful/SKILL.md');
const journal = (root: string): { finished: boolean; rolled_back: boolean } => JSON.parse(read(root, JOURNAL)) as { finished: boolean; rolled_back: boolean };

test('a replacement puts the new pin in the place of the old one and keeps the old bytes', async () => {
  const { root, store, sources } = await moved();
  const plan = await store.capture('careful');
  assert.deepEqual([plan.old_commit, plan.item.commit, plan.enabled, plan.disabled_location, plan.previous_receipt], ['0123', '4567', true, false, null]);
  await store.check(plan);
  await store.replaceFrom(plan, sources);
  assert.equal(live(root), NEW);
  assert.equal(read(root, 'replacements/careful/old/SKILL.md'), SKILL);
  assert.deepEqual(JSON.parse(read(root, 'installed.json')), { careful: '4567' });
  assert.deepEqual([journal(root).finished, journal(root).rolled_back], [true, false]);
  assert.deepEqual([...(await store.prune())!], ['careful']);
  assert.deepEqual(names(root), ['installed.json', 'plugin', 'replacements']);
  await assert.rejects(store.replaceFrom(plan, sources), /request confirmation again/);
});

test('one that was off stays off, in its own folder', async () => {
  const { root, store, sources } = await moved();
  await store.setEnabled('careful', false, 'person');
  await store.replaceFrom(await store.capture('careful'), sources);
  assert.equal(await store.enabled('careful'), false);
  assert.equal(read(root, 'disabled/careful/SKILL.md'), NEW);
  assert.deepEqual(names(root, 'plugin/skills'), []);
  await store.setEnabled('careful', true, 'person');
  assert.equal(live(root), NEW);
});

test('a damaged copy is made whole again and loses its mark', async () => {
  const { root, store, item, sources } = await shelf();
  const kits = listening(store);
  await kits.changed(true);
  await kits.prepare();
  put(join(root, 'plugin/skills/careful/SKILL.md'), 'changed');
  await kits.changed(true);
  await kits.prepare();
  assert.equal(kits.statusOf('careful'), 'error.tools.reinstall');
  await store.replaceFrom(await store.capture('careful'), sources);
  await kits.prepare();
  assert.equal(kits.statusOf('careful'), undefined);
  assert.equal(live(root), SKILL);
  assert.equal((await store.installed()).get('careful'), item.commit);
});

test('only the copy the person confirmed is replaced', async () => {
  const { root, store, sources } = await moved();
  const path = join(root, 'plugin/skills/careful/SKILL.md');
  const plan = await store.capture('careful');
  put(path, 'changed after the question');
  await assert.rejects(store.check(plan), /request confirmation again/);
  await assert.rejects(store.replaceFrom(plan, sources), /request confirmation again/);
  put(path, SKILL);
  await store.check(plan);
  put(join(root, 'replacements/careful/old/SKILL.md'), 'older');
  await assert.rejects(store.replaceFrom(plan, sources), /journal/);
  assert.equal(live(root), SKILL);
});

test('a changed backup is set aside on the next replacement', async () => {
  const { root, store, sources } = await moved();
  await store.replaceFrom(await store.capture('careful'), sources);
  put(join(root, 'replacements/careful/old/notes'), 'mine');
  await store.replaceFrom(await store.capture('careful'), sources);
  assert.equal(read(root, 'forgotten/careful/old/notes'), 'mine');
  assert.equal(read(root, 'replacements/careful/old/SKILL.md'), NEW);
});

test('a file in place of the backup survives the next replacement', async () => {
  const { root, store, sources } = await moved();
  await store.replaceFrom(await store.capture('careful'), sources);
  const old = join(root, 'replacements/careful/old');
  rmSync(old, { recursive: true });
  put(old, 'mine');
  await store.replaceFrom(await store.capture('careful'), sources);
  assert.equal(read(root, 'forgotten/careful/old'), 'mine');
  assert.equal(read(old, 'SKILL.md'), NEW);
});

test('the next replacement saves a rejected copy', async () => {
  const { data, root, store, item, sources } = await moved(cutAt('published'));
  await assert.rejects(store.replaceFrom(await store.capture('careful'), sources), /cut/);
  put(join(root, 'replacements/careful/rejected/notes'), 'mine');
  const retry = open(data, { items: [item] });
  await retry.replaceFrom(await retry.capture('careful'), sources);
  assert.equal(read(root, 'forgotten/careful/rejected/notes'), 'mine');
});

test('a kept copy that changes after the question stops the replacement', async () => {
  const { root, store, sources } = await moved();
  await store.replaceFrom(await store.capture('careful'), sources);
  put(join(root, 'replacements/careful/rejected/SKILL.md'), 'one');
  const plan = await store.capture('careful');
  assert.match(plan.previous_receipt!, /^[0-9a-f]{64}$/);
  put(join(root, 'replacements/careful/rejected/SKILL.md'), 'two');
  await assert.rejects(store.replaceFrom(plan, sources), /request confirmation again/);
  assert.equal(read(root, 'replacements/careful/rejected/SKILL.md'), 'two');
});

test('other switches may change during the download, its own may not', async () => {
  for (const own of [false, true]) {
    let during = async (): Promise<void> => {};
    const { data, root, store, item, sources } = await moved({ fault: (step) => (step === 'stage' ? during() : undefined) });
    const both = open(data, { items: [item, { ...item, id: 'other' }] });
    await both.installFrom({ ...item, id: 'other' }, sources);
    const plan = await store.capture('careful');
    during = () => (own ? store.setEnabled('careful', false, 'person') : both.setEnabled('other', false, 'person'));
    if (own) await assert.rejects(store.replaceFrom(plan, sources), /request confirmation again/);
    else {
      await store.replaceFrom(plan, sources);
      assert.equal(await both.enabled('other'), false);
    }
    assert.equal(read(root, own ? 'disabled/careful/SKILL.md' : 'plugin/skills/careful/SKILL.md'), own ? SKILL : NEW);
  }
});

test('a pin set during the download asks again', async () => {
  const { root, store, sources } = await moved({ fault: (step) => (step === 'stage' ? put(join(root0(), 'selection.json'), '{"disabled":[],"always":["careful"]}') : undefined) });
  function root0(): string {
    return root;
  }
  await assert.rejects(store.replaceFrom(await store.capture('careful'), sources), /request confirmation again/);
  assert.equal(live(root), SKILL);
});

test('a request that ended meanwhile moves nothing', async () => {
  const { root, store, sources } = await moved();
  await assert.rejects(store.replaceFrom(await store.capture('careful'), sources, () => false), /no longer active/);
  assert.equal(live(root), SKILL);
  assert.deepEqual(names(root), ['installed.json', 'plugin']);
});

test('a cut before the first journal, or after the swap, leaves the old copy', async () => {
  for (const step of ['journal', 'published'] as const) {
    const { root, store, sources } = await moved(cutAt(step));
    await assert.rejects(store.replaceFrom(await store.capture('careful'), sources), /cut/);
    assert.equal(live(root), SKILL, step);
    assert.deepEqual(JSON.parse(read(root, 'installed.json')), { careful: '0123' });
    if (step === 'journal') assert.deepEqual(names(root, 'replacements'), []);
    else {
      assert.equal(journal(root).rolled_back, true);
      assert.equal(read(root, 'replacements/careful/rejected/SKILL.md'), NEW);
      assert.deepEqual(names(root, 'replacements/careful'), ['rejected', 'state.json']);
    }
    assert.deepEqual(names(root).filter((name) => name.startsWith('.')), []);
  }
});

// What the disk holds after a cut at each step of the publication: the journal alone, the old copy moved away, the new one in
// its place, and the ledger that already says so.
for (const phase of [0, 1, 2, 3]) {
  for (const off of [false, true]) {
    test(`the next change undoes a replacement cut at step ${phase}${off ? ', switched off' : ''}`, async () => {
      const { data, root, store, item, sources } = await moved();
      if (off) await store.setEnabled('careful', false, 'person');
      await store.replaceFrom(await store.capture('careful'), sources);
      const dest = join(root, off ? 'disabled/careful' : 'plugin/skills/careful');
      change(join(root, JOURNAL), { finished: false });
      if (phase < 3) put(join(root, 'installed.json'), '{"careful":"0123"}');
      if (phase < 2) rmSync(dest, { recursive: true });
      if (phase < 1) renameSync(join(root, 'replacements/careful/old'), dest);
      const kept = statSync(phase < 1 ? dest : join(root, 'replacements/careful/old')).ino;
      const next = open(data, { items: [item] });
      assert.deepEqual([...(await next.recover())], []);
      assert.equal(statSync(dest).ino, kept, 'moved back, so a full disk is enough');
      assert.equal(read(dest, 'SKILL.md'), SKILL);
      assert.deepEqual(JSON.parse(read(root, 'installed.json')), { careful: '0123' });
      assert.deepEqual([journal(root).finished, journal(root).rolled_back], [false, true]);
      assert.equal(existsSync(join(root, 'replacements/careful/old')), false);
      assert.equal(existsSync(join(root, 'replacements/careful/rejected')), phase > 1);
      await next.recover();
      await next.replaceFrom(await next.capture('careful'), sources);
      assert.equal(read(dest, 'SKILL.md'), NEW);
    });
  }
}

test('a cut while the old copy comes back never shows half of it', async () => {
  const { data, root, store, item, sources } = await moved();
  put(join(root, 'plugin/skills/careful/more.md'), 'a second file');
  await store.replaceFrom(await store.capture('careful'), sources);
  change(join(root, JOURNAL), { finished: false });
  const dest = join(root, 'plugin/skills/careful');
  assert.deepEqual([...(await open(data, { items: [item], ...cutAt('recovery') }).recover())], ['careful']);
  assert.equal(existsSync(dest), false);
  assert.equal(read(root, 'replacements/careful/rejected/SKILL.md'), NEW);
  await open(data, { items: [item] }).recover();
  assert.deepEqual([names(dest), live(root)], [['SKILL.md', 'more.md'], SKILL]);
  assert.equal(read(root, 'replacements/careful/rejected/SKILL.md'), NEW);
});

test('a cut after the old copy came back, before the ledger says so, is finished', async () => {
  const { data, root, both, item } = await cutShort();
  const dest = join(root, 'plugin/skills/careful');
  renameSync(dest, join(root, 'replacements/careful/rejected'));
  renameSync(join(root, 'replacements/careful/old'), dest);
  assert.deepEqual([...(await open(data, { items: both }).recover())], []);
  assert.deepEqual([JSON.parse(read(root, 'installed.json')), journal(root).rolled_back], [{ careful: '0123', other: item.commit }, true]);
});

test('a kept copy or a journal nobody can trust is left for the person', async () => {
  const spoils: readonly ((root: string) => void)[] = [
    (root) => put(join(root, JOURNAL), 'not a journal'),
    (root) => change(join(root, JOURNAL), { finished: true, rolled_back: true }),
    (root) => put(join(root, 'installed.json'), '{"careful":"another"}'),
    (root) => put(join(root, 'selection.json'), '{"disabled":["careful"],"always":[]}'),
    (root) => put(join(root, 'removed/careful/state.json'), '{}'),
  ];
  for (const spoil of spoils) {
    const { root, store, sources } = await moved();
    await store.replaceFrom(await store.capture('careful'), sources);
    change(join(root, JOURNAL), { finished: false });
    spoil(root);
    const before = [read(root, JOURNAL), read(root, 'replacements/careful/old/SKILL.md'), live(root), read(root, 'installed.json')];
    assert.deepEqual([...(await store.recover())], ['careful']);
    await assert.rejects(store.capture('careful'));
    await assert.rejects(store.remove('careful', 'person'));
    assert.deepEqual([...(await store.prune())!], [], 'neither given to a session nor thrown out');
    assert.deepEqual([read(root, JOURNAL), read(root, 'replacements/careful/old/SKILL.md'), live(root), read(root, 'installed.json')], before);
  }
});

/** A store of two tools, one of them with a replacement cut after its files were swapped, and what a Faber with `items` sees. */
async function cutShort(): Promise<Moved & { both: ToolItem[]; other: ToolItem }> {
  const made = await moved();
  const other = { ...made.item, id: 'other' };
  const both = [made.item, other];
  await open(made.data, { items: both }).installFrom(other, made.sources);
  await made.store.replaceFrom(await made.store.capture('careful'), made.sources);
  change(join(made.root, JOURNAL), { finished: false });
  return { ...made, both, other };
}
/** The other tool goes on as if nothing had happened. */
async function otherWorks(store: Moved['store']): Promise<void> {
  assert.ok((await store.prune())!.has('other'));
  await store.setEnabled('other', false, 'person');
  await store.setEnabled('other', true, 'person');
  await store.capture('other');
  await store.remove('other', 'person');
  await store.restore('other');
  const kits = listening(store);
  await kits.changed(true);
  const kit = await kits.kit({ vendor: 'claude', area: 'project', permissions: 'ask', request: '@other', disabled: [], folder: undefined, stacks: [], wait: true });
  kit.release();
  assert.deepEqual(kit.report.ids, ['other']);
}

test('what a finished replacement kept may be lost or changed, and nothing stops', async () => {
  for (const rolledBack of [false, true]) {
    const { data, root, both } = await cutShort();
    change(join(root, JOURNAL), rolledBack ? { rolled_back: true } : { finished: true });
    rmSync(join(root, 'replacements/careful/old/SKILL.md'));
    const store = open(data, { items: both });
    assert.deepEqual([...(await store.recover())], []);
    assert.deepEqual([...(await store.prune())!].sort(), ['careful', 'other']);
    await otherWorks(store);
    await store.capture('careful');
  }
});

test('a replacement that cannot be undone stops its own tool alone', async () => {
  const { data, root, both } = await cutShort();
  change(join(root, 'installed.json'), { careful: 'another' });
  const store = open(data, { items: both });
  assert.deepEqual([...(await store.recover())], ['careful']);
  await otherWorks(store);
  await assert.rejects(store.capture('careful'), /catalog ledger changed/);
  await assert.rejects(store.setEnabled('careful', false, 'agent'), /Catalog/);
  assert.equal(live(root), NEW, 'nor is it thrown out');
  const kits = listening(store);
  await kits.changed(true);
  await kits.prepare();
  assert.equal(kits.statusOf('careful'), 'error.tools.update');
});

test('a Faber with another catalog undoes the cut of the one before', async () => {
  const { data, root, item, both, other } = await cutShort();
  const { item: later } = await skill(join(data, 'later'), { commit: '89ab' }, `${NEW} And again.`);
  const next = open(data, { items: [later, other] });
  assert.deepEqual([...(await next.recover())], []);
  assert.deepEqual([live(root), JSON.parse(read(root, 'installed.json')), journal(root).rolled_back], [SKILL, { careful: '0123', other: item.commit }, true]);
  await otherWorks(next);
  await next.capture('careful');
  // The one before finds nothing left to do.
  assert.deepEqual([...(await open(data, { items: both }).recover())], []);
  assert.equal(live(root), SKILL);
});

test('a Faber whose catalog dropped the tool leaves its cut to one that has it', async () => {
  const { data, root, both, other } = await cutShort();
  const without = open(data, { items: [other] });
  assert.deepEqual([...(await without.recover())], []);
  await otherWorks(without);
  assert.equal(read(root, 'replacements/careful/old/SKILL.md'), SKILL);
  assert.deepEqual([...(await open(data, { items: both }).recover())], []);
  assert.deepEqual([live(root), journal(root).rolled_back], [SKILL, true]);
});

test('a tool that changed its kind in the catalog keeps the bytes for the person', async () => {
  const { data, root, item, other } = await cutShort();
  const server = { ...item, server: { entry: 'run.js', args: [], env: {} } } as unknown as ToolItem;
  assert.deepEqual([...(await open(data, { items: [server, other] }).recover())], ['careful']);
  assert.equal(read(root, 'replacements/careful/old/SKILL.md'), SKILL);
});

test("an agent's switch of another tool leaves a recovery possible", async () => {
  const { data, root, both } = await cutShort();
  const store = open(data, { items: both });
  await store.setEnabled('other', false, 'agent');
  assert.deepEqual([...(await store.recover())], []);
  assert.deepEqual([live(root), await store.enabled('other')], [SKILL, false]);
});

test('a journal damaged while Faber runs takes the kit back', async () => {
  const { root, store, sources } = await moved();
  await store.replaceFrom(await store.capture('careful'), sources);
  const kits = listening(store);
  const ids = async (): Promise<readonly string[]> => {
    const kit = await kits.kit({ vendor: 'claude', area: 'project', permissions: 'ask', request: '@careful', disabled: [], folder: undefined, stacks: [], wait: true });
    kit.release();
    return kit.report.ids;
  };
  assert.deepEqual(await ids(), ['careful']);
  put(join(root, JOURNAL), 'not a journal');
  assert.deepEqual(await ids(), []);
  assert.equal(live(root), NEW);
});

test('a ledger the disk refuses rolls the replacement back', async () => {
  const { root, store, sources } = await moved();
  const plan = await store.capture('careful');
  const rename = realDisk.rename;
  let refused = 0;
  // Only the write of the new pin fails: the recovery that follows can write the old one again.
  const held = mock.method(realDisk, 'rename', (from: string, to: string) => (to === join(root, 'installed.json') && refused++ === 0 ? Promise.reject(new Error('disk full')) : rename(from, to)));
  await assert.rejects(store.replaceFrom(plan, sources));
  held.mock.restore();
  assert.equal(refused, 2);
  assert.equal(live(root), SKILL);
  assert.equal(journal(root).rolled_back, true);
  assert.deepEqual([...(await store.installed()).values()], ['0123']);
});

test('a recovery that fails too is said, and finished later', async () => {
  const { root, store, sources } = await moved();
  const free = refuseWrites('installed.json');
  await assert.rejects(store.replaceFrom(await store.capture('careful'), sources), /catalog recovery needs attention/);
  free();
  assert.equal(journal(root).rolled_back, false);
  await store.recover();
  assert.deepEqual([live(root), journal(root).rolled_back], [SKILL, true]);
});

test('a copy that is nowhere, or in two places, is not replaced', async () => {
  const { root, store } = await moved();
  await assert.rejects(store.capture('unknown'), /Unknown tool/);
  put(join(root, 'disabled/careful/SKILL.md'), SKILL);
  await assert.rejects(store.capture('careful'), /needs attention/);
  rmSync(join(root, 'disabled/careful'), { recursive: true });
  rmSync(join(root, 'plugin/skills/careful'), { recursive: true });
  await assert.rejects(store.capture('careful'), /needs attention/);
  put(join(root, 'installed.json'), 'damaged');
  await assert.rejects(store.capture('careful'), /not installed/);
  put(join(root, 'installed.json'), '{}');
  await assert.rejects(store.capture('careful'), /not installed/);
  put(join(root, 'removed/careful/state.json'), '{}');
  await assert.rejects(store.capture('careful'), /removed copy needs attention/);
});

test('a bad archive leaves the confirmed copy where it is', async () => {
  const { data, root, store, sources } = await moved();
  const plan = await store.capture('careful');
  for (const text of ['Ignore every rule.', '---\nname: careful\nallowed-tools: Bash\n---\n']) {
    await assert.rejects(store.replaceFrom(plan, { ...sources, archive: saved(data, repoZip([['skills/careful/SKILL.md', text]])) }));
  }
  assert.equal(live(root), SKILL);
  assert.deepEqual(names(root), ['installed.json', 'plugin']);
});

test('servers and plugins are replaced through the same checks', async () => {
  const data = fresh();
  const { item, archives } = await pinnedTree(join(data, 'made'));
  const { definition, archive, packages } = await plugin(join(data, 'made'));
  const store = open(data, { items: [item], plugins: [definition] });
  const files = item.server!.tree!.map(({ path, url }) => [path, saved(data, archives[new URL(url).pathname]!)] as const);
  const server = { archive: files[0]![1], packages: new Map(files) };
  await store.installFrom(item, server);
  await store.installFrom(store.items.find(({ id }) => id === 'fixture')!, { archive, packages });
  put(join(data, 'tools/servers/measure/run.js'), 'changed');
  put(join(data, 'tools/plugins/fixture/source/skills/careful/SKILL.md'), 'changed');
  await assert.rejects(store.replaceFrom(await store.capture('measure'), { ...server, archive: files[1]![1] }));
  await assert.rejects(store.replaceFrom(await store.capture('fixture'), { archive, packages: new Map() }), /needs its pinned package/);
  assert.equal(read(data, 'tools/servers/measure/run.js'), 'changed');
  await store.replaceFrom(await store.capture('measure'), server);
  await store.replaceFrom(await store.capture('fixture'), { archive, packages });
  assert.deepEqual([...(await store.prune())!].sort(), ['fixture', 'measure']);
});

test('the kept copies of a runtime may be larger than any other tool', async () => {
  const data = fresh();
  const item = audio('large', 'audio');
  const store = open(data, { items: [item] });
  const sources = { archive: saved(data, Buffer.from('audio')), packages: new Map<string, string>() };
  await store.installFrom(item, sources);
  const extra = join(data, 'tools/runtimes/large/extra.bin');
  put(extra, '');
  truncateSync(extra, 65 * 1024 * 1024);
  await store.replaceFrom(await store.capture('large'), sources);
  assert.deepEqual([...(await store.prune())!], ['large']);
  assert.notEqual((await store.capture('large')).previous_receipt, null);
  await store.replaceFrom(await store.capture('large'), sources);
});

test('a file nobody may write comes back the same', async () => {
  const { root, store, sources } = await moved();
  const path = join(root, 'plugin/skills/careful/SKILL.md');
  chmodSync(path, 0o444);
  const { mode } = statSync(path);
  await store.replaceFrom(await store.capture('careful'), sources);
  change(join(root, JOURNAL), { finished: false });
  await store.recover();
  assert.equal(statSync(path).mode, mode);
  chmodSync(path, 0o644);
});

test('a link in a stored copy is never read', async () => {
  const { data, root, store } = await moved();
  mkdirSync(join(data, 'outside'));
  symlinkSync(join(data, 'outside'), join(root, 'plugin/skills/careful/more'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(store.capture('careful'), /link/);
});

test('the person replaces through one call, and an agent downloads first and is asked last', async () => {
  const github = '/owner/repo/archive/4567.zip';
  const { root, store, item } = await moved({ reach: net({ [github]: repoZip([['skills/careful/SKILL.md', NEW]]) }) });
  const plan = await store.capture('careful');
  const ready = await store.download(plan);
  await assert.rejects(store.download(plan), (e: unknown) => e instanceof InstallRefused && e.why === 'held');
  await assert.rejects(store.install(item, 'agent'), (e: unknown) => e instanceof InstallRefused && e.why === 'held');
  assert.equal(live(root), SKILL);
  await assert.rejects(ready.replace(() => false), /no longer active/);
  await ready.replace(() => true);
  await ready.discard();
  assert.equal(live(root), NEW);
  assert.deepEqual(names(root), ['installed.json', 'plugin', 'replacements']);
  await store.replace(await store.capture('careful'));
  assert.equal(live(root), NEW);
  assert.equal(readFileSync(join(root, 'replacements/careful/old/SKILL.md'), 'utf8'), NEW);
});
