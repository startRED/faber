// engine/tests/groups.rs: bounded copies, membership and instructions of a folder of chats, and nothing half stored.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { groupFiles } from '../../../../src/engine/groups.ts';
import { Fail } from '../../../../src/shared/failure.ts';
import { temporaryFolder } from '../../temp.ts';
import { libraryWorld } from './world.ts';

const file = (name: string, bytes: Uint8Array | string) => ({ name, base64: Buffer.from(bytes).toString('base64') });

test('chat groups keep bounded copies, membership and plain instructions', async () => {
  const w = await libraryWorld();
  const group = await w.run('create_chat_group', { name: 'Travel' });
  await assert.rejects(w.run('create_chat_group', { name: ' ' }), { key: 'error.groupName' });
  const instructions = 'é'.repeat(8000);
  await w.run('save_chat_group', { id: group.id, name: null, instructions });
  await assert.rejects(w.run('save_chat_group', { id: group.id, name: null, instructions: `${instructions}x` }), { key: 'error.groupInstructions' });
  const ten = Array.from({ length: 10 }, (_, n) => file(`${n}.txt`, 'a'.repeat(500_000)));
  const filled = await w.run('add_chat_group_files', { id: group.id, files: ten });
  assert.equal(filled.files.reduce((sum, f) => sum + f.size, 0), 5_000_000);
  for (const f of filled.files) assert.equal(statSync(join(w.dataDir, 'chat-groups', group.id, f.id)).size, 500_000);
  const chat = await w.run('new_group_chat', { groupId: group.id });
  const members = () => w.store.groups.now()[0]?.conversationIds;
  assert.deepEqual(members(), [chat.id]);
  await w.run('move_chat_to_group', { conversationId: chat.id, groupId: null });
  assert.deepEqual(members(), []);
  await w.run('move_chat_to_group', { conversationId: chat.id, groupId: group.id });
  assert.equal((await w.run('remove_chat_group_file', { id: group.id, fileId: filled.files[0]!.id })).files.length, 9);
  await w.run('remove_chat_group', { id: group.id });
  assert.ok(await w.services.conversations.open(chat.id), 'deleting a group keeps its chats');
  assert.ok(!existsSync(join(w.dataDir, 'chat-groups', group.id)));
  assert.deepEqual([...w.store.groups.now()], []);
});

test('invalid files leave nothing behind, and only shared picture types pass as pictures', async () => {
  const w = await libraryWorld();
  const { id } = await w.run('create_chat_group', { name: 'Work' });
  await assert.rejects(w.run('add_chat_group_files', { id, files: [file('a.txt', 'valid'), file('binary.bin', Uint8Array.of(0xff))] }), { key: 'error.groupFileType' });
  assert.ok(!existsSync(join(w.dataDir, 'chat-groups', id)));
  await assert.rejects(w.run('add_chat_group_files', { id, files: [file('big.txt', 'a'.repeat(5_000_001))] }), { key: 'error.groupFiles' });
  for (const extension of ['bmp', 'avif']) await assert.rejects(w.run('add_chat_group_files', { id, files: [file(`picture.${extension}`, 'x')] }), { key: 'error.groupFileType' });
  const added = await w.run('add_chat_group_files', { id, files: [file('vector.svg', '<svg/>'), file('picture.JPG', 'jpeg'), file('picture.png', 'png'), file('picture.gif', 'gif'), file('picture.webp', 'webp')] });
  assert.deepEqual(added.files.map((f) => f.mime), ['text/plain', 'image/jpeg', 'image/png', 'image/gif', 'image/webp']);
  const five = Array.from({ length: 6 }, (_, n) => file(`${n}.txt`, 'x'));
  await assert.rejects(w.run('add_chat_group_files', { id, files: five }), { key: 'error.groupFiles' });
});

test('group pictures use the final extension', async () => {
  const w = await libraryWorld();
  const { id } = await w.run('create_chat_group', { name: 'Work' });
  const added = await w.run('add_chat_group_files', { id, files: [file('photo..png', Uint8Array.of(0xff))] });
  assert.equal(added.files[0]?.mime, 'image/png');
});

test('a failed save keeps the files, the membership and the instructions', async () => {
  const w = await libraryWorld();
  const { id } = await w.run('create_chat_group', { name: 'Work' });
  const group = await w.run('add_chat_group_files', { id, files: [file('glossary.txt', 'Keep these exact words')] });
  const path = join(w.dataDir, 'chat-groups', id, group.files[0]!.id);
  const before = [...w.store.groups.now()];
  const groups = w.store.groups;
  const real = groups.change.bind(groups);
  groups.change = async () => {
    throw new Fail('error.store.write');
  };
  await assert.rejects(w.run('remove_chat_group_file', { id, fileId: group.files[0]!.id }), { key: 'error.store.write' });
  assert.equal(readFileSync(path, 'utf8'), 'Keep these exact words');
  await assert.rejects(w.run('remove_chat_group', { id }), { key: 'error.store.write' });
  assert.equal(readFileSync(path, 'utf8'), 'Keep these exact words');
  assert.deepEqual([...groups.now()], before);
  groups.change = real;
  // A deletion cut before the list was saved is taken back by the next read.
  renameSync(path, `${path}.removing`);
  await w.store.groups.checked();
  await w.run('remove_chat_group', { id });
  assert.ok(!existsSync(join(w.dataDir, 'chat-groups', id)));
});

test('what a grouped chat sends: text files copied once under its folder, pictures as pictures', async () => {
  const w = await libraryWorld();
  const { id } = await w.run('create_chat_group', { name: 'Work' });
  const group = await w.run('add_chat_group_files', { id, files: [file('glossary.txt', 'A widget is a small tool.'), file('diagram.png', 'image bytes')] });
  const cwd = temporaryFolder('grouped');
  const sent = await groupFiles(w.dataDir, group, cwd);
  const relative = `attachments/group-${id}/${group.files[0]!.id}.txt`;
  assert.deepEqual(sent.paths, [`${relative} (glossary.txt)`]);
  assert.equal(readFileSync(join(cwd, relative), 'utf8'), 'A widget is a small tool.');
  assert.deepEqual(sent.images, [{ mediaType: 'image/png', base64: Buffer.from('image bytes').toString('base64') }]);
});
