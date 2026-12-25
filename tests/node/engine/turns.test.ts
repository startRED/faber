import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import type { ModuleFactory } from '../../../src/contract/ports.ts';
import { contextMessages, newMessage } from '../../../src/core/model.ts';
import { unheard } from '../../../src/engine/turns/history.ts';
import type { SendRequest } from '../../../src/shared/engine.ts';
import type { Message, Vendor } from '../../../src/shared/model.ts';
import { type DeskOptions, keyOf, openDesk, settled } from './support/desk.ts';
import { standIns } from './support/modules.ts';

const deskOf = async (t: TestContext, options: Partial<DeskOptions> = {}) => {
  const folder = await mkdtemp(join(process.env['FABER_TEST_TMP'] ?? tmpdir(), 'turns-'));
  const desk = await openDesk({ folder, ...options });
  t.after(async () => {
    await desk.engine.stop();
    await rm(folder, { recursive: true, force: true, maxRetries: 5 });
  });
  return desk;
};
const asks = (text: string, more: Partial<SendRequest> = {}): SendRequest => ({ area: 'chat', text, images: [], files: [], choice: { vendor: 'claude' }, ...more }) as SendRequest;
type Desk = Awaited<ReturnType<typeof deskOf>>;
const sent = ({ commands }: Desk) => commands.flatMap(({ command }) => (command.kind === 'send' || command.kind === 'steer' ? [command.turn.text] : []));
const ends = (desk: Desk, id: string): void => desk.says(id, { type: 'done', ok: true, reason: '', inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0, incomplete: false } as never);

test('the first save of a conversation already has its title, and a save that fails leaves none', async (t) => {
  const desk = await deskOf(t);
  desk.failing.saves = true;
  assert.equal(await keyOf(desk.s.turns.send(asks('Plan the garden'))), 'error.chat.saveFailed');
  assert.deepEqual(desk.s.conversations.listed(), []);
  desk.failing.saves = false;
  const id = await desk.s.turns.send(asks('Plan the garden'));
  // The clock stands still, so nothing but the first save has reached the disk.
  assert.deepEqual([desk.disk.get(id)?.title, desk.disk.get(id)?.messages.length], ['Plan the garden', 2]);
});

test('a new conversation starts at the level sent with it, in its first save, and one under way keeps its own', async (t) => {
  const desk = await deskOf(t);
  const id = (await desk.call('send', { req: asks('Look only'), access: 'plan' })) as string;
  const { access } = desk.disk.get(id) ?? {};
  assert.equal(access?.level, 'plan');
  assert.ok(access?.epoch && access.revision, 'no earlier grant or plan card counts under it');
  assert.equal(desk.live.get(id)?.permissions, 'plan');
  await desk.call('send', { req: asks('And now?', { conversationId: id }), access: 'dontAsk' });
  assert.equal(desk.s.approvals.mode(id), 'plan');
});

test('an account that may not serve is not spent on: the reply says why', async (t) => {
  const asked: unknown[] = [];
  const routing: ModuleFactory<'routing'> = (s) => {
    const { port } = (standIns.routing as ModuleFactory<'routing'>)(s);
    return { port: { ...port, fallback: () => ({ vendor: 'claude', model: null, effort: 'medium', reason: 'reason.chosen', pace: null }), whyNot: (...what) => (asked.push(what), 'error.billedPerUse') } };
  };
  const desk = await deskOf(t, { replaced: { routing } });
  assert.equal(await keyOf(desk.s.turns.send(asks('Hello'))), 'error.billedPerUse');
  const [{ messages } = { messages: [] as Message[] }] = [...desk.s.conversations.loaded()];
  assert.deepEqual([messages.at(-1)?.status, messages.at(-1)?.error, desk.commands.length], ['error', 'error.billedPerUse', 0]);
  assert.deepEqual(asked, [['claude', undefined, true, 'turn']], 'the person picked it');
});

test('nothing starts while an update holds new work or a rewind has the folder', async (t) => {
  const held = { tools: false, rewind: false };
  const changes: ModuleFactory<'changes'> = (s) => ({ port: { ...(standIns.changes as ModuleFactory<'changes'>)(s).port, blocked: () => held.rewind } });
  const desk = await deskOf(t, { replaced: { changes, tools: () => ({ port: { busy: () => held.tools } as never }) } });
  held.tools = true;
  assert.equal(await keyOf(desk.s.turns.send(asks('Hello'))), 'error.update.activeOperations');
  assert.deepEqual([...desk.s.conversations.loaded()], []);
  held.tools = false;
  const { id } = await desk.working();
  ends(desk, id);
  await settled();
  const before = sent(desk).length;
  held.rewind = true;
  assert.equal(await keyOf(desk.s.turns.send(asks('And?', { conversationId: id }))), 'error.rewind.busy');
  assert.equal(await keyOf(desk.s.turns.sendByItself(id, 'Go on.', { why: 'wake.asked' })), 'error.rewind.busy');
  assert.deepEqual([sent(desk).length, desk.s.conversations.get(id)?.queued ?? []], [before, []], 'whoever sent it tries again');
});

test('a goal with no money left goes on only with a plan the person approved', async (t) => {
  const desk = await deskOf(t, { replaced: { goals: () => ({ port: { outOfMoney: () => true, spent: () => {} } }) } });
  const { id } = desk.s.conversations.create({ area: 'project', projectId: 'p', goalFix: 'p', choice: { vendor: 'claude' } });
  assert.equal(await keyOf(desk.s.turns.sendByItself(id, 'Fix it.', { why: 'wake.asked' })), 'reason.goal.cap');
  assert.equal(desk.commands.length, 0);
  assert.equal(await keyOf(desk.s.turns.sendByItself(id, 'Go ahead.', { why: 'wake.approvedPlan' })), 'ok');
  assert.equal(sent(desk).length, 1);
});

