// parts.rs: a returned picture is a file named by its content and never in the record, within the caps, and the commands that
// read a step's words, transcript and pictures, a damaged conversation and the readable record.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { CONVERSATION_PICTURES, RESULT_PICTURES, partsOf } from '../../../../src/engine/parts.ts';
import type { Part, ToolUse } from '../../../../src/shared/model.ts';
import { libraryWorld, type LibraryWorld } from './world.ts';

const image = (data: string): Part => ({ type: 'image', mime: 'image/png', data });
const seed = (w: LibraryWorld, id: string, tools: ToolUse[] = []): void => {
  w.services.conversations.create({ id, area: 'chat', messages: [{ id: 'r', role: 'assistant', text: '', at: 1, tools }] });
};
const stored = (part: Part | undefined) => {
  assert.ok(part?.type === 'image' && part.data === undefined);
  return part.stored;
};

test('a returned picture is a file named by its content, readable before it is written and copied with a branch', async () => {
  const w = await libraryWorld();
  seed(w, 'c');
  const parts = partsOf(w.services);
  const kept = parts.keep('c', 'call', [image('QUJD'), image('QUJD')]);
  const { hash, bytes, pages } = stored(kept[0])!;
  assert.equal(await w.run('tool_image', { id: 'c', call: 'call', n: 0, pages, bytes, hash }), 'QUJD', 'readable before the write ends');
  await parts.settled();
  const folder = join(w.dataDir, 'attachments', 'c', 'tool-pictures');
  assert.deepEqual(readdirSync(folder), [hash]);
  assert.equal(await w.run('tool_image', { id: 'c', call: 'call', n: 1, pages, bytes, hash }), 'QUJD');
  for (const name of ['../native.jsonl', '..', '']) assert.equal(await parts.image('c', 'call', 0, 0, 4, name), null);
  assert.equal(await parts.image('..', 'call', 0, 0, 4, hash), null);
  writeFileSync(join(folder, hash), 'QUJE');
  assert.equal(await parts.image('c', 'call', 0, 0, 4, hash), null, 'a file that is no longer what its name says');
  writeFileSync(join(folder, hash), 'QUJD');
  const tools: ToolUse[] = [{ id: 'call', name: 'Shot', input: null, parts: kept }];
  await parts.copy('c', 'branch', [{ id: 'r', role: 'assistant', text: '', at: 1, tools }]);
  assert.equal(readFileSync(join(w.dataDir, 'attachments', 'branch', 'tool-pictures', hash), 'utf8'), 'QUJD');
});

test('pictures past the cap of a result or a conversation keep their kind alone, and a temporary chat writes none', async () => {
  const w = await libraryWorld();
  seed(w, 'c');
  const parts = partsOf(w.services);
  const many = parts.keep('c', 'call', Array.from({ length: RESULT_PICTURES + 1 }, (_, n) => image(String(n).padStart(4, '0'))));
  assert.ok(stored(many[RESULT_PICTURES - 1]));
  assert.equal(stored(many[RESULT_PICTURES]), undefined);
  const full = Array.from({ length: CONVERSATION_PICTURES }, (_, n): Part => ({ type: 'image', mime: 'image/png', stored: { pages: 0, bytes: 4, hash: String(n).padStart(64, '0') } }));
  seed(w, 'full', [{ id: 'earlier', name: 'Shot', input: null, parts: full }]);
  assert.equal(stored(parts.keep('full', 'call', [image('QUJD')])[0]), undefined);
  w.services.conversations.create({ id: 't', area: 'chat', temporary: true });
  assert.equal(stored(parts.keep('t', 'call', [image('QUJD')])[0]), undefined);
  await parts.settled();
  assert.ok(!existsSync(join(w.dataDir, 'attachments', 't')));
});

test('a step tells its words, a damaged conversation can be removed, and the record reads in the person\'s words', async () => {
  const w = await libraryWorld();
  seed(w, 'c', [{ id: 'sub', name: 'Agent', input: null, words: [{ at: 0, text: 'Looking' }] }]);
  assert.deepEqual(await w.run('child_words', { id: 'c', callId: 'sub' }), [{ at: 0, text: 'Looking' }]);
  assert.deepEqual(await w.run('child_words', { id: 'c', callId: 'none' }), []);
  await assert.rejects(w.run('child_transcript', { id: 'c', callId: 'sub', page: 0 }), { key: 'error.messageGone' });
  await w.services.conversations.saved('c');
  const { markdown } = (await w.run('conversation_markdown', { id: 'c' })) as { markdown: string };
  assert.match(markdown, /^# /);
  await assert.rejects(w.run('conversation_markdown', { id: 'none' }), { key: 'error.export.read' });
  mkdirSync(join(w.dataDir, 'conversations'), { recursive: true });
  writeFileSync(join(w.dataDir, 'conversations', 'bad.json'), '{ cut');
  // Unreadable once may be a copy half done: the second look keeps a copy beside it.
  await w.store.refresh();
  await w.store.refresh();
  const copy = join(w.dataDir, 'conversations', 'bad.json.damaged');
  for (const command of ['show_damaged_conversation', 'remove_damaged_conversation'] as const)
    await assert.rejects(w.run(command, { id: '../x' }));
  assert.ok(existsSync(copy));
  await w.run('remove_damaged_conversation', { id: 'bad' });
  assert.ok(!existsSync(copy) && existsSync(join(w.dataDir, 'conversations', 'bad.json')), 'the original stays untouched');
});

test('a conversation is exported with its last words when its file cannot be written', async () => {
  const w = await libraryWorld();
  seed(w, 'c', [
    { id: 'view', name: 'ShowView', input: { id: 'plan', title: 'The plan' }, ok: true },
    { id: 'read', name: 'Read', input: { file_path: 'a.txt' } },
  ]);
  await w.services.conversations.saved('c');
  Object.assign(w.store.conversations, { write: async () => assert.fail('the disk is full') });
  w.services.conversations.message('c', 'r', (m) => void (m.text = 'Only in memory.'));
  await assert.rejects(w.services.conversations.saved('c'), { key: 'error.chat.saveFailed' });
  const { markdown } = (await w.run('conversation_markdown', { id: 'c' })) as { markdown: string };
  assert.match(markdown, /Only in memory\./);
  assert.match(markdown, /The plan/);
});
