// The orders an attacker or a slow disk may put the approvals in, from the second security review: another card under the id
// that was clicked, a yes after Stop, ids used twice, and every look that is taken again after a wait.
import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { LiveSession, ModuleFactory } from '../../../src/contract/ports.ts';
import { CONTRACT } from '../../../src/engine/answer.ts';
import type { PermissionMode, Settings } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { covered, type Desk, type DeskOptions, keyOf, openDesk, settled, until } from './support/desk.ts';
import { standIns } from './support/modules.ts';

const STALE = 'error.permission.stale';
const UNDELIVERED = 'error.permission.undelivered';
const root = temporaryFolder('approvals-orders');
let desks = 0;
const desk = (options: Partial<DeskOptions> = {}): Promise<Desk> => openDesk({ folder: join(root, String((desks += 1))), settings: { permissions: 'ask' }, ...options });
/** One whose plan holds what it does not cover, until the test says that it covers it. */
const planned = async (options: Partial<DeskOptions> = {}) => {
  const plan = { holds: true };
  const d = await desk({ ...options, replaced: { plans: (s) => ({ port: { ...(standIns.plans as ModuleFactory<'plans'>)(s).port, holds: () => plan.holds } }) } });
  return { d, plan };
};
const answer = (d: Desk, id: string, turnId: string, requestId: string, allow = true, always = false) => keyOf(d.call('answer', { id, turnId, requestId, allow, always }));
const change = async (d: Desk, next: Settings): Promise<void> => {
  const before = d.s.store.settings.now();
  const after = await d.s.store.settings.change((now) => ({ ...now, ...next }));
  d.s.news.say('settings', { before, after });
};
const replaceSession = (d: Desk, id: string, more: Partial<LiveSession>): void => void d.live.set(id, { ...(d.live.get(id) as LiveSession), ...more });
/** The folder of a conversation is looked at only when the test says so, one look at a time. */
const holdFolders = (d: Desk) => {
  const conversations = d.s.conversations as { folder: typeof d.s.conversations.folder };
  const { folder } = conversations;
  const looks: (() => void)[] = [];
  conversations.folder = async (id) => {
    await new Promise<void>((done) => looks.push(done));
    return folder(id);
  };
  return {
    looks,
    let: (at: number): void => looks[at]?.(),
    back: () => void (conversations.folder = folder),
  };
};
/** Each request that comes in from here on, over once it was decided, whatever became of it. */
const watchDecisions = (d: Desk): readonly Promise<void>[] => {
  const port = d.approvals as { asked: typeof d.approvals.asked };
  const { asked } = port;
  const all: Promise<void>[] = [];
  port.asked = (...given) => {
    const one = asked(...given);
    all.push(one);
    return one;
  };
  return all;
};
const rm = { command: 'rm -rf src' };

test('refusals and ordinary question answers skip the folder', async (t) => {
  const d = await desk();
  const { id, turn } = await d.working();
  await d.asks(id, 'action', 'Bash', { command: 'npm test' });
  await d.asks(id, 'question', 'AskUserQuestion');
  const folder = t.mock.method(d.s.conversations, 'folder');
  assert.equal(await answer(d, id, turn.reply, 'action', false), 'ok');
  await d.call('answer_question', { id, turnId: turn.reply, requestId: 'question', answers: {} });
  assert.deepEqual(d.answers(), ['action:no', 'question:yes']);
  assert.equal(folder.mock.callCount(), 0);
});

test('a click on the plan contract never allows the action that comes back under its id', async () => {
  for (const command of ['answer', 'answer_question'] as const) {
    for (const first of ['click', 'action']) {
      const { d, plan } = await planned();
      const { id, turn } = await d.working('project');
      await d.asks(id, 'x', 'Bash', rm);
      assert.ok(d.card(id, 'x')?.tool === 'AskUserQuestion');
      const folders = holdFolders(d);
      const click = command === 'answer' ? answer(d, id, turn.reply, 'x') : keyOf(d.call(command, { id, turnId: turn.reply, requestId: 'x', answers: {} }));
      await until(() => folders.looks.length === 1);
      plan.holds = false;
      d.s.conversations.edit(id, 'plans', (c) => void Object.assign(c, covered));
      d.approvals.again(id);
      await until(() => folders.looks.length === 2);
      const reads = [
        async () => (folders.let(0), await click),
        async () => (folders.let(1), await until(() => d.card(id, 'x')?.tool === 'Bash')),
      ];
      for (const read of first === 'click' ? reads : reads.reverse()) await read();
      assert.equal(await click, STALE);
      assert.deepEqual(d.answers(), []);
      assert.deepEqual([d.card(id, 'x')?.tool, d.card(id, 'x')?.input], ['Bash', rm], 'the action asks for itself');
      folders.back();
      assert.equal(await answer(d, id, turn.reply, 'x'), 'ok');
      assert.deepEqual(d.answers(), ['x:yes']);
    }
  }
});

