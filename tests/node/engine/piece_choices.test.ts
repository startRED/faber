// The choices a person made on the pieces of an answer, through branches and a move to a project. Ported from
// `engine/tests/visual_pieces.rs`.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Services } from '../../../src/contract/ports.ts';
import { branch, branchHere } from '../../../src/engine/branch.ts';
import { moveToProject } from '../../../src/engine/move_chat.ts';
import { saveValue } from '../../../src/core/pieces.ts';
import type { TestClock } from '../../../src/lib/clock.ts';
import { Fail } from '../../../src/shared/failure.ts';
import type { Conversation, Message, Vendor } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { libraryWorld } from './library/world.ts';
import { quietSessions } from './support/quiet.ts';

const list = '```faber-piece\n{"type":"checklist","title":"T","items":["a","b"]}\n```';
const answer = (id: string, vendor: Vendor = 'claude'): Message => ({ id, role: 'assistant', text: list, at: 2, vendor, status: 'done' });
const asked = (id: string): Message => ({ id, role: 'user', text: id, at: 1 });

const world = async (project?: string, vendor: Vendor = 'claude') => {
  const w = await libraryWorld(project ? [{ id: 'site', name: 'Site', path: project }] : []);
  const s = Object.assign(Object.create(w.services) as Services, {
    turns: { send: async (req: { conversationId?: string }) => req.conversationId!, busy: () => false, current: () => undefined, running: () => ({ revision: 0, items: [] }), showQueue: () => {}, moving: () => () => {} },
    changes: { blocked: () => false, writing: () => false },
    sessions: { ...quietSessions, retire: () => {} },
    routing: { redone: () => {} },
  });
  const source = { messages: [asked('first'), answer('answer', vendor), asked('later'), answer('later-answer', vendor)] } as unknown as Conversation;
  assert.equal(saveValue(source, 'answer', 0, [true, false]), null);
  assert.equal(saveValue(source, 'later-answer', 0, [false, true]), null);
  s.conversations.create({ id: 'c', area: 'chat', title: 'Trip', ...(source as object) });
  await s.conversations.saved('c');
  return { w, s, values: source.pieceValues! };
};
const ids = (c: { pieceValues?: readonly { messageId: string }[] } | undefined): string[] => (c?.pieceValues ?? []).map((v) => v.messageId);

test('a branch, an edit and a retry keep only the choices of the messages they keep, and the original keeps all of them', async () => {
  for (const vendor of ['claude', 'codex'] as const) {
    const { w, s, values } = await world(undefined, vendor);
    mkdirSync(join(w.dataDir, 'chats', 'c'), { recursive: true });
    const made = [await branchHere(s, 'c', 'answer')];
    for (const text of ['later', 'Edited later question']) made.push(await branch(s, { conversationId: 'c', messageId: 'later', text, choice: { vendor } }, false));
    for (const id of made) {
      await s.conversations.saved(id);
      assert.deepEqual(ids((await w.store.conversations.read(id))?.conversation), ['answer'], `${vendor} ${id}`);
    }
    assert.deepEqual(ids(s.conversations.get(await branchHere(s, 'c', 'later-answer'))), ['answer', 'later-answer']);
    assert.deepEqual(s.conversations.get('c')?.pieceValues, values);
  }
});

test('a chat moved into a project keeps every choice and can still change it', async () => {
  const { w, s, values } = await world(temporaryFolder('pieces-moved'));
  mkdirSync(join(w.dataDir, 'chats', 'c'), { recursive: true });
  await moveToProject(s, 'c', 'site');
  assert.deepEqual((await w.store.conversations.read('c'))?.conversation.pieceValues, values);
  await w.run('save_piece_value', { id: 'c', messageId: 'answer', block: 0, value: [false, false] });
  const saved = (await w.store.conversations.read('c'))?.conversation;
  assert.equal(saved?.area, 'project');
  assert.deepEqual(saved?.pieceValues?.find((v) => v.messageId === 'answer')?.value, [false, false]);
});

