// The file cards of a chat that moved to a project, and of a branch made there, still find their files.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { Conversation, Message } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { windowWorld } from './window-world.ts';

const root = temporaryFolder('moved-cards');
let worlds = 0;
const message = { id: 'm1', role: 'user', text: 'Make a report', at: 1 } as Message;

const moved = async (t: TestContext) => {
  const dir = join(root, `w${++worlds}`);
  const world = await windowWorld(dir);
  t.after(() => world.engine.stop());
  const { id } = world.s.conversations.create({ area: 'chat', title: 'Files', messages: [message] });
  const folder = await world.s.conversations.folder(id);
  writeFileSync(join(folder, 'report.txt'), 'report');
  writeFileSync(join(folder, 'picture.png'), 'picture');
  return { ...world, dir, id, folder };
};
const toProject = (c: Conversation): void => void Object.assign(c, { area: 'project', projectId: 'p' });

test('a chat moved to a project still saves its file cards and shows their pictures', async (t) => {
  const world = await moved(t);
  world.s.conversations.edit(world.id, 'conversations', toProject as never);
  const target = join(world.dir, 'saved.txt');
  world.answers.pickSave = () => ({ path: target });
  assert.equal(await world.ask('save_file', { id: world.id, path: 'report.txt' }), true);
  assert.equal(readFileSync(target, 'utf8'), 'report');
  assert.equal(await world.ask('read_image', { id: world.id, path: 'picture.png' }), `data:image/png;base64,${Buffer.from('picture').toString('base64')}`);
  assert.equal(await world.ask('read_image', { id: world.id, path: 'gone.png' }), null);
});

test('a conversation that began in a project gets no folder of its own and finds no card', async (t) => {
  const world = await moved(t);
  const { id } = world.s.conversations.create({ area: 'project', projectId: 'p', title: 'Work', messages: [message] });
  assert.equal(await world.ask('read_image', { id, path: 'picture.png' }), null);
  assert.equal(existsSync(join(world.s.chatDir, id)), false);
});
