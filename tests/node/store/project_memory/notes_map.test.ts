// How the notes of a project connect, read from real folders.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { list, listFaber, mapOf, notesAbout, notesState } from '../../../../src/store/project_memory.ts';
import { project } from './support.ts';

const windows = { skip: process.platform !== 'win32' };
const note = (name: string): string => `.faber/notes/${name}.md`;

test('a note knows the notes it links to, in both ways of writing, and the files it names', windows, async () => {
  const root = project({
    [note('index')]: '# Notes\n\n| Note | Read it when |\n| :-- | :-- |\n| [Guardian](bosses/guardian.md) | The boss |\n',
    [note('bosses/guardian')]: '# Fog Guardian\n\n- Lives in the [[swamp]] and drops the [[Items/Fog-Blade|blade]].\n- Code: `Content/NPCs/Guardian.cs`, see [drops](../items/fog-blade.md#drops).\n- Not written yet: [[reputation]]. An example: `[[nothing]]`.\n',
    [note('biomes/swamp')]: '- Fog all day. Back to [the boss](../bosses/guardian.md), [docs](../../../docs/a.md) and [a plan](plan.md).\n',
    [note('items/fog-blade')]: '- Damage 42.\n',
  });
  const map = mapOf((await listFaber(root)).files);
  const of = (name: string) => map.find(({ path }) => path === note(name));
  assert.deepEqual(of('bosses/guardian'), {
    path: note('bosses/guardian'), links: [note('biomes/swamp'), note('items/fog-blade')],
    missing: ['reputation'], files: ['Content/NPCs/Guardian.cs'], stale: false,
  });
  assert.deepEqual([of('biomes/swamp')?.links, of('biomes/swamp')?.missing], [[note('bosses/guardian')], ['plan.md']], 'a page outside the notes is no gap');
  assert.deepEqual(of('items/fog-blade')?.links, []);
  assert.deepEqual(of('index')?.links, [note('bosses/guardian')]);
  assert.equal((await list(root)).files.length, 4, 'the map adds no file');
});

test('a note is behind when a file it names changed and the note did not', windows, async () => {
  const root = project({ [note('a')]: '- `src/a.ts`\n', [note('b')]: '- `src/a.ts` and `src/b.ts`\n', [note('c')]: '- `src/c.ts`\n' });
  const map = mapOf((await listFaber(root)).files);
  assert.deepEqual(notesAbout(map, ['SRC/A.ts', note('a')]), [{ path: note('b'), files: ['src/a.ts'] }]);
  assert.deepEqual(notesAbout(map, ['src/d.ts']), []);
});

test('documentation the project keeps in its own way is found, and a plain folder has none', windows, async () => {
  const own = async (files: Record<string, string>) => (await notesState(project(files))).own;
  assert.equal(await own({ 'src/a.ts': 'x' }), undefined);
  assert.equal(await own({ 'docs/README.md': '# Docs\n' }), 'docs/README.md');
  assert.equal(await own({ 'index.md': '# A page\n' }), undefined);
  assert.equal(await own({ '.obsidian/app.json': '{}', 'index.md': '# Vault\n' }), 'index.md');
  assert.equal(await own({ '.obsidian/app.json': '{}' }), '.');
});
