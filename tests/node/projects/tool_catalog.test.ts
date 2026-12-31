import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { archiveUrl, catalog, find, findResource, goalKits, home, parseCatalog, pluginCatalog } from '../../../src/projects/tools/catalog.ts';
import { USES } from '../../../src/projects/tools/kits/uses.ts';
import { en } from '../../../ui/locales/en.ts';
import { knownStack } from '../../../src/store/project_rules.ts';
import { validateUrl } from '../../../src/store/install.ts';

const repo = join(import.meta.dirname, '../../..');
const source = readFileSync(join(repo, 'src/projects/tools/tools.json'), 'utf8');
interface Entry { id: string; job: string; tier?: string; chatSafe?: boolean }
const file = JSON.parse(source) as Record<'skills' | 'servers' | 'plugins' | 'runtimes', Entry[]> & { kits: object[] };
const entries = [...file.skills, ...file.servers, ...file.plugins, ...file.runtimes];

test('every item of a kit says what it does in one line beside its folder', () => {
  const words = en as Readonly<Record<string, unknown>>;
  for (const id of new Set(goalKits().flatMap(({ items }) => items))) {
    const line = words[`tools.${id}.short`] ?? words[`tools.${id}`];
    assert.ok(typeof line === 'string' && line.length <= 52, `${id}: ${String(line)}`);
  }
});

test('the goals name items of the catalog', () => {
  assert.deepEqual(goalKits().map(({ id }) => id), ['essential', 'web', 'design', 'code', 'roblox', '3d', 'web-games', 'mobile', 'documents', 'launch', 'video', 'audio', 'godot', 'unity', 'unreal', 'minecraft']);
  for (const kit of goalKits()) {
    assert.ok(!kit.purpose.includes('\n') && kit.items.length >= 3 && kit.items.length <= 8);
    for (const id of kit.items) assert.ok(find(id) && find(id)!.tier !== 'retired' && !file.plugins.some((plugin) => plugin.id === id), id);
  }
});

const LICENSES = new Set(['MIT', 'Apache-2.0', 'BSD-3-Clause', 'Apache-2.0 AND OFL-1.1', 'Apache-2.0 AND MIT AND CC-BY-4.0', 'LGPL-2.1-or-later', 'CC0-1.0']);
const JOBS = 'debugging testing lean design architecture plan mcp skills performance 3d database payments platform mobile auth measure documents web research audio';
const LIMITS = new Map([['games', 48], ['game-design', 23], ['marketing', 14], ['computer', 1], ...JOBS.split(' ').map((job) => [job, 14] as const)]);

test('every item is whole, pinned, named in each language and within its job budget', () => {
  const items = catalog();
  assert.deepEqual(items.map(({ id }) => id), entries.map(({ id }) => id));
  assert.deepEqual([file.skills.length, file.servers.length, file.plugins.length, file.runtimes.length], [162, 4, 1, 12]);
  assert.ok(Buffer.byteLength(source) <= 128 * 1024);
  assert.equal(new Set(items.map(({ id }) => id)).size, items.length);
  const locales = ['en', 'pt-BR', 'es', 'fr', 'de'].map((name) => readFileSync(join(repo, `ui/locales/${name}.ts`), 'utf8'));
  const counts = new Map<string, number>();
  for (const [at, item] of items.entries()) {
    assert.ok(LICENSES.has(item.license), item.id);
    assert.match(item.commit, /^[0-9a-f]{40}$/i);
    assert.match(item.digest, /^[0-9a-f]{64}$/i);
    counts.set(item.job, (counts.get(item.job) ?? 0) + 1);
    assert.ok(counts.get(item.job)! <= (LIMITS.get(item.job) ?? 0), `${item.job} is over its budget`);
    assert.equal(item.tier, entries[at]!.tier ?? 'more');
    if (item.cliName !== undefined) assert.ok(item.cliName !== item.id && /^[a-z0-9-]+$/.test(item.cliName));
    for (const text of locales) for (const key of [`tools.${item.id}`, `catalog.job.${item.job}`]) assert.ok(text.includes(`'${key}':`) || text.includes(`"${key}":`), `missing ${key}`);
    if (!item.server) continue;
    assert.equal(entries[at]!.chatSafe, item.chatSafe);
    const [root, ...rest] = item.server.tree!;
    assert.ok(root!.path === '' && root!.package === item.server.package && root!.version === item.server.version);
    for (const one of [root!, ...rest]) assert.ok(one.url.startsWith('https://registry.npmjs.org/') && one.integrity.startsWith('sha512-'), one.package);
  }
  assert.equal(items.filter(({ tier }) => tier === 'recommended').length, 10);
  for (const id of ['systematic-debugging', 'test-driven-development', 'ponytail', 'design-taste-frontend', 'skill-creator']) assert.equal(find(id)?.tier, 'recommended', id);
  for (const item of items) if (['marketing', 'games', 'game-design', 'mobile'].includes(item.job)) assert.notEqual(item.tier, 'recommended', item.id);
  // What the model chooses by is written by hand, for everything on offer and nothing else.
  const offered = items.filter(({ tier, server, runtime }) => tier !== 'retired' && !server && !runtime).map(({ id }) => id);
  assert.deepEqual(Object.keys(USES).sort(), offered.sort());
  for (const { use, not = '', stacks = [] } of Object.values(USES)) assert.ok(use.length <= 120 && not.length <= 90 && stacks.every((one) => knownStack(one)), use);
});