test('what the plan covers now is decided again, by the same rules', async () => {
  const { d, plan } = await planned();
  const { id } = await d.working('project', { allowAlways: ['Bash'] });
  await d.asks(id, 'granted', 'Bash', rm);
  await d.asks(id, 'asks', 'Write', { file_path: '../other/a.txt' });
  assert.deepEqual(d.answers(), [], 'a grant answers nothing the plan does not cover');
  assert.deepEqual(d.waiting(id), ['granted', 'asks']);
  plan.holds = false;
  d.s.conversations.edit(id, 'plans', (c) => void Object.assign(c, covered));
  d.approvals.again(id);
  await until(() => d.heard.length === 1 && d.card(id, 'asks')?.tool === 'Write');
  assert.deepEqual(d.answers(), ['granted:yes']);
  assert.deepEqual(d.waiting(id), ['asks']);
  d.s.turns.interrupt(id, true);
  const folders = holdFolders(d);
  d.approvals.again(id);
  await settled();
  assert.deepEqual([folders.looks.length, d.waiting(id), d.answers()], [0, ['asks'], ['granted:yes']], 'after Stop nothing is decided again');
});

test('an action the plan no longer covers is not allowed by its card, nor with the others of an Always', async () => {
  const d = await desk();
  const { id, turn } = await d.working('project', covered);
  await d.asks(id, 'far', 'Bash', rm);
  await d.asks(id, 'near', 'Bash', { command: 'npm test' });
  d.s.conversations.edit(id, 'plans', (c) => delete c.plan);
  assert.equal(await answer(d, id, turn.reply, 'far'), STALE);
  await answer(d, id, turn.reply, 'near', true, true);
  assert.ok(!d.answers().includes('far:yes'));
  assert.equal(await answer(d, id, turn.reply, 'far', false), 'ok', 'a no needs no plan');
});

test('in Full access the missing contract goes back to the agent once a turn, and again after a write that failed', async () => {
  const { d } = await planned({ settings: {} });
  const { id } = await d.working('project');
  await d.asks(id, 'one', 'Bash', rm);
  await until(() => d.waiting(id).length === 0);
  assert.deepEqual(d.heard.map(({ id: request, allow, reply }) => [request, allow, reply]), [['one', false, { planContract: CONTRACT }]]);
  await d.asks(id, 'two', 'Bash', rm);
  await settled();
  assert.deepEqual(d.waiting(id), ['two'], 'the second one waits for the person');
  assert.equal(d.heard.length, 1);

  const failed = (await planned({ settings: {} })).d;
  const again = await failed.working('project');
  failed.script.delivery = 'writeFailed';
  await failed.asks(again.id, 'one', 'Bash', rm);
  await until(() => failed.heard.length === 1);
  await settled();
  assert.deepEqual(failed.waiting(again.id), ['one']);
  failed.script.delivery = 'delivered';
  failed.clock.tick(600_000);
  await until(() => failed.heard.length === 2 && failed.waiting(again.id).length === 0);
  assert.deepEqual([failed.answers(), failed.waiting(again.id)], [['one:no', 'one:no'], []]);
});

test('after Stop no rule answers yes, before the CLI hears of it', async () => {
  const cases: [string, Settings, object][] = [['Full access', {}, {}], ['an Always', { permissions: 'ask' }, { allowAlways: ['Bash'] }], ['a card', { permissions: 'ask' }, {}]];
  for (const [name, settings, more] of cases) {
    const d = await desk({ settings });
    const { id } = await d.working('chat', more);
    d.s.turns.interrupt(id, true);
    await d.asks(id, 'x', 'Bash', rm);
    assert.deepEqual([d.answers(), d.waiting(id)], [['x:no'], []], name);
  }
  const { d } = await planned();
  const held = await d.working('project');
  d.s.turns.interrupt(held.id, true);
  await d.asks(held.id, 'x', 'Bash', rm);
  assert.deepEqual([d.answers(), d.waiting(held.id)], [['x:no'], []], 'nor does it ask for a contract');
});

