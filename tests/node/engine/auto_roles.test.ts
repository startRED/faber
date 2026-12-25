// What a later message of an Auto conversation runs on: the effort its verdict asks for, a model by what the turn does, and
// the messages that wait while a light model answers.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Choice, Message, QueuedTurn, Vendor } from '../../../src/shared/model.ts';
import { NOW, routingDesk, type RoutingDesk, settle } from './support/routing_desk.ts';

const BIG = 'Now add customer accounts with login, password reset and card payments';
const SMALL = 'Change the title color of the page to blue';
const CARRY_ON = 'pode continuar agora sozinho as tarefas que vc tava fazendo e conduzindo tudo sozinho até o shipping pronto';
const OPUS = 'claude-opus-5-6';
const SONNET = 'claude-sonnet-5-6';

const verdict = (kind: string, difficulty: string, check = 'glance', scope = 'tight', confidence = 0.95): string => JSON.stringify({ kind, difficulty, check, scope, confidence });
/** The read of what the person types ends before Send. */
const typed = async (d: RoutingDesk, text: string, said: string): Promise<void> => {
  d.answers.ask = async () => said;
  await d.module.handlers.route_draft?.({ req: { conversationId: 'c', area: 'chat', projectId: null, choice: { vendor: 'auto' } }, text } as never, undefined as never);
  await settle();
};
/** One more Auto turn: the reply as it was routed, already answered. */
const turn = async (d: RoutingDesk, text: string, wake?: string, id?: string): Promise<Message> => {
  const c = d.records.get('c');
  assert.ok(c);
  const n = c.messages.length;
  c.messages.push({ id: id ?? `q${n}`, role: 'user', text, at: n, ...(wake !== undefined && { wake: { why: wake } }) }, { id: `r${n}`, role: 'assistant', text: '', at: n, status: 'streaming' });
  const pick = await d.route('c', text);
  assert.ok(pick);
  return Object.assign(d.last('c'), { status: 'done', effort: pick.effort });
};
const plan = (underWay: boolean) => ({ steps: (underWay ? ['done', 'active', 'pending'] : ['pending']).map((state) => ({ text: 'step', state })), at: 0 }) as never;
/** A conversation whose one answer ran on this. */
const after = async (vendor: Vendor, model: string, effort: Message['effort'], reason: string, more: object = {}): Promise<RoutingDesk> => {
  const d = await routingDesk({ projects: [{ id: 'p', name: 'P', path: 'P', separateCopies: true }] as never });
  // As much used as time went by: the quota pulls to neither side.
  d.subscribe('claude', 0.57);
  d.subscribe('codex', 0.57);
  d.sent('c', 'the first request', { sessions: { [vendor]: 'kept' }, ...more });
  Object.assign(d.last('c'), { status: 'done', vendor, model, effort, reason });
  return d;
};
const light = (more: object = {}) => after('claude', SONNET, 'low', 'reason.autoSimple', more);

test('a tentative session can lower effort', async () => {
  const d = await after('codex', 'gpt-6.2-sol', 'xhigh', 'reason.route.code.hard', { area: 'chat', sessions: {}, tentative: { codex: 'started' } });
  await typed(d, 'follow-up', verdict('chat', 'easy'));
  assert.equal((await turn(d, 'follow-up')).effort, 'low');
});

test('each verdict sets the effort of its message, inside the same model', async () => {
  const d = await after('codex', 'gpt-6.2-sol', 'xhigh', 'reason.route.code.hard', { area: 'chat' });
  const cases = [
    ['chat', 'easy', 'glance', 'tight', 0.95, 'low', 'reason.autoEffortLowered'],
    ['math', 'medium', 'machine', 'tight', 0.95, 'xhigh', 'reason.autoEffortRaised'],
    ['code', 'hard', 'machine', 'open', 0.95, 'xhigh', undefined],
    ['chat', 'easy', 'blind', 'tight', 0.95, 'xhigh', undefined],
    ['chat', 'easy', 'glance', 'tight', 0.69, 'xhigh', undefined],
    ['chat', 'easy', 'glance', 'tight', 0.7, 'low', 'reason.autoEffortLowered'],
    ['code', 'hard', 'blind', 'open', 0.95, 'xhigh', 'reason.autoEffortRaised'],
  ] as const;
  for (const [i, [kind, level, check, scope, confidence, effort, reason]] of cases.entries()) {
    await typed(d, `follow-up ${i}`, verdict(kind, level, check, scope, confidence));
    const m = await turn(d, `follow-up ${i}`);
    assert.deepEqual([m.vendor, m.model, m.effort, m.reason?.startsWith('reason.autoEffort') ? m.reason : undefined], ['codex', 'gpt-6.2-sol', effort, reason], `message ${i}`);
    const act = m.acts?.at(-1);
    assert.deepEqual([act?.change, act?.params?.kind, act?.params?.difficulty, act?.params?.scope, act?.params?.check], [undefined, kind, level, scope, check]);
  }
});

