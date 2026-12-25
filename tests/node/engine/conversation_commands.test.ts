// What a person does with a conversation besides writing in it, through the real engine and the fake CLIs: its group's files,
// its versions and branches, its move to a project and the tasks it left.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Engine } from '../../../scripts/compare/engine.mjs';
import { writeFollowUp } from '../../../src/store/project_memory.ts';
import { ASKED, closedPoint, read, repository, request, send, started, talks, use, worldOf } from './support/live.ts';

const base64 = (text: string): string => Buffer.from(text).toString('base64');
const ok = async (engine: Engine, command: string, args: object) => {
  const answer = await engine.call(command, args);
  assert.equal(answer.error, undefined, `${command}: ${JSON.stringify(answer.error)} ${engine.stderr}`);
  return answer.ok;
};
const opened = (engine: Engine, id: string) => ok(engine, 'open', { id });
/** What its last turn may still write keeps a chat where it is for a moment. */
const move = async (engine: Engine, id: string, projectId: string) => {
  for (let left = 600; ; left -= 1) {
    const answer = await engine.call('move_to_project', { id, projectId });
    if (left === 0 || !['error.rewind.busy', 'error.moveChat.busy'].includes(answer.error ?? '')) return answer;
    await new Promise((over) => setTimeout(over, 50));
  }
};
/** What the CLI was told with these words. */
const toldWith = (world: string, words: string): string => {
  const line = talks(world).flatMap(({ sent }) => sent.map((one) => JSON.stringify(one.in))).findLast((one) => one.includes(words));
  assert.ok(line, `no CLI was told ${words}`);
  return line;
};

test('the files of a group go with the first message of its chat, once, and a chat that moves to a project leaves all of it', async (t) => {
  const world = worldOf('group');
  const site = repository(world, 'site', false);
  writeFileSync(join(world, 'data/projects.json'), JSON.stringify([site]));
  use(world, { file: 'claude/chat.jsonl', any: true });
  const engine = await started(world, t.after.bind(t));
  const group = await ok(engine, 'create_chat_group', { name: 'Recipes' });
  await ok(engine, 'save_chat_group', { id: group.id, instructions: 'Answer like a baker.' });
  const { files } = await ok(engine, 'add_chat_group_files', { id: group.id, files: [{ name: 'flour.txt', base64: base64('Rye and wheat') }] });
  const { id } = await ok(engine, 'new_group_chat', { groupId: group.id });
  await send(engine, 'Which flour?', id);
  await engine.idle();
  const path = `attachments/group-${group.id}/${files[0].id}.txt`;
  assert.ok(toldWith(world, 'Which flour?').includes(`${path} (flour.txt)`));
  assert.equal(read(join(world, 'data-chat-work', id), path), 'Rye and wheat');
  assert.match(JSON.stringify(talks(world).at(-1)?.args), /Answer like a baker\./);
  await send(engine, 'And for cake?', id);
  await engine.idle();
  assert.equal(toldWith(world, 'And for cake?').includes('flour.txt'), false, 'the session has them already');

  const { error } = await move(engine, id, 'site');
  assert.equal(error, undefined, engine.stderr);
  const [kept] = (await ok(engine, 'state', {})).groups;
  assert.deepEqual([kept.conversationIds, kept.instructions, kept.files.length], [[], 'Answer like a baker.', 1]);
  await ok(engine, 'send', { req: { ...request('And for bread?', id).req, area: 'project', projectId: 'site' } });
  await engine.idle();
  toldWith(world, 'And for bread?');
  assert.doesNotMatch(JSON.stringify(talks(world).at(-1)?.args), /Answer like a baker/);
});

test('a temporary chat has no branches: nothing of it stays', async (t) => {
  const world = worldOf('temporary');
  use(world, { file: 'claude/chat.jsonl', any: true });
  const engine = await started(world, t.after.bind(t));
  const id = await ok(engine, 'start_temporary_chat', {});
  await send(engine, 'Between us', id);
  await engine.idle();
  const messages = (await opened(engine, id)).messages;
  assert.equal(messages.length, 2);
  assert.equal((await engine.call('branch_here', { conversationId: id, messageId: messages[1].id })).error, 'error.messageGone');
  assert.equal((await engine.call('branch', { req: { conversationId: id, messageId: messages[0].id, text: 'Edited', choice: { vendor: 'claude' } } })).error, 'error.messageGone');
  assert.deepEqual((await ok(engine, 'state', {})).conversations, []);
});

