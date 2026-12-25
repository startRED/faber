// The level a plan card offers, what leaves Plan with it, and the cards of earlier replies.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Delivery } from '../../../src/contract/driver.ts';
import type { ModuleFactory } from '../../../src/contract/ports.ts';
import type { Message, Permission, Settings } from '../../../src/shared/model.ts';
import type { SendRequest } from '../../../src/shared/engine.ts';
import { temporaryFolder } from '../temp.ts';
import { type DeskOptions, keyOf, openDesk, settled, until } from './support/desk.ts';
import { standIns } from './support/modules.ts';

const root = temporaryFolder('plan-defaults');
let desks = 0;
const deskOf = (options: Partial<DeskOptions> = {}) => openDesk({ folder: `${root}/${(desks += 1)}`, ...options });
const card = (requestId: string, tool: string): Permission => ({ requestId, tool, input: {} });

test('only one simultaneous plan takes the previous default', async () => {
  const d = await deskOf({ settings: { permissions: 'plan', beforePlan: 'dontAsk' } });
  const a = await d.working();
  const b = await d.working();
  const plan = card('plan', 'ExitPlanMode');
  await Promise.all([d.approvals.asked(a.turn, plan), d.approvals.asked(b.turn, plan)]);
  assert.deepEqual([a, b].map(({ id }) => (d.card(id, 'plan')?.input as { mode: string }).mode), ['dontAsk', 'ask']);
});

test('a plan the agent entered by itself offers the level it came from, never the one saved before an earlier Plan', async () => {
  for (const current of ['ask', 'acceptEdits'] as const) {
    const d = await deskOf({ settings: { permissions: current, beforePlan: 'dontAsk' } as Settings });
    const { id } = await d.working('chat');
    await d.asks(id, 'plan', 'ExitPlanMode', { plan: 'Check the parser.' });
    assert.equal((d.card(id, 'plan')?.input as { mode?: string }).mode, current);
    assert.equal(d.s.store.settings.now().beforePlan, undefined, 'the history is used up');
  }
});

test('a Codex turn accepted outside Plan has left Plan for good, also when it is stopped before it ends', async () => {
  const d = await deskOf({ vendor: 'codex', settings: { permissions: 'ask' } as Settings });
  const { id } = await d.working('chat', { codexPlan: true });
  d.says(id, { type: 'turnStarted' });
  assert.equal(d.s.conversations.get(id)?.codexPlan, undefined);
  await d.s.conversations.saved(id);
  assert.equal(d.disk.get(id)?.codexPlan, undefined, 'a restart does not send a second change of mode');
  d.done(id, false);
  await settled();
  assert.equal(d.s.conversations.get(id)?.codexPlan, undefined);
});

test('a request the CLI takes back from an earlier reply takes that card and no other', async () => {
  const d = await deskOf();
  const { id } = await d.working('chat');
  const reply = (rid: string, request: string): Message => ({ id: rid, role: 'assistant', text: '', at: 2, status: 'done', permissions: [card(request, 'Write')] });
  d.s.conversations.append(id, [reply('old', '0'), reply('new', '1')]);
  d.says(id, { type: 'permissionWithdrawn', requestId: '0' } as never);
  assert.deepEqual([d.waiting(id, 'old'), d.waiting(id, 'new')], [[], ['1']]);
});

test('a no to an old plan that is confirmed late touches neither a newer plan nor what waits behind it', async () => {
  const d = await deskOf({ settings: { permissions: 'plan' } as Settings });
  const { id, turn } = await d.working('chat');
  await d.asks(id, 'plan', 'ExitPlanMode', { plan: 'x' });
  d.script.delivery = undefined;
  const said = keyOf(d.call('approve_plan', { id, turnId: turn.reply, requestId: 'plan', mode: null, plan: null }));
  await until(() => d.heard.length === 1);
  d.done(id);
  await settled();
  d.s.conversations.append(id, [{ id: 'newer', role: 'assistant', text: 'Another plan.', at: 3, status: 'done', vendor: 'codex', permissions: [card('new-request', 'ExitPlanMode')] }]);
  d.s.conversations.edit(id, 'turns', (c) => void (c.queued = [{ id: 'waiting', text: 'Behind the newer plan', choice: { vendor: 'claude' }, at: 4 }]));
  d.heard[0]?.ack.send('delivered' as Delivery);
  assert.equal(await said, 'ok');
  await settled();
  assert.equal(d.lastOf(id).id, 'newer');
  assert.deepEqual([d.waiting(id, turn.reply), d.waiting(id, 'newer'), d.s.conversations.get(id)?.queued?.length], [[], ['new-request'], 1]);
});

test('Keep going turned on behind a Codex plan card waits for the person and starts nothing', async () => {
  const d = await deskOf({ vendor: 'codex' });
  const reply: Message = { id: 'r', role: 'assistant', text: 'Ready.', at: 2, status: 'done', vendor: 'codex', permissions: [card('plan:item', 'ExitPlanMode')], wrapUp: { recap: 'Ready.', done: false, ask: 'Start?', actions: ['Start'] } as never };
  const { id } = d.s.conversations.create({ area: 'project', projectId: 'p', choice: { vendor: 'codex' }, messages: [{ id: 'q', role: 'user', text: 'Plan it', at: 1 }, reply] });
  await d.call('keep_going', { id, on: true });
  await settled();
  const c = d.s.conversations.get(id)!;
  assert.deepEqual([c.keepGoing, c.messages.length, d.commands.length, d.lastOf(id).wrapUp?.answered], [undefined, 2, 0, undefined]);
});

test('a plan contract that could not be written is said again without answering the question the agent asked', async () => {
  const holding: ModuleFactory<'plans'> = (s) => ({ port: { ...(standIns.plans as ModuleFactory<'plans'>)(s).port, holds: () => true } });
  const d = await deskOf({ replaced: { plans: holding } });
  const { id } = await d.working('project');
  await d.asks(id, 'agent', 'AskUserQuestion', { questions: [{ question: 'Which?', options: ['a'] }] });
  d.script.delivery = 'writeFailed';
  await d.asks(id, 'contract', 'Bash', { command: 'rm -rf src' });
  await until(() => d.heard.length === 1);
  await settled();
  d.script.delivery = 'delivered';
  d.clock.tick(600_000);
  await until(() => d.heard.length === 2);
  await settled();
  assert.deepEqual([d.answers(), d.waiting(id)], [['contract:no', 'contract:no'], ['agent']]);
});
