// What a turn leaves in the record beside its words: long inputs as previews, the pages it wrote as answers, and the mode it ran
// in. And what the person's own send does to a temporary chat left open.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { rename } from 'node:fs/promises';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { Conversation, Message, ToolUse } from '../../../src/shared/model.ts';
import { settle } from '../../../src/store/messages.ts';
import { transcriptStore } from '../../../src/store/transcript.ts';
import { temporaryFolder } from '../temp.ts';
import { type DeskOptions, openDesk, settled, until } from './support/desk.ts';

const LONG = 'a line of the file\n'.repeat(2_000);
const opened = async (t: TestContext, options: Partial<DeskOptions> = {}) => {
  // Closed before its folder goes: a turn holds the folder it works in.
  let desk: Awaited<ReturnType<typeof openDesk>> | undefined;
  t.after(() => desk?.engine.stop());
  const folder = temporaryFolder('turn-records');
  desk = await openDesk({ folder, ...options });
  const transcripts = transcriptStore(join(folder, 'transcripts'));
  Object.assign(desk.s.store, { archive: { transcripts } });
  const step = (id: string, call: string): ToolUse | undefined => desk.s.conversations.get(id)?.messages.flatMap((m) => m.tools ?? []).find((tool) => tool.id === call);
  const whole = async (id: string, call: string): Promise<unknown> => {
    const { detail } = step(id, call) ?? {};
    return detail && JSON.parse(await transcripts.readDetail(id, call, detail.pages, detail.bytes));
  };
  return { ...desk, folder, step, whole };
};
const DONE = { type: 'done', ok: true, reason: '', inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0, incomplete: false } as const;

test('a step that began with a long text keeps a preview, and the whole is on the disk', async (t) => {
  const { says, working, step, whole, s, told } = await opened(t);
  const { id } = await working('project');
  const input = { file_path: 'notes.txt', content: LONG };
  says(id, { type: 'tool', id: 'write', name: 'Write', input });
  says(id, { type: 'tool', id: 'read', name: 'Read', input: { file_path: 'notes.txt' } });
  await until(() => step(id, 'write')?.detail);
  assert.ok(JSON.stringify(step(id, 'write')?.input).length < 1_000);
  assert.equal(step(id, 'write')?.change?.added, 2_000, 'what it changed was read from the whole');
  assert.deepEqual(await whole(id, 'write'), input);
  assert.deepEqual([step(id, 'read')?.input, step(id, 'read')?.detail], [{ file_path: 'notes.txt' }, undefined]);
  // Its answer comes to the same step.
  says(id, { type: 'toolResult', id: 'write', ok: true, declined: false, text: 'ok', parts: [] });
  assert.deepEqual([step(id, 'write')?.ok, step(id, 'write')?.detail !== undefined], [true, true]);
  s.turns.show(id, s.turns.current(id)?.reply ?? '', true);
  assert.ok(!JSON.stringify(told.at(-1)).includes(LONG.slice(0, 5_000).replaceAll('\n', '\\n')), 'the screen gets the preview');
});

test('a conversation from before keeps its long steps as previews too, once the person opens it', async (t) => {
  const disk = new Map<string, Conversation>();
  const tool = { id: 'old', name: 'Write', input: { file_path: 'a.txt', content: LONG }, ok: true } as ToolUse;
  const said = [{ id: 'u', role: 'user', text: 'Write it', at: 1 }, { id: 'a', role: 'assistant', text: 'Done', at: 2, status: 'done', tools: [tool] }] as Message[];
  disk.set('c', { id: 'c', title: 'Old', area: 'chat', createdAt: 1, updatedAt: 2, sessions: {}, messages: said } as unknown as Conversation);
  const { call, step, whole, s } = await opened(t, { disk });
  await call('open', { id: 'c' });
  await until(() => step('c', 'old')?.detail);
  assert.ok(JSON.stringify(step('c', 'old')?.input).length < 1_000);
  assert.deepEqual(await whole('c', 'old'), tool.input);
  await s.conversations.saved('c');
  assert.ok(disk.get('c')?.messages[1]?.tools?.[0]?.detail, 'the file is lighter as well');
});

