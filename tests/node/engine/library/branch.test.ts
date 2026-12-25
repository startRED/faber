// Branches, moves and native forks: the kept messages, what is copied, what is never taken, and a family that survives.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { branch, branchHere } from '../../../../src/engine/branch.ts';
import { copyProjectAttachments, moveToProject } from '../../../../src/engine/move_chat.ts';
import { available, inherit, selected } from '../../../../src/engine/native_fork.ts';
import { keepFamily } from '../../../../src/engine/versions.ts';
import type { Services } from '../../../../src/contract/ports.ts';
import { Fail } from '../../../../src/shared/failure.ts';
import type { SendRequest } from '../../../../src/shared/engine.ts';
import type { Conversation, Message } from '../../../../src/shared/model.ts';
import { message as messageCodec } from '../../../../src/shared/codec/model.ts';
import { later, laterKept } from '../../later.ts';
import { temporaryFolder } from '../../temp.ts';
import { libraryWorld } from './world.ts';
import { quietSessions } from '../support/quiet.ts';

const sent: SendRequest[] = [];
const world = async (project?: string) => {
  const w = await libraryWorld(project ? [{ id: 'site', name: 'Site', path: project }] : []);
  const s = Object.assign(Object.create(w.services) as Services, {
    turns: { send: async (req: SendRequest) => {
      sent.push(req);
      return req.conversationId!;
    }, busy: () => false, current: () => undefined, running: () => ({ revision: 0, items: [] }), showQueue: () => {}, moving: () => () => {} },
    changes: { blocked: () => false, writing: () => false },
    sessions: { ...quietSessions, retire: () => {} },
  });
  return { w, s };
};
const said = (id: string, role: 'user' | 'assistant', more: Partial<Message> = {}): Message => ({ id, role, text: id, at: 1, ...more });
const point = { session: '13114353-380b-4dcb-8ee7-4df689be7c1d', cursor: { entry: '8d292943-1c7f-49e2-9812-64063b277598', turn: null } };
const answered = (id: string): Message => said(id, 'assistant', { vendor: 'claude', status: 'done', nativePoint: point, follow: { repo: 'o/r', number: 1, url: 'u', since: 0, state: 'merged' }, lesson: { id: 'l', state: 'asking', say: 's' } as never, closed: true });

test('only a whole answer with a valid point is forked, and a branch never takes sessions or grants', () => {
  assert.equal(selected([answered('a')], 'claude')?.point.session, point.session);
  assert.equal(selected([answered('a')], 'codex'), undefined);
  assert.equal(selected([{ ...answered('a'), status: 'streaming' }], 'claude'), undefined);
  assert.equal(selected([answered('a'), said('q', 'user')], 'claude'), undefined);
  const source = { sessions: { claude: 'source' }, allowAlways: ['Read'], personaVersion: 3, userName: 'Ana', sessionKits: { claude: [point.session, ['x'], null] }, messages: [] } as unknown as Conversation;
  const target = { messages: [answered('a')] } as unknown as Conversation;
  inherit(source, target, 'claude');
  assert.ok(available(target, 'claude') && target.sessionKits?.claude && target.userName === 'Ana');
  assert.ok(target.sessions === undefined && target.allowAlways === undefined);
});

test('a branch keeps what a later Faber wrote in the messages it copies', async () => {
  const { s } = await world();
  s.conversations.create({ id: 'later', area: 'chat', title: 'Trip', messages: [said('q', 'user'), later(messageCodec, answered('a'))] });
  const made = s.conversations.get(await branchHere(s, 'later', 'a'))!;
  assert.equal(laterKept(messageCodec, made.messages[1] as Message), 1);
});

test('branch here keeps the messages up to the answer, without what belongs to the source', async () => {
  const { w, s } = await world();
  s.conversations.create({ id: 'c', area: 'chat', title: '↳ ↳ Trip', messages: [said('q', 'user'), answered('a'), said('later', 'user')] });
  mkdirSync(join(w.dataDir, 'chats', 'c'), { recursive: true });
  writeFileSync(join(w.dataDir, 'chats', 'c', 'note.txt'), 'kept');
  writeFileSync(join(w.dataDir, 'chats', 'c', '.env'), 'a key');
  const group = await w.run('create_chat_group', { name: 'G' });
  await w.run('move_chat_to_group', { conversationId: 'c', groupId: group.id });
  const id = await branchHere(s, 'c', 'a');
  const made = s.conversations.get(id)!;
  assert.equal(made.title, '↳ Trip');
  assert.deepEqual(made.messages.map((m) => m.id), ['q', 'a']);
  assert.ok(made.messages[1]!.follow === undefined && made.messages[1]!.lesson === undefined && made.messages[1]!.closed === undefined);
  assert.deepEqual(made.branchOf, { conversationId: 'c', messageId: 'a' });
  assert.equal(readFileSync(join(w.dataDir, 'chats', id, 'note.txt'), 'utf8'), 'kept');
  assert.ok(!existsSync(join(w.dataDir, 'chats', id, '.env')), 'what the rules never let be read is not copied');
  assert.ok(w.store.groups.now()[0]!.conversationIds.includes(id));
  await assert.rejects(branch(s, { conversationId: 'c', messageId: 'gone', text: 'x', choice: { vendor: 'auto' } }, false), { key: 'error.messageGone' });
});

