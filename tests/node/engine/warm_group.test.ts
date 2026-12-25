// A chat of a group keeps its warm process only while what the group hands the model stays the same.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { settled } from './support/desk.ts';
import { both, type World } from './support/start_world.ts';

const warm = async (w: World): Promise<void> => {
  await w.d.call('warm', { req: { area: 'chat', choice: { vendor: 'claude' }, conversationId: w.id } } as never);
  await settled();
};

test('editing the words, the files or the membership of a group replaces the warm process, and renaming it does not', both(async (w) => {
  const folder = join(w.d.dataDir, 'chat-groups', 'g');
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, 'id-glossary.txt'), 'A widget is a tool');
  const group = { id: 'g', name: 'Work', instructions: 'First group words', conversationIds: [w.id], files: [] as object[] };
  const edit = (more: object) => w.d.s.store.groups.change(() => [Object.assign(group, more) as never]);
  await edit({});
  await warm(w);
  const after = async (more: object): Promise<number> => {
    await edit(more);
    await warm(w);
    return w.agents.length;
  };
  assert.equal(await after({ instructions: 'New group words' }), 2);
  assert.equal(await after({ name: 'Renamed' }), 2, 'a name changes no model context');
  assert.equal(await after({ files: [{ id: 'id-glossary.txt', name: 'glossary.txt', mediaType: 'text/plain', size: 18 }] }), 3);
  assert.equal(await after({ conversationIds: [] }), 4);
  const words = w.launcher.starts.map((start) => start.args.join(' '));
  assert.deepEqual([words[0]!.includes('First group words'), words[1]!.includes('New group words'), words[3]!.includes('group words')], [true, true, false]);
}, ['claude']));