test('a paused project starts nothing by itself', async (t) => {
  const desk = await deskOf(t);
  const { id } = await desk.working('project');
  ends(desk, id);
  await settled();
  await desk.s.projects.edit('p', (p) => ({ ...p, paused: true }));
  assert.equal(await keyOf(desk.s.turns.sendByItself(id, 'Go on.', { why: 'wake.keepGoing' })), 'reason.project.paused');
});

test('an approved plan goes ahead of the messages that wait, and out after a Stop', async (t) => {
  const desk = await deskOf(t);
  const { id } = await desk.working('chat');
  await desk.call('send', { req: asks('Later', { conversationId: id }), access: null });
  await desk.call('time_queued', { id, turnId: desk.s.conversations.get(id)?.queued?.[0]?.id ?? '', after: true });
  await desk.call('interrupt', { id });
  await desk.s.turns.sendByItself(id, 'Go ahead with the plan.', { why: 'wake.approvedPlan' });
  assert.deepEqual(desk.s.conversations.get(id)?.queued?.map((q) => q.text), ['Go ahead with the plan.', 'Later']);
  desk.says(id, { type: 'done', ok: false, reason: '', inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0, incomplete: false } as never);
  await settled();
  assert.ok(sent(desk).at(-1)?.startsWith('Go ahead with the plan.'));
  assert.deepEqual(desk.s.conversations.get(id)?.queued?.map((q) => q.text), ['Later']);
});

test('each turn names the language the person writes in, also one that joins a running turn', async (t) => {
  const desk = await deskOf(t);
  const id = await desk.s.turns.send(asks('Corrija o erro de login para mim'));
  assert.match(sent(desk)[0] ?? '', /^Corrija o erro de login para mim\n\n\(From Faber, not the person: the person writes in Brazilian Portuguese\./);
  desk.says(id, { type: 'started', sessionId: 's', model: 'claude-opus-5-6' } as never);
  desk.says(id, { type: 'mainIdle' } as never);
  await desk.s.turns.send(asks('Please check the menu too', { conversationId: id }));
  assert.equal(sent(desk).at(-1), 'Please check the menu too', 'decided by its own words');
});

test('an account hears what a model on this PC answered since its own last turn, and nothing it already knows', () => {
  let at = 0;
  const say = (role: 'user' | 'assistant', text: string, vendor?: Vendor, more: Partial<Message> = {}): Message => ({ ...newMessage(`m${(at += 1)}`, role, text, at), ...(vendor && { vendor, status: 'done' }), ...more });
  const heard = [say('user', 'one'), say('assistant', 'first', 'claude')];
  const here = [say('user', 'two'), say('assistant', 'local', 'local')];
  assert.deepEqual(unheard([...heard, ...here], 'claude').map((m) => m.text), ['two', 'local']);
  assert.deepEqual(unheard(heard, 'claude'), []);
  assert.deepEqual(unheard([...heard, say('user', 'two'), say('assistant', 'x', 'codex')], 'claude'), [], 'only when a model on this PC took part');
  const failed = [say('user', 'three'), say('assistant', '', 'claude', { status: 'error' })];
  assert.deepEqual(unheard([...heard, ...here, ...failed], 'claude').map((m) => m.text), ['two', 'local', 'three', ''], 'a turn that failed before its first word carried nothing');
  assert.equal(contextMessages({ messages: heard } as never).length, 2);
});

test('a draft whose first message could not be saved takes its title from the one that is', async (t) => {
  const desk = await deskOf(t);
  const { id } = desk.s.conversations.create({ area: 'chat' });
  desk.failing.saves = true;
  assert.equal(await keyOf(desk.s.turns.send(asks('Plan the garden', { conversationId: id }))), 'error.chat.saveFailed');
  desk.failing.saves = false;
  await desk.s.turns.send(asks('Paint the fence', { conversationId: id }));
  assert.equal(desk.disk.get(id)?.title, 'Paint the fence');
});

test('while a turn runs, what may not start is refused and never waits in the queue', async (t) => {
  const desk = await deskOf(t, { replaced: { goals: () => ({ port: { outOfMoney: (id) => desk.s.conversations.get(id)?.messages.length !== 0, spent: () => {} } }) } });
  const { id } = await desk.working('project', { goalFix: 'p' });
  assert.equal(await keyOf(desk.s.turns.sendByItself(id, 'Fix more.', { why: 'wake.keepGoing' })), 'reason.goal.cap');
  assert.equal(await keyOf(desk.s.turns.send(asks('/research the soil', { conversationId: id }))), 'error.host.notPorted');
  assert.deepEqual(desk.s.conversations.get(id)?.queued ?? [], []);
});

test('an approved plan is the next turn, before a message told to wait for the end', async (t) => {
  const desk = await deskOf(t);
  const { id } = await desk.working();
  await desk.s.turns.send(asks('Later', { conversationId: id }));
  await desk.call('time_queued', { id, turnId: desk.s.conversations.get(id)?.queued?.[0]?.id ?? '', after: true });
  await desk.s.turns.sendByItself(id, 'Go ahead with the plan.', { why: 'wake.approvedPlan' });
  ends(desk, id);
  await settled();
  assert.ok(sent(desk).at(-1)?.startsWith('Go ahead with the plan.'));
});