test('branching snapshots inputs before copying pages', async () => {
  const { w, s } = await world();
  const tool = { id: 'call', name: 'Write', input: { content: 'original' } };
  s.conversations.create({ id: 'c', area: 'chat', messages: [said('a', 'assistant', { tools: [tool] })] });
  w.store.archive.transcripts.copyCalls = async () => {
    s.conversations.message('c', 'a', (m) => {
      m.tools = [{ ...tool, input: {}, detail: { pages: 1, bytes: 1, hash: 'changed' } }];
    });
  };
  const id = await branchHere(s, 'c', 'a');
  assert.deepEqual(s.conversations.get(id)?.messages[0]?.tools?.[0]?.input, tool.input);
});

test('a branch of a chat in no folder leaves the folders of chats alone', async () => {
  const { w, s } = await world();
  s.conversations.create({ id: 'c', area: 'chat', title: 'Trip', messages: [said('q', 'user'), answered('a')] });
  await branchHere(s, 'c', 'a');
  assert.ok(!existsSync(join(w.dataDir, 'chat-groups.json')));
});

test('an edit keeps what is before it and sends the new words with the files of the old message', async () => {
  const { w, s } = await world();
  s.conversations.create({ id: 'c', area: 'chat', title: 'Trip', messages: [said('q', 'user'), answered('a'), said('q2', 'user', { attachments: ['plan.txt'] })] });
  mkdirSync(join(w.dataDir, 'chats', 'c', 'attachments'), { recursive: true });
  writeFileSync(join(w.dataDir, 'chats', 'c', 'attachments', 'plan.txt'), 'day one');
  const id = await branch(s, { conversationId: 'c', messageId: 'q2', text: 'edited', choice: { vendor: 'claude' } }, false);
  assert.deepEqual(s.conversations.get(id)!.messages.map((m) => m.id), ['q', 'a']);
  assert.equal(sent.at(-1)?.text, 'edited');
  assert.deepEqual(sent.at(-1)?.files, [{ name: 'plan.txt', base64: Buffer.from('day one').toString('base64') }]);
  assert.ok(!existsSync(join(w.dataDir, 'chats', id, 'attachments', 'plan.txt')), 'the send saves it again');
});

test('a branch in a project works in a copy of its own, from the branch of its source', async () => {
  const { s } = await world(temporaryFolder('branched'));
  const own = (id: string) => ({ path: `/copies/${id}`, branch: `faber/${id}`, root: '/repo' });
  const asked: string[] = [];
  const copies = (outcome: () => void) => ({ branched: async (source: string, { id, title }: { id: string; title: string }, create: (copy: unknown) => Promise<void>) => {
    asked.push(`${source}: ${title}`);
    outcome();
    await create(own(id));
  } });
  s.conversations.create({ id: 'c', area: 'project', projectId: 'site', title: 'Bread', copy: own('c'), messages: [said('q', 'user'), answered('a'), said('q2', 'user')] });
  Object.assign(s, { copies: copies(() => {}) });
  const id = await branch(s, { conversationId: 'c', messageId: 'q2', text: 'dearer', choice: { vendor: 'claude' } }, false);
  assert.deepEqual(s.conversations.get(id)!.copy, own(id));
  assert.equal(sent.at(-1)?.conversationId, id, 'sent once the conversation has its copy');
  const here = await branchHere(s, 'c', 'a');
  assert.deepEqual(asked, ['c: dearer', 'c: Bread']);
  assert.deepEqual(s.conversations.get(here)!.copy, own(here));
  const before = [...s.conversations.loaded()].length;
  Object.assign(s, { copies: copies(() => { throw new Fail('error.copy.failed'); }) });
  await assert.rejects(branch(s, { conversationId: 'c', messageId: 'q2', text: 'x', choice: { vendor: 'claude' } }, false), { key: 'error.copy.failed' });
  assert.equal([...s.conversations.loaded()].length, before, 'no copy, no conversation');
});

