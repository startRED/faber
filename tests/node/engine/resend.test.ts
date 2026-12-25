// What goes with a message sent again from an earlier point, what keeps a chat from moving while it works, and what
// "Open in terminal" resumes.
import assert from 'node:assert/strict';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Services } from '../../../src/contract/ports.ts';
import { branch } from '../../../src/engine/branch.ts';
import { moveToProject } from '../../../src/engine/move_chat.ts';
import { resumeCommand } from '../../../src/engine/terminals.ts';
import type { SendRequest } from '../../../src/shared/engine.ts';
import type { Conversation, Message } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { libraryWorld } from './library/world.ts';
import { keyOf, openDesk } from './support/desk.ts';
import { quietChanges, quietSessions } from './support/quiet.ts';

const said = (id: string, role: Message['role'], more: Partial<Message> = {}): Message => ({ id, role, text: id, at: 1, ...more });
const image = { mediaType: 'image/png', base64: 'cGljdHVyZQ==' };

const world = async () => {
  const project = { id: 'site', name: 'Site', path: temporaryFolder('site'), separateCopies: false };
  const w = await libraryWorld([project]);
  const s = w.services;
  const sent: SendRequest[] = [];
  const now = { running: [] as { conversationId: string }[], busy: false, current: false, writing: false };
  Object.assign(s, {
    turns: { busy: () => now.busy, running: () => ({ items: now.running }), current: () => (now.current ? {} : undefined), moving: () => () => {}, send: async (request: SendRequest) => (sent.push(request), request.conversationId) },
    sessions: { ...quietSessions, retire: () => {} },
    changes: { ...quietChanges, blocked: () => false, writing: () => now.writing },
    copies: { folder: () => null, branched: async (_source: string, _of: unknown, create: (copy: null) => Promise<void>) => create(null) },
  } as unknown as Partial<Services>);
  return { w, s, sent, now };
};

test('an edited resend sends the pictures and the files of the old message again, in a chat and in a project', async () => {
  for (const area of ['chat', 'project'] as const) {
    const { w, s, sent } = await world();
    s.conversations.create({ id: 'c', area, ...(area === 'project' ? { projectId: 'site' } : {}), title: 'Trip', messages: [said('q', 'user'), said('a', 'assistant', { status: 'done' }), said('q2', 'user', { images: [image], attachments: ['plan.txt'] })] });
    const kept = area === 'chat' ? join(w.dataDir, 'chats', 'c', 'attachments') : join(w.dataDir, 'attachments', 'c');
    mkdirSync(kept, { recursive: true });
    writeFileSync(join(kept, 'plan.txt'), 'day one');
    await branch(s, { conversationId: 'c', messageId: 'q2', text: 'Edited', choice: { vendor: 'claude' } }, false);
    assert.deepEqual([sent[0]!.text, sent[0]!.images, sent[0]!.files], ['Edited', [image], [{ name: 'plan.txt', base64: Buffer.from('day one').toString('base64') }]], area);
  }
});

test('a chat does not move to a project while anything of it is still to happen', async () => {
  const { s, now } = await world();
  s.conversations.create({ id: 'c', area: 'chat', title: 'Trip', messages: [said('q', 'user')] });
  let asking = false;
  Object.assign(s, { helpers: { ...s.helpers, asking: (id: string) => asking && id === 'c' } });
  const held: [string, () => void, () => void][] = [
    ['a side question', () => void (asking = true), () => void (asking = false)],
    ['a reply running or waiting for its quota', () => void now.running.push({ conversationId: 'c' }), () => void now.running.pop()],
    ['a turn opening', () => void (now.busy = true), () => void (now.busy = false)],
    ['a turn open', () => void (now.current = true), () => void (now.current = false)],
    ['a command still writing', () => void (now.writing = true), () => void (now.writing = false)],
    ['a message queued', () => void s.conversations.edit('c', 'turns', (c) => void (c.queued = [{ id: 'n', text: 'next', choice: { vendor: 'claude' }, at: 1 }] as never)), () => void s.conversations.edit('c', 'turns', (c) => void delete (c as Partial<Conversation>).queued)],
  ];
  for (const [what, hold, free] of held) {
    hold();
    assert.equal(await keyOf(moveToProject(s, 'c', 'site')), 'error.moveChat.busy', what);
    assert.equal(s.conversations.get('c')!.area, 'chat', what);
    free();
  }
  assert.equal((await moveToProject(s, 'c', 'site')).area, 'project');
});

test('"Open in terminal" resumes the same CLI session in the conversation\'s folder', async () => {
  const d = await openDesk({ folder: temporaryFolder('terminal'), world: { launcher: { cli: (vendor: string) => ({ command: vendor, prefix: ['cli.js'] }), refresh: async () => {} } } as unknown as Partial<Services> });
  for (const [vendor, words] of [['claude', '--resume'], ['codex', 'resume']] as const) {
    const session = 'c5b9834c-dfc7-4086-beed-2212be93b722';
    const { id } = d.s.conversations.create({ area: 'chat', sessions: { [vendor]: session }, messages: [said('a', 'assistant', { vendor, status: 'done' })] });
    const command = await resumeCommand(d.s, id);
    assert.deepEqual([command!.command, command!.args], [vendor, ['cli.js', words, session]]);
    assert.equal(command!.cwd, realpathSync(join(d.s.chatDir, id)));
  }
  assert.equal(await resumeCommand(d.s, 'missing'), undefined);
});