test('a request that came in while an Always travelled gets a no when Stop came first', async () => {
  const d = await desk();
  const { id, turn } = await d.working();
  await d.asks(id, '0', 'Bash', { command: 'npm test' });
  d.script.delivery = undefined;
  const call = answer(d, id, turn.reply, '0', true, true);
  await until(() => d.heard.length === 1);
  await d.asks(id, 'late', 'Bash', rm);
  d.s.turns.interrupt(id, true);
  d.heard[0]?.ack.send('delivered');
  assert.equal(await call, 'ok');
  assert.deepEqual(d.answers(), ['0:yes', 'late:no']);
});

test('ids used again while the first is being decided never draw a request nobody waits for', async () => {
  for (const last of [0, 1]) {
    const thrice = await desk();
    const one = await thrice.working();
    const reads = holdFolders(thrice);
    const decided = watchDecisions(thrice);
    // The second is refused at once, and the first with it: only the first and the third have the folder read.
    for (const command of ['npm test', 'npm run a', 'npm run b']) thrice.says(one.id, { type: 'permission', requestId: 'x', tool: 'Bash', input: { command } });
    await until(() => reads.looks.length === 2);
    for (const at of [1 - last, last]) {
      reads.let(at);
      await decided[at === 0 ? 0 : 2];
      assert.deepEqual(thrice.card(one.id, 'x')?.input, at === 0 && last === 1 ? undefined : { command: 'npm run b' });
    }
    const taken = await desk();
    const two = await taken.working();
    const folders = holdFolders(taken);
    const asks = [taken.approvals.asked(two.turn, { requestId: 'x', tool: 'Bash', input: { command: 'npm test' } })];
    taken.approvals.withdrawn(two.id, 'x');
    asks.push(taken.approvals.asked(two.turn, { requestId: 'x', tool: 'Bash', input: rm }));
    await until(() => folders.looks.length === 2);
    for (const at of [1 - last, last]) {
      folders.let(at);
      await asks[at];
      assert.deepEqual(taken.card(two.id, 'x')?.input, at === 0 && last === 1 ? undefined : rm);
    }
  }
});

test('a tool’s own arguments are shown whole, whatever their names', async () => {
  const d = await desk();
  const { id, turn } = await d.working();
  const input = { shown: 'DROP TABLE users', bigger: true, planBoundary: { tool: 'x' } };
  await d.approvals.asked(turn, { requestId: 'x', tool: 'mcp__db__run', input });
  assert.deepEqual(d.card(id, 'x')?.input, input);
  assert.equal(await answer(d, id, turn.reply, 'x'), 'ok', 'and it is the CLI’s card, not one of Faber’s own');
  assert.deepEqual(d.answers(), ['x:yes']);
});

test('a yes by a grant that was taken back, ended or replaced on its way never becomes a card', async () => {
  const cases: [string, (d: Desk, id: string) => void][] = [
    ['withdrawn', (d, id) => d.says(id, { type: 'permissionWithdrawn', requestId: '7' })],
    ['another process', (d, id) => replaceSession(d, id, { sid: 99 })],
    ['the CLI waits no more', (d) => void d.heard[0]?.ack.send('unknown')],
    ['the turn ended', (d, id) => d.done(id)],
  ];
  for (const [name, make] of cases) {
    const d = await desk();
    const { id, turn } = await d.working('chat', { allowAlways: ['Write'] });
    d.script.delivery = undefined;
    await d.asks(id, '7', 'Write');
    make(d, id);
    d.clock.tick(5_000);
    await settled();
    assert.deepEqual(d.waiting(id, turn.reply), [], name);
  }
});

test('a grant counts only under the epoch it was made in, and never in Plan', async () => {
  const d = await desk({ settings: { permissions: 'ask', grantsEpoch: 'now' } });
  const { id } = await d.working('chat', { allowAlways: ['Write', 'Edit', 'Bash'], allowAlwaysEpochs: { Write: 'old', Bash: 'now' } });
  for (const tool of ['Write', 'Edit']) {
    await d.asks(id, tool, tool);
    assert.equal(d.approvals.granted(id, tool), false, tool);
  }
  await d.asks(id, 'Bash', 'Bash', { command: 'npm test' });
  assert.deepEqual([d.waiting(id), d.answers()], [['Write', 'Edit'], ['Bash:yes']]);
  assert.equal(d.approvals.granted(id, 'Bash'), true);
  const plan = await desk({ settings: { permissions: 'plan' } });
  const planning = await plan.working('chat', { allowAlways: ['Bash'] });
  assert.equal(plan.approvals.granted(planning.id, 'Bash'), false);
});

