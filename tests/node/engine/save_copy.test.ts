import assert from 'node:assert/strict';
import { linkSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Message } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { windowWorld } from './window-world.ts';

const root = temporaryFolder('save-copy');

test('saving a file replaces the destination whole: another hard link to it keeps its bytes, and a failure leaves no half file', async (t) => {
  const world = await windowWorld(join(root, 'w'), {});
  t.after(() => world.engine.stop());
  const { id } = world.s.conversations.create({ area: 'chat', title: 'Files', messages: [{ id: 'm1', role: 'user', text: 'Hi', at: 1 } as Message] });
  const folder = await world.s.conversations.folder(id);
  writeFileSync(join(folder, 'saved.txt'), 'complete workspace contents');
  const out = join(root, 'out');
  mkdirSync(out);
  const [other, target] = [join(out, 'other.txt'), join(out, 'saved.txt')];
  writeFileSync(other, 'unrelated contents');
  linkSync(other, target);
  world.answers.pickSave = () => ({ path: target });
  assert.equal(await world.ask('save_file', { id, path: 'saved.txt' }), true);
  assert.equal(readFileSync(target, 'utf8'), 'complete workspace contents');
  assert.equal(readFileSync(other, 'utf8'), 'unrelated contents');
  assert.deepEqual(readdirSync(out).sort(), ['other.txt', 'saved.txt']);
  // A destination that cannot be replaced.
  mkdirSync(join(out, 'taken'));
  writeFileSync(join(out, 'taken', 'keep'), 'x');
  world.answers.pickSave = () => ({ path: join(out, 'taken') });
  await assert.rejects(world.ask('save_file', { id, path: 'saved.txt' }), { key: 'error.file.save' });
  assert.deepEqual(readdirSync(out).sort(), ['other.txt', 'saved.txt', 'taken']);
});