test('stageshow is pinned with its whole source and stays on demand', () => {
  const { repo: from, commit, path, digest, license, job, tier, server, chatSafe } = find('stageshow')!;
  assert.deepEqual([from, commit, path, license, job, tier, server, chatSafe], ['benjitaylor/skills', '299140fafd08df55a9c234e610c3f64af3f45531', 'stageshow', 'MIT', 'design', 'more', undefined, false]);
  assert.equal(digest, '3e3ed3b317a94cab6f7027c199f2a899a562d8abe89e66e5bbad13b007b97444');
});

test('a catalog with an unknown tier, field or kit item is refused whole', () => {
  const changed = (change: (value: typeof file) => void): string => {
    const value = structuredClone(file);
    change(value);
    return JSON.stringify(value);
  };
  assert.equal(parseCatalog(source).items.length, entries.length);
  for (const change of [
    (value: typeof file) => { value.skills[22]!.tier = 'automatic'; },
    (value: typeof file) => { Object.assign(value, { extra: 1 }); },
    (value: typeof file) => { Object.assign(value.runtimes[0]!, { extra: 1 }); },
    (value: typeof file) => { value.runtimes[0]!.job = 'web'; },
    (value: typeof file) => { value.runtimes[0]!.chatSafe = true; },
  ]) assert.throws(() => parseCatalog(changed(change)));
  assert.throws(() => parseCatalog(changed((value) => { Object.assign(value.kits[0]!, { items: ['gone'] }); })), /Unknown catalog item gone in kit essential/);
});

test('an item comes from GitHub, the npm registry or its own release, all of them hosts the installer allows', () => {
  for (const item of catalog()) validateUrl(archiveUrl(item));
  const skill = find('stageshow')!;
  assert.equal(archiveUrl(skill), 'https://github.com/benjitaylor/skills/archive/299140fafd08df55a9c234e610c3f64af3f45531.zip');
  assert.equal(home(skill), 'https://github.com/benjitaylor/skills/tree/299140fafd08df55a9c234e610c3f64af3f45531/stageshow');
  const server = { ...skill, server: { package: '@scope/measure', version: '1.0.0', entry: 'run.js', args: [], env: {} } };
  assert.equal(archiveUrl(server), 'https://registry.npmjs.org/@scope/measure/-/measure-1.0.0.tgz');
  assert.throws(() => validateUrl('https://example.com/owner/repo.zip'));
});

test('the shipped plugin keeps its pins and gives one resource per part', () => {
  const [plugin] = pluginCatalog();
  assert.deepEqual([plugin!.id, plugin!.repo, plugin!.license, plugin!.path, plugin!.commit], ['frontend-design', 'anthropics/claude-plugins-official', 'Apache-2.0', 'plugins/frontend-design', '0fbfda5a91f4adc311daca25acc99132f40f0b6e']);
  assert.deepEqual(plugin!.parts.map(({ id, kind, path, server }) => [id, kind, path, server]), [['frontend-design', 'skill', 'skills/frontend-design', undefined]]);
  assert.equal(findResource('frontend-design--frontend-design')?.path, 'plugins/frontend-design/source/skills/frontend-design');
  assert.equal(findResource('frontend-design'), undefined);
});