test('Always after revocation restores only the chosen tool', async () => {
  const d = await desk({ settings: { permissions: 'ask' } });
  const { id, turn } = await d.working('chat', { allowAlways: ['Write', 'Bash'] });
  assert.equal(d.approvals.granted(id, 'Write'), true);
  await change(d, { grantsEpoch: 'new' });
  assert.equal(d.approvals.granted(id, 'Write'), false);
  await d.asks(id, 'again', 'Bash', { command: 'npm test' });
  assert.deepEqual(d.waiting(id), ['again']);
  assert.equal(await answer(d, id, turn.reply, 'again', true, true), 'ok');
  assert.equal(d.approvals.granted(id, 'Bash'), true);
  assert.equal(d.approvals.granted(id, 'Write'), false);
});

test('grants that were revoked while an Always travelled are not given again', async () => {
  const d = await desk();
  const { id, turn } = await d.working();
  await d.asks(id, '0', 'Write');
  d.script.delivery = undefined;
  const call = answer(d, id, turn.reply, '0', true, true);
  await until(() => d.heard.length === 1);
  await change(d, { grantsEpoch: 'another' });
  d.heard[0]?.ack.send('delivered');
  assert.equal(await call, 'ok');
  assert.equal(d.s.conversations.get(id)?.allowAlways, undefined);
});

test('a process of a looser level gets no yes once a stricter one was picked', async () => {
  const d = await desk();
  const { id } = await d.working('chat', { allowAlways: ['Bash'] });
  replaceSession(d, id, { permissions: 'dontAsk' });
  await d.asks(id, 'x', 'Bash', { command: 'npm test' });
  assert.deepEqual([d.answers(), d.waiting(id)], [['x:no'], []]);
});

test('in Full access a command that works inside a sign-in folder is refused', async () => {
  const d = await desk({ settings: {}, vendor: 'codex' });
  const { id } = await d.working();
  await d.asks(id, 'x', 'command', { command: 'cat auth.json', cwd: join(homedir(), '.codex') });
  assert.deepEqual([d.answers(), d.waiting(id)], [['x:no'], []]);
});

test('a plan of Codex outside Plan draws no card', async () => {
  const d = await desk({ vendor: 'codex' });
  const { id } = await d.working();
  d.says(id, { type: 'permission', requestId: 'x', tool: 'ExitPlanMode', input: { plan: 'x' } });
  await d.asks(id, 'later', 'command', { command: 'npm test' });
  assert.deepEqual([d.waiting(id), d.answers()], [['later'], []]);
});

test('a stricter default reaches a child with a looser level of its own', async () => {
  const d = await desk({ settings: {} });
  const lead = await d.working();
  const child = await d.working('chat', { startedBy: lead.id });
  const stranger = await d.working();
  for (const { id } of [child, stranger]) await d.call('set_access', { id, level: 'dontAsk' });
  await change(d, { permissions: 'ask', grantsEpoch: 'new' });
  await until(() => d.approvals.mode(child.id) === 'ask' && d.s.turns.current(child.id) === undefined);
  assert.deepEqual([d.approvals.mode(child.id), d.s.turns.current(child.id)], ['ask', undefined]);
  assert.equal(d.approvals.mode(stranger.id), 'dontAsk');
});

test('a level whose save failed never undoes the one picked after it', async () => {
  const d = await desk();
  const { id } = await d.working();
  await d.s.conversations.saved(id);
  const store = d.s.store.conversations as { write: typeof d.s.store.conversations.write };
  const { write } = store;
  let fail: (() => void) | undefined;
  store.write = async () => {
    store.write = write;
    await new Promise<void>((_, no) => (fail = () => no(new Error('disk'))));
  };
  const first = keyOf(d.call('set_access', { id, level: 'acceptEdits' }));
  await until(() => fail);
  const second = keyOf(d.call('set_access', { id, level: 'plan' }));
  await until(() => d.approvals.mode(id) === 'plan');
  fail?.();
  assert.equal(await first, 'error.settings.saveFailed');
  assert.equal(await second, 'ok');
  assert.equal(d.approvals.mode(id), 'plan');
});

test('answering the last owned card releases its conversation desk', async (t) => {
  const d = await desk();
  const { id, turn } = await d.working();
  const set = t.mock.method(Map.prototype, 'set');
  assert.ok(d.approvals.own(turn, { requestId: 'own', tool: 'faber.tools.install', input: {}, answered: () => {} }));
  set.mock.restore();
  const desks = set.mock.calls.find(({ arguments: [key, value] }) => key === id && value instanceof Map && value.has('own'))?.this;
  assert.ok(desks instanceof Map);
  assert.equal(await answer(d, id, turn.reply, 'own'), 'ok');
  assert.equal(desks.has(id), false);
});

