import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import type { ModuleFactory, Routing, Services } from '../../../src/contract/ports.ts';
import { contextMessages, newMessage } from '../../../src/core/model.ts';
import { notPorted } from '../../../src/engine/not_ported.ts';
import { copiesWith } from '../../../src/engine/copies.ts';
import { mayRunOf } from '../../../src/engine/routing/may_run.ts';
import { overloadOf } from '../../../src/engine/overload.ts';
import { BOUND } from '../../../src/engine/silence.ts';
import { Fail } from '../../../src/shared/failure.ts';
import { unheard } from '../../../src/engine/turns/history.ts';
import type { SendRequest } from '../../../src/shared/engine.ts';
import type { Message, Vendor } from '../../../src/shared/model.ts';
import { repository } from '../projects/repo.ts';
import { type DeskOptions, keyOf, openDesk, settled, until } from './support/desk.ts';
import { standIns } from './support/modules.ts';
import { quietChanges, quietCopies, quietGoals } from './support/quiet.ts';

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
  assert.deepEqual([desk.s.conversations.listed(), [...desk.s.conversations.loaded()]], [[], []]);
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

test('a branch that goes on from the session of the AI itself never says that its history was sent again', async (t) => {
  const uuid = '0f0f0f0f-1111-4222-8333-444444444444';
  for (const [nativeFork, note] of [[{ vendor: 'claude', point: { session: uuid, cursor: { entry: uuid, turn: null } } }, undefined], [undefined, 'note.historyResent']] as const) {
    const desk = await deskOf(t);
    const { id } = desk.s.conversations.create({ area: 'chat', choice: { vendor: 'claude' } });
    desk.s.conversations.append(id, [newMessage('q', 'user', 'Plan the garden', 1), { ...newMessage('a', 'assistant', 'Roses first.', 2), vendor: 'claude', status: 'done' }]);
    if (nativeFork) desk.s.conversations.edit(id, 'sessions', (c) => void (c.nativeFork = nativeFork));
    await desk.s.turns.send(asks('And the pond?', { conversationId: id }));
    assert.equal(desk.lastOf(id).note, note);
  }
});

test('an account that may not serve is not spent on: the reply says why', async (t) => {
  const asked: unknown[] = [];
  const routing: ModuleFactory<'routing'> = (s) => {
    const { port } = (standIns.routing as ModuleFactory<'routing'>)(s);
    return { port: { ...port, fallback: () => ({ vendor: 'claude', model: 'claude-opus-5-6', effort: 'medium', reason: 'reason.chosen', pace: null }), whyNot: (...what) => (asked.push(what), 'error.billedPerUse') } };
  };
  const desk = await deskOf(t, { replaced: { routing } });
  assert.equal(await keyOf(desk.s.turns.send(asks('Hello'))), 'error.billedPerUse');
  const [{ id, messages } = { id: '', messages: [] as Message[] }] = [...desk.s.conversations.loaded()];
  assert.deepEqual([messages.at(-1)?.status, messages.at(-1)?.error, desk.commands.length], ['error', 'error.billedPerUse', 0]);
  assert.deepEqual(asked, [['claude', 'claude-opus-5-6', true, 'turn', { conversation: id, reply: messages.at(-1)?.id }]], 'the person picked it, and what they approved for this reply counts');
});

test('nothing starts while an update holds new work or a rewind has the folder', async (t) => {
  const held = { rewind: false };
  const changes: ModuleFactory<'changes'> = (s) => ({ port: { ...(standIns.changes as ModuleFactory<'changes'>)(s).port, blocked: () => held.rewind } });
  const desk = await deskOf(t, { replaced: { changes, tools: () => ({ port: { busy: () => true } as never }) } });
  desk.s.news.say('held', { on: true });
  assert.equal(await keyOf(desk.s.turns.send(asks('Hello'))), 'error.update.activeOperations');
  assert.deepEqual([...desk.s.conversations.loaded()], []);
  desk.s.news.say('held', { on: false });
  const { id } = await desk.working();
  ends(desk, id);
  await settled();
  const before = sent(desk).length;
  held.rewind = true;
  assert.equal(await keyOf(desk.s.turns.send(asks('And?', { conversationId: id }))), 'error.rewind.busy');
  assert.equal(await keyOf(desk.s.turns.sendByItself(id, 'Go on.', { why: 'wake.asked' })), 'error.rewind.busy');
  assert.deepEqual([sent(desk).length, desk.s.conversations.get(id)?.queued ?? []], [before, []], 'whoever sent it tries again');
});

test('the brief an agent began a conversation with never counts as the person’s own choice', async (t) => {
  const asked: boolean[] = [];
  const routing: ModuleFactory<'routing'> = (s) => {
    const { port } = (standIns.routing as ModuleFactory<'routing'>)(s);
    return { port: { ...port, whyNot: (_vendor, _model, byHand) => (asked.push(byHand), null) } };
  };
  const desk = await deskOf(t, { replaced: { routing } });
  for (const startedBy of ['lead', undefined]) {
    const { id } = desk.s.conversations.create({ area: 'project', projectId: 'p', ...(startedBy ? { startedBy } : {}) });
    for (const text of ['Fix it.', 'And this too.']) {
      await desk.s.turns.send(asks(text, { conversationId: id }));
      await until(() => desk.s.turns.current(id)?.sid);
      ends(desk, id);
    }
  }
  assert.deepEqual(asked, [false, false, false, true, true, true, true, true, true], 'before each start and right before each send, and for the brief after its wait for memory too');
});

test('a goal with no money left goes on only with a plan the person approved', async (t) => {
  const desk = await deskOf(t, { replaced: { goals: () => ({ port: { ...quietGoals, outOfMoney: () => true } }) } });
  const { id } = desk.s.conversations.create({ area: 'project', projectId: 'p', goalFix: 'p', choice: { vendor: 'claude' } });
  assert.equal(await keyOf(desk.s.turns.sendByItself(id, 'Fix it.', { why: 'wake.asked' })), 'reason.goal.cap');
  assert.equal(desk.commands.length, 0);
  assert.equal(await keyOf(desk.s.turns.sendByItself(id, 'Go ahead.', { why: 'wake.approvedPlan' })), 'ok');
  assert.equal(sent(desk).length, 1);
});

