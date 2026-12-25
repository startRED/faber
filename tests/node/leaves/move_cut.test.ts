import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { recover } from '../../../src/projects/tools/moving.ts';
import { temporaryFolder } from '../temp.ts';

const put = (path: string, text: string): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};
const NOTES = 'plugin/skills/notes';
/** A journal left by a cut at the rename into place: the mark is there, `published` is not yet. */
const cut = (staged: boolean) => {
  const base = temporaryFolder('cut');
  const [data, target] = [join(base, 'Faber'), join(base, 'Chosen', 'Faber-storage')];
  put(join(data, 'tools', NOTES, 'SKILL.md'), 'notes');
  put(join(data, 'tools', 'installed.json'), '{"notes":"c1"}');
  put(join(target, '.faber-owner'), data);
  put(join(target, 'tools', NOTES, 'SKILL.md'), 'at the destination');
  if (staged) put(join(target, 'move-staging', 'notes', 'SKILL.md'), 'notes');
  put(join(data, 'storage-move', 'journal.json'), JSON.stringify({ attempt: 'a'.repeat(32), target: join(target, 'tools'), items: [{ id: 'notes', folder: NOTES, published: false, publishing: true }] }));
  return { data, copy: join(target, 'tools', NOTES), original: join(data, 'tools', NOTES) };
};
const disk = { free: async () => Infinity, flush: async () => {} };

test('a cut between the rename and its note leaves no copy without an owner', async () => {
  const { data, copy, original } = cut(false);
  await recover(data, disk);
  assert.deepEqual([existsSync(copy), existsSync(original)], [false, true]);
});

test('a folder that was in the way of the rename is never deleted, also after a second cut', async () => {
  const { data, copy, original } = cut(true);
  const journal = join(data, 'storage-move', 'journal.json');
  // What a second cut would find: the journal as the first recovery last wrote it, the staging copy already gone.
  let last = '';
  await recover(data, { ...disk, flush: async () => void (existsSync(journal) && (last = readFileSync(journal, 'utf8'))) });
  writeFileSync(journal, last);
  await recover(data, disk);
  assert.deepEqual([existsSync(copy), existsSync(original), existsSync(journal)], [true, true, false]);
});
