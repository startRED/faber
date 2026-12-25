// What the daily pass leaves in the list: something said since, work only the copy holds, or the person's switch.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Services } from '../../../../src/contract/ports.ts';
import { autoArchive } from '../../../../src/engine/auto_archive.ts';
import type { Conversation, Message } from '../../../../src/shared/model.ts';
import { scripted } from '../../projects/git_support.ts';
import { temporaryFolder } from '../../temp.ts';
import { libraryWorld } from './world.ts';
import { quietWaits } from '../support/quiet.ts';

const WEEK = 7 * 24 * 3600 * 1000;
const merged = { repo: 'o/r', number: 1, url: 'u', since: 0, state: 'merged' } as never;

const world = async (on = true) => {
  const w = await libraryWorld([{ id: 'site', name: 'Site', path: 'x' }]);
  const s = Object.assign(Object.create(w.services) as Services, {
    switches: { automatic: () => on, off: () => false },
    checks: { stop: () => {} },
    waits: { ...quietWaits, off: () => {} },
    turns: { busy: () => false, current: () => undefined, showQueue: () => {} },
    pulls: { followed: () => null },
  });
  const done = async (id: string, earlier: Partial<Message>[] = [], reply: Partial<Message> = {}, more: Partial<Conversation> = {}) => {
    const at = s.clock.now();
    const answer = (mine: string, extra: Partial<Message>): Message => ({ id: mine, role: 'assistant', text: 'done', at, status: 'done', wrapUp: { recap: 'done', done: true, outcome: 'done' }, ...extra });
    s.conversations.create({ id, area: 'project', projectId: 'site', title: id, messages: [{ id: 'q', role: 'user', text: 'go', at }, ...earlier.map((m, i) => answer(`e${i}`, m)), answer('a', reply)], ...more });
    await w.services.conversations.saved(id);
  };
  const archived = (id: string): boolean => s.conversations.get(id)?.archivedAt !== undefined;
  return { w, s, done, archived };
};

test('a conversation written to after its pull request was merged is not put away', async () => {
  const { s, done, archived } = await world();
  await done('ended', [], { follow: merged });
  await done('written', [{ follow: merged }]);
  const archive = autoArchive(s, async () => ({ state: 'merged' }));
  for (const id of ['ended', 'written']) await archive.finished(id);
  assert.deepEqual([archived('ended'), archived('written')], [true, false]);
});

test('a quiet conversation whose separate copy holds unsaved work is not put away', async () => {
  const { s, done, archived } = await world();
  const path = temporaryFolder('copy');
  const git = scripted((args) => (args[0] === 'status' ? ' M src/lib.rs\0' : ''));
  Object.assign(s, { git: { ...git, missing: () => false } });
  await done('working', [], {}, { updatedAt: s.clock.now() - WEEK, copy: { path, branch: 'faber/a', root: temporaryFolder('root') } });
  await done('plain', [], {}, { updatedAt: s.clock.now() - WEEK });
  const archive = autoArchive(s, async () => ({ state: 'open' }));
  for (const id of ['working', 'plain']) await archive.finished(id);
  assert.deepEqual([archived('working'), archived('plain')], [false, true]);
  assert.ok(git.calls.some((call) => call.args[0] === 'status'));
});

test('with archiving turned off nothing is put away', async () => {
  const { s, done, archived } = await world(false);
  await done('ended', [], { follow: merged });
  await done('quiet', [], {}, { updatedAt: s.clock.now() - WEEK });
  const archive = autoArchive(s, async () => ({ state: 'merged' }));
  await archive.finished();
  await archive.finished('ended');
  assert.deepEqual([archived('ended'), archived('quiet')], [false, false]);
});