test('a quick question holds a chat move', async () => {
  const { s } = await world();
  s.conversations.create({ id: 'c', area: 'chat', title: 'Trip' });
  Object.assign(s, { helpers: { asking: (id: string) => id === 'c' } });
  await assert.rejects(moveToProject(s, 'c', 'site'), { key: 'error.moveChat.busy' });
});

test('an unwritable attachment destination reports a write fault', async () => {
  const { s, w } = await world();
  const source = s.conversations.create({ id: 'c', area: 'chat', title: 'Trip', messages: [said('q', 'user', { attachments: ['plan.txt'] })] });
  const folder = join(w.dataDir, 'chats', 'c', 'attachments');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'plan.txt'), 'day one');
  Object.assign(s, { newId: () => 'occupied' });
  mkdirSync(join(w.dataDir, 'attachments', 'other', 'occupied.tmp'), { recursive: true });
  await assert.rejects(copyProjectAttachments(s, source, 'other', source.messages), { key: 'error.store.write' });
});

test('a chat moves into a project with its attachments, leaves its group and forgets its sessions', async () => {
  const folder = temporaryFolder('moved');
  const { w, s } = await world(folder);
  s.conversations.create({ id: 'c', area: 'chat', title: 'Trip', sessions: { claude: 'old' }, messages: [said('q', 'user', { attachments: ['plan.txt'] }), answered('a')] });
  mkdirSync(join(w.dataDir, 'chats', 'c', 'attachments'), { recursive: true });
  writeFileSync(join(w.dataDir, 'chats', 'c', 'attachments', 'plan.txt'), 'day one');
  const group = await w.run('create_chat_group', { name: 'G' });
  await w.run('move_chat_to_group', { conversationId: 'c', groupId: group.id });
  const moved = await moveToProject(s, 'c', 'site');
  assert.equal(moved.area, 'project');
  assert.deepEqual(moved.sessions, {});
  assert.equal((await w.store.conversations.read('c'))!.conversation.area, 'project');
  assert.deepEqual(w.store.groups.now()[0]!.conversationIds, []);
  assert.equal(readFileSync(join(w.dataDir, 'attachments', 'c', 'plan.txt'), 'utf8'), 'day one');
  await assert.rejects(moveToProject(s, 'c', 'site'), { key: 'error.moveChat.unavailable' });
});

test("a chat whose file is lost with Faber's own folder says it cannot read it, and stays a chat", async () => {
  const { w, s } = await world(temporaryFolder('lost'));
  s.conversations.create({ id: 'c', area: 'chat', title: 'Trip', messages: [said('q', 'user', { attachments: ['plan.txt'] }), answered('a')] });
  await assert.rejects(moveToProject(s, 'c', 'site'), { key: 'error.store.read' });
  assert.equal(s.conversations.get('c')!.area, 'chat');
  mkdirSync(join(w.dataDir, 'chats', 'c'), { recursive: true });
  await assert.rejects(moveToProject(s, 'c', 'site'), { key: 'error.store.read' }, 'the folder is there and the file is not');
  s.conversations.create({ id: 'd', area: 'chat', title: 'Trip', workingFolder: join(w.dataDir, 'nowhere'), messages: [said('q', 'user', { attachments: ['plan.txt'] }), answered('a')] });
  await assert.rejects(moveToProject(s, 'd', 'site'), { key: 'error.projectSandbox' }, 'a folder the person chose is another matter');
});

test('deleting a branch point hands its branches to where it came from', async () => {
  const { s } = await world();
  s.conversations.create({ id: 'root', area: 'chat', createdAt: 1, messages: [said('q', 'user')] });
  s.conversations.create({ id: 'one', area: 'chat', createdAt: 2, messages: [said('q', 'user')], branchOf: { conversationId: 'root', messageId: 'q' } });
  s.conversations.create({ id: 'two', area: 'chat', createdAt: 3, messages: [said('q', 'user')], branchOf: { conversationId: 'root', messageId: 'q' } });
  for (const id of ['root', 'one', 'two']) await s.conversations.saved(id);
  await keepFamily(s, 'root', undefined);
  assert.equal(s.conversations.get('one')!.branchOf, undefined);
  assert.deepEqual(s.conversations.get('two')!.branchOf, { conversationId: 'one', messageId: 'q' });
});
