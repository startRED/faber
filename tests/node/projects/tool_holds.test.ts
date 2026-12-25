// What comes from a cloned project or from the network must never keep the engine from answering: each of these held the main
// loop for up to minutes. The limits are far from both what the work takes and what it took.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { frontValue, standaloneSkill, withoutLast } from '../../../src/projects/project_skills/front.ts';
import { look } from '../../../src/projects/project_skills/found.ts';
import { checkPrompt } from '../../../src/projects/tools/plugins/check.ts';
import { bundles } from '../../../src/projects/tools/runtime/bundles.ts';
import { SITE, sitePackagesAre } from '../../../src/projects/tools/runtime/integrity.ts';
import { inByteOrder } from '../../../src/projects/tools/runtime/walk.ts';
import { unpackTar, unpackZip } from '../../../src/projects/tools/unpack.ts';
import { byteOrder } from '../../../src/shared/codec/codec.ts';
import { longestHold } from './support/hold.ts';
import { fresh, open, put, skill } from './support/tool_depot.ts';
import { paxOf, repoZip, saved, tarOf, zipOf } from './support/tool_files.ts';

const LONG = 60_000;
/** Front matter whose key has a long run in its middle. */
const runs = (c: string): string => `---\nname: careful\ndescription: Be careful.\nx${c.repeat(LONG)}y: b\n---\nBe careful.`;

test('the end of a text is cut without looking at each run in its middle', () => {
  assert.equal(withoutLast('a  b \t ', ' \t'), 'a  b');
  assert.equal(withoutLast('   ', ' '), '');
  assert.equal(withoutLast('', ' '), '');
});

test('a long run in a skill of a cloned project, switched off, does not hold the engine', async () => {
  const project = fresh();
  for (const [name, c] of [['spaces', ' '], ['tabs', '\t'], ['quotes', "'"]] as const) put(join(project, '.agents/skills', name, 'SKILL.md'), runs(c));
  let found: Awaited<ReturnType<typeof look>> | undefined;
  assert.ok((await longestHold(async () => void (found = await look(project, {})))) < 500);
  assert.deepEqual(found!.list.skills.map(({ name, state }) => [name, state]), [['quotes', 'refused'], ['spaces', 'refused'], ['tabs', 'refused']]);
});

test('nor does one in any reader of front matter', async () => {
  for (const c of [' ', '\t', "'", '"']) {
    const hold = await longestHold(async () => {
      assert.throws(() => standaloneSkill(runs(c)));
      assert.equal(frontValue(runs(c), 'license'), undefined);
      assert.throws(() => checkPrompt(runs(c), 'skill'));
    });
    assert.ok(hold < 500, `${JSON.stringify(c)}: ${hold} ms`);
  }
});

test('bytes that are not the pinned ones are refused before their text is read', async () => {
  const data = fresh();
  const { item, sources } = await skill(data);
  const store = open(data, { items: [item] });
  const bad = '---\nname: careful\nallowed-tools: Bash\n---\n';
  await assert.rejects(store.installFrom(item, { ...sources, archive: saved(data, repoZip([['skills/careful/SKILL.md', bad]])) }), /do not match the catalog/);
});

test('the packages of a Python runtime are looked up in short steps', async () => {
  const site = fresh();
  mkdirSync(join(site, SITE), { recursive: true });
  // The two that held the loop longest, for this system or the one that is not.
  for (const id of ['utmosv2', 'chatterbox-multilingual']) {
    const platform = Object.values(bundles()[id]!.platforms).find(({ wheels }) => wheels.length > 0)!;
    const hold = await longestHold(() => assert.rejects(sitePackagesAre(site, platform, false), /ENOENT/));
    assert.ok(hold < 100, `${id}: ${hold} ms`);
  }
});

test('thirty thousand names are sorted as the digests need, in short steps', async () => {
  const names = Array.from({ length: 30_000 }, (_, i) => `.venv/Lib/site-packages/pkg${(i * 7919) % 30_000}/module.py`);
  let sorted: string[] = [];
  const hold = await longestHold(async () => void (sorted = await inByteOrder(names, (name) => name)));
  assert.ok(hold < 100, `${hold} ms`);
  assert.deepEqual(sorted, names.toSorted(byteOrder));
  assert.deepEqual(await inByteOrder(['\u{10000}', '\uffff', 'b', 'a/b', 'a-b', 'a'], (name) => name), ['a', 'a-b', 'a/b', 'b', '\uffff', '\u{10000}']);
  assert.deepEqual(await inByteOrder([], String), []);
});

test('a name full of slashes does not hold the engine', async () => {
  const dir = fresh();
  const name = `a${'/'.repeat(LONG)}b`;
  const tar = saved(dir, tarOf([['x', paxOf({ path: name }), 'x'], ['short', 'text']]));
  const zip = saved(dir, zipOf([[name, 'text']]));
  assert.ok((await longestHold(async () => {
    await assert.rejects(unpackTar(tar, join(dir, 'tar')), /error\.tools\.digest/);
    await assert.rejects(unpackZip(zip, join(dir, 'zip')), /error\.tools\.digest/);
  })) < 500);
});
