// A branch made after a chat moved to a project owns a copy of every attachment it inherited, or there is no branch.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Services } from '../../../../src/contract/ports.ts';
import { branch } from '../../../../src/engine/branch.ts';
import { moveToProject } from '../../../../src/engine/move_chat.ts';
import type { Message } from '../../../../src/shared/model.ts';
import { temporaryFolder } from '../../temp.ts';
import { libraryWorld } from './world.ts';
import { quietSessions } from '../support/quiet.ts';

const said = (id: string, role: Message['role'], more: Partial<Message> = {}): Message => ({ id, role, text: id, at: 1, ...more });

test('an edit after moving copies every inherited attachment first, and publishes nothing when one is gone', async () => {
  const project = { id: 'site', name: 'Site', path: temporaryFolder('site'), separateCopies: false };
  const w = await libraryWorld([project]);
  const s = w.services;
  const sent: unknown[] = [];
  Object.assign(s, {
    turns: { busy: () => false, running: () => ({ items: [] }), current: () => undefined, moving: () => () => {}, send: async (request: { conversationId: string }) => (sent.push(request), request.conversationId) },
    sessions: { ...quietSessions, retire: () => {} },
    changes: { blocked: () => false, writing: () => false },
    copies: { folder: () => null, branched: async (_source: string, _of: unknown, create: (copy: null) => Promise<void>) => create(null) },
  } as unknown as Partial<Services>);
  s.conversations.create({
    id: 'c', area: 'chat', title: 'Trip',
    messages: [said('q', 'user', { attachments: ['notes.txt'] }), said('a', 'assistant', { status: 'done', vendor: 'claude' }), said('q2', 'user')],
  });
  mkdirSync(join(w.dataDir, 'chats', 'c', 'attachments'), { recursive: true });
  writeFileSync(join(w.dataDir, 'chats', 'c', 'attachments', 'notes.txt'), 'Keep these earlier notes');
  await moveToProject(s, 'c', 'site');
  const request = { conversationId: 'c', messageId: 'q2', text: 'Edit the later message', choice: { vendor: 'claude' } } as const;

  const id = await branch(s, request, false);
  rmSync(join(w.dataDir, 'attachments', 'c'), { recursive: true });
  assert.equal(readFileSync(join(w.dataDir, 'attachments', id, 'notes.txt'), 'utf8'), 'Keep these earlier notes', 'the branch owns it');

  const before = [...s.conversations.loaded()].length;
  await assert.rejects(branch(s, request, false), { key: /^error\./ });
  assert.equal([...s.conversations.loaded()].length, before, 'no incomplete branch is published');
  assert.equal(sent.length, 1);
});