test('an edited message and "Branch from here" make versions that find each other, also without the first one', async (t) => {
  const world = worldOf('branches');
  use(world, { file: 'claude/chat.jsonl', any: true });
  const engine = await started(world, t.after.bind(t));
  const { req } = request(ASKED);
  const first = await ok(engine, 'send', { req: { ...req, files: [{ name: 'notes.txt', base64: base64('Look up') }] } });
  await engine.idle();
  await closedPoint(engine, first);
  const before = await opened(engine, first);
  const [question, reply] = before.messages;
  // What the AI made in the chat's folder goes along, and what Faber keeps for itself there does not.
  const folder = join(world, 'data-chat-work', first);
  for (const name of ['pages', '.faber']) mkdirSync(join(folder, name), { recursive: true });
  for (const name of ['pages/sky.html', '.faber/kept.txt']) writeFileSync(join(folder, name), 'made');

  const edited = await ok(engine, 'branch', { req: { conversationId: first, messageId: question.id, text: 'Why is it red at sunset?', choice: { vendor: 'claude' } } });
  await engine.idle();
  const second = await opened(engine, edited);
  assert.deepEqual([second.branchOf, second.messages.length, second.messages[0].text], [{ conversationId: first, messageId: question.id }, 2, 'Why is it red at sunset?']);
  assert.match(second.title, /^↳ /);
  // The file of the message goes again, from the new chat's own folder.
  assert.deepEqual(second.messages[0].attachments, question.attachments);
  assert.equal(read(join(world, 'data-chat-work', edited, 'attachments'), 'notes.txt'), 'Look up');
  assert.match(toldWith(world, 'Why is it red at sunset?'), /notes\.txt/);
  assert.deepEqual(['pages/sky.html', '.faber/kept.txt'].map((name) => read(join(world, 'data-chat-work', edited), name)), ['made', null]);

  const starts = talks(world).length;
  const here = await ok(engine, 'branch_here', { conversationId: first, messageId: reply.id });
  await engine.idle();
  const third = await opened(engine, here);
  assert.deepEqual(third.messages.map((m: { text: string }) => m.text), [question.text, reply.text]);
  assert.deepEqual([third.branchOf, talks(world).length], [{ conversationId: first, messageId: reply.id }, starts], 'nothing was sent');
  assert.deepEqual((await opened(engine, first)).messages, before.messages, 'the first one stays as it was');
  assert.equal((await engine.call('branch', { req: { conversationId: first, messageId: 'gone', text: 'x', choice: { vendor: 'claude' } } })).error, 'error.messageGone');

  // The first one goes: the oldest branch takes its place, and the other hangs from it. Also after a restart.
  await ok(engine, 'remove', { id: first });
  assert.equal(await engine.stop(), 0);
  const again = await started(world, t.after.bind(t));
  assert.equal((await opened(again, edited)).branchOf, undefined);
  assert.equal((await opened(again, here)).branchOf.conversationId, edited);
  assert.equal((await again.call('open', { id: first })).ok, null);
});

test('a chat moved to a project works there from its next message, with its files and what was said', async (t) => {
  const world = worldOf('moved');
  const site = repository(world, 'site', false);
  writeFileSync(join(world, 'data/projects.json'), JSON.stringify([site]));
  use(world, { file: 'claude/chat.jsonl', any: true });
  const engine = await started(world, t.after.bind(t));
  const id = await ok(engine, 'send', { req: { ...request(ASKED).req, files: [{ name: 'notes.txt', base64: base64('Look up') }] } });
  await engine.idle();
  assert.equal((await move(engine, id, 'other')).error, 'error.projectGone');
  const { ok: moved, error } = await move(engine, id, 'site');
  assert.equal(error, undefined, engine.stderr);
  assert.deepEqual([moved.area, moved.projectId, moved.messages.length], ['project', 'site', 2]);
  assert.equal(read(join(world, 'data/attachments', id), 'notes.txt'), 'Look up');
  assert.equal(read(join(world, 'data-chat-work', id, 'attachments'), 'notes.txt'), 'Look up', 'the original stays');

  await ok(engine, 'send', { req: { ...request('And at sunset?', id).req, area: 'project', projectId: 'site' } });
  await engine.idle();
  const told = toldWith(world, 'And at sunset?');
  assert.ok(told.includes(ASKED), 'the new session hears what was said');
  const talk = talks(world).at(-1);
  assert.deepEqual([talk?.cwd.toLowerCase(), talk?.args.includes('--resume')], [site.path.toLowerCase(), false]);
  assert.equal((await engine.call('move_to_project', { id, projectId: 'site' })).error, 'error.moveChat.unavailable');
});

test('a task a conclusion left is sent as the person’s next message, or dismissed with its file, and never when it changed', async (t) => {
  const world = worldOf('tasks');
  const site = repository(world, 'site', false);
  writeFileSync(join(world, 'data/projects.json'), JSON.stringify([site]));
  use(world, { file: 'claude/chat.jsonl', any: true });
  const first = await started(world, t.after.bind(t));
  const id = await ok(first, 'send', { req: { ...request(ASKED).req, area: 'project', projectId: 'site' } });
  await first.idle();
  assert.equal(await first.stop(), 0);
  // As a conclusion leaves them: written to the project's folder and offered on the conversation.
  const tasks = [];
  for (const title of ['Fix the export', 'Name the pages', 'Sort the list']) tasks.push(await writeFollowUp(site.path, { title, done: `${title} is tested` } as never));
  const file = join(world, 'data/conversations', `${id}.json`);
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), followUps: tasks }));
  const [send, dismissed, changed] = tasks.map((task) => task.file) as [string, string, string];

  const engine = await started(world, t.after.bind(t));
  await ok(engine, 'follow_up', { id, file: dismissed, dismiss: true });
  assert.deepEqual([existsSync(join(site.path, dismissed)), (await opened(engine, id)).messages.length], [false, 2]);
  writeFileSync(join(site.path, changed), 'Something else');
  for (const dismiss of [true, false]) assert.equal((await engine.call('follow_up', { id, file: changed, dismiss })).error, 'error.followUp.changed');
  assert.equal(read(site.path, changed), 'Something else');

  await ok(engine, 'follow_up', { id, file: send, dismiss: false });
  await engine.idle();
  const { messages } = await opened(engine, id);
  assert.equal(messages.length, 4);
  assert.match(messages[2].text, /Fix the export/);
  assert.equal(messages[3].status, 'done');
  assert.match(toldWith(world, 'Fix the export'), /Fix the export/);
});
