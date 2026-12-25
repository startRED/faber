// What the person queues or sends while the disk refuses the write: nothing reaches a CLI before the words are kept.
import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import type { ModuleFactory } from '../../../src/contract/ports.ts';
import { savedFirst } from '../../../src/host/access.ts';
import type { SendRequest } from '../../../src/shared/engine.ts';
import { temporaryFolder } from '../temp.ts';
import { type DeskOptions, keyOf, openDesk, settled, until } from './support/desk.ts';
import { standIns } from './support/modules.ts';

const folder = temporaryFolder('queue-unsaved');
let desks = 0;
const deskOf = (options: Partial<DeskOptions> = {}) => openDesk({ folder: `${folder}/${(desks += 1)}`, ...options });
const asks = (text: string, conversationId?: string): SendRequest => ({ area: 'chat', text, images: [], files: [], choice: { vendor: 'claude' }, ...(conversationId ? { conversationId } : {}) }) as SendRequest;
type Desk = Awaited<ReturnType<typeof deskOf>>;
const given = (d: Desk) => d.commands.flatMap(({ command }) => (command.kind === 'send' || command.kind === 'steer' ? [command.turn.text] : []));
const queue = (d: Desk, id: string) => d.s.conversations.get(id)?.queued ?? [];
/** A conversation at work with one message waiting behind the turn, both on the disk. */
const waiting = async (d: Desk, text = 'saved words') => {
  const { id } = await d.working('chat');
  await d.s.turns.send(asks(text, id));
  await settled();
  return { id, turnId: queue(d, id)[0]?.id ?? '' };
};

test('a refused editor draft stays out of memory, the screen and the next save', async () => {
  const d = await deskOf();
  const { id, turnId } = await waiting(d);
  const before = structuredClone(queue(d, id));
  const told = d.told.length;
  const args = { id, turnId, text: 'rejected draft' };
  const run = savedFirst(d.s, () => d.call('edit_queued', args));
  const { write } = d.s.store.conversations;
  let during: typeof before | undefined;
  d.s.store.conversations.write = async () => {
    during = structuredClone(queue(d, id));
    throw new Error('disk full');
  };
  await assert.rejects(run({ kind: 'screen' }, 'edit_queued', args), { key: 'error.chat.saveFailed' });
  assert.deepEqual(during, before);
  assert.deepEqual(queue(d, id), before);
  assert.ok(!d.told.slice(told).some((e) => e.type === 'queue'));
  d.s.store.conversations.write = write;
  d.s.conversations.edit(id, 'conversations', (c) => void (c.pinnedAt = 1));
  await d.s.conversations.saved(id);
  assert.deepEqual(d.disk.get(id)?.queued, before);
});

test('a queued message edited while the disk refuses is not sent at the end of the turn, and goes out once when the disk is back', async (t: TestContext) => {
  const d = await deskOf();
  const { id, turnId } = await waiting(d);
  d.failing.saves = true;
  await d.call('edit_queued', { id, turnId, text: 'edited words' });
  d.done(id);
  await settled();
  assert.deepEqual([given(d).length, queue(d, id).map((q) => [q.text, q.sending ?? false]), d.disk.get(id)?.queued?.map((q) => q.text)], [1, [['edited words', false]], ['saved words']]);
  d.failing.saves = false;
  d.s.turns.drain(id);
  await until(() => given(d).length === 2);
  assert.match(given(d)[1] ?? '', /edited words/);
  assert.deepEqual([queue(d, id), d.disk.get(id)?.messages.filter((m) => m.text === 'edited words').length], [[], 1]);
});

test('Send now of an edited message that cannot be saved neither starts a turn nor steers the running one', async () => {
  for (const running of [true, false]) {
    const d = await deskOf();
    const { id, turnId } = await waiting(d);
    if (!running) {
      await d.call('time_queued', { id, turnId, after: true });
      await d.call('interrupt', { id });
      d.done(id, false);
      await settled();
    }
    const before = d.s.conversations.get(id)?.messages.length;
    const sent = given(d).length;
    d.failing.saves = true;
    await d.call('edit_queued', { id, turnId, text: 'edited words' });
    assert.equal(await keyOf(d.call('send_queued', { id, turnId, cut: false })), 'error.chat.saveFailed', `running ${running}`);
    await settled();
    assert.deepEqual([given(d).length, d.s.conversations.get(id)?.messages.length, queue(d, id).map((q) => [q.text, q.sending ?? false])], [sent, before, [['edited words', false]]], `running ${running}`);
    d.failing.saves = false;
    await d.call('send_queued', { id, turnId, cut: false });
    await until(() => given(d).length === sent + 1);
    assert.match(given(d).at(-1) ?? '', /edited words/);
  }
});

