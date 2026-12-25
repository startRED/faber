// What arrives late or twice: an exit of an older process, a resume that never opened, an edit that was never saved.
// Ported from `engine/src/engine/{command_wait,recovery,send_admission}.rs`.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { sessionFrom, type Session } from '../../../src/contract/driver.ts';
import { IDLE_RESUME_UNCONFIRMED } from '../../../src/drivers/codex.ts';
import { Fail } from '../../../src/shared/failure.ts';
import type { SendRequest } from '../../../src/shared/engine.ts';
import type { Message, WrapUp } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { openDesk, settled, until } from './support/desk.ts';

const root = temporaryFolder('late-news');
let desks = 0;
const deskOf = (vendor?: 'codex') => openDesk({ folder: join(root, String((desks += 1))), ...(vendor ? { vendor } : {}) });

test('the exit of an older process, or one told again, never shortens the wait of the command of the newer one', async () => {
  const d = await deskOf('codex');
  const { id, turn } = await d.working('project');
  const quiet: Session = sessionFrom(() => {});
  const starts = (sid: number, native: string): void => d.background.heard(id, sid, 'codex', quiet, { kind: 'start', id: native, command: 'hyperframes render .', stoppable: true, turnEnded: false });
  starts(turn.sid, 'first');
  d.says(id, { type: 'text', text: 'It runs now.' });
  d.s.conversations.message(id, turn.reply, (m) => void (m.wrapUp = { recap: 'So far.', done: false, outcome: 'needsYou', summary: { did: 'd', result: 'r', notDone: 'The review.', verified: 'v' } } as WrapUp));
  d.done(id);
  await settled();
  d.background.exited(id, turn.sid);
  starts(turn.sid + 1, 'second');
  const waiting = d.s.waits.waitingCommand(id);
  assert.equal(waiting?.running, true, 'the newer command takes the fallback off');
  d.clock.tick(60_000);
  d.background.exited(id, turn.sid);
  await settled();
  assert.deepEqual(d.s.waits.waitingCommand(id), waiting);
  d.clock.tick(200_000);
  await settled();
  assert.deepEqual([d.s.waits.waitingCommand(id), d.commands.filter(({ command }) => command.kind === 'send').length], [waiting, 1], 'no turn is started while the newer command runs');
});

const lost = async (stopped: boolean) => {
  const d = await deskOf('codex');
  const { start } = d.s.sessions;
  Object.assign(d.s.sessions, {
    start: async (...asked: Parameters<typeof start>) => ({ ...(await start(...asked)), fresh: d.s.conversations.get(asked[0])?.sessions.codex === undefined }),
    forget: (id: string) => void d.s.conversations.edit(id, 'sessions', (c) => void (c.sessions = {})),
  });
  const saved: Message[] = [{ id: 'u', role: 'user', text: 'Earlier request', at: 1 }, { id: 'a', role: 'assistant', text: 'Saved reply', at: 2, status: 'done', vendor: 'codex' }];
  const { id } = d.s.conversations.create({ area: 'chat', choice: { vendor: 'codex' }, sessions: { codex: 'parked' }, messages: saved });
  await d.s.turns.send({ area: 'chat', conversationId: id, text: 'question', images: [], files: [], choice: { vendor: 'codex' } } as SendRequest);
  await settled();
  const sends = (): number => d.commands.filter(({ command }) => command.kind === 'send').length;
  const refuses = async (): Promise<void> => {
    if (stopped) await d.call('interrupt', { id });
    d.says(id, { type: 'error', message: IDLE_RESUME_UNCONFIRMED, fatal: true });
    await settled();
  };
  return { d, id, sends, refuses };
};

test('a resume Codex never confirmed is sent once from the saved words, and not again, nor after a Stop', async () => {
  const t = await lost(false);
  await t.refuses();
  assert.deepEqual([t.sends(), t.d.lastOf(t.id).note], [2, 'note.historyResent']);
  await t.refuses();
  assert.deepEqual([t.sends(), t.d.lastOf(t.id).error], [2, 'reason.codexThreadOpenTimeout']);
  const stopped = await lost(true);
  await stopped.refuses();
  assert.deepEqual([stopped.sends(), stopped.d.lastOf(stopped.id).error, stopped.d.lastOf(stopped.id).note], [1, 'reason.codexThreadOpenTimeout', undefined]);
});

test('a turn sent again after a quota limit is never replayed on a new session, even with nothing said', async () => {
  for (const again of [false, true]) {
    const d = await deskOf('codex');
    const { start } = d.s.sessions;
    Object.assign(d.s.sessions, { start: async (...asked: Parameters<typeof start>) => ({ ...(await start(...asked)), fresh: false }), forget: () => {} });
    const { id } = d.s.conversations.create({ area: 'chat', choice: { vendor: 'codex' }, messages: [{ id: 'q', role: 'user', text: 'question', at: 1 }, { id: 'r', role: 'assistant', text: '', at: 2, status: 'streaming', vendor: 'codex' }] });
    await d.s.turns.dispatch({ conversation: id, reply: 'r', pick: { vendor: 'codex', model: null, effort: 'medium', reason: 'reason.chosen', pace: null }, text: 'question', images: [], byHand: true, ...(again ? { again } : {}) });
    await settled();
    d.says(id, { type: 'error', message: 'Codex thread failed: no rollout found for thread id x', fatal: true });
    await settled();
    const sends = d.commands.filter(({ command }) => command.kind === 'send').length;
    assert.deepEqual([sends, d.lastOf(id).error], again ? [1, 'error.sessionLost'] : [2, undefined], `again ${again}`);
  }
});

test('an edited queued message is not steered at the end of a step before the edit is on the disk', async () => {
  for (const refused of [false, true]) {
    const d = await deskOf();
    const { id } = await d.working('chat');
    await d.s.turns.send({ area: 'chat', conversationId: id, text: 'saved words', images: [], files: [], choice: { vendor: 'claude' } } as SendRequest);
    await settled();
    const turnId = d.s.conversations.get(id)?.queued?.[0]?.id ?? '';
    if (refused) d.failing.saves = true;
    await d.call('edit_queued', { id, turnId, text: 'edited words' });
    d.says(id, { type: 'tool', id: 't', name: 'Read', input: { file_path: 'a' } } as never);
    d.says(id, { type: 'toolResult', id: 't', ok: true, text: 'a', parts: [] } as never);
    await settled();
    const steered = d.commands.flatMap(({ command }) => (command.kind === 'steer' ? [command.turn.text] : []));
    if (!refused) {
      await until(() => d.commands.some(({ command }) => command.kind === 'steer'));
      continue;
    }
    assert.deepEqual([steered, d.s.conversations.get(id)?.queued?.map((q) => q.text)], [[], ['edited words']]);
  }
});