/** A conversation that fixes a goal, whose turn runs a step, with a report of another one in its queue. */
const reported = async (t: TestContext) => {
  const desk = await deskOf(t, { replaced: { goals: (s) => ({ port: { ...quietGoals, outOfMoney: () => desk.around.capped, capped: (id) => {
    s.conversations.message(id, s.conversations.get(id)?.messages.findLast((m) => m.role === 'assistant')?.id ?? '', (m) => void (m.halt = 'reason.goal.cap'));
  } } }) } });
  const { id } = await desk.working('project', { goalFix: 'p' });
  // The desk's sessions carry no effort of their own: this one runs at the conversation's, as a real one does.
  Object.assign(desk.s.sessions.live(id) ?? {}, { effort: desk.s.conversations.get(id)?.choice?.effort });
  desk.says(id, { type: 'tool', id: 'step', name: 'Read', input: { file_path: 'a.txt' } });
  await desk.s.turns.sendByItself(id, 'The part is done.', { why: 'wake.childDone' });
  const stepEnds = (): void => desk.says(id, { type: 'toolResult', id: 'step', ok: true, declined: false, text: 'one', parts: [] });
  const queued = (): string[] => (desk.s.conversations.get(id)?.queued ?? []).map((q) => q.text);
  return { desk, id, stepEnds, queued };
};
test('a report joins the running turn only while a turn nobody sent by hand may be paid for', async (t) => {
  for (const [why, stop, joins] of [
    ['nothing against it', () => {}, true],
    ['the money of the goal is out', (d) => void (d.around.capped = true), false],
    ['the account is billed by use', (d) => void Object.assign(d.s.routing, { whyNot: (_v: Vendor, _m: string, byHand: boolean) => (byHand ? null : 'error.billedPerUse') }), false],
  ] as [string, (d: Desk) => void, boolean][]) {
    const { desk, stepEnds, queued } = await reported(t);
    stop(desk);
    stepEnds();
    await settled();
    assert.deepEqual([sent(desk).length, queued().length], [joins ? 2 : 1, 1], why);
  }
});

test('a report with no money left is dropped with a word on the last reply, and what the person wrote behind it goes out', async (t) => {
  const { desk, id, stepEnds, queued } = await reported(t);
  desk.around.capped = true;
  stepEnds();
  await desk.s.turns.send(asks('My own message', { conversationId: id, area: 'project', projectId: 'p' }));
  const reply = desk.lastOf(id).id;
  assert.deepEqual(queued(), ['The part is done.', 'My own message']);
  ends(desk, id);
  await settled();
  assert.deepEqual([queued(), sent(desk).at(-1)?.includes('My own message')], [[], true]);
  assert.equal(desk.s.conversations.get(id)?.messages.find((m) => m.id === reply)?.halt, 'reason.goal.cap');
});

test('a paused project starts nothing by itself', async (t) => {
  const desk = await deskOf(t);
  const { id } = await desk.working('project');
  ends(desk, id);
  await settled();
  await desk.s.projects.edit('p', (p) => ({ ...p, paused: true }));
  assert.equal(await keyOf(desk.s.turns.sendByItself(id, 'Go on.', { why: 'wake.keepGoing' })), 'reason.project.paused');
});

