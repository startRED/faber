// A turn the CLI begins by itself: Claude Code when a command it left running ends, Codex when it goes on with its goal.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import type { EngineEvent } from '../../../src/drivers/contract.ts';
import type { WithMoves } from '../../../src/engine/move_chat.ts';
import type { Conversation } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { type Desk, openDesk, settled } from './support/desk.ts';

const root = temporaryFolder('own-turn');
let desks = 0;
const OWN: EngineEvent = { type: 'ownTurn' };
const DONE: EngineEvent = { type: 'done', ok: true, reason: '', inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0, incomplete: false };
/** The default level of the Settings, as the application changes it. */
const settle = async (d: Desk, permissions: 'dontAsk' | 'ask'): Promise<void> => {
  const before = d.s.store.settings.now();
  const after = await d.s.store.settings.change((now) => ({ ...now, permissions }));
  d.s.news.say('settings', { before, after });
};
/** A conversation whose turn ended, with its session still open. */
const atRest = async (vendor: 'claude' | 'codex' = 'claude', permissions?: 'dontAsk' | 'ask') => {
  const d: Desk = await openDesk({ folder: join(root, String((desks += 1))), vendor });
  if (permissions) await settle(d, permissions);
  const { id } = await d.working('project');
  d.says(id, { type: 'text', text: 'Started.' });
  d.says(id, DONE);
  await settled();
  assert.equal(d.s.turns.current(id), undefined);
  const messages = () => d.s.conversations.get(id)?.messages ?? [];
  const interrupts = () => d.commands.filter(({ command }) => command.kind === 'interrupt').length;
  return { d, id, messages, interrupts, before: messages().length };
};

test('joins the conversation: a quiet line, and a reply its words land in', async () => {
  const { d, id, messages, interrupts, before } = await atRest();
  const until = 9e12;
  d.s.conversations.edit(id, 'waits', (c) => {
    c.keepGoing = { waiting: { why: 'command', until, timerId: 0 } } as unknown as NonNullable<Conversation['keepGoing']>;
    c.waitingOn = { ids: ['member'], note: '', since: 1, until: 300_001 };
  });
  d.says(id, OWN);
  const [question, reply] = messages().slice(before);
  assert.deepEqual([messages().length, question?.role, question?.wake?.why], [before + 2, 'user', 'wake.commandDone'], 'the person sees who spoke');
  assert.match(question?.text ?? '', /command_results/);
  assert.deepEqual([reply?.role, reply?.status, reply?.vendor], ['assistant', 'streaming', 'claude']);
  assert.equal(d.s.turns.current(id)?.reply, reply?.id);
  const c = d.s.conversations.get(id);
  assert.equal(c?.keepGoing?.waiting, undefined, 'the rest that waited for the command is over');
  assert.ok(c?.waitingOn, 'its own command is not the report of those it started');
  d.says(id, OWN);
  assert.equal(messages().length, before + 2, 'a turn that is open is not opened twice');
  d.says(id, { type: 'text', text: 'The build passed.' });
  d.says(id, DONE);
  await settled();
  assert.deepEqual([messages()[before + 1]?.text, messages()[before + 1]?.status, interrupts()], ['The build passed.', 'done', 0]);
  assert.equal(d.s.turns.current(id), undefined, 'and it ends as any other');
});

test('is stopped where none may run, so nothing works unseen', async () => {
  const cases: [string, (d: Desk, id: string) => void][] = [
    ['the person stopped it', (d, id) => d.s.conversations.edit(id, 'turns', (c) => void (c.stopped = true))],
    ['it is archived', (d, id) => d.s.conversations.edit(id, 'conversations', (c) => void (c.archivedAt = 1))],
    ['it is being compacted', (d, id) => d.s.conversations.edit(id, 'sessions', (c) => void (c.compacting = true))],
    ['it moves to a project', (d, id) => void (d.s.turns as unknown as WithMoves).moving(id)],
    ['its files go back', (d) => void Object.assign(d.s.changes, { blocked: () => true })],
  ];
  for (const [why, refuse] of cases) {
    const { d, id, messages, interrupts, before } = await atRest();
    refuse(d, id);
    d.says(id, OWN);
    assert.deepEqual([messages().length, d.s.turns.current(id), interrupts()], [before, undefined, 1], why);
  }
});

test('is stopped when the person chose a stricter level since its session opened, and goes on at a looser one', async () => {
  const chosen = (level: 'ask' | 'plan' | 'dontAsk') => async (d: Desk, id: string) => void (await d.call('set_access', { id, level }));
  const byDefault = (permissions: 'ask') => (d: Desk) => settle(d, permissions);
  const cases: [string, 'dontAsk' | 'ask', (d: Desk, id: string) => Promise<void>, boolean][] = [
    ['Ask was picked in the chat', 'dontAsk', chosen('ask'), true],
    ['Plan was picked in the chat', 'ask', chosen('plan'), true],
    ['Ask is the new default', 'dontAsk', byDefault('ask'), true],
    ['Full access was picked in the chat', 'ask', chosen('dontAsk'), false],
    ['nothing changed', 'dontAsk', async () => {}, false],
  ];
  for (const vendor of ['claude', 'codex'] as const) {
    for (const [why, from, change, stopped] of cases) {
      const { d, id, messages, interrupts, before } = await atRest(vendor, from);
      assert.equal(d.live.get(id)?.permissions, from);
      await change(d, id);
      d.says(id, OWN);
      assert.deepEqual([messages().length, d.s.turns.current(id) === undefined, interrupts()], stopped ? [before, true, 1] : [before + 2, false, 0], `${vendor}: ${why}`);
      d.says(id, DONE);
      await settled();
    }
  }
});

test('of Codex says that it goes on, also right before the compaction it was asked for', async () => {
  for (const compacting of [false, true]) {
    const { d, id, messages, interrupts, before } = await atRest('codex');
    if (compacting) d.s.conversations.edit(id, 'sessions', (c) => void (c.compacting = true));
    d.says(id, OWN);
    d.says(id, { type: 'text', text: 'Continuing the work.' });
    d.says(id, DONE);
    await settled();
    const [question, reply] = messages().slice(before);
    assert.deepEqual([question?.wake?.why, reply?.vendor, reply?.text, reply?.status, interrupts()], ['wake.nativeContinuation', 'codex', 'Continuing the work.', 'done', 0]);
  }
});

test('that begins while the folder of a queued message is looked at runs first, and the message goes out after it', async () => {
  const { d, id, messages, before } = await atRest();
  const looked = Promise.withResolvers<void>();
  const folder = d.s.projects.folder;
  Object.assign(d.s.projects, { folder: async (project: string) => (await looked.promise, folder(project)) });
  const sending = d.s.turns.sendByItself(id, 'Look again.', { why: 'wake.asked' });
  await settled();
  d.says(id, OWN);
  looked.resolve();
  await sending;
  await settled();
  assert.deepEqual([messages().length, d.s.conversations.get(id)?.queued?.map((q) => q.text)], [before + 2, ['Look again.']]);
  d.says(id, DONE);
  await settled();
  assert.deepEqual(messages().slice(before + 2).map((m) => m.role), ['user', 'assistant']);
  assert.equal(messages()[before + 2]?.text, 'Look again.');
});