test('a card of Faber’s own needs its turn and process, and its Always the grants it was drawn under', async () => {
  const heard: { allow: boolean; always: boolean }[] = [];
  const card = (requestId: string) => ({ requestId, tool: 'faber.tools.install', input: { id: 'x' }, answered: (a: { allow: boolean; always: boolean }) => void heard.push(a) });
  const stopped = await desk();
  const one = await stopped.working();
  assert.equal(stopped.approvals.own(one.turn, card('a')), true);
  stopped.s.turns.interrupt(one.id, true);
  assert.equal(stopped.approvals.own(one.turn, card('b')), false);
  assert.equal(await answer(stopped, one.id, one.turn.reply, 'a'), STALE);
  const other = await desk();
  const two = await other.working();
  assert.equal(other.approvals.own(two.turn, card('a')), true);
  replaceSession(other, two.id, { sid: 99 });
  assert.equal(other.approvals.own(two.turn, card('b')), false);
  assert.equal(await answer(other, two.id, two.turn.reply, 'a'), STALE);
  assert.deepEqual(heard, []);
  const epoch = await desk();
  const three = await epoch.working();
  epoch.approvals.own(three.turn, card('a'));
  await change(epoch, { grantsEpoch: 'another' });
  assert.equal(await answer(epoch, three.id, three.turn.reply, 'a', true, true), 'ok');
  const plan = await desk({ settings: { permissions: 'plan' } });
  const four = await plan.working();
  plan.approvals.own(four.turn, card('a'));
  assert.equal(await answer(plan, four.id, four.turn.reply, 'a', true, true), 'ok');
  assert.deepEqual(heard, [{ allow: true, always: false }, { allow: true, always: false }]);
});

test('a plan is not approved on a process that replaced its own, nor while a no to it travels', async () => {
  const approve = (d: Desk, id: string, turnId: string, mode: PermissionMode) => keyOf(d.call('approve_plan', { id, turnId, requestId: 'plan', mode, plan: null }));
  const d = await desk({ settings: { permissions: 'plan' } });
  const { id, turn } = await d.working();
  await d.asks(id, 'plan', 'ExitPlanMode', { plan: 'x' });
  replaceSession(d, id, { sid: 99 });
  assert.equal(await approve(d, id, turn.reply, 'ask'), STALE);
  assert.deepEqual([d.approvals.mode(id), d.answers()], ['plan', []]);
  const busy = await desk({ settings: { permissions: 'plan' } });
  const two = await busy.working();
  await busy.asks(two.id, 'plan', 'ExitPlanMode', { plan: 'x' });
  busy.script.delivery = undefined;
  const no = answer(busy, two.id, two.turn.reply, 'plan', false);
  await until(() => busy.heard.length === 1);
  assert.equal(await approve(busy, two.id, two.turn.reply, 'ask'), STALE);
  busy.heard[0]?.ack.send('delivered');
  assert.equal(await no, 'ok');
  assert.deepEqual([busy.approvals.mode(two.id), busy.answers()], ['plan', ['plan:no']]);
});

test('a request too large to be read is refused at once, and a long file is not', async () => {
  const d = await desk();
  const { id, turn } = await d.working('chat', { allowAlways: ['Write'] });
  const at = performance.now();
  for (const [name, input] of [['text', { content: 'a b '.repeat(2_500_000) }], ['pieces', { list: Array.from({ length: 1_000_000 }, () => 'four') }]] as const) {
    await d.approvals.asked(turn, { requestId: name, tool: 'Write', input });
  }
  assert.ok(performance.now() - at < 2_000);
  assert.deepEqual([d.answers(), d.waiting(id)], [['text:no', 'pieces:no'], []]);
  await d.asks(id, 'file', 'Write', { file_path: 'a.txt', content: 'word '.repeat(100_000) });
  assert.deepEqual(d.answers().at(-1), 'file:yes');
});

/** A message of the person's goes into the running turn, whose answer goes on in a new reply. */
const joins = async (d: Desk, id: string, vendor: 'claude' | 'codex' = 'claude'): Promise<string> => {
  await d.s.turns.send({ conversationId: id, area: 'project', projectId: null, text: 'And the tests too', images: [], files: [], choice: { vendor } } as never);
  const turnId = d.s.conversations.get(id)?.queued?.[0]?.id as string;
  await d.call('send_queued', { id, turnId, cut: false });
  await until(() => d.commands.some(({ command }) => command.kind === 'steer' && command.tag === turnId));
  d.says(id, { type: 'injected', tag: turnId });
  return d.lastOf(id).id;
};

