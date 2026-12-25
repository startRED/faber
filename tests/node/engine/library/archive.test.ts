// auto_archive.rs and the archive command's effects: what is finished is put away, and nothing at work, owed to the person or
// kept by a pin.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Fail } from '../../../../src/shared/failure.ts';
import { setArchived } from '../../../../src/engine/archive.ts';
import { autoArchive } from '../../../../src/engine/auto_archive.ts';
import type { Services } from '../../../../src/contract/ports.ts';
import type { Conversation, Message } from '../../../../src/shared/model.ts';
import { libraryWorld, type LibraryWorld } from './world.ts';
import { quietWaits } from '../support/quiet.ts';

const WEEK = 7 * 24 * 3600 * 1000;

const busy = new Set<string>();
const followed = new Map<string, { over: boolean }>();
const world = async (): Promise<{ w: LibraryWorld; s: Services; merged: string }> => {
  const w = await libraryWorld([{ id: 'site', name: 'Site', path: 'x' }]);
  const s = Object.assign(Object.create(w.services) as Services, {
    switches: { automatic: () => true, off: () => false },
    checks: { stop: () => {} },
    waits: { ...quietWaits, off: () => {} },
    turns: { busy: (id: string) => busy.has(id), current: () => undefined, showQueue: () => {} },
    pulls: { followed: (id: string) => followed.get(id) ?? null },
  });
  return { w, s, merged: 'merged' };
};
const follow = (state: string): Message['follow'] => ({ repo: 'o/r', number: 1, url: 'u', since: 0, state }) as never;
const done = (s: Services, id: string, more: Partial<Conversation> = {}, reply: Partial<Message> = {}): void => {
  const at = s.clock.now();
  s.conversations.create({
    id, area: 'project', projectId: 'site', title: id,
    messages: [{ id: 'q', role: 'user', text: 'go', at }, { id: 'a', role: 'assistant', text: 'done', at, status: 'done', wrapUp: { recap: 'done', done: true, outcome: 'done' }, ...reply }],
    ...more,
  });
};
const archived = (s: Services, id: string): boolean => s.conversations.get(id)?.archivedAt !== undefined;

test('a week of quiet or an ended pull request puts a project conversation away, never a chat, a pin or work owed', async () => {
  const { w, s } = await world();
  const archive = autoArchive(s, async () => ({ state: 'open' }));
  done(s, 'merged', {}, { follow: follow('merged') });
  done(s, 'idle', { updatedAt: s.clock.now() - WEEK });
  done(s, 'fresh', { updatedAt: s.clock.now() - WEEK + 1000 });
  done(s, 'pinned', { pinnedAt: 1, updatedAt: s.clock.now() - WEEK }, { follow: follow('merged') });
  done(s, 'keeping', { updatedAt: 0, keepGoing: { turns: 0, work: 0, failed: 0, idle: 0, since: 0, switches: 0, answered: 0 } });
  done(s, 'asked', { updatedAt: 0 }, { status: 'streaming' });
  done(s, 'quota', { updatedAt: 0 }, { error: 'error.quotaOut' });
  done(s, 'open', { updatedAt: 0 }, { follow: follow('pending') });
  done(s, 'green', {}, { follow: follow('passing') });
  done(s, 'unsure', { updatedAt: 0 }, { wrapUp: { recap: 'maybe', done: false } });
  s.conversations.create({ id: 'chat', area: 'chat', updatedAt: 0, messages: [{ id: 'a', role: 'assistant', text: 'hi', at: 0, status: 'done', wrapUp: { recap: 'x', done: true, outcome: 'done' } }] });
  busy.add('working');
  followed.set('open', { over: false });
  done(s, 'working', { updatedAt: 0 });
  for (const id of ['merged', 'idle', 'fresh', 'pinned', 'keeping', 'asked', 'quota', 'open', 'green', 'unsure', 'chat', 'working']) {
    await w.services.conversations.saved(id);
    await archive.finished(id);
  }
  const put = ['merged', 'idle', 'fresh', 'pinned', 'keeping', 'asked', 'quota', 'open', 'green', 'unsure', 'chat', 'working'].filter((id) => archived(s, id));
  assert.deepEqual(put, ['merged', 'idle']);
  const merged = autoArchive(s, async () => ({ state: 'merged' }));
  await merged.finished('green');
  assert.ok(archived(s, 'green'), 'a green one is put away once it is read as merged');
});