test('Claude starts again for a lower effort only when two messages in a row ask, and for a higher one at once', async () => {
  const d = await after('claude', OPUS, 'high', 'reason.route.code.hard', { area: 'chat' });
  const ask = async (text: string, said?: string) => {
    if (said !== undefined) await typed(d, text, said);
    const m = await turn(d, text);
    return [m.effort, m.reason];
  };
  const easy = verdict('chat', 'easy');
  const hard = JSON.stringify({ kind: 'code', difficulty: 'hard', check: 'blind', scope: 'open', confidence: 1, best: true });
  assert.equal((await ask('first easy', easy))[0], 'high');
  assert.equal((await ask('a gap nobody judged'))[0], 'high');
  assert.equal((await ask('easy after the gap', easy))[0], 'high', 'a gap breaks the row');
  assert.deepEqual(await ask('second easy', easy), ['medium', 'reason.autoEffortLowered']);
  assert.deepEqual(await ask('hard again', hard), ['high', 'reason.autoEffortRaised']);
});

test('a session that works, or that could not be resumed, is not restarted for less effort', async () => {
  for (const more of [{ temporary: true }, { sessions: {} }]) {
    const d = await after('codex', 'gpt-6.2-sol', 'xhigh', 'reason.route.code.hard', { area: 'chat', ...more });
    await typed(d, 'thanks', verdict('chat', 'easy'));
    assert.equal((await turn(d, 'thanks')).effort, 'xhigh', JSON.stringify(more));
  }
});

test('Auto chosen in the middle takes the next turn, whoever starts it', async () => {
  for (const wake of [undefined, 'wake.keepGoing']) {
    const d = await after('claude', 'claude-fable-5-2', 'high', 'reason.chosen', { plan: plan(true) });
    const next = await turn(d, CARRY_ON, wake);
    assert.deepEqual([next.model, next.reason, next.acts?.at(-1)?.why], [OPUS, 'reason.autoConducting', 'reason.autoConducting']);
  }
});

test('carrying a plan on moves to a lighter effort at the second turn in a row that wants it', async () => {
  const d = await after('claude', `${OPUS}[1m]`, 'high', 'reason.route.code.hard', { plan: plan(true) });
  const first = await turn(d, '', 'wake.keepGoing');
  assert.deepEqual([first.model, first.effort], [`${OPUS}[1m]`, 'high']);
  const second = await turn(d, '', 'wake.keepGoing');
  assert.deepEqual([second.effort, second.reason], ['medium', 'reason.autoConducting']);
});

test('a small model the person named holds until the plan\'s work goes on', async () => {
  const d = await after('claude', 'claude-haiku-5-5', 'medium', 'reason.autoNamed');
  assert.equal((await turn(d, 'what does the plan say?')).model, 'claude-haiku-5-5');
  Object.assign(d.records.get('c') ?? {}, { plan: plan(true) });
  const building = await turn(d, '', 'wake.keepGoing');
  assert.deepEqual([building.model, building.reason], [OPUS, 'reason.autoConducting']);
});

test('a server left on does not hold the light model, and work that ends by itself does', async () => {
  const cases: [command: string, text: string, wake: string | undefined, underWay: boolean, raised: string | undefined][] = [
    ['npm run dev', BIG, undefined, false, 'reason.autoImmediate'],
    ['node server.js', BIG, undefined, false, 'reason.autoImmediate'],
    ['npm run dev', SMALL, undefined, false, undefined],
    ['npm run dev', '', 'wake.keepGoing', false, undefined],
    ['cargo test', BIG, undefined, false, undefined],
    ['npm run dev', BIG, undefined, true, 'reason.autoConducting'],
    ['npm run dev', '', 'wake.keepGoing', true, undefined],
    ['cargo test', BIG, undefined, true, undefined],
    ['npm run dev', `use o opus. ${BIG}`, undefined, false, 'reason.autoNamed'],
  ];
  for (const [label, text, wake, underWay, raised] of cases) {
    const d = await light({ plan: plan(underWay) });
    d.background.set('c', { commands: 1, agents: 0, label, since: NOW * 1000 });
    const next = await turn(d, text, wake);
    assert.deepEqual([next.model, next.effort, next.reason], raised === undefined ? [SONNET, 'low', 'reason.autoSimple'] : [OPUS, 'medium', raised], `${label} / ${text} / ${wake} / ${underWay}`);
    if (raised !== undefined || text === SMALL) continue;
    d.background.clear();
    assert.equal((await turn(d, BIG)).model, OPUS, `${label}: the next message moves up`);
  }
});