test('what a helper at work asks can still be answered after a message joined the turn, and only there', async () => {
  const d = await desk();
  const { id, turn } = await d.working('project', covered);
  await d.asks(id, 'x', 'Bash', rm);
  assert.deepEqual(d.waiting(id, turn.reply), ['x']);
  const now = await joins(d, id);
  assert.notEqual(now, turn.reply);
  assert.deepEqual([d.waiting(id, turn.reply), d.waiting(id, now)], [[], ['x']]);
  assert.equal(await answer(d, id, turn.reply, 'x'), STALE, 'what was drawn on the old reply is not there any more');
  assert.equal(await answer(d, id, now, 'x'), 'ok');
  assert.deepEqual([d.answers(), d.waiting(id, now)], [['x:yes'], []]);
  d.done(id);
  assert.equal(await answer(d, id, now, 'x'), STALE);
});

test('an answer that crosses with a message that joins the turn counts, and one that was not written can be given again there', async () => {
  for (const [vendor, tool] of [['claude', 'Bash'], ['codex', 'command']] as const) {
    for (const delivery of ['delivered', 'writeFailed'] as const) {
      const d = await desk({ vendor });
      const { id, turn } = await d.working('project', covered);
      await d.asks(id, 'x', tool, { command: 'npm test' });
      d.script.delivery = undefined;
      const click = answer(d, id, turn.reply, 'x', true, true);
      await until(() => d.heard.length === 1);
      const now = await joins(d, id, vendor);
      assert.notEqual(now, turn.reply);
      assert.equal(await answer(d, id, now, 'x'), STALE, 'one answer at a time');
      d.heard[0]?.ack.send(delivery);
      const always = () => d.s.conversations.get(id)?.allowAlways;
      if (delivery === 'delivered') {
        assert.equal(await click, 'ok', vendor);
        assert.deepEqual([d.waiting(id, now), always()], [[], [tool]]);
        continue;
      }
      assert.equal(await click, UNDELIVERED, vendor);
      assert.deepEqual([d.waiting(id, now), always()], [['x'], undefined]);
      d.script.delivery = 'delivered';
      assert.equal(await answer(d, id, now, 'x'), 'ok', vendor);
      assert.deepEqual([d.answers(), d.waiting(id, now)], [['x:yes', 'x:yes'], []]);
    }
  }
});

test('an answer to several cards settles the others when the CLI took the clicked one back and a message joined', async () => {
  for (const again of [false, true]) {
    for (const delivery of ['delivered', 'writeFailed'] as const) {
      const d = await desk();
      const { id, turn } = await d.working('project', covered);
      for (const one of ['x', 'y']) await d.asks(id, one, 'Bash', { command: 'npm test' });
      d.script.delivery = undefined;
      const click = answer(d, id, turn.reply, 'x', true, true);
      await until(() => d.heard.length === 2);
      d.says(id, { type: 'permissionWithdrawn', requestId: 'x' });
      const now = await joins(d, id);
      // Another request under the same id is not the one that was answered.
      if (again) await d.asks(id, 'x', 'Bash', { command: 'npm run lint' });
      d.heard[0]?.ack.send('unknown');
      d.heard[1]?.ack.send(delivery);
      assert.equal(await click, STALE);
      const left = [...(delivery === 'delivered' ? [] : ['y']), ...(again ? ['x'] : [])];
      assert.deepEqual(d.waiting(id, now), left);
      d.script.delivery = 'delivered';
      for (const one of left) assert.equal(await answer(d, id, now, one), 'ok', one);
      assert.deepEqual(d.waiting(id, now), []);
    }
  }
});

test('a click counts when a message joins the turn while the folder is read, and never for the next turn of the process', async () => {
  const d = await desk();
  const { id, turn } = await d.working('project', covered);
  await d.asks(id, 'x', 'Bash', { command: 'npm test' });
  const folders = holdFolders(d);
  const click = answer(d, id, turn.reply, 'x');
  await until(() => folders.looks.length === 1);
  folders.back();
  const now = await joins(d, id);
  folders.let(0);
  assert.equal(await click, 'ok');
  assert.deepEqual([d.answers(), d.waiting(id, now)], [['x:yes'], []]);

  await d.asks(id, 'y', 'Bash', { command: 'npm test' });
  d.script.delivery = undefined;
  const late = answer(d, id, now, 'y', true, true);
  await until(() => d.heard.length === 2);
  d.done(id);
  await until(() => d.s.turns.current(id) === undefined);
  d.says(id, { type: 'ownTurn' });
  assert.equal(d.s.turns.current(id)?.sid, turn.sid);
  d.heard[1]?.ack.send('delivered');
  assert.equal(await late, STALE);
  assert.equal(d.s.conversations.get(id)?.allowAlways, undefined);
});

