// What a restore of the messages alone, and its undo, keep. Ported from `engine/tests/rewind.rs` and `visual_pieces.rs`.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import type { ModuleFactory } from '../../../src/contract/ports.ts';
import { changesWith } from '../../../src/engine/changes.ts';
import { newId } from '../../../src/lib/ids.ts';
import type { Conversation } from '../../../src/shared/model.ts';
import type { RewindRedoInfo, RewindResult } from '../../../src/shared/projects.ts';
import { Listing, newFolder } from '../projects/rewind/support.ts';
import { type Desk, openDesk, until } from './support/desk.ts';

const desks = new Set<Desk>();
// Its history keeps the folder open.
afterEach(async () => {
  await Promise.all([...desks].map((desk) => desk.engine.stop()));
  desks.clear();
});

/** A project's conversation after two turns that changed no file. */
const worked = async () => {
  const git = new Listing();
  const changes: ModuleFactory<'changes'> = (s) => changesWith()(Object.create(s, { git: { value: { ...git.executor, missing: () => false } } }));
  const desk = await openDesk({ folder: newFolder('keeps'), replaced: { changes } });
  desks.add(desk);
  const { id } = desk.s.conversations.create({ id: newId(), area: 'project', projectId: 'p', choice: { vendor: 'claude' } });
  const asked: string[] = [];
  for (let turn = 0; turn < 2; turn += 1) {
    await desk.s.turns.sendByItself(id, `Work ${turn}.`, { why: 'wake.asked' });
    await until(() => desk.live.has(id) && desk.s.turns.current(id)?.sid);
    desk.done(id);
    await until(() => desk.s.conversations.get(id)?.messages.findLast((m) => m.role === 'user')?.rewind?.sealed);
    asked.push(desk.s.conversations.get(id)?.messages.findLast((m) => m.role === 'user')?.id ?? '');
  }
  const record = () => desk.s.conversations.get(id) as Conversation;
  const restore = () => desk.call('rewind_restore', { request: { conversationId: id, messageId: asked[1] as string, mode: 'conversation', savedVersions: [] } }) as Promise<RewindResult>;
  const redo = async (): Promise<RewindResult> => {
    const [row] = (await desk.call('rewind_redos', { id })) as RewindRedoInfo[];
    return desk.call('rewind_redo', { request: { conversationId: id, id: row?.id ?? '', savedVersions: [] } }) as Promise<RewindResult>;
  };
  return { desk, id, record, restore, redo };
};

test('restoring the messages alone and undoing it keep the allow-always grants and the cost already counted, and drop Keep going', async () => {
  const { desk, id, record, restore, redo } = await worked();
  const costBase = { claude: { session: 'charged-session', total: 4.25 } };
  desk.s.conversations.edit(id, 'sessions', (c) => void Object.assign(c, { sessions: { claude: 'old-native-session' }, allowAlways: ['Read'], costBase, keepGoing: { work: 0, turns: 0, failed: 0 } }));
  await restore();
  assert.deepEqual([record().messages.length, record().sessions, record().rewindNotice], [2, {}, 'note.rewind.savedMessages']);
  assert.deepEqual([record().allowAlways, record().costBase, record().keepGoing], [['Read'], costBase, undefined]);
  assert.equal((await redo()).partial, false);
  assert.equal(record().messages.length, 4);
  assert.deepEqual([record().allowAlways, record().costBase, record().keepGoing], [['Read'], costBase, undefined]);
});

test('undoing a restore brings back every piece choice as it was, whatever was chosen on the shorter conversation', async () => {
  const { desk, id, record, restore, redo } = await worked();
  const [first, second] = record().messages.filter((m) => m.role === 'assistant').map((m) => m.id) as [string, string];
  const before = [first, second].map((messageId) => ({ messageId, block: 0, source: 's', value: [true, false] }));
  desk.s.conversations.edit(id, 'library', (c) => void (c.pieceValues = before));
  await restore();
  assert.deepEqual(record().pieceValues?.map((v) => v.messageId), [first], 'only what is still shown');
  desk.s.conversations.edit(id, 'library', (c) => void (c.pieceValues = [{ ...before[0]!, value: [false, true] }]));
  await redo();
  assert.deepEqual(record().pieceValues, before);
  await desk.s.conversations.saved(id);
  assert.deepEqual(desk.disk.get(id)?.pieceValues, before);
});