test('the person brings one back as new, and archiving drops what Faber queued and keeps what the person did', async () => {
  const { s } = await world();
  done(s, 'c', { pinnedAt: 1, queued: ['mine', 'report', 'sending'].map((id) => ({ id, text: id, choice: { vendor: 'auto' }, at: 0, ...(id === 'mine' ? {} : { wake: { why: 'wake.keepGoing' } }), ...(id === 'sending' ? { sending: true } : {}) })) }, { follow: follow('merged') });
  await setArchived(s, 'c', true);
  const after = s.conversations.get('c')!;
  assert.deepEqual(after.queued?.map((q) => q.id), ['mine', 'sending']);
  assert.equal(after.pinnedAt, undefined);
  await setArchived(s, 'c', false);
  assert.equal(archived(s, 'c'), false);
  assert.equal(s.conversations.get('c')!.messages.at(-1)!.follow?.kept, true);
  await assert.rejects(setArchived(s, 'none', true), { key: 'error.conversationGone' });
});

test('one that could not be put away, or brought back, is as it was, and nothing of it reaches the disk later', async () => {
  const { w, s } = await world();
  const ended: string[] = [];
  Object.assign(s, { checks: { stop: () => ended.push('checks') }, waits: { ...quietWaits, off: () => ended.push('waits') }, turns: { ...s.turns, showQueue: () => ended.push('queue') } });
  const item = (id: string, more: object = {}) => ({ id, text: id, choice: { vendor: 'auto' }, at: 0, ...more });
  done(s, 'c', { updatedAt: 5, pinnedAt: 1, waitingOn: { note: 'a build', since: 1, until: 2 }, queued: [item('mine'), item('report', { wake: { why: 'wake.keepGoing' } }), item('last')] as never }, { follow: follow('merged') });
  await s.conversations.saved('c');
  const files = w.store.conversations as { write: typeof w.store.conversations.write };
  const { write } = files;
  const now = (): unknown => JSON.parse(JSON.stringify(s.conversations.get('c')));
  const onDisk = async (): Promise<unknown> => JSON.parse(JSON.stringify((await w.store.conversations.read('c'))?.conversation));
  /** The save fails, and `meanwhile` happens while it is tried. */
  const refused = async (on: boolean, meanwhile = (): void => {}): Promise<void> => {
    files.write = async () => {
      meanwhile();
      throw new Fail('error.store.write');
    };
    await assert.rejects(setArchived(s, 'c', on), { key: 'error.chat.saveFailed' });
    files.write = write;
  };
  const before = now();
  await refused(true);
  assert.deepEqual([now(), ended], [before, []]);
  await refused(true, () => s.conversations.edit('c', 'turns', (c) => void (c.queued = [...(c.queued ?? []).filter((q) => q.id !== 'mine'), item('new') as never])));
  assert.deepEqual(s.conversations.get('c')?.queued?.map((q) => q.id), ['report', 'last', 'new'], 'what the person did meanwhile stays');
  assert.deepEqual([archived(s, 'c'), s.conversations.get('c')?.pinnedAt], [false, 1]);
  await s.conversations.saved('c');
  assert.deepEqual(await onDisk(), now());

  await setArchived(s, 'c', true);
  assert.deepEqual(ended, ['checks', 'queue', 'waits']);
  const away = now();
  await refused(false);
  assert.deepEqual(now(), away);
  await s.conversations.saved('c');
  assert.deepEqual(await onDisk(), away);
});