test('nothing between a small request and a big one holds the light model', async () => {
  const cases: [string, (d: RoutingDesk) => void][] = [
    ['an answer of the model on this PC', (d) => void d.records.get('c')?.messages.push({ id: 'ask', role: 'user', text: 'Hi', at: 4 }, { id: 'local', role: 'assistant', text: 'Hi', at: 5, status: 'done', vendor: 'local', model: 'qwen', effort: 'medium', reason: 'reason.chosen' })],
    ['a plan limit that ended it', (d) => Object.assign(d.last('c'), { reason: 'reason.waiting', status: 'error', acts: [{ kind: 'route', actor: { who: 'faber' }, why: 'reason.autoSimple' }] })],
    ['a light model the table lost', (d) => Object.assign(d.last('c'), { model: 'claude-sonnet-5-1' })],
    ['an answer that never reached its CLI', (d) => void delete d.last('c').effort],
    ['a test run that hangs for a day', (d) => d.background.set('c', { commands: 1, agents: 0, label: 'cargo test', since: NOW * 1000 - 86_400_000 })],
  ];
  for (const [name, between] of cases) {
    const d = await light();
    between(d);
    const next = await turn(d, BIG);
    assert.deepEqual([next.model, next.effort, next.reason], [OPUS, 'medium', 'reason.autoImmediate'], name);
  }
});

test('a turn that only finishes the answer keeps its model', async () => {
  for (const why of ['wake.conclusion', 'wake.checksFixing']) {
    const d = await light();
    const again = await turn(d, 'Close the answer above with its box.', why);
    assert.deepEqual([again.model, again.effort], [SONNET, 'low'], why);
  }
});

// ---- Messages that wait ----

const queue = (d: RoutingDesk, id: string, text: string, choice: Choice = { vendor: 'auto' }): QueuedTurn => {
  const c = d.records.get('c');
  const q: QueuedTurn = { id, text, choice, at: 9 };
  if (c) c.queued = [...(c.queued ?? []), q];
  d.port.queued.sent('c');
  return q;
};
const waiting = async (reason = 'reason.autoSimple') => {
  const d = await light({ area: 'project' });
  Object.assign(d.last('c'), { status: 'streaming', reason });
  return d;
};

test('a waiting message that needs more than the light model keeps a turn of its own', async () => {
  const cases: [reason: string, text: string, judged: string | undefined, apart: boolean][] = [
    ['reason.autoSimple', BIG, undefined, true],
    ['reason.autoSimple', BIG, 'hard', true],
    ['reason.autoSimple', 'Leave the 2020 folder alone', 'medium', false],
    ['reason.autoSimple', SMALL, undefined, false],
    ['reason.route.code.medium', BIG, undefined, false],
  ];
  for (const [reason, text, judged, apart] of cases) {
    const d = await waiting(reason);
    if (judged !== undefined) await typed(d, text, verdict('code', judged, 'machine'));
    queue(d, 'q', text);
    assert.deepEqual(d.port.queued.apart('c', new Set(['q'])), apart ? ['q'] : [], `${reason} / ${text} / ${judged}`);
    assert.deepEqual(d.port.queued.apart('c', new Set()), [], 'what the person pressed stays');
  }
});

test('nothing the person wrote overtakes one that waits, and a mark goes with its reason', async () => {
  const d = await waiting();
  const page = queue(d, 'page', 'now create the contact page');
  const blue = queue(d, 'blue', 'muda a cor do botão pra azul', { vendor: 'claude', model: SONNET });
  const ours = new Set(['page', 'blue']);
  assert.deepEqual(d.port.queued.apart('c', ours), ['page', 'blue']);
  Object.assign(page, { after: true });
  Object.assign(blue, { after: true });
  assert.deepEqual(d.port.queued.apart('c', ours), []);
  page.text = SMALL;
  assert.deepEqual(d.port.queued.apart('c', ours), ['page', 'blue'], 'both may join the answer now');
});

test('a waiting message keeps the verdict that was ready when it was sent, and no later one', async () => {
  const d = await after('codex', 'gpt-6.2-sol', 'xhigh', 'reason.route.code.hard', { area: 'chat' });
  await typed(d, 'thanks a lot', JSON.stringify({ ...JSON.parse(verdict('chat', 'easy')), new_subject: true }));
  queue(d, 'q1', 'thanks a lot');
  assert.equal(d.port.queued.newSubject('q1'), true);
  queue(d, 'q3', 'hard work that is still being read');
  await typed(d, 'hard work that is still being read', verdict('chat', 'easy'));
  assert.equal(d.port.queued.newSubject('q3'), false);
  assert.equal((await turn(d, 'thanks a lot', undefined, 'q1')).effort, 'low', 'its own verdict');
  Object.assign(d.last('c'), { effort: 'xhigh' });
  assert.equal((await turn(d, 'hard work that is still being read', undefined, 'q3')).effort, 'xhigh', 'nothing was ready at Send');
  queue(d, 'gone', 'thanks a lot');
  Object.assign(d.records.get('c') ?? {}, { queued: [] });
  d.port.queued.tidy('c');
  assert.equal(d.port.queued.newSubject('gone'), false);
});