test('Send now that cannot be saved keeps the message told to wait for the end', async () => {
  const d = await deskOf();
  const { id, turnId } = await waiting(d, 'later');
  await d.call('time_queued', { id, turnId, after: true });
  await d.s.conversations.saved(id);
  d.failing.saves = true;
  assert.equal(await keyOf(d.call('send_queued', { id, turnId, cut: false })), 'error.chat.saveFailed');
  assert.equal(queue(d, id)[0]?.after, true);
  d.failing.saves = false;
  await d.call('send_queued', { id, turnId, cut: false });
  assert.equal(queue(d, id)[0]?.after ?? false, false, 'sent now, it no longer waits');
});

test('queued messages can trade places, one told to wait stays out of the reply, and one on its way can be neither moved nor retimed', async () => {
  const d = await deskOf();
  const { id } = await d.working('chat');
  d.says(id, { type: 'tool', id: 'step', name: 'Read', input: {} } as never);
  await d.s.turns.send(asks('first', id));
  await d.s.turns.send(asks('second', id));
  const order = () => queue(d, id).map((q) => [q.text, q.sending ?? false]);
  const idOf = (text: string) => queue(d, id).find((q) => q.text === text)?.id ?? '';
  await d.call('move_queued', { id, turnId: idOf('second'), up: true });
  assert.deepEqual(order(), [['second', false], ['first', false]]);
  await d.call('time_queued', { id, turnId: idOf('second'), after: true });
  d.says(id, { type: 'toolResult', id: 'step', ok: true, text: '', parts: [] } as never);
  await settled();
  assert.deepEqual(order(), [['second', false], ['first', true]], 'only the one not told to wait went in');
  assert.equal(await keyOf(d.call('time_queued', { id, turnId: idOf('first'), after: true })), 'error.queueChanged');
  assert.equal(await keyOf(d.call('move_queued', { id, turnId: idOf('first'), up: true })), 'error.queueChanged');
});

test('a queued send refused by the disk leaves an archived conversation as it was, its followed card included', async () => {
  const d = await deskOf();
  const { id } = await d.working('chat');
  const card = { repo: 'example/project', number: 1, url: 'https://example.invalid/work/1', state: 'merged', since: 1 };
  d.s.conversations.edit(id, 'conversations', (c) => void (c.archivedAt = 10));
  d.s.conversations.edit(id, 'turns', (c) => {
    c.updatedAt = 20;
    (c.messages.at(-1) as { follow?: unknown }).follow = card;
  });
  await d.s.conversations.saved(id);
  const before = structuredClone(d.s.conversations.get(id));
  d.failing.saves = true;
  assert.equal(await keyOf(d.s.turns.send(asks('keep archived on refusal', id))), 'error.chat.saveFailed');
  const now = d.s.conversations.get(id);
  assert.deepEqual([now?.archivedAt, now?.updatedAt, now?.messages, queue(d, id)], [before?.archivedAt, before?.updatedAt, before?.messages, []]);
});

test('a refused send in an idle conversation keeps its choice, date and messages, says the save failed, and a retry adds the turn once', async () => {
  const d = await deskOf();
  const { id } = await d.working('chat');
  d.done(id);
  await settled();
  await d.s.conversations.saved(id);
  const before = structuredClone(d.s.conversations.get(id));
  const onDisk = structuredClone(d.disk.get(id)?.messages);
  const told = d.told.length;
  await d.clock.tick(1000);
  d.failing.saves = true;
  assert.equal(await keyOf(d.s.turns.send(asks('try again', id))), 'error.chat.saveFailed');
  const rejected = d.s.conversations.get(id);
  assert.deepEqual([rejected?.messages, rejected?.choice, rejected?.updatedAt, d.disk.get(id)?.messages], [before?.messages, before?.choice, before?.updatedAt, onDisk]);
  assert.ok(d.told.slice(told).some((e) => e.type === 'saveFailed'));
  assert.equal(d.s.turns.busy(id), false);
  d.failing.saves = false;
  await d.s.turns.send(asks('try again', id));
  await settled();
  assert.equal(d.disk.get(id)?.messages.filter((m) => m.text === 'try again').length, 1);
  assert.equal(given(d).filter((text) => text.includes('try again')).length, 1);
});

