// A CLI that no longer has the session a message went on from, or one that died. Ported from `engine/tests/session_resume.rs`.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { Fail } from '../../../src/shared/failure.ts';
import type { SendRequest } from '../../../src/shared/engine.ts';
import type { Conversation, Message } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { openDesk, settled } from './support/desk.ts';

const root = temporaryFolder('lost-session');
let desks = 0;
const LOST = 'thread/resume failed: no rollout found for thread';

const desk = async () => {
  const d = await openDesk({ folder: join(root, String((desks += 1))), vendor: 'codex' });
  const { start } = d.s.sessions;
  const failing = { start: undefined as string | undefined };
  Object.assign(d.s.sessions, {
    // As the real one: a start with no saved session is a fresh one, and what is forgotten is not saved any more.
    start: async (...asked: Parameters<typeof start>) => {
      if (failing.start !== undefined) throw new Fail(failing.start);
      const c = d.s.conversations.get(asked[0]);
      return { ...(await start(...asked)), fresh: c?.sessions.codex === undefined && c?.tentative?.codex === undefined };
    },
    forget: (id: string) => void d.s.conversations.edit(id, 'sessions', (c) => {
      c.sessions = {};
      c.tentative = {};
    }),
  });
  const sent = (): string[] => d.commands.flatMap(({ command }) => (command.kind === 'send' ? [command.turn.text] : []));
  const send = async (id: string, text: string): Promise<void> => {
    await d.s.turns.send({ area: 'chat', conversationId: id, text, images: [], files: [], choice: { vendor: 'codex' } } as SendRequest);
    await settled();
  };
  const dies = async (id: string, message = LOST): Promise<void> => {
    d.says(id, { type: 'error', message, fatal: true });
    await settled();
  };
  const conversation = (more: Partial<Conversation>): string => d.s.conversations.create({ area: 'chat', choice: { vendor: 'codex' }, ...more }).id;
  return { d, sent, send, dies, conversation, failing };
};
const answered: Message[] = [
  { id: 'u', role: 'user', text: 'first', at: 1, images: [{ mediaType: 'image/png', base64: 'AAAA' }], attachments: ['notes.pdf'] } as unknown as Message,
  { id: 'a', role: 'assistant', text: 'seen', at: 2, status: 'done', vendor: 'codex' },
];

test('a lost session that never answered, saved or picked up from a terminal, is replaced in silence and the message runs once on the new one', async () => {
  const t = await desk();
  const id = t.conversation({ sessions: { codex: 'gone' } });
  await t.send(id, 'go on');
  await t.dies(id);
  assert.deepEqual(t.sent(), ['go on', 'go on'], 'once to the lost one, once to the new one');
  assert.equal(t.d.s.conversations.get(id)?.sessions.codex, undefined);
  t.d.done(id);
  await settled();
  const reply = t.d.lastOf(id);
  assert.deepEqual([reply.status, reply.error, reply.note], ['done', undefined, undefined]);
});

test('a reply that already holds work is never sent again on a new session', async () => {
  const t = await desk();
  const id = t.conversation({ sessions: { codex: 'kept' } });
  await t.send(id, 'second');
  t.d.says(id, { type: 'text', text: 'partial' });
  await t.dies(id);
  const reply = t.d.lastOf(id);
  assert.deepEqual([reply.status, reply.error, reply.text, t.sent().length], ['error', 'error.sessionLost', 'partial', 1]);
});

test('a session whose first turn was cut off and cannot be resumed is reported, not replaced in silence', async () => {
  const t = await desk();
  const id = t.conversation({ sessions: {}, tentative: { codex: 'cut-off' } });
  await t.send(id, 'second');
  await t.dies(id);
  assert.deepEqual([t.d.lastOf(id).status, t.d.lastOf(id).error, t.sent()], ['error', 'error.sessionLost', ['second']]);
});

test('the silent new session happens at most once, and one that cannot start fails the reply', async () => {
  const t = await desk();
  const twice = t.conversation({ sessions: { codex: 'gone' } });
  await t.send(twice, 'second');
  await t.dies(twice);
  await t.dies(twice);
  assert.deepEqual([t.d.lastOf(twice).status, t.d.lastOf(twice).error, t.sent().length], ['error', LOST, 2]);
  const gone = t.conversation({ sessions: { codex: 'gone' } });
  await t.send(gone, 'second');
  t.failing.start = 'error.projectGone';
  await t.dies(gone);
  assert.deepEqual([t.d.lastOf(gone).status, t.d.lastOf(gone).error], ['error', 'error.projectGone']);
});

test('after a session that had answered is lost, the next message carries the history with its files, says the pictures were left out, and the reply tells of it', async () => {
  const t = await desk();
  const id = t.conversation({ sessions: { codex: 'gone' }, messages: structuredClone(answered) });
  await t.send(id, 'second');
  await t.dies(id);
  assert.equal(t.d.lastOf(id).error, 'error.sessionLost');
  await t.send(id, 'third');
  assert.equal(t.d.lastOf(id).note, 'note.historyResent');
  const words = t.sent().at(-1) ?? '';
  assert.match(words, /\[attached file: attachments\/notes\.pdf\]/);
  assert.match(words, /\[1 image\(s\) sent here are not included\]/);
  assert.ok(words.includes('seen') && words.endsWith('third'), words);
});
