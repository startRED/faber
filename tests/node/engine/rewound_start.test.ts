// A conversation that went back goes on in the AI's own session, cut before the undone turn. Where that cannot be done it goes on
// from the saved messages, handed over once.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RewindSavedConversation } from '../../../src/shared/projects.ts';
import type { FakeServer, Message } from '../drivers/codex-wire.ts';
import { turnEnded, turnStarted } from '../drivers/codex-wire.ts';
import { until } from './support/desk.ts';
import { both, said, type World } from './support/start_world.ts';

const back = (native?: RewindSavedConversation['native']): RewindSavedConversation => ({
  messages: said('codex'), piece_values: [], sessions: { codex: 'gone' }, tentative: { codex: 'gone' }, choice: { vendor: 'codex', model: 'test' }, plan: null, context: null, summary: null, queued: [], ...(native && { native }),
});
const cut = { thread: 'saved-thread', before_turn: 'undone-turn' };
/** Answers as the CLI does, and refuses `failing` once. */
const answering = (w: World, failing?: string): void => {
  const refused = new Set<string>();
  let turns = 0;
  const serve = (wire: FakeServer): void => {
    wire.onWrite = (message) =>
      queueMicrotask(() => {
        const { method, params } = message as { method?: string; params?: Message };
        if (method === undefined || message['id'] === undefined) return;
        if (method === failing && !refused.has(method)) return void (refused.add(method), wire.refuse(message, 'injected'));
        const thread = method === 'thread/start' ? 'fresh-thread' : params?.['threadId'];
        if (method === 'turn/start') {
          const id = `turn-${++turns}`;
          wire.reply(message, { turn: { id } });
          wire.emit(turnStarted(thread, id));
          wire.emit(turnEnded(thread, id));
        } else if (['thread/start', 'thread/resume', 'thread/revert'].includes(method)) wire.reply(message, { thread: { id: thread, model: 'test' }, model: 'test' });
        else if (method === 'thread/unsubscribe') wire.reply(message, { status: 'notLoaded' });
        else wire.reply(message, {});
      });
  };
  // Each server from its first word on.
  const push = w.wires.push.bind(w.wires);
  w.wires.push = (...made) => (made.forEach(serve), push(...made));
};
const calls = (w: World): Message[] => w.wires.flatMap((wire) => wire.messages).filter(({ method }) => /^thread\/(start|resume|revert)$|^turn\/start$/.test(String(method))) as Message[];
const wordsOf = (call: Message | undefined): string => JSON.stringify(call?.['params']?.input ?? '');
const answered = (w: World): Promise<unknown> => until(() => w.d.s.turns.current(w.id) === undefined && w.last()?.status === 'done');

test('the saved session is cut before the undone turn, and hears only the new message', both(async (w) => {
  answering(w);
  assert.equal(w.d.s.conversations.restored(w.id, back(cut)), true);
  assert.deepEqual([w.d.s.conversations.get(w.id)?.sessions, w.d.s.conversations.get(w.id)?.rewindNative, w.d.s.conversations.get(w.id)?.rewindNotice], [{ codex: 'saved-thread' }, cut, undefined]);
  // Getting ready while the person types cuts nothing.
  assert.equal(await w.d.s.sessions.start(w.id, { vendor: 'codex', model: 'test', effort: 'medium' } as never, 'prepare'), null);
  assert.deepEqual(calls(w), []);
  assert.equal(await w.send('go on'), 'ok');
  await answered(w);
  const [resumed, reverted, turn, ...more] = calls(w);
  assert.deepEqual([resumed?.['method'], resumed?.['params'].threadId, reverted?.['method'], reverted?.['params']], ['thread/resume', 'saved-thread', 'thread/revert', { threadId: 'saved-thread', beforeTurnId: 'undone-turn' }]);
  assert.match(wordsOf(turn), /go on/);
  assert.doesNotMatch(wordsOf(turn), /my name is Ana/, 'the session knows what was said before');
  assert.equal(more.length, 0);
  assert.equal(w.d.s.conversations.get(w.id)?.rewindNative, undefined, 'it is cut once');
  assert.equal(await w.send('and again'), 'ok');
  await until(() => calls(w).length === 4);
  await answered(w);
  assert.deepEqual(calls(w).map(({ method }) => method), ['thread/resume', 'thread/revert', 'turn/start', 'turn/start']);
}, ['codex']));

for (const failing of ['thread/resume', 'thread/revert']) {
  test(`a refused ${failing} hands the saved messages over once, with the new one`, both(async (w) => {
    answering(w, failing);
    w.d.s.conversations.restored(w.id, back(cut));
    assert.equal(await w.send('go on'), 'ok');
    await answered(w);
    const turns = calls(w).filter(({ method }) => method === 'turn/start');
    assert.equal(turns.length, 1);
    assert.equal(turns[0]?.['params'].threadId, 'fresh-thread');
    assert.match(wordsOf(turns[0]), /my name is Ana.*go on/s);
    assert.equal(calls(w).filter(({ method }) => method === failing).length, 1, 'it is not tried again');
    const now = w.d.s.conversations.get(w.id);
    assert.deepEqual([now?.sessions, now?.rewindNative, now?.messages.length], [{ codex: 'fresh-thread' }, undefined, 4]);
  }, ['codex']));
}

test('an AI that cannot cut its session starts another, which hears the saved messages', both(async (w) => {
  w.d.s.conversations.restored(w.id, back(cut));
  assert.equal(await w.send('go on'), 'ok');
  await until(() => w.asked().flat().length === 1);
  assert.match(w.asked().flat()[0] ?? '', /my name is Ana.*go on/s);
  const now = w.d.s.conversations.get(w.id);
  assert.deepEqual([now?.rewindNative, now?.sessions, now?.rewindNotice], [undefined, {}, 'note.rewind.savedMessages']);
}, ['claude']));

test('what a restore leaves replaces the record, and nothing of the undone turns stays', both(async (w) => {
  const { conversations } = w.d.s;
  conversations.edit(w.id, 'changes', (c) => Object.assign(c, { rewindSummary: 'old', plan: { steps: [] }, queued: [{ id: 'q', text: 'later' }] }));
  const queued = [{ id: 'kept', text: 'next', sending: true }] as never;
  assert.equal(conversations.restored(w.id, { ...back(), summary: 'The files went back.', queued }), true);
  const now = conversations.get(w.id);
  assert.deepEqual([now?.messages.map(({ id }) => id), now?.sessions, now?.tentative, now?.plan, now?.rewindSummary, now?.rewindNotice, now?.queued], [['u0', 'a0'], {}, undefined, undefined, 'The files went back.', 'note.rewind.savedMessages', [{ id: 'kept', text: 'next' }]]);
  assert.equal(conversations.restored('unknown', back()), false);
}, ['codex']));
