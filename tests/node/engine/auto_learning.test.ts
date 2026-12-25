// What counts as the person saying an Auto pick was not good enough: its weight, and which resends teach at all.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { learning } from '../../../src/engine/auto/learned.ts';
import { branch } from '../../../src/engine/branch.ts';
import { pinned } from '../../../src/core/router.ts';
import type { Message } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { routingDesk } from './support/routing_desk.ts';
import { keyOf, openDesk, settled } from './support/desk.ts';

const root = temporaryFolder('auto-learning');
let desks = 0;
const answered = (more: Partial<Message> = {}): Message => ({ id: 'a', role: 'assistant', text: 'x', at: 1, status: 'done', vendor: 'claude', model: 'claude-sonnet-5-6', effort: 'medium', reason: 'reason.route.code.medium', ...more });
const learner = () => {
  let held = { kinds: {} as Record<string, { lifted: boolean }> };
  const s = {
    news: { on: () => {} }, clock: { now: () => 1_000_000 }, log: () => {},
    store: { learned: { change: async (make: (now: typeof held) => typeof held) => (held = make(held)) } },
  };
  return { learned: learning(s as never), lifted: () => held.kinds.code?.lifted ?? false };
};

test('a follow-up teaches Auto only if the first answer was done at submission', async () => {
  for (const status of ['streaming', 'done'] as const) {
    const d = await openDesk({ folder: `${root}/${(desks += 1)}` });
    const { id } = d.s.conversations.create({ area: 'chat', title: 'T' });
    d.s.conversations.append(id, [{ id: 'q', role: 'user', text: 'x', at: 1 }, answered({ status })]);
    const account = await routingDesk();
    Object.assign(d.s.store, { learned: account.s.store.learned });
    learning(d.s);
    const sent = d.s.turns.send({ conversationId: id, area: 'chat', text: 'Next', choice: { vendor: 'codex' }, images: [], files: [] });
    d.s.conversations.message(id, 'a', (m) => void (m.status = 'done'));
    await sent;
    await settled();
    assert.deepEqual(account.disk.learned.kinds.code?.marks ?? [], status === 'done' ? ['kept'] : []);
  }
});

for (const changed of [false, true])
  test(`concurrent follow-ups count the first answer ${changed ? 'zero times after its reason changes' : 'only once'}`, async () => {
    const d = await openDesk({ folder: `${root}/${(desks += 1)}` });
    const { id } = d.s.conversations.create({ area: 'chat', title: 'T' });
    d.s.conversations.append(id, [{ id: 'q', role: 'user', text: 'x', at: 1 }, answered()]);
    const kept: string[] = [];
    d.s.news.on('answerKept', ({ reason }) => void kept.push(reason));
    const sends = ['Next', 'More'].map((text) => d.s.turns.send({ conversationId: id, area: 'chat', text, choice: { vendor: 'codex' }, images: [], files: [] }));
    if (changed) d.s.conversations.message(id, 'a', (m) => void (m.reason = 'reason.chosen'));
    await Promise.all(sends);
    assert.deepEqual(kept, changed ? [] : ['reason.route.code.medium']);
  });

test('taking the offered step up counts as two marks, and a plain retry as one', async () => {
  const nudge = { reason: 'reason.nudge.failed', vendor: 'claude' as const, model: pinned('claude', 'sonnet'), effort: 'high' as const };
  const step = { vendor: 'claude' as const, model: 'sonnet', effort: 'high' as const };
  const { learned, lifted } = learner();
  learned.redone(answered({ nudge }), true, step);
  await settled();
  assert.equal(lifted(), false, 'two points are not three');
  learned.redone(answered(), true, { vendor: 'auto' });
  await settled();
  assert.equal(lifted(), true);
  const plain = learner();
  plain.learned.redone(answered({ nudge }), true, { vendor: 'auto' });
  plain.learned.redone(answered(), true, { vendor: 'auto' });
  await settled();
  assert.equal(plain.lifted(), false, 'a retry that is not the offered step counts once');
});

test('only the first question asked again word for word, in a resend that was accepted, is told to Auto as its own pick', async () => {
  const d = await openDesk({ folder: `${root}/${(desks += 1)}` });
  Object.assign(d.s.store, { archive: { transcripts: { copyCalls: async () => {}, copyDetails: async () => {}, removeConversation: async () => {} } } });
  const told: [string, boolean][] = [];
  d.s.routing.redone = (answer, again) => void told.push([answer.id, again]);
  const { id } = d.s.conversations.create({ area: 'chat', title: 'T' });
  d.s.conversations.append(id, [
    { id: 'q0', role: 'user', text: 'question', at: 1 }, answered({ id: 'a0' }),
    { id: 'q1', role: 'user', text: 'more', at: 2 }, answered({ id: 'a1' }),
  ]);
  const again = (messageId: string, text: string) => keyOf(branch(d.s, { conversationId: id, messageId, text, choice: { vendor: 'auto' } }, false));
  assert.equal(await again('q1', 'more'), 'ok');
  assert.equal(await again('q0', 'another question'), 'ok');
  assert.equal(await again('q0', 'question'), 'ok');
  assert.deepEqual(told, [['a1', false], ['a0', false], ['a0', true]]);
  d.s.routing.fallback = () => {
    throw new (class extends Error {})('no AI to start');
  };
  assert.notEqual(await again('q0', 'question'), 'ok');
  assert.equal(told.length, 3, 'a refused retry is not counted');
});