test('in Full access a contract whose write failed goes back again after a message joined the turn', async () => {
  const { d } = await planned({ settings: {} });
  const { id } = await d.working('project');
  d.script.delivery = 'writeFailed';
  await d.asks(id, 'one', 'Bash', rm);
  await until(() => d.heard.length === 1);
  await settled();
  const now = await joins(d, id);
  assert.deepEqual(d.waiting(id, now), ['one']);
  d.script.delivery = 'delivered';
  d.clock.tick(600_000);
  await until(() => d.heard.length === 2 && d.waiting(id, now).length === 0);
  assert.deepEqual([d.answers(), d.waiting(id, now)], [['one:no', 'one:no'], []]);
});

test('a card of Faber’s own, or of a process that was replaced, does not follow a message into the new reply', async () => {
  const d = await desk();
  const { id, turn } = await d.working('project', covered);
  const heard: string[] = [];
  d.approvals.own(turn, { requestId: 'faber', tool: 'faber.settings', input: {}, answered: async () => {}, dropped: () => void heard.push('dropped') });
  const now = await joins(d, id);
  assert.deepEqual([d.waiting(id, turn.reply), d.waiting(id, now), heard], [[], [], ['dropped']]);

  const plan = await desk({ settings: { permissions: 'plan' } });
  const at = await plan.working('project');
  await plan.asks(at.id, 'plan', 'ExitPlanMode', { plan: 'x' });
  assert.deepEqual(plan.waiting(at.id), ['plan']);
  assert.deepEqual(plan.waiting(at.id, await joins(plan, at.id)), [], 'the message changes what the plan is about');
});

test('a request being looked at while a message joins gets its card on the new reply, not a no', async () => {
  const d = await desk();
  const { id } = await d.working('project', covered);
  const folders = holdFolders(d);
  d.says(id, { type: 'permission', requestId: 'x', tool: 'Bash', input: rm });
  await until(() => folders.looks.length === 1);
  folders.back();
  const now = await joins(d, id);
  folders.let(0);
  await until(() => d.waiting(id, now).length === 1);
  assert.deepEqual([d.waiting(id, now), d.answers()], [['x'], []]);
});

test('a click never answers another request that took the id of the card while the folder was read', async () => {
  const d = await desk();
  const { id, turn } = await d.working();
  await d.asks(id, 'x', 'Bash', { command: 'npm test' });
  const folders = holdFolders(d);
  const click = answer(d, id, turn.reply, 'x');
  await until(() => folders.looks.length === 1);
  d.approvals.withdrawn(id, 'x');
  d.s.conversations.message(id, turn.reply, (m) => delete m.permissions);
  void d.approvals.asked(turn, { requestId: 'x', tool: 'Bash', input: rm });
  await until(() => folders.looks.length === 2);
  folders.let(1);
  await until(() => (d.card(id, 'x')?.input as typeof rm | undefined)?.command === rm.command);
  assert.deepEqual(d.card(id, 'x')?.input, rm);
  folders.let(0);
  assert.equal(await click, STALE);
  assert.deepEqual([d.answers(), d.waiting(id)], [[], ['x']]);
});

test('a card the plan stopped covering while an Always travelled waits for the contract', async () => {
  const { d, plan } = await planned();
  plan.holds = false;
  const { id, turn } = await d.working('project', covered);
  await d.asks(id, '0', 'Bash', { command: 'npm test' });
  d.script.delivery = undefined;
  const call = answer(d, id, turn.reply, '0', true, true);
  await until(() => d.heard.length === 1);
  await d.asks(id, 'late', 'Bash', rm);
  plan.holds = true;
  d.s.conversations.edit(id, 'plans', (c) => delete c.plan);
  d.heard[0]?.ack.send('delivered');
  assert.equal(await call, 'ok');
  assert.deepEqual([d.answers(), d.card(id, 'late')?.tool], [['0:yes'], 'AskUserQuestion']);
});

