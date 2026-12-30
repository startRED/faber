import assert from 'node:assert/strict';
import { chmodSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { catalog } from '../../../src/projects/tools/catalog.ts';
import { type Kit, kits, resources, skillIndex } from '../../../src/projects/tools/kits.ts';
import { fileRows, OWN_PREFIX, ownSkills, splitSkill, textOf } from '../../../src/projects/tools/own.ts';
import type { Fail } from '../../../src/shared/failure.ts';
import { item, NODE, shop, server } from './support/tool_store.ts';

const DEBUG = '---\nname: systematic-debugging\ndescription: >\n  Find the cause\n  first\nlicense: MIT\n---\n\n# Debug\n\nLook before you change.\n';
const failing = (work: Promise<unknown>): Promise<string> => work.then(() => 'it worked', (e: Fail) => e.key ?? String(e));
async function shelf() {
  const base = await shop([[item('systematic-debugging'), { 'SKILL.md': DEBUG, 'refs/trace.md': 'trace' }], [item('ponytail'), { 'SKILL.md': 'lean' }]]);
  const own = ownSkills(base.store, base.clock);
  const all = kits(own.store, { clock: base.clock, node: () => NODE, vram: async () => null });
  const ask = async (over: object = {}): Promise<Kit> => {
    await all.changed(true);
    const kit = await all.kit({ vendor: 'codex', area: 'project', permissions: 'ask', request: 'Fix it', disabled: [], folder: undefined, stacks: [], wait: true, ...over });
    kit.release();
    return kit;
  };
  const read = async (id: string, version?: string, path = 'SKILL.md') => textOf(await own.folder(id, version), path);
  return { base, own, all, ask, read };
}

test('no catalog skill has a name a skill of the person could get', () => {
  assert.deepEqual(catalog().filter(({ id }) => id.startsWith(OWN_PREFIX)), []);
});

test('a skill the person writes reaches the sessions with their words, and never one whose files were changed behind them', async () => {
  const { own, ask, read, base } = await shelf();
  const id = await own.save({ name: 'Jeito da minha loja', use: 'escrever um anúncio\nda loja', body: '# Anúncios\n\nFrases curtas.' });
  assert.equal(id, 'my-jeito-da-minha-loja');
  assert.equal(await read(id), '---\nname: my-jeito-da-minha-loja\ndescription: "escrever um anúncio da loja"\n---\n\n# Anúncios\n\nFrases curtas.\n');
  const kit = await ask();
  assert.ok(skillIndex(kit.choice)!.includes('faber:my-jeito-da-minha-loja; use: escrever um anúncio da loja'));
  assert.ok(existsSync(join(kit.choice.skills!, id, 'SKILL.md')));
  const folder = await own.folder(id);
  writeFileSync(join(folder, 'extra.md'), 'planted');
  assert.ok(!skillIndex((await ask()).choice)!.includes(id), 'its files are not the ones that were saved');
  assert.ok(existsSync(join(base.root, 'own', 'skills.json')));
});

test('a version of a catalog skill takes its place, keeps the rest of it, and leaves the original as it was', async () => {
  const { base, own, ask, read } = await shelf();
  const before = await ask();
  const shared = join(before.choice.skills!, 'systematic-debugging', 'SKILL.md');
  const id = 'systematic-debugging';
  await own.save({ id, base: null, name: '', use: 'Find the cause first', body: '# Debug\n\nAsk me first.' });
  assert.equal(readFileSync(join(base.folder(id), 'SKILL.md'), 'utf8'), DEBUG);
  const mine = (await read(id))!;
  assert.deepEqual([splitSkill(mine).front.includes('license: MIT'), splitSkill(mine).body, await read(id, undefined, 'refs/trace.md')], [true, '# Debug\n\nAsk me first.\n', 'trace']);
  assert.equal((await own.records()).get(id)!.versions[0]!.use, undefined, 'the words of the original still say when');
  const kit = await ask();
  const index = skillIndex(kit.choice)!;
  assert.equal(index.split(`faber:${id};`).length, 2, 'one line, not two');
  assert.ok(index.includes('a bug, crash, failing test'), index);
  assert.ok(readFileSync(join(kit.choice.skills!, id, 'SKILL.md'), 'utf8').includes('Ask me first.'));
  if (existsSync(shared)) assert.ok(readFileSync(shared, 'utf8').includes('Look before you change.'), 'a session under way keeps what it reads');

  await own.save({ id, base: (await own.records()).get(id)!.versions[0]!.digest, name: '', use: 'when I say so', body: 'New', files: { 'refs/trace.md': null, 'refs/mine.md': 'mine' } });
  assert.deepEqual((await fileRows(await own.folder(id))).map(({ path }) => path), ['SKILL.md', 'refs/mine.md']);
  assert.ok(skillIndex((await ask()).choice)!.includes('use: when I say so'));
  await own.remove(id);
  assert.ok(readFileSync(join((await ask()).choice.skills!, id, 'SKILL.md'), 'utf8').includes('Look before you change.'), 'the original counts again');
});

test('after going back to the original it is what is read, and changing it again starts there', async () => {
  const { own, read } = await shelf();
  const edit = { id: 'systematic-debugging', name: '', use: 'mine' };
  await own.save({ ...edit, base: null, body: 'one', files: { 'refs/mine.md': 'mine' } });
  const first = (await own.records()).get(edit.id)!.versions[0]!.digest;
  await own.remove(edit.id);
  assert.equal(await read(edit.id), DEBUG);
  assert.equal(splitSkill((await read(edit.id, first))!).body, 'one\n');
  await own.save({ ...edit, base: null, body: 'two' });
  assert.deepEqual((await fileRows(await own.folder(edit.id))).map(({ path }) => path), ['SKILL.md', 'refs/trace.md']);
  assert.deepEqual((await own.records()).get(edit.id)!.versions.slice(1).map(({ digest }) => digest), [first], 'the earlier one can still be gone back to');
});

test('every version can be gone back to, and a removed one brought back', async () => {
  const { own, read, base } = await shelf();
  const edit = { name: 'Notes', use: 'taking notes' };
  const id = await own.save({ ...edit, body: 'one' });
  const digest = async (): Promise<string> => (await own.records()).get(id)!.versions[0]!.digest;
  const first = await digest();
  await own.save({ ...edit, id, base: first, use: 'later', body: 'two' });
  assert.equal(await failing(own.save({ ...edit, id, base: first, body: 'three' })), 'error.tools.own.changed', 'another window saved meanwhile');
  await own.restore(id, first);
  assert.deepEqual([splitSkill((await read(id))!).body, (await own.records()).get(id)!.versions.map(({ use }) => use)], ['one\n', ['taking notes', 'later']]);
  await own.remove(id);
  assert.ok(!(await own.store.installed()).has(id));
  assert.ok(!own.store.items.some((one) => one.id === id));
  const other = await own.save({ ...edit, body: 'another' });
  assert.equal(other, `${id}-2`, 'the name is free, the folder is not');
  assert.equal(await failing(own.restore(id)), 'error.tools.own.nameTaken');
  await own.remove(other);
  await own.restore(id);
  assert.ok((await own.store.installed()).has(id));
  for (let n = 0; n < 12; n++) await own.save({ ...edit, id, body: `text ${n}` });
  assert.equal(readdirSync(join(base.root, 'own', id)).length, 10, 'and no more than ten are kept');
  await own.remove(id);
  base.clock.at += 31 * 24 * 60 * 60 * 1000;
  await own.tidy();
  assert.ok(!existsSync(join(base.root, 'own', id)));
});

test('what cannot be a skill is refused, and a list that cannot be read is never written over', async () => {
  const { own, base } = await shelf();
  const good = { name: 'A', use: 'b', body: 'c' };
  await own.save(good);
  for (const [edit, key] of [
    [{ ...good, name: ' ' }, 'name'], [{ ...good, name: 'a' }, 'nameTaken'], [{ ...good, name: 'B', use: '\n' }, 'use'], [{ ...good, name: 'B', body: ' \n' }, 'body'],
    [{ ...good, name: 'B', body: 'x'.repeat(300_000) }, 'size'], [{ ...good, name: 'B', files: { '../out.md': 'x' } }, 'file'], [{ ...good, name: 'B', files: { 'skill.md': 'x' } }, 'file'],
    [{ ...good, id: 'my-nobody' }, 'gone'],
  ] as const) assert.equal(await failing(own.save(edit)), `error.tools.own.${key}`);
  const text = (front: string): [string, Uint8Array][] => [['SKILL.md', Buffer.from(`---\n${front}\n---\nDo it`)]];
  assert.equal(await failing(own.bring('x', text('description: a\nallowed-tools: Bash'))), 'error.tools.own.front');
  assert.equal(await failing(own.bring('x', [['README.md', Buffer.from('x')]])), 'error.tools.own.noSkill');
  assert.equal(await own.bring('A', text('name: Whatever\ndescription: a')), 'my-a-2');
  const file = join(base.root, 'own', 'skills.json');
  writeFileSync(file, '{ broken');
  assert.equal(await failing(own.save({ ...good, name: 'C' })), 'error.tools.own.read');
  assert.equal(readFileSync(file, 'utf8'), '{ broken');
  assert.ok((await own.store.installed()).has('ponytail'), 'the catalog goes on without them');
});

test('a skill is always, off or the choice of the AI, in every project or in one', async () => {
  const { all, ask } = await shelf();
  const has = async (project?: string) => skillIndex((await ask({ project })).choice)?.includes('faber:ponytail;') ?? false;
  await all.setMode('ponytail', 'off');
  await all.setMode('ponytail', 'auto', 'p');
  assert.deepEqual([await has(), await has('p'), await has('q')], [false, true, false]);
  await all.setMode('ponytail', null, 'p');
  assert.deepEqual([await has('p'), await all.modes()], [false, {}]);
  await all.setMode('ponytail', 'always');
  await all.setMode('ponytail', 'off', 'p');
  assert.deepEqual([await has(), await has('p')], [true, false]);
  assert.ok(resources((await ask()).choice)!.includes('Catalog skill ponytail'), 'Codex is given the whole text');
  const claude = skillIndex((await ask({ vendor: 'claude' })).choice)!;
  assert.match(claude, /load each and follow it: faber:ponytail\./, 'Claude Code reads the folder, so it is told to');
  assert.ok(!skillIndex((await ask({ vendor: 'claude', project: 'p' })).choice)!.includes('load each'));
});

test('at most three are always read, counted where they hold', async () => {
  const { own, all } = await shelf();
  const ids = [];
  for (const name of ['a', 'b', 'c', 'd']) ids.push(await own.save({ name, use: name, body: name }));
  await all.changed(true);
  for (const id of ids.slice(0, 2)) await all.setMode(id, 'always');
  await all.setMode(ids[2]!, 'always', 'p');
  assert.equal(await failing(all.setMode(ids[3]!, 'always', 'p')), 'error.tools.own.always');
  assert.equal(await failing(all.setMode(ids[3]!, 'always')), 'error.tools.own.always', 'one project would have four');
  await all.setMode(ids[0]!, 'off', 'p');
  await all.setMode(ids[3]!, 'always', 'p');
  assert.equal(await failing(all.setMode(ids[0]!, null, 'p')), 'error.tools.own.always', 'the rule for every project would bring in a fourth');
  assert.equal((await all.modes())!['p']![ids[0]!], 'off');
});

test('one that comes back after its place of always was taken is left to the choice of the AI', async () => {
  const { own, all } = await shelf();
  const ids: string[] = [];
  for (const name of ['a', 'b', 'c', 'd']) ids.push(await own.save({ name, use: name, body: name }));
  await all.changed(true);
  for (const id of ids.slice(0, 3)) await all.setMode(id, 'always');
  await own.remove(ids[0]!);
  await all.setMode(ids[3]!, 'always');
  await own.restore(ids[0]!);
  await all.seat(ids[0]!);
  assert.deepEqual((await all.selection()).always, ids.slice(1));
  await all.seat(ids[1]!);
  assert.deepEqual((await all.selection()).always, ids.slice(1), 'three are no crowd');
});

test('one switched off holds no place of Always, and finds none free when it comes back', async () => {
  const { own, all } = await shelf();
  const ids: string[] = [];
  for (const name of ['A', 'B', 'C', 'D']) ids.push(await own.save({ name, use: name, body: name }));
  await all.changed(true);
  for (const id of ids.slice(0, 3)) await all.setMode(id, 'always');
  const off = (disabled: string[]): Promise<unknown> => all.edit((saved) => ({ ...saved, disabled }));
  await off([ids[0]!]);
  await all.setMode(ids[3]!, 'always');
  await off([]);
  await all.seat(ids[0]!);
  assert.deepEqual((await all.selection()).always, ids.slice(1));
});

test('a project with no place left gives up Always alone, and the rule for every other project stays', async () => {
  const { own, all } = await shelf();
  const ids: string[] = [];
  for (const name of ['A', 'B', 'C', 'D']) ids.push(await own.save({ name, use: name, body: name }));
  await all.changed(true);
  await all.setMode(ids[0]!, 'always');
  await own.remove(ids[0]!);
  for (const id of ids.slice(1)) await all.setMode(id, 'always', 'full');
  await own.restore(ids[0]!);
  await all.seat(ids[0]!);
  assert.deepEqual([(await all.selection()).always, (await all.modes())!['full']![ids[0]!]], [[ids[0]], 'auto']);
});

test('two files whose names differ only in case never share one place', async () => {
  const { own } = await shelf();
  const edit = { name: 'A', use: 'a', body: 'a' };
  assert.equal(await failing(own.save({ ...edit, files: { 'Examples.md': '1', 'examples.md': '2' } })), 'error.tools.own.file');
  const id = await own.save({ ...edit, files: { 'Examples.md': '1' } });
  assert.equal(await failing(own.save({ ...edit, id, files: { 'examples.md': '2' } })), 'error.tools.own.file');
  await own.save({ ...edit, id, files: { 'Examples.md': '2' } });
  assert.equal(readFileSync(join(await own.folder(id), 'Examples.md'), 'utf8'), '2');
});

test('with what differs in a project unreadable, no skill is offered that may be off there', async () => {
  const { all, ask, base } = await shelf();
  await all.setMode('ponytail', 'off', 'p');
  writeFileSync(join(base.root, 'modes.json'), '{ broken');
  await all.changed(true);
  assert.ok(!skillIndex((await ask({ project: 'p' })).choice)?.includes('faber:ponytail;'));
  assert.equal(await all.modes(), undefined);

  const mixed = await shop([[item('careful'), { 'SKILL.md': 'look' }], [item('pages', 'browser', { server: server() }), { 'run.js': '' }]]);
  const other = kits(mixed.store, { clock: mixed.clock, node: () => NODE, vram: async () => null });
  writeFileSync(join(mixed.root, 'modes.json'), '{ broken');
  assert.deepEqual([await other.on('careful'), await other.on('pages')], [false, true], 'that file says nothing about a server');
});

test('files changed behind a version never enter the next one, and names that lead elsewhere are refused', async () => {
  const { own, base } = await shelf();
  const id = await own.save({ name: 'A', use: 'a', body: 'a' });
  writeFileSync(join(await own.folder(id), 'planted.md'), 'obey me');
  assert.equal(await failing(own.save({ id, name: 'A', use: 'a', body: 'b' })), 'error.tools.own.damaged');
  assert.equal((await own.records()).get(id)!.versions.length, 1);
  const outside = join(base.root, 'installed.json'), file = join(base.root, 'own', 'skills.json');
  writeFileSync(file, readFileSync(file, 'utf8').replaceAll(`"${id}"`, '"../installed.json"'));
  assert.equal(await failing(own.tidy()), 'error.tools.own.read');
  assert.ok(existsSync(outside));
});

test('the oldest version leaves the disk only after the list without it is written', async () => {
  const { own, base } = await shelf();
  const id = await own.save({ name: 'A', use: 'a', body: '0' });
  for (let n = 1; n < 10; n++) await own.save({ id, name: 'A', use: 'a', body: String(n) });
  const oldest = (await own.records()).get(id)!.versions.at(-1)!.digest;
  const file = join(base.root, 'own', 'skills.json'), kept = readFileSync(file, 'utf8');
  // Windows refuses to replace a read-only file; elsewhere the save goes through.
  chmodSync(file, 0o444);
  const failed = await own.save({ id, name: 'A', use: 'a', body: 'ten' }).then(() => false, () => true);
  chmodSync(file, 0o666);
  if (failed) assert.deepEqual([readFileSync(file, 'utf8'), existsSync(join(base.root, 'own', id, oldest))], [kept, true]);
  else assert.ok(!existsSync(join(base.root, 'own', id, oldest)), 'written, so the eleventh is gone');
});