test('a stalled choice stays private and releases the chat for retry', async () => {
  const { w, s, values } = await world();
  const held = Promise.withResolvers<void>();
  const { write } = w.store.conversations;
  Object.assign(w.store.conversations, { write: () => held.promise });
  const save = (value: boolean[]) => w.run('save_piece_value', { id: 'c', messageId: 'answer', block: 0, value });
  const first = assert.rejects(save([true, true]), { key: 'error.store.write' });
  await new Promise(setImmediate);
  assert.deepEqual(s.conversations.get('c')?.pieceValues, values);
  (s.clock as TestClock).tick(20_000);
  await first;
  Object.assign(w.store.conversations, { write });
  await save([false, false]);
  held.resolve();
  assert.deepEqual(s.conversations.get('c')?.pieceValues?.find((v) => v.messageId === 'answer')?.value, [false, false]);
});

test('a background save waits for a choice before taking its snapshot', async () => {
  const { w, s } = await world();
  const held = Promise.withResolvers<void>();
  const snapshots: Conversation['pieceValues'][] = [];
  Object.assign(w.store.conversations, { write: (record: Conversation) => {
    snapshots.push(record.pieceValues);
    return held.promise;
  } });
  const saving = w.run('save_piece_value', { id: 'c', messageId: 'answer', block: 0, value: [true, true] });
  await new Promise(setImmediate);
  s.conversations.edit('c', 'sessions', (c) => void (c.sessions = { claude: 'new' }));
  (s.clock as TestClock).tick(100);
  await new Promise(setImmediate);
  assert.equal(snapshots.length, 1);
  held.resolve();
  await saving;
  await s.conversations.saved('c');
  assert.deepEqual(snapshots, [snapshots[0], snapshots[0]]);
});

test('a move respects the folder worker refusal', async () => {
  const { s } = await world(temporaryFolder('refused-move'));
  Object.assign(s, { folderWorker: { run: async () => null } });
  await assert.rejects(moveToProject(s, 'c', 'site'), { key: 'error.workingFolder' });
  assert.equal(s.conversations.get('c')?.area, 'chat');
});

test('two refused choices leave only the saved values', async () => {
  const { w, s, values } = await world();
  Object.assign(w.store.conversations, { write: async () => { throw new Fail('error.store.full'); } });
  await Promise.all(['answer', 'later-answer'].map((messageId) =>
    assert.rejects(w.run('save_piece_value', { id: 'c', messageId, block: 0, value: [true, true] }), { key: 'error.store.full' }),
  ));
  assert.deepEqual(s.conversations.get('c')?.pieceValues, values);
});

test('a choice that timed out in the queue is never written', async () => {
  const { w, s } = await world();
  const held = Promise.withResolvers<void>();
  let writes = 0;
  Object.assign(w.store.conversations, { write: () => (++writes, held.promise) });
  const save = () => w.run('save_piece_value', { id: 'c', messageId: 'answer', block: 0, value: [true, true] });
  const first = save();
  await new Promise((done) => setImmediate(done));
  const second = save();
  (s.clock as TestClock).tick(10_000);
  held.resolve();
  await Promise.all([first, assert.rejects(second, { key: 'error.store.write' })]);
  assert.equal(writes, 1);
});

test('a full disk refuses a choice without a conversation warning or retry', async () => {
  const { w, s, values } = await world();
  let writes = 0;
  const warnings: string[] = [];
  Object.assign(w.services, { tell: ({ type }: { type: string }) => warnings.push(type) });
  Object.assign(w.store.conversations, { write: async () => {
    writes++;
    throw new Fail('error.store.full');
  } });
  await assert.rejects(w.run('save_piece_value', { id: 'c', messageId: 'answer', block: 0, value: [true, true] }), { key: 'error.store.full' });
  assert.deepEqual(s.conversations.get('c')?.pieceValues, values);
  (s.clock as TestClock).tick(10_000);
  await new Promise((done) => setImmediate(done));
  assert.deepEqual([warnings, writes], [[], 1]);
});

test('a choice that cannot be written is refused with the reason, and what was saved before stays in memory', async () => {
  const { w, s, values } = await world();
  const { saved } = w.services.conversations;
  Object.assign(w.services.conversations, { saved: async () => { throw new Fail('error.store.write'); } });
  await assert.rejects(w.run('save_piece_value', { id: 'c', messageId: 'answer', block: 0, value: [true, true] }), { key: 'error.store.write' });
  Object.assign(w.services.conversations, { saved });
  assert.deepEqual(s.conversations.get('c')?.pieceValues, values);
});