test('an Always that the person takes back before the CLI confirmed it is not kept', async () => {
  const d = await desk();
  const { id, turn } = await d.working('project', covered);
  await d.asks(id, 'x', 'Bash', { command: 'npm test' });
  d.script.delivery = undefined;
  const click = answer(d, id, turn.reply, 'x', true, true);
  await until(() => d.heard.length === 1);
  await d.call('forget_grant', { id, tool: 'Bash' });
  d.heard[0]?.ack.send('delivered');
  assert.equal(await click, 'ok', 'the request itself was let through');
  assert.equal(d.approvals.granted(id, 'Bash'), false);
  await d.asks(id, 'y', 'Bash', { command: 'npm test' });
  assert.deepEqual(d.waiting(id), ['y']);
});

test('an Always answers every card that waits, also when a message joins the turn while it goes over them', async () => {
  for (let ticks = 0; ticks < 12; ticks += 1) {
    const d = await desk();
    const { id, turn } = await d.working('project', covered);
    await d.asks(id, 'x', 'Bash', { command: 'npm test' });
    d.script.delivery = undefined;
    const click = answer(d, id, turn.reply, 'x', true, true);
    await until(() => d.heard.length === 1);
    for (let n = 0; n < 10; n += 1) await d.asks(id, `y${n}`, 'Bash', { command: 'npm test' });
    await d.s.turns.send({ conversationId: id, area: 'project', projectId: null, text: 'And the tests too', images: [], files: [], choice: { vendor: 'claude' } } as never);
    const turnId = d.s.conversations.get(id)?.queued?.[0]?.id as string;
    await d.call('send_queued', { id, turnId, cut: false });
    await settled();
    d.script.delivery = 'delivered';
    d.heard[0]?.ack.send('delivered');
    for (let n = 0; n < ticks; n += 1) await new Promise((done) => setImmediate(done));
    d.says(id, { type: 'injected', tag: turnId });
    assert.equal(await click, 'ok');
    await settled();
    assert.deepEqual(d.waiting(id, d.lastOf(id).id), [], `after ${ticks}`);
  }
});

test('an Always reaches the cards of the new reply also when the CLI had taken the clicked one back before it confirmed it', async () => {
  const d = await desk();
  const { id, turn } = await d.working('project', covered);
  for (const one of ['x', 'y']) await d.asks(id, one, 'Bash', { command: 'npm test' });
  d.script.delivery = undefined;
  const click = answer(d, id, turn.reply, 'x', true, true);
  await until(() => d.heard.length === 2);
  d.says(id, { type: 'permissionWithdrawn', requestId: 'x' });
  const now = await joins(d, id);
  await d.asks(id, 'late', 'Bash', { command: 'npm test' });
  d.script.delivery = 'delivered';
  for (const one of [0, 1]) d.heard[one]?.ack.send('delivered');
  assert.equal(await click, 'ok');
  await settled();
  assert.deepEqual([d.answers(), d.waiting(id, now)], [['x:yes', 'y:yes', 'late:yes'], []]);
});

test('a yes by a rule that was not written becomes a card on the reply the turn goes on in, and none in another process', async () => {
  for (const goes of ['on', 'to another process'] as const) {
    const d = await desk();
    const { id, turn } = await d.working('project', { ...covered, allowAlways: ['Bash'] });
    d.script.delivery = undefined;
    d.says(id, { type: 'permission', requestId: 'x', tool: 'Bash', input: { command: 'npm test' } });
    await until(() => d.heard.length === 1);
    if (goes === 'on') await joins(d, id);
    else {
      d.done(id);
      await settled();
      d.live.delete(id);
      await d.s.turns.sendByItself(id, 'Go on.', { why: 'wake.asked' });
      await settled();
      assert.notEqual(d.s.turns.current(id)?.sid, turn.sid);
    }
    d.heard[0]?.ack.send('writeFailed');
    await settled();
    assert.notEqual(d.lastOf(id).id, turn.reply);
    assert.deepEqual([d.waiting(id, turn.reply), d.waiting(id)], [[], goes === 'on' ? ['x'] : []], goes);
  }
});

test('a contract whose write failed is not sent back again once the level asks the person', async () => {
  const { d } = await planned({ settings: {} });
  const { id } = await d.working('project');
  d.script.delivery = 'writeFailed';
  await d.asks(id, 'one', 'Bash', rm);
  await until(() => d.heard.length === 1);
  await settled();
  replaceSession(d, id, { permissions: 'ask' });
  d.script.delivery = 'delivered';
  d.clock.tick(600_000);
  await settled();
  assert.deepEqual([d.answers(), d.waiting(id)], [['one:no'], ['one']]);
});