test('a queued send that the disk refuses keeps the count of routers read for its draft until one is accepted', async () => {
  const counted: string[] = [];
  const routing: ModuleFactory<'routing'> = (s) => {
    const { port } = (standIns.routing as ModuleFactory<'routing'>)(s);
    const queued = { sent: (id: string) => void counted.push(id), tidy: () => {}, apart: () => [], newSubject: () => false };
    return { port: Object.assign(port, { queued }) };
  };
  const d = await deskOf({ replaced: { routing } });
  const { id } = await d.working('chat');
  const before = counted.length;
  d.failing.saves = true;
  assert.equal(await keyOf(d.s.turns.send(asks('refused', id))), 'error.chat.saveFailed');
  assert.equal(counted.length, before);
  d.failing.saves = false;
  await d.s.turns.send(asks('accepted', id));
  assert.equal(counted.length, before + 1);
});

test('an edit reserves its message until the draft is saved', async () => {
  const d = await deskOf();
  const { id, turnId } = await waiting(d);
  const args = { id, turnId, text: 'edited' };
  const save = Promise.withResolvers<void>();
  const { write } = d.s.store.conversations;
  d.s.store.conversations.write = async (c) => {
    await save.promise;
    await write(c);
  };
  const edit = savedFirst(d.s, () => d.call('edit_queued', args))({ kind: 'screen' }, 'edit_queued', args);
  await settled();
  const removed = await keyOf(d.call('remove_queued', { id, turnId }));
  save.resolve();
  await edit;
  assert.equal(removed, 'error.queueChanged');
  assert.equal(d.disk.get(id)?.queued?.[0]?.text, 'edited');
});

test('Stop removes an approved plan from disk before its stale edit answers', async () => {
  const d = await deskOf();
  const { id } = await d.working('project');
  const args = { id, turnId: 'plan', text: 'edited' };
  await d.s.turns.sendByItself(id, 'approved', { why: 'wake.approvedPlan' }, args.turnId);
  const held = Promise.withResolvers<void>();
  const { write } = d.s.store.conversations;
  d.s.store.conversations.write = async (c) => {
    await held.promise;
    await write(c);
  };
  const edit = savedFirst(d.s, () => d.call('edit_queued', args))({ kind: 'screen' }, 'edit_queued', args);
  await settled();
  d.s.turns.interrupt(id, true);
  held.resolve();
  await assert.rejects(edit, { key: 'error.queueChanged' });
  assert.deepEqual(d.disk.get(id)?.queued, []);
});

test('an edit releases an explicit send after Stop with no turn open', async () => {
  const d = await deskOf();
  const { id, turnId } = await waiting(d);
  await d.call('interrupt', { id });
  d.done(id, false);
  await settled();
  d.s.conversations.edit(id, 'sessions', (c) => void (c.compacting = true));
  await d.call('send_queued', { id, turnId, cut: false });
  const held = Promise.withResolvers<void>();
  const { saveDraft } = d.s.conversations;
  d.s.conversations.saveDraft = async (...args) => {
    await held.promise;
    await saveDraft(...args);
  };
  const edit = d.call('edit_queued', { id, turnId, text: 'edited' });
  await settled();
  d.s.conversations.edit(id, 'sessions', (c) => delete c.compacting);
  d.s.turns.compacting.sendAsked(id);
  assert.equal(d.s.conversations.get(id)?.sendAfterStop, turnId);
  assert.equal(given(d).length, 1);
  held.resolve();
  await edit;
  assert.equal(d.s.conversations.get(id)?.sendAfterStop, undefined);
  await settled();
  assert.equal(d.disk.get(id)?.messages.find((m) => m.id === turnId)?.text, 'edited');
  // Dispatch waits for the previous reply's chat folder cleanup on the real disk.
  await until(() => given(d).length >= 2);
  assert.equal(given(d).length, 2);
  assert.match(given(d)[1] ?? '', /edited/);
});

test('Send now reserves the words during the save', async () => {
  const d = await deskOf();
  const { id, turnId } = await waiting(d);
  const save = Promise.withResolvers<void>();
  d.s.conversations.saved = () => save.promise;
  const sending = d.call('send_queued', { id, turnId, cut: false });
  await settled();
  try {
    assert.equal(await keyOf(d.call('edit_queued', { id, turnId, text: 'changed' })), 'error.queueChanged');
  } finally {
    save.resolve();
    await sending;
  }
  assert.match(given(d).at(-1) ?? '', /saved words/);
});