test('the chip changes what the person has waiting too, and refuses an AI Faber does not know', async (t) => {
  const desk = await deskOf(t);
  const { id } = await desk.working('chat');
  await desk.call('send', { req: asks('Later', { conversationId: id }), access: null });
  await desk.s.turns.sendByItself(id, 'A report.', { why: 'wake.childDone' });
  const held = () => desk.s.conversations.get(id)?.queued?.map((q) => [q.text, q.choice]);
  const nobody = { vendor: 'nobody' as Vendor };
  const before = held();
  assert.equal(await keyOf(desk.call('set_choice', { id, choice: nobody })), 'error.noSubscription');
  assert.equal(await keyOf(desk.call('set_choice', { id: 'gone', choice: nobody })), 'error.noSubscription', 'before it looks for the conversation');
  assert.deepEqual([desk.s.conversations.get(id)?.choice?.vendor, held()], ['claude', before]);
  const said = desk.told.length;
  await desk.call('set_choice', { id, choice: { vendor: 'codex', model: 'gpt-6' } });
  const chosen = { vendor: 'codex', model: 'gpt-6', effort: 'medium' };
  assert.deepEqual([desk.s.conversations.get(id)?.choice, held()], [chosen, [['Later', chosen], before?.[1]]], 'what Faber queued reads the choice when it starts');
  assert.ok(desk.told.slice(said).some((e) => e.type === 'queue'));
  await desk.call('set_choice', { id, choice: { vendor: 'auto', effort: 'high' } });
  assert.deepEqual(desk.s.conversations.get(id)?.choice, { vendor: 'auto' });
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
  await until(() => sent(desk).at(-1)?.startsWith('Go ahead with the plan.'));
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

test('a reply names the model it asked for only while another one answers', async (t) => {
  const desk = await deskOf(t);
  const id = await desk.s.turns.send(asks('Hello', { choice: { vendor: 'claude', model: 'claude-sonnet-5-6' } }));
  const says = (model: string) => (desk.says(id, { type: 'started', sessionId: 's', model } as never), desk.lastOf(id));
  assert.equal(says('claude-opus-5-6').askedModel, 'claude-sonnet-5-6');
  assert.equal('askedModel' in says('claude-sonnet-5-6'), false, 'Antigravity says its own model first');
  says('claude-opus-5-6');
  ends(desk, id);
  await settled();
  Object.assign(desk.s.sessions.live(id) ?? {}, { model: 'claude-opus-5-6' });
  await desk.s.turns.send(asks('And now?', { conversationId: id, choice: { vendor: 'claude', model: 'claude-sonnet-5-6' } }));
  assert.deepEqual([desk.lastOf(id).model, desk.lastOf(id).askedModel], ['claude-opus-5-6', undefined], 'a session at work says its model once');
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
  const desk = await deskOf(t, { replaced: { goals: () => ({ port: { ...quietGoals, outOfMoney: (id) => desk.s.conversations.get(id)?.messages.length !== 0 } }) } });
  const { id } = await desk.working('project', { goalFix: 'p' });
  assert.equal(await keyOf(desk.s.turns.sendByItself(id, 'Fix more.', { why: 'wake.keepGoing' })), 'reason.goal.cap');
  assert.equal(await keyOf(desk.s.turns.send(asks('/research ', { conversationId: id }))), 'error.research.question');
  assert.deepEqual(desk.s.conversations.get(id)?.queued ?? [], []);
});

test('an approved plan is the next turn, before a message told to wait for the end', async (t) => {
  const desk = await deskOf(t);
  const { id } = await desk.working();
  await desk.s.turns.send(asks('Later', { conversationId: id }));
  await desk.call('time_queued', { id, turnId: desk.s.conversations.get(id)?.queued?.[0]?.id ?? '', after: true });
  await desk.s.turns.sendByItself(id, 'Go ahead with the plan.', { why: 'wake.approvedPlan' });
  ends(desk, id);
  await until(() => sent(desk).at(-1)?.startsWith('Go ahead with the plan.'));
});

const PICK = { vendor: 'claude', model: 'claude-opus-5-6', effort: 'medium', reason: 'reason.chosen', pace: null } as const;
/** The stand-in for the routing with some of its answers changed. */
const routed = (more: Partial<Routing>): ModuleFactory<'routing'> => (s) => ({ port: { ...(standIns.routing as ModuleFactory<'routing'>)(s).port, ...more } });

test('history notices follow the routed account', async (t) => {
  const desk = await deskOf(t, { replaced: { routing: routed({ fallback: () => ({ ...PICK, vendor: 'codex', model: null }), route: async () => PICK }) } });
  for (const vendor of ['claude', 'codex'] as const) {
    const { id } = desk.s.conversations.create({ area: 'chat', choice: { vendor: 'auto' } });
    desk.s.conversations.append(id, [newMessage('q', 'user', 'Garden', 1), { ...newMessage('a', 'assistant', 'Roses', 2), vendor, status: 'done' }]);
    await desk.s.turns.send(asks('And the pond?', { conversationId: id, choice: { vendor: 'auto' } }));
    await settled();
    assert.equal(desk.lastOf(id).note, vendor === 'claude' ? 'note.historyResent' : undefined);
  }
});

test('Auto is asked for every turn, not only the first, and picks for the project of the conversation', async (t) => {
  const asked: string[] = [];
  const projects: unknown[] = [];
  const route: Routing['route'] = async ({ text }) => (asked.push(text), { ...PICK, effort: asked.length === 1 ? 'medium' : 'high', reason: 'reason.autoDefault' });
  const desk = await deskOf(t, { replaced: { routing: routed({ route, fallback: (_choice, _area, project) => (projects.push(project), PICK) }) } });
  const auto = { area: 'project', projectId: 'p', choice: { vendor: 'auto' } } as const;
  const id = await desk.s.turns.send(asks('First', auto));
  await settled();
  ends(desk, id);
  await desk.s.turns.send(asks('Second', { ...auto, conversationId: id }));
  await settled();
  const last = desk.s.conversations.get(id)?.messages.at(-1);
  assert.deepEqual([asked, projects], [['First', 'Second'], ['p', 'p']]);
  assert.deepEqual([last?.effort, last?.acts?.filter((act) => act.kind === 'route').length], ['high', 1], 'the reply says who picked');
});

test('a turn in Auto that cannot start says why on its reply, and the message is not sent again', async (t) => {
  const desk = await deskOf(t, { replaced: { routing: routed({ route: async () => Promise.reject(new Fail('error.access.noAi')) }) } });
  const id = await desk.s.turns.send(asks('Hello', { choice: { vendor: 'auto' } }));
  await settled();
  const last = desk.s.conversations.get(id)?.messages.at(-1);
  assert.deepEqual([last?.status, last?.error, desk.commands.length], ['error', 'error.access.noAi', 0]);
});

test('a turn with no quota left goes to whoever can take it, and otherwise says so', async (t) => {
  const moves: string[] = [];
  let takes = true;
  const recover: Routing['recover'] = async (_id, reply) => {
    moves.push(reply);
    if (!takes) throw new Fail('error.quotaOut');
    return true;
  };
  const desk = await deskOf(t, { replaced: { routing: routed({ fallback: () => PICK, whyNot: () => 'error.quotaOut', recover }) } });
  const id = await desk.s.turns.send(asks('Hello'));
  const last = () => desk.s.conversations.get(id)?.messages.at(-1);
  assert.deepEqual([last()?.status, moves], ['streaming', [last()?.id]], 'the reply waits for the account that takes it');
  takes = false;
  assert.equal(await keyOf(desk.s.turns.send(asks('Hello again'))), 'error.quotaOut');
});

test('an account billed by use is left only when Auto chose it and another one has room', async (t) => {
  let moves = 0;
  let room = true;
  const whyNot: Routing['whyNot'] = (vendor) => (vendor === 'claude' ? 'error.billedPerUse' : room ? null : 'error.quotaOut');
  const desk = await deskOf(t, { replaced: { routing: routed({ fallback: () => PICK, route: async () => PICK, vendors: () => ['claude', 'codex'], whyNot, recover: async () => ((moves += 1), true) }) } });
  assert.equal(await keyOf(desk.s.turns.send(asks('By hand'))), 'error.billedPerUse');
  assert.equal(moves, 0);
  await desk.s.turns.send(asks('By Auto', { choice: { vendor: 'auto' } }));
  await settled();
  assert.equal(moves, 1);
  room = false;
  const id = await desk.s.turns.send(asks('By Auto', { choice: { vendor: 'auto' } }));
  await settled();
  assert.deepEqual([moves, desk.s.conversations.get(id)?.messages.at(-1)?.error], [1, 'error.billedPerUse']);
});

test('what goes on by itself has started when the end of the last turn is told', async (t) => {
  const desk = await deskOf(t);
  const { id } = await desk.working('project');
  const told: string[] = [];
  desk.s.news.on('turnEnded', ({ reply }) => void told.push(reply));
  const first = desk.s.turns.current(id)?.reply;
  await desk.s.turns.send(asks('Next', { conversationId: id, area: 'project', projectId: 'p' }));
  await desk.call('time_queued', { id, turnId: desk.s.conversations.get(id)?.queued?.[0]?.id ?? '', after: true });
  ends(desk, id);
  await settled();
  assert.notEqual(desk.s.turns.current(id)?.reply, first);
  assert.deepEqual(told, [], 'the conversation is still at work');
  ends(desk, id);
  await settled();
  assert.equal(told.length, 1);
});

test('a reply whose CLI says nothing is stopped and says why, and one that finishes in time does not', async (t) => {
  const desk = await deskOf(t);
  desk.around.automatic.add('watch');
  const { id } = await desk.working();
  const stops = () => desk.commands.filter(({ command }) => command.kind === 'interrupt').length;
  for (let at = 0; at < BOUND - 60; at += 30) (desk.clock.tick(30_000), await settled());
  desk.says(id, { type: 'text', text: 'Still here' });
  for (let at = 0; at < BOUND - 60; at += 30) (desk.clock.tick(30_000), await settled());
  assert.equal(stops(), 0, 'a word starts the count again');
  for (let at = 0; at < 120; at += 30) (desk.clock.tick(30_000), await settled());
  assert.equal(stops(), 1);
  desk.says(id, { type: 'done', ok: false, reason: '', inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0, incomplete: false } as never);
  const last = desk.s.conversations.get(id)?.messages.at(-1);
  assert.deepEqual([last?.status, last?.error, desk.s.conversations.get(id)?.stopped], ['stopped', 'reason.silent', undefined]);
});

test('a conversation nobody uses leaves memory, but not while one it started is still there', async (t) => {
  const desk = await deskOf(t);
  const { conversations } = desk.s;
  const lead = await desk.s.turns.send(asks('Lead'));
  ends(desk, lead);
  await settled();
  const { id: child, turn } = await desk.working('chat', { startedBy: lead });
  const rest = async () => {
    for (let at = 0; at < 30; at += 5) {
      desk.clock.tick(5 * 60_000);
      await settled();
    }
  };
  await rest();
  assert.deepEqual([conversations.get(lead) !== undefined, conversations.get(child)?.messages.at(-1)?.id], [true, turn.reply]);
  ends(desk, child);
  await settled();
  await rest();
  assert.deepEqual([conversations.get(lead), conversations.get(child)], [undefined, undefined]);
});

test('while the folder of the next turn is looked at the conversation is taken, and one that cannot start tells the end of the last', async (t) => {
  const desk = await deskOf(t);
  const { id } = await desk.working('project');
  const told: string[] = [];
  desk.s.news.on('turnEnded', ({ reply }) => void told.push(reply));
  const first = desk.s.turns.current(id)?.reply;
  let answer: (folder?: string) => void = () => {};
  Object.assign(desk.s.projects, { folder: () => new Promise((found, gone) => (answer = (folder) => (folder === undefined ? gone(new Fail('error.project.folderGone')) : found(folder)))) });
  // Whoever hears that a turn ended may send the next one, as "Keep going" does.
  const goesOn = desk.s.turns.sendByItself(id, 'Go on.', { why: 'wake.keepGoing' });
  await goesOn;
  ends(desk, id);
  assert.equal(desk.s.turns.busy(id), true);
  assert.deepEqual(told, []);
  answer();
  await settled();
  assert.deepEqual([told, desk.s.turns.busy(id)], [[first], false]);
  await desk.call('remove_queued', { id, turnId: desk.s.conversations.get(id)?.queued?.[0]?.id ?? '' });
  // Nothing is between a send of its own and the mark that the conversation is taken.
  void desk.s.turns.sendByItself(id, 'Again.', { why: 'wake.asked' });
  assert.equal(desk.s.turns.busy(id), true);
  answer(desk.project);
  await settled();
});

test('nothing starts, and nothing joins a queue, while an update of Faber is being put in', async (t) => {
  const desk = await deskOf(t);
  const { id } = await desk.working();
  desk.s.news.say('held', { on: true });
  const count = desk.s.conversations.listed().length;
  for (const more of [{}, { conversationId: id }]) assert.equal(await keyOf(desk.s.turns.send(asks('Hello', more))), 'error.update.activeOperations');
  assert.deepEqual([desk.s.conversations.listed().length, desk.s.conversations.get(id)?.queued ?? []], [count, []]);
  ends(desk, id);
  await settled();
  assert.equal(await keyOf(desk.s.turns.sendByItself(id, 'Go on.', { why: 'wake.asked' })), 'error.update.activeOperations');
  desk.s.news.say('held', { on: false });
  assert.equal(await keyOf(desk.s.turns.send(asks('Hello', { conversationId: id }))), 'ok');
});

test('an AI stops what came from it, and neither itself nor the one that started it', async (t) => {
  const desk = await deskOf(t);
  const { id: lead } = await desk.working();
  const { id: child } = await desk.working('chat', { startedBy: lead });
  const { id: grandchild } = await desk.working('chat', { startedBy: child });
  const stop = (id: string, by: string) => keyOf(desk.call('interrupt', { id, by }));
  const stopped = () => [lead, child, grandchild].map((id) => desk.s.conversations.get(id)?.stopped ?? false);
  for (const [id, by] of [[lead, child], [child, child], [lead, grandchild]] as const) assert.equal(await stop(id, by), 'error.session.refused');
  assert.deepEqual(stopped(), [false, false, false]);
  assert.equal(await stop(grandchild, lead), 'ok');
  assert.deepEqual(stopped(), [false, false, true]);
});

const PAPER = { name: 'paper.txt', base64: Buffer.from('twelve bytes').toString('base64') };
test('Auto counts a text attachment without charging for an image', async (t) => {
  const counts: number[][] = [];
  const route: Routing['route'] = async ({ attached, images, fileBytes }) => (counts.push([attached, images ?? -1, fileBytes]), PICK);
  const desk = await deskOf(t, { replaced: { routing: routed({ route, fallback: () => PICK }) } });
  await desk.s.turns.send(asks('Read this', { files: [PAPER], choice: { vendor: 'auto' } }));
  await settled();
  assert.deepEqual(counts, [[1, 0, 12]]);
});

test('files go with their message, at once or from the queue, and one that cannot be saved sends nothing', async (t) => {
  const routed: number[] = [];
  const routing: ModuleFactory<'routing'> = (s) => {
    const { port } = (standIns.routing as ModuleFactory<'routing'>)(s);
    return { port: { ...port, whyNot: () => null, fallback: () => ({ vendor: 'claude', model: null, effort: 'medium', reason: 'reason.chosen', pace: null }), route: async ({ fileBytes }) => (routed.push(fileBytes), null) } };
  };
  const desk = await deskOf(t, { replaced: { routing } });
  const id = await desk.s.turns.send(asks('Read this', { files: [PAPER], choice: { vendor: 'auto' } }));
  await settled();
  assert.deepEqual(routed, [12], 'Auto knows how much there is to read');
  assert.deepEqual(desk.disk.get(id)?.messages[0]?.attachments, ['paper.txt']);
  assert.equal(readFileSync(join(await desk.s.conversations.folder(id), 'attachments/paper.txt'), 'utf8'), 'twelve bytes');
  assert.match(sent(desk)[0] ?? '', /^Read this\n\nAttached files \(in your working folder\):\n- attachments\/paper\.txt/);

  await desk.s.turns.send(asks('And this', { conversationId: id, files: [PAPER] }));
  assert.deepEqual(desk.disk.get(id)?.queued?.map((q) => q.attachments), [['paper-1.txt']]);
  ends(desk, id);
  await until(() => sent(desk).at(-1)?.includes('- attachments/paper-1.txt'));

  for (let n = 0; n < 20; n += 1) await desk.s.turns.send(asks(`${n}`, { conversationId: id })).catch(() => {});
  assert.equal(await keyOf(desk.s.turns.send(asks('Too many', { conversationId: id, files: [PAPER] }))), 'error.queueFull');
  assert.ok(!existsSync(join(await desk.s.conversations.folder(id), 'attachments/paper-2.txt')), 'a full queue takes no files');

  const known = [...desk.s.conversations.loaded()].length;
  assert.equal(await keyOf(desk.s.turns.send(asks('Broken', { files: [{ name: 'x', base64: '%' }] }))), 'error.projectSandbox');
  assert.equal([...desk.s.conversations.loaded()].length, known, 'and no conversation stays behind');
});

test('a project’s own copy is made before anything runs or is looked at there', async (t) => {
  const steps: string[] = [];
  const desk = await deskOf(t, {
    replaced: {
      copies: (s) => ({ port: { ...quietCopies, ready: async (id) => (steps.push(`copy ${s.conversations.get(id)?.projectStartPending}`), null) } }),
      changes: () => ({ port: { ...quietChanges, capture: async () => void steps.push('capture'), notice: () => null, blocked: () => false, seal: () => {}, writers: () => [] } as never }),
    },
  });
  await desk.working('project');
  assert.deepEqual(steps, ['copy true', 'capture']);
});

test('a chat that could not be deleted ends its reply as a stopped one, since its process is gone', async (t) => {
  const desk = await deskOf(t);
  const { id } = await desk.working();
  desk.s.store.conversations.remove = async () => Promise.reject(new Error('busy'));
  assert.equal(await keyOf(desk.s.conversations.remove(id)), 'error.chat.deleteFailed');
  assert.deepEqual([desk.live.has(id), desk.lastOf(id).status, desk.s.turns.busy(id)], [false, 'stopped', false]);
});

/** The desk's routing with more of what the real one offers. */
const withRouting = (more: (s: Services) => object): ModuleFactory<'routing'> => (s) => ({ port: { ...(standIns.routing as ModuleFactory<'routing'>)(s).port, whyNot: () => null, ...more(s) } });

test('a Codex thread that could not be taken up again was sent nothing: the reply starts once on a new one, and only while it is blank', async (t) => {
  const forgotten: string[] = [];
  const cannot = { type: 'error', message: 'reason.codexIdleResumeUnconfirmed', fatal: true } as never;
  const desk = await deskOf(t, { vendor: 'codex' });
  desk.s.sessions.forget = (id, vendor) => void forgotten.push(`${id} ${vendor}`);
  const broke = (id: string): void => {
    const { sid } = desk.live.get(id) as { sid: number };
    desk.live.delete(id);
    desk.says(id, cannot, sid);
  };
  const { id } = await desk.working();
  const before = sent(desk).length;
  broke(id);
  await settled();
  assert.deepEqual([sent(desk).length, desk.lastOf(id).status, forgotten], [before + 1, 'streaming', [`${id} codex`]]);
  broke(id);
  await settled();
  assert.deepEqual([sent(desk).length, desk.lastOf(id).status, desk.lastOf(id).error], [before + 1, 'error', 'reason.codexThreadOpenTimeout'], 'once');

  for (const why of ['work', 'a turn of its own', 'a stop'] as const) {
    const { id: other } = await desk.working();
    if (why === 'work') desk.says(other, { type: 'text', text: 'Half' } as never);
    if (why === 'a turn of its own') desk.s.conversations.edit(other, 'sessions', (c) => void (c.tentative = { codex: 'thread' }));
    if (why === 'a stop') desk.s.conversations.edit(other, 'turns', (c) => void (c.stopped = true));
    const count = sent(desk).length;
    broke(other);
    await settled();
    assert.deepEqual([sent(desk).length, desk.lastOf(other).error], [count, 'reason.codexThreadOpenTimeout'], why);
  }
  assert.equal(forgotten.length, 1);
});

test('a busy service rests the reply, which goes on in the same session; a Stop meanwhile ends it', async (t) => {
  const routing = withRouting((s) => {
    const { again, stop } = overloadOf(s, { accounts: { whyNot: () => null } as never, approved: () => false, paying: () => {} });
    return { overloaded: again, stopRest: stop };
  });
  const desk = await deskOf(t, { replaced: { routing } });
  const { id, turn } = await desk.working();
  const cut = (): void => {
    desk.says(id, { type: 'text', text: 'Half' } as never);
    desk.says(id, { type: 'reason', key: 'reason.fail.overloaded' } as never);
    desk.done(id, false);
  };
  cut();
  assert.deepEqual([desk.lastOf(id).status, desk.lastOf(id).overloadRetry, desk.lastOf(id).error], ['streaming', 1, undefined]);
  desk.clock.tick(2000);
  assert.match(sent(desk).at(-1) ?? '', /^Continue from where you stopped/);
  desk.says(id, { type: 'text', text: 'Rest' } as never);
  assert.match(desk.lastOf(id).text, /^Half\n\nRest$/, 'the words after the cut stand apart');
  cut();
  const before = desk.commands.length;
  await desk.call('interrupt', { id });
  assert.deepEqual([desk.lastOf(id).status, desk.lastOf(id).error, desk.lastOf(id).overloadRetry, desk.s.turns.busy(id)], ['stopped', undefined, undefined, false]);
  desk.clock.tick(60_000);
  assert.deepEqual(desk.commands.slice(before).map(({ command }) => command.kind), ['interrupt'], 'and nothing goes on after it');
  assert.equal(desk.lastOf(id).id, turn.reply);
});

test('what Auto read of a waiting message decides when it joins and whether it is one request', async (t) => {
  const heard: string[] = [];
  let apart = true;
  const routing = withRouting((s) => ({
    noted: (_: string, reply: string, text: string) => `${text}\n[note for ${reply.length > 0}]`,
    queued: {
      sent: (id: string) => void heard.push(`sent ${s.conversations.get(id)?.queued?.at(-1)?.text}`),
      tidy: () => {},
      newSubject: () => true,
      apart: (id: string, ours: ReadonlySet<string>) => (s.conversations.get(id)?.queued ?? []).filter((q) => ours.has(q.id) && !q.sending && (q.after ?? false) !== apart).map((q) => q.id),
    },
  }));
  const desk = await deskOf(t, { replaced: { routing } });
  const id = await desk.s.turns.send(asks('Start'));
  assert.match(sent(desk)[0] ?? '', /^Start\n\[note for true\]/);
  await desk.s.turns.send(asks('Harder', { conversationId: id }));
  const [item] = desk.s.conversations.get(id)?.queued ?? [];
  assert.deepEqual([heard, item?.after], [['sent Harder'], true], 'it keeps a turn of its own');
  await desk.call('time_queued', { id, turnId: item?.id as string, after: true });
  apart = false;
  desk.s.turns.showQueue(id);
  assert.equal(desk.s.conversations.get(id)?.queued?.[0]?.after, true, 'what the person chose stays');
  const edit = () => desk.call('edit_queued', { id, turnId: item?.id as string, text: 'Harder' });
  const waits = () => desk.s.conversations.get(id)?.queued?.[0]?.after ?? false;
  await edit();
  assert.equal(waits(), true, 'told to wait, it waits with other words too');
  await desk.call('time_queued', { id, turnId: item?.id as string, after: false });
  apart = true;
  desk.s.turns.showQueue(id);
  assert.equal(waits(), false, 'the person let it join');
  await edit();
  assert.equal(waits(), true, 'its new words are read again');
  apart = false;
  desk.s.turns.showQueue(id);
  desk.says(id, { type: 'tool', id: 'step', name: 'Read', input: {} } as never);
  desk.says(id, { type: 'toolResult', id: 'step', ok: true, text: '', parts: [] } as never);
  // Words changed in the queue go in only once they are on the disk.
  await settled();
  desk.says(id, { type: 'injected', tag: item?.id } as never);
  const question = desk.s.conversations.get(id)?.messages.find((m) => m.id === item?.id);
  assert.deepEqual([question?.text, question?.joins], ['Harder', undefined], 'another subject is a request of its own');
});

test('a permission request is decided on what the CLI sent, and one taken back in the same breath leaves no card', async (t) => {
  const desk = await deskOf(t, { settings: { permissions: 'ask' } });
  const { id } = await desk.working();
  const input = { path: 'x', shown: 'all of it', bigger: true, planBoundary: 'no' };
  await desk.asks(id, 'mcp', 'mcp__files__write', input);
  assert.deepEqual(desk.card(id, 'mcp')?.input, input, 'the person sees every argument of the tool');
  desk.says(id, { type: 'permission', requestId: 'gone', tool: 'mcp__files__write', input: {} });
  desk.says(id, { type: 'permissionWithdrawn', requestId: 'gone' } as never);
  await settled();
  await new Promise((done) => setTimeout(done, 50));
  assert.deepEqual(desk.waiting(id), ['mcp']);
});

test('one whose approval breaks at once is refused', async (t) => {
  const approvals: ModuleFactory<'approvals'> = () => ({ port: { ...notPorted<ReturnType<ModuleFactory<'approvals'>>['port']>('approvals'), mode: () => 'ask', turnOver: () => {}, asked: () => { throw new Error('broken'); } } });
  const desk = await deskOf(t, { replaced: { approvals } });
  const { id } = await desk.working();
  desk.says(id, { type: 'permission', requestId: 'r', tool: 'Write', input: {} });
  await settled();
  assert.deepEqual(desk.answers(), ['r:no']);
});

test('a paused project takes no message, and none is recorded', async (t) => {
  const desk = await deskOf(t);
  await desk.s.projects.edit('p', (project) => ({ ...project, paused: true }));
  assert.equal(await keyOf(desk.s.turns.send(asks('Go', { area: 'project', projectId: 'p' }))), 'reason.project.paused');
  assert.deepEqual([...desk.s.conversations.loaded()], []);
});

test('an app of a call reaches the tools after its reply ended too, and keeps the session while it asks', async (t) => {
  const apps: string[] = [];
  let asking = false;
  const desk = await deskOf(t, { replaced: { tools: () => ({ port: { busy: () => false, working: () => asking, app: (id: string, { tool }: { tool: string }) => void apps.push(`${id} ${tool}`) } as never }) } });
  const { id } = await desk.working();
  const app = { type: 'app', id: 'call', server: 'files', uri: 'ui://x' };
  desk.says(id, { ...app, tool: 'during' } as never);
  ends(desk, id);
  desk.says(id, { ...app, tool: 'after' } as never);
  assert.deepEqual(apps, [`${id} during`, `${id} after`]);
  assert.equal(desk.s.turns.busy(id), false);
  asking = true;
  assert.equal(desk.s.turns.busy(id), true);
});

const BLOCK = '<|faber-wrap-up|>\n{"outcome":"done"}\n<|/faber-wrap-up|>';
const withPlans = (closed: unknown[]) => ({
  plans: ((s: Services) => {
    const { port } = (standIns.plans as ModuleFactory<'plans'>)(s);
    return { port: Object.assign(port, { closed: ({ conversation }: { conversation: string }, payload: unknown) => void closed.push([payload, s.turns.current(conversation) !== undefined]) }) };
  }) as ModuleFactory<'plans'>,
});
test('the closing block of a project reply is handed over and never shown', async (t) => {
  const closed: unknown[] = [];
  const desk = await deskOf(t, { replaced: withPlans(closed) });
  const { id } = await desk.working('project');
  const says = (text: string): void => desk.says(id, { type: 'text', text });
  for (const text of ['Done.\n<', '|faber-wr', BLOCK.slice(10, 40)]) says(text);
  assert.equal(desk.lastOf(id).text, 'Done.\n');
  says(BLOCK.slice(40));
  ends(desk, id);
  assert.equal(desk.lastOf(id).text, 'Done.\n');
  assert.deepEqual(closed, [[{ ok: true, value: { outcome: 'done' } }, true]], 'while the turn still stands');

  const other = await desk.working('project');
  desk.says(other.id, { type: 'text', text: `Half\n${BLOCK}` });
  desk.done(other.id, false);
  assert.deepEqual([desk.lastOf(other.id).text, closed.length], ['Half\n', 1], 'a reply that was cut concludes nothing');
});

test('words that only look like a closing block come out before the next step, and a chat has none', async (t) => {
  const closed: unknown[] = [];
  const desk = await deskOf(t, { replaced: withPlans(closed) });
  const { id } = await desk.working('project');
  desk.says(id, { type: 'text', text: 'It starts with `<|faber-wrap-up|>` here' });
  assert.equal(desk.lastOf(id).text, 'It starts with `');
  desk.says(id, { type: 'tool', id: 't', name: 'Read', input: {} });
  assert.deepEqual([desk.lastOf(id).text, desk.lastOf(id).tools?.[0]?.at], ['It starts with `<|faber-wrap-up|>` here', 39]);
  const chat = await desk.working('chat');
  desk.says(chat.id, { type: 'text', text: BLOCK });
  assert.equal(desk.lastOf(chat.id).text, BLOCK);
  assert.deepEqual(closed, []);
});

test('the first message to a session picked up from a terminal goes to its own CLI, though Auto was asked', async (t) => {
  const desk = await deskOf(t);
  desk.around.vendors = ['codex', 'claude'];
  const { id } = desk.s.conversations.create({ area: 'chat', sessions: { claude: 's1' }, choice: { vendor: 'claude', model: 'opus' } });
  await desk.s.turns.send(asks('go on', { conversationId: id, choice: { vendor: 'auto' } }));
  assert.deepEqual([desk.s.conversations.get(id)?.choice?.vendor, desk.s.conversations.get(id)?.choice?.model], ['claude', 'opus']);
});

test('a picture of a result is kept as a file, and what has no name here is a plain step', async (t) => {
  const desk = await deskOf(t);
  const { id } = await desk.working();
  desk.says(id, { type: 'tool', id: 't', name: 'Shot', input: {} });
  desk.says(id, { type: 'toolResult', id: 't', ok: true, text: 'seen', parts: [{ type: 'image', mediaType: 'image/png', data: 'AAAA' }], declined: false } as never);
  desk.says(id, { type: 'native', vendor: 'claude', kind: 'notice', payload: { message: 'Careful.' } });
  const [shot, notice] = desk.lastOf(id).tools ?? [];
  const [part] = shot?.parts ?? [];
  assert.ok(part?.type === 'image' && part.stored?.hash && !('data' in part));
  assert.deepEqual([notice?.name, notice?.output], ['notice', 'Careful.']);
});

test('the end of a turn removes the temporary files of a chat\'s own folder, before the next turn makes its own', async (t) => {
  const desk = await deskOf(t);
  const { id } = await desk.working();
  const tmp = join(desk.live.get(id)?.folder ?? assert.fail(), '.faber/tmp');
  await mkdir(join(tmp, 'deep'), { recursive: true });
  await writeFile(join(tmp, 'deep/left.txt'), 'x');
  ends(desk, id);
  await desk.s.turns.send(asks('And now?', { conversationId: id }));
  await until(() => sent(desk).at(-1)?.includes('And now?'));
  assert.ok(!existsSync(tmp), 'gone by the time the next turn has a session');
  // A folder the person chose is theirs, and so is what is in it.
  const own = join(desk.live.get(id)?.folder ?? '', '.faber/tmp/kept');
  await mkdir(own, { recursive: true });
  desk.s.conversations.edit(id, 'projects', (c) => void (c.workingFolder = join(own, '../../..')));
  ends(desk, id);
  await new Promise((done) => setTimeout(done, 150));
  assert.ok(existsSync(own));
});

test('the files a chat reply made are shown with it, without what the person attached or the next turn made', async (t) => {
  const desk = await deskOf(t);
  const { id, turn } = await desk.working();
  const folder = desk.live.get(id)?.folder ?? assert.fail();
  await mkdir(join(folder, 'attachments'), { recursive: true });
  await mkdir(join(folder, 'out'));
  await writeFile(join(folder, 'attachments/mine.txt'), 'x');
  await writeFile(join(folder, 'out/chart.png'), 'png');
  const files = (reply: string) => desk.s.conversations.get(id)?.messages.find((m) => m.id === reply)?.files;
  ends(desk, id);
  await desk.s.turns.send(asks('And now?', { conversationId: id }));
  await until(() => sent(desk).at(-1)?.includes('And now?'));
  assert.deepEqual(files(turn.reply), [{ path: 'out/chart.png', size: 3 }], 'known before the next turn can make its own');
});

test('a message to a conversation that is gone starts a new one with its text, and one that cannot be read is refused', async (t) => {
  const desk = await deskOf(t);
  const id = await desk.s.turns.send(asks('Buy bread', { conversationId: 'gone' }));
  assert.notEqual(id, 'gone');
  await settled();
  assert.deepEqual([desk.s.conversations.get(id)?.messages[0]?.text, sent(desk)], ['Buy bread', ['Buy bread']]);

  desk.s.store.conversations.read = () => Promise.reject(new Fail('error.store.read'));
  const before = [...desk.s.conversations.loaded()].length;
  await assert.rejects(desk.s.turns.send(asks('And milk', { conversationId: 'broken' })), { key: 'error.store.read' });
  assert.equal([...desk.s.conversations.loaded()].length, before);
});

test('the end of a long failure is kept for a project, masked, and never shown', async (t) => {
  const desk = await deskOf(t);
  const long = `${'progress\n'.repeat(1000)}PASSWORD=plain-value\nPermission denied`;
  const fails = async (area: 'chat' | 'project', event: object = {}) => {
    const { id } = await desk.working(area);
    desk.says(id, { type: 'tool', id: 'b', name: 'Bash', input: { command: 'run' } });
    desk.says(id, { type: 'toolResult', id: 'b', ok: false, declined: false, text: long, parts: [], ...event });
    return { id, tail: desk.lastOf(id).tools?.[0]?.failure_tail };
  };
  const { id, tail } = await fails('project');
  assert.match(tail ?? '', /Permission denied$/);
  assert.doesNotMatch(tail ?? '', /plain-value/);
  const { messages } = (await desk.call('open', { id })) as { messages: Message[] };
  assert.equal(messages.at(-1)?.tools?.[0]?.failure_tail, undefined);
  for (const [area, event] of [['chat', {}], ['project', { declined: true }], ['project', { ok: true }], ['project', { text: 'Permission denied' }]] as const) assert.equal((await fails(area, event)).tail, undefined);
});

test('a conversation opened from the disk still says that its last reply needs the person, and one with a plan to approve is in the running list again', async (t) => {
  const saved = (id: string, reply: object) => [id, { id, title: id, area: 'chat', sessions: {}, createdAt: 1, updatedAt: 1, messages: [{ id: `${id}-q`, role: 'user', text: 'x', at: 1 }, { id: `${id}-r`, role: 'assistant', text: 'y', at: 2, status: 'done', ...reply }] }] as const;
  const desk = await deskOf(t, {
    disk: new Map([
      saved('done', { wrapUp: { recap: 'All of it', done: true } }),
      saved('blocked', { wrapUp: { recap: 'Half of it', done: false, outcome: 'needsYou' } }),
      saved('plan', { vendor: 'codex', permissions: [{ id: 'p1', tool: 'ExitPlanMode', input: { plan: 'The plan' } }] }),
    ] as never),
  });
  const opened = async (id: string) => ((await desk.engine.handlers.open?.({ id }, { outside: false, checkRevoked: () => {} })) as { messages: Message[] }).messages.at(-1)?.needsYou ?? false;
  assert.equal(await opened('plan'), true);
  assert.deepEqual(desk.s.turns.running().items.map((item) => [item.conversationId, item.state]), [['plan', 'needsYou']]);
  assert.deepEqual([await opened('done'), await opened('blocked')], [false, true]);
});

test('a view is drawn, updated and removed by its id, and one that cannot be drawn says what to fix', async (t) => {
  const desk = await deskOf(t);
  const { id } = await desk.working('chat');
  let calls = 0;
  const call = async (tool: string, input: object, parent?: string) => {
    const at = `call-${(calls += 1)}`;
    desk.says(id, { type: 'tool', id: at, name: tool, input, ...(parent ? { parent } : {}) } as never);
    desk.says(id, { type: 'progressCall', id: at, tool, input } as never);
    await settled();
    // The person's screen drew it; a call that draws nothing waits for no one.
    await desk.engine.handlers.view_drawn?.({ id, call: at, trouble: [] }, { outside: false, checkRevoked: () => {} });
    await settled();
    const said = desk.commands.map(({ command }) => command).findLast((command) => command.kind === 'helperReply' && command.id === at) as { ok: boolean; text: string } | undefined;
    assert.ok(said, `${tool} was never answered`);
    desk.says(id, { type: 'toolResult', id: at, ok: said.ok, declined: false, text: said.text, parts: [] });
    return [said.ok, said.text] as const;
  };
  const draw = { id: 'flow', title: 'Flow', html: '<p>a</p>' };
  assert.deepEqual(await call('ShowView', draw), [true, 'The person sees view flow.']);
  assert.deepEqual(await call('ShowView', draw), [true, 'The person sees view flow.'], 'the same id updates');
  assert.deepEqual(await call('ShowView', { id: 'p', title: 'Plan', source: 'plan' }), [false, 'This source exists only in a Project: draw it with html.']);
  assert.equal((await call('ShowView', { ...draw, id: 'other' }, 'sub'))[0], false, 'a subagent draws nothing');
  assert.deepEqual(await call('ShowView', { id: 'flow', remove: true }), [true, 'Removed view flow.']);
  assert.match((await call('ShowView', { id: 'flow', remove: true }))[1], /none is shown/);
  const [ok, guide] = await call('ViewGuide', {});
  assert.ok(ok && guide.length > 500);
});

test('a chat whose agent waits for something does not move to a project', async (t) => {
  const desk = await deskOf(t);
  const { id } = await desk.working('chat');
  ends(desk, id);
  await settled();
  desk.s.conversations.edit(id, 'waits', (c) => void (c.waitingOn = { note: 'the build', since: desk.clock.now(), until: desk.clock.now() + 60_000 }));
  desk.s.news.say('work', { conversation: id });
  const move = () => desk.engine.handlers.move_to_project?.({ id, projectId: 'nowhere' }, { outside: false, checkRevoked: () => {} });
  await assert.rejects(async () => move(), { key: 'error.moveChat.busy' });
  desk.s.conversations.edit(id, 'waits', (c) => void delete c.waitingOn);
  desk.s.news.say('work', { conversation: id });
  await assert.rejects(async () => move(), { key: 'error.projectGone' });
});

test('a new session hears why it gets the history: another AI answered, or Faber left the session it had', async (t) => {
  for (const [more, temporary, intro] of [
    [{}, false, 'Earlier in this conversation, with another assistant:'],
    [{ reset: true }, false, "Earlier in this conversation, before this session's project context or catalog tool servers changed:"],
    [{ reset: true }, true, 'Earlier in this temporary conversation:'],
  ] as const) {
    const desk = await deskOf(t);
    const { id } = await desk.working('chat', temporary ? { temporary } : {});
    desk.says(id, { type: 'text', text: 'It is open.' });
    ends(desk, id);
    await settled();
    const { start } = desk.s.sessions;
    Object.assign(desk.s.sessions, { start: async (...asked: Parameters<typeof start>) => ({ ...(await start(...asked)), fresh: true, ...more }) });
    await desk.s.turns.send(asks('And tomorrow?', { conversationId: id }));
    const words = sent(desk).at(-1) ?? '';
    assert.ok(words.startsWith(`${intro}\n\n`) && words.includes('It is open.') && words.endsWith('And tomorrow?'), words);
  }
});

test("the person's rules for the model go after every message to it, and a command of its CLI goes alone", async (t) => {
  const desk = await deskOf(t);
  const { id } = await desk.working('chat');
  ends(desk, id);
  await settled();
  await desk.s.store.modelInstructions.change(() => [{ id: 'a', name: 'How to work', text: '', rules: 'Test before you say it is done.', models: ['claude:sonnet'], on: true }]);
  const hears = async (text: string): Promise<string> => {
    await desk.s.turns.send(asks(text, { conversationId: id }));
    const words = sent(desk).at(-1) ?? '';
    ends(desk, id);
    await settled();
    return words;
  };
  // Nobody named a model: it is the one Faber starts then.
  for (const text of ['First', 'Second']) assert.match(await hears(text), new RegExp(`${text}\\n\\n\\[The person's standing rules[^]*\\nTest before you say it is done\\.$`));
  assert.equal(await hears('/context'), '/context');
  await desk.s.store.modelInstructions.change((all) => all.map((one) => ({ ...one, models: ['claude:opus'] })));
  assert.doesNotMatch(await hears('Third'), /standing rules/);
});

test('a message whose files are saved while something is taken back waits for a turn of its own', async (t) => {
  for (const narrowed of [false, true]) {
    const desk = await deskOf(t);
    const { id } = await desk.working('chat');
    const saving = Promise.withResolvers<void>();
    Object.assign(desk.s.changes, { steer: () => saving.promise });
    await desk.s.turns.send(asks('And tomorrow?', { conversationId: id }));
    const queued = () => desk.s.conversations.get(id)?.queued ?? [];
    await desk.call('send_queued', { id, turnId: queued()[0]?.id as string, cut: false });
    Object.assign(desk.live.get(id) as object, { narrowed });
    saving.resolve();
    await settled();
    assert.deepEqual([desk.commands.some(({ command }) => command.kind === 'steer'), queued().map((q) => q.sending)], [!narrowed, [narrowed ? undefined : true]]);
  }
});

test('a turn that moved to another AI with the conversation in its text is told it once', async (t) => {
  for (const [whole, begins] of [[false, true], [true, true], [true, false]] as const) {
    let fresh: boolean = begins;
    const desk = await deskOf(t);
    const { id } = await desk.working('chat');
    desk.says(id, { type: 'text', text: 'It is open.' });
    ends(desk, id);
    await settled();
    await desk.s.turns.send(asks('And tomorrow?', { conversationId: id }));
    const { start } = desk.s.sessions;
    Object.assign(desk.s.sessions, { context: { pinned: (_id: string, text: string) => `Earlier words. ${text}`, handed: () => {}, returned: () => {}, planned: () => false }, start: async (...asked: Parameters<typeof start>) => ({ ...(await start(...asked)), fresh }) });
    await desk.s.turns.dispatch({ conversation: id, reply: desk.lastOf(id).id, pick: { vendor: 'claude', model: null, effort: 'medium', reason: 'reason.moved.full', pace: null }, text: 'Summary: It is open. Now: And tomorrow?', images: [], byHand: false, ...(whole ? { whole } : {}) });
    const words = sent(desk).at(-1) ?? '';
    assert.deepEqual([words.split('It is open.').length - 1, words.startsWith('Summary:')], whole ? [1, true] : [2, false], words);
    // A message joins it and the process goes before a word: the next one has heard nothing yet.
    fresh = true;
    await desk.s.turns.send(asks('And on Friday?', { conversationId: id }));
    const turnId = desk.s.conversations.get(id)?.queued?.[0]?.id as string;
    await desk.call('send_queued', { id, turnId, cut: false });
    await settled();
    desk.says(id, { type: 'injected', tag: turnId });
    assert.ok(desk.s.turns.startAgain(id));
    await settled();
    assert.match(sent(desk).at(-1) ?? '', /It is open\.[^]*And tomorrow\?[^]*And on Friday\?/);
  }
});

test('what is sent while a chat moves to a project waits for it, and its file is saved where a project keeps them', async (t) => {
  const desk = await deskOf(t);
  const { id } = await desk.working('chat');
  ends(desk, id);
  await settled();
  const over = desk.s.turns.moving(id);
  assert.equal(desk.s.turns.busy(id), true);
  const sending = desk.s.turns.send(asks('And this?', { conversationId: id, files: [{ name: 'a.txt', base64: 'YQ==' }] }));
  await settled();
  assert.equal(desk.s.conversations.get(id)?.messages.some((m) => m.text === 'And this?'), false);
  desk.s.conversations.edit(id, 'conversations', (c) => void Object.assign(c, { area: 'project', projectId: 'p' }));
  over();
  await sending;
  await until(() => desk.s.conversations.get(id)?.messages.some((m) => m.text === 'And this?'));
  assert.ok(existsSync(join(desk.s.dataDir, 'attachments', id, 'a.txt')));
  assert.equal(desk.s.turns.current(id) !== undefined, true, 'its turn is under way');
});

test('the point a CLI can go back to is kept with the reply: one it can really use, and never of a temporary chat', async (t) => {
  const [session, entry] = ['0f0f0f0f-1111-4222-8333-444444444444', '1f0f0f0f-1111-4222-8333-444444444444'];
  const desk = await deskOf(t);
  for (const [temporary, said, kept] of [[false, entry, { session, cursor: { entry, turn: null } }], [false, 'not-an-id', undefined], [true, entry, undefined]] as const) {
    const { id } = await desk.working('chat', { sessions: { claude: session }, ...(temporary ? { temporary } : {}) });
    desk.says(id, { type: 'cursor', entry: said });
    ends(desk, id);
    await settled();
    assert.deepEqual(desk.lastOf(id).nativePoint, kept);
  }
});

test('with Auto the copy is named when the message is sent, not when the route is back, and a failed save takes the name back', async (t) => {
  const git = repository('');
  const d = await deskOf(t, { replaced: { copies: copiesWith(() => ({})) }, world: { git: { ...git, missing: () => false, refresh: () => {} } as unknown as Services['git'] } });
  git.root = d.project;
  const route = Promise.withResolvers<null>();
  Object.assign(d.s.routing, { route: () => route.promise });
  const send = (text: string, id: string | null = null): Promise<string> => d.s.turns.send({ conversationId: id, area: 'project', projectId: 'p', text, images: [], files: [], choice: { vendor: 'auto' } } as never);
  const id = await send('Fix the login page');
  // The screen opens the conversation as soon as send returns and has no later event for the copy.
  const copy = d.s.conversations.get(id)?.copy;
  assert.ok(copy);
  assert.match(copy.branch, /^faber\/fix-the-login-page-/);
  assert.deepEqual([copy.root, d.disk.get(id)?.copy?.branch], ['', copy.branch], 'in the same save as the message');
  assert.ok(!git.said().some((line) => line.startsWith('worktree')), 'git makes nothing before the route');
  // On another drive, a copy that is not there yet has no folder.
  const away = Object.create(d.s, { conversations: { value: { ...d.s.conversations, folder: async () => Promise.reject(new Fail('error.copy.failed')) } } }) as Services;
  assert.equal(await mayRunOf(away, () => false)(id, 'codex'), true, 'a copy that is only named does not keep the turn from another AI');
  route.resolve(null);
  await until(() => d.s.conversations.get(id)?.copy?.root);
  assert.equal(d.s.conversations.get(id)?.copy?.branch, copy.branch);

  const empty = d.s.conversations.create({ area: 'project', projectId: 'p' }).id;
  d.failing.saves = true;
  assert.equal(await keyOf(send('Fix it', empty)), 'error.chat.saveFailed');
  d.failing.saves = false;
  assert.equal(d.s.conversations.get(empty)?.copy, undefined);
});