test('every long step of one earlier reply becomes a preview, not only its first', async (t) => {
  const inputs = ['one', 'two', 'three'].map((name) => ({ file_path: `${name}.txt`, content: name + LONG }));
  const tools = inputs.map((input, i) => ({ id: `old${i}`, name: 'Write', input, ok: true })) as ToolUse[];
  const words = (id: string): Message => ({ id, role: 'user', text: id, at: 3 });
  const messages = [{ id: 'a', role: 'assistant', text: 'Done', at: 2, status: 'done', tools }, words('then'), words('and'), words('last')] as Message[];
  const disk = new Map([['c', { id: 'c', title: 'Old', area: 'chat', createdAt: 1, updatedAt: 2, sessions: {}, messages } as unknown as Conversation]]);
  const { call, step, whole, s } = await opened(t, { disk });
  // As the store gives it: what no longer changes is frozen, and changing it makes a copy.
  settle((await s.conversations.open('c')).messages as Message[]);
  await call('open', { id: 'c' });
  await until(() => step('c', 'old2')?.detail);
  assert.deepEqual(await Promise.all(['old0', 'old1', 'old2'].map((id) => whole('c', id))), inputs);
});

test('a page the turn wrote is kept with its reply, as it was, and the folder is let go at the end', async (t) => {
  const { says, working, s, project, step, folder } = await opened(t);
  const { id, turn } = await working('project');
  const page = join(project, 'page.html');
  const files = () => s.conversations.get(id)?.messages.find((m) => m.id === turn.reply)?.visualFiles?.map((f) => [f.path, f.kind, f.source]);
  const writes = (call: string, path: string, ok = true): void => {
    says(id, { type: 'tool', id: call, name: 'Write', input: { file_path: path, content: '' } });
    says(id, { type: 'toolResult', id: call, ok, declined: false, text: '', parts: [] });
  };
  writeFileSync(page, '<p>One</p>');
  writeFileSync(join(project, 'plain.txt'), 'no page');
  writeFileSync(join(project, 'broken.html'), '<p>Refused</p>');
  writes('refused', join(project, 'broken.html'), false);
  writes('plain', join(project, 'plain.txt'));
  writes('one', page);
  await until(() => files()?.length === 1);
  writeFileSync(page, '<p>Two</p>');
  writes('two', page);
  // The end does not wait, and nothing of the turn is lost.
  says(id, DONE);
  await until(() => files()?.length === 2);
  assert.deepEqual(files(), [['page.html', 'html', '<p>One</p>'], ['page.html', 'html', '<p>Two</p>']]);
  assert.equal(step(id, 'two')?.ok, true);
  await settled();
  await rename(project, join(folder, 'moved'));
});

test('the folder of a reply is let go when its conversation is deleted in the middle of it', async (t) => {
  const { working, call, s, project, folder } = await opened(t);
  const { id } = await working('project');
  await call('remove', { id, discard: true });
  assert.equal(s.conversations.get(id), undefined);
  // A folder somebody holds cannot be moved.
  let moved = false;
  for (let tries = 0; !moved && tries < 100; tries += 1) {
    await settled();
    moved = await rename(project, join(folder, 'moved')).then(() => true, () => false);
  }
  assert.ok(moved);
});

test('a turn that ran in another mode than the one asked for says so on its reply', async (t) => {
  for (const [vendor, note] of [['claude', 'mode.fallback.auto'], ['local', 'mode.fallback.local']] as const) {
    const { working, lastOf, live, mode, says, s } = await opened(t, { vendor });
    mode.now = 'auto';
    const { id } = await working();
    assert.equal(lastOf(id).mode, undefined);
    live.set(id, { ...live.get(id)!, runs: 'ask' });
    says(id, DONE);
    await until(() => !s.turns.current(id));
    await s.turns.sendByItself(id, 'Go on.', { why: 'wake.asked' });
    await until(() => lastOf(id).mode === note);
  }
});

test('what the person sends closes a temporary chat left open elsewhere, and what an agent sends does not', async (t) => {
  const { call, s } = await opened(t);
  const request = { area: 'chat', text: 'Hello', images: [], files: [], choice: { vendor: 'claude' } } as const;
  const temporary = (await call('start_temporary_chat', {})) as string;
  await s.turns.send(request as never);
  assert.ok(s.conversations.get(temporary), 'an agent never closes what the person has open');
  await call('send', { req: { ...request, conversationId: temporary } as never, access: null });
  assert.ok(s.conversations.get(temporary), 'its own message leaves it open');
  await call('send', { req: request as never, access: null });
  assert.equal(s.conversations.get(temporary), undefined);
});

test('the row of a project that is paused says that this is why it waits', async (t) => {
  const { working, s } = await opened(t);
  const { id } = await working('project');
  const why = () => s.turns.running().items.find((item) => item.conversationId === id)?.stallDiagnosis?.missingOrBlocker;
  assert.notEqual(why(), 'reason.project.paused');
  await s.projects.edit('p', (p) => ({ ...p, paused: true }));
  await settled();
  assert.equal(why(), 'reason.project.paused');
  await s.projects.edit('p', ({ paused: _, ...p }) => p);
  await settled();
  assert.notEqual(why(), 'reason.project.paused');
});
