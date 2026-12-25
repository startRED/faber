// What happens to a turn whose account ran out: it goes on elsewhere, waits, or stops, and money is spent only with a yes.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { temporaryFolder } from '../temp.ts';
import type { Message } from '../../../src/shared/model.ts';
import { CODEX, DAY, NOW, type RoutingDesk, routingDesk, settle } from './support/routing_desk.ts';

const HOUR = 3600;
const PERSON = { outside: false, checkRevoked: () => {} };
const chosen = { reason: 'reason.chosen' };
const approve = async (d: RoutingDesk, vendor: 'claude' | 'codex' = 'claude'): Promise<void> => d.module.handlers.approve_credits?.({ id: 'c', turnId: d.last('c').id, vendor }, PERSON);
const move = async (d: RoutingDesk): Promise<void> => d.module.handlers.move_turn?.({ id: 'c', turnId: d.last('c').id }, PERSON);
const stale = { key: 'error.permission.stale' };
/** Claude and Codex are both subscriptions with room. */
const two = async (): Promise<RoutingDesk> => {
  const d = await routingDesk();
  d.subscribe('claude');
  d.subscribe('codex');
  return d;
};
const full = (d: RoutingDesk, vendor: 'claude' | 'codex', resetsAt: number): void => {
  d.port.quota(vendor, { window: 'five_hour', used: 1, resetsAt });
  d.port.signals(vendor, { reach: { out: resetsAt } });
};

test('a yes or a move for a conversation that is gone is stale, and nothing starts', async () => {
  const d = await two();
  const asked = { id: 'gone', turnId: 'none' };
  await assert.rejects(async () => d.module.handlers.approve_credits?.({ ...asked, vendor: 'claude' }, PERSON), stale);
  await assert.rejects(async () => d.module.handlers.move_turn?.(asked, PERSON), stale);
  assert.equal(d.dispatched.length, 0);
});

test('an AI out of quota hands Auto\'s turn to another with room, with what it had already done', async () => {
  const d = await two();
  d.sent('c', 'fix it', { area: 'chat' });
  assert.equal(await d.out('c', 'claude', { text: 'Half of it' }), true);
  const [work] = d.dispatched;
  assert.equal(work?.pick.vendor, 'codex');
  assert.equal(work.byHand, false);
  assert.match(work.text, /fix it[\s\S]*partial answer:\nHalf of it/);
  const last = d.last('c');
  assert.deepEqual([last.reason, last.movedFrom, last.movedFromModel, last.status], ['reason.moved.full', 'claude', 'm', 'streaming']);
  assert.deepEqual(last.acts?.at(-1)?.params, { vendor: 'codex' });
});

test('pictures and files sent with the message go along', async () => {
  const d = await two();
  d.sent('c', 'look', { area: 'chat' });
  const question = d.records.get('c')?.messages[0] as Message;
  Object.assign(question, { images: [{ mime: 'image/png', data: 'AA' }], attachments: ['a.txt'] });
  await d.out('c', 'claude');
  assert.equal(d.dispatched[0]?.images.length, 1);
  assert.match(d.dispatched[0]?.text ?? '', /Attached files \(in your working folder\):\n- attachments\/a\.txt/);
});

test('a model the person picked never moves by itself, and moves at their word', async () => {
  const d = await two();
  d.sent('c', 'x', { area: 'chat' });
  await d.out('c', 'claude', chosen);
  assert.equal(d.last('c').error, 'error.quotaOut');
  assert.equal(d.dispatched.length, 0);
  assert.equal(d.last('c').recovery?.by_hand, true, 'the buttons still work after a restart');
  await move(d);
  await assert.rejects(move(d), stale, 'a second click finds it on its way');
  await settle();
  assert.equal(d.dispatched[0]?.pick.vendor, 'codex');
  assert.equal(d.last('c').recovery, undefined);
});

test('while the person is away it moves a picked model too, up to the cap', async () => {
  const d = await two();
  d.sent('c', 'x', { area: 'chat', keepGoing: { left: 3 } as never });
  await d.out('c', 'claude', chosen);
  assert.equal(d.dispatched[0]?.pick.vendor, 'codex');
  assert.equal(d.moves.switched, 1);
  d.moves.left = 0;
  d.live.delete('c');
  await d.port.recover('c', d.last('c').id);
  assert.equal(d.last('c').error, 'error.moveFailed');
});

test('one move for a reply: the next limit ends it as it was', async () => {
  const d = await two();
  d.sent('c', 'x', { area: 'chat' });
  await d.out('c', 'claude');
  d.live.delete('c');
  await d.port.recover('c', d.last('c').id);
  const last = d.last('c');
  assert.deepEqual([last.error, last.vendor, last.model, last.reason, last.movedFrom], ['error.moveFailed', 'claude', 'm', 'reason.route.code.hard', undefined]);
  assert.equal(last.acts?.some((a) => a.what === 'act.recovery.moved'), false);
});

test('a start that fails on the new AI says that the move failed', async () => {
  const d = await two();
  d.sent('c', 'x', { area: 'chat' });
  d.answers.start = async () => { throw new Error('no process'); };
  await d.out('c', 'claude');
  assert.equal(d.last('c').error, 'error.moveFailed');
});

const LONG: readonly Partial<Message>[] = [{ role: 'user', text: 'first words' }, { text: 'y'.repeat(30_000), attachments: ['old.txt'] }];
test('a long conversation moves with a summary, and its files are kept outside of it', async () => {
  const d = await two();
  d.answers.ask = async () => 'what was said';
  d.sent('c', 'x', { area: 'chat' }, LONG);
  await d.out('c', 'claude');
  assert.equal(d.asked[0]?.part, 'recovery');
  assert.equal(d.asked[0]?.vendor, 'codex');
  assert.match(d.dispatched[0]?.text ?? '', /Summary of this conversation[\s\S]*what was said\n\[attached file: attachments\/old\.txt\]/);
  assert.equal(d.last('c').reason, 'reason.moved.summary');
});

test('no summary, no move; and nobody to write one sends the newest messages', async () => {
  const d = await two();
  d.sent('c', 'x', { area: 'chat' }, LONG);
  await d.out('c', 'claude');
  assert.equal(d.last('c').error, 'error.moveFailed');

  const g = await routingDesk({ installed: ['claude', 'gemini'], settings: { permissions: 'dontAsk' } });
  g.subscribe('claude');
  g.subscribe('gemini');
  g.s.conversations.folder = async () => 'F:/nothing/here';
  g.sent('c', 'x', { area: 'chat' }, LONG);
  await g.out('c', 'claude');
  assert.equal(g.last('c').reason, 'reason.moved.recent');
  assert.match(g.dispatched[0]?.text ?? '', /Earlier messages are left out here/);
});

test('a stop while the summary is written starts nothing', async () => {
  const d = await two();
  let answer: (words: string) => void = () => {};
  d.answers.ask = () => new Promise((done) => void (answer = done));
  d.sent('c', 'x', { area: 'chat' }, LONG);
  const moving = d.out('c', 'claude');
  await settle();
  d.last('c').status = 'stopped';
  answer('late');
  await moving;
  assert.equal(d.dispatched.length, 0);
});

test('an AI that the folder or the level keeps out is not a place to move to', async () => {
  const d = await routingDesk({ installed: ['claude', 'gemini'] });
  d.subscribe('claude');
  d.subscribe('gemini');
  d.sent('c', 'x', { area: 'chat' });
  full(d, 'claude', NOW + HOUR);
  await d.out('c', 'claude');
  assert.equal(d.dispatched.length, 0, 'its folder could not be read');
  assert.equal(d.last('c').waitUntil, NOW + HOUR);
});

test('with no AI free the reply waits for the first reset and then goes on by itself', async () => {
  const d = await two();
  full(d, 'claude', NOW + 2 * HOUR);
  full(d, 'codex', NOW + HOUR);
  d.sent('c', 'x', { area: 'chat' });
  await d.out('c', 'codex', { model: CODEX[0]?.id as string });
  let last = d.last('c');
  assert.deepEqual([last.waitUntil, last.status, last.reason, last.acts?.at(-1)?.what], [NOW + HOUR, 'streaming', 'reason.waiting', 'act.recovery.waited']);
  d.clock.tick(HOUR * 1000 - 1);
  await settle();
  assert.equal(d.dispatched.length, 0);
  assert.deepEqual(d.unattended, []);
  d.port.signals('codex', { reach: 'clear' });
  d.clock.tick(1);
  await settle();
  last = d.last('c');
  assert.equal(d.dispatched[0]?.pick.vendor, 'codex');
  assert.equal(last.waitUntil, undefined);
  assert.deepEqual(d.unattended, ['c'], 'the person may have left: it does not operate their computer');
});

test('a reset too far away, or not known, ends the reply and says so', async () => {
  const d = await two();
  full(d, 'claude', NOW + 2 * DAY);
  full(d, 'codex', NOW + 2 * DAY);
  d.sent('c', 'x', { area: 'chat' });
  await d.out('c', 'claude');
  assert.deepEqual([d.last('c').status, d.last('c').error, d.last('c').waitUntil], ['error', 'error.quotaWait', NOW + 2 * DAY]);
  assert.equal(d.last('c').recovery?.pick.reason, 'reason.route.code.hard');
});

test('a wait the person asked for stays on the model they picked, and what is sent again is Faber\'s own', async () => {
  const d = await two();
  full(d, 'claude', NOW + HOUR);
  d.sent('c', 'x', { area: 'chat' });
  await d.out('c', 'claude', chosen);
  await d.port.waitForReset('c', d.last('c').id);
  assert.equal(d.last('c').waitUntil, NOW + HOUR);
  d.port.signals('claude', { reach: 'clear' });
  d.clock.tick(HOUR * 1000);
  await settle();
  assert.deepEqual([d.dispatched[0]?.pick.vendor, d.dispatched[0]?.byHand], ['claude', false]);
  // The account turns out to bill by use: the person did not send this one, so it ends.
  d.port.signals('claude', { billing: 'usageBilled' });
  assert.equal(d.running.has('c'), false);
});

test('Faber\'s own message does not go on once the day\'s money is gone; a stopped one never does', async () => {
  const d = await two();
  for (const vendor of ['claude', 'codex'] as const) full(d, vendor, NOW + HOUR);
  d.sent('c', 'x', { area: 'chat', goalFix: {} as never });
  Object.assign(d.records.get('c')?.messages[0] ?? {}, { wake: { why: 'wake.goal' } });
  await d.out('c', 'claude');
  d.moves.outOfMoney = true;
  d.clock.tick(HOUR * 1000);
  await settle();
  assert.equal(d.last('c').error, 'reason.goal.cap');
  d.sent('s', 'x', { area: 'chat', stopped: true } as never);
  assert.equal(await d.out('s', 'claude'), false);
  assert.equal(d.dispatched.length, 0);
});

test('credits are spent on one reply, on one AI, once, and only with a yes', async () => {
  const d = await two();
  const paid = (): void => d.port.signals('claude', { billing: 'subscription', paidFallback: true, reach: { out: null } });
  d.sent('c', 'x', { area: 'chat' });
  await d.out('c', 'claude', chosen);
  paid();
  assert.equal(d.port.whyNot('claude', 'm', true, 'turn'), 'error.quotaOut');
  await assert.rejects(approve(d, 'codex'), stale, 'another AI than the one that ran out');
  await approve(d);
  assert.deepEqual([d.dispatched[0]?.pick.vendor, d.dispatched[0]?.byHand], ['claude', true]);
  paid();
  assert.equal(d.running.has('c'), true, 'it may spend them');
  const reply = { conversation: 'c', reply: d.last('c').id };
  assert.equal(d.port.whyNot('claude', 'm', true, 'turn', reply), 'error.quotaOut', 'the yes was used up');
  await assert.rejects(approve(d), stale, 'it runs');

  d.sent('o', 'y', { area: 'chat' });
  Object.assign(d.last('o'), { vendor: 'claude', model: 'm', ...chosen });
  d.turn('o', 'claude');
  paid();
  assert.equal(d.running.has('o'), false, 'the yes of one conversation is not another\'s');
});

test('a yes is refused where paid use is off or the account bills by use', async () => {
  const d = await two();
  d.sent('c', 'x', { area: 'chat' });
  await d.out('c', 'claude', chosen);
  await assert.rejects(approve(d), stale, 'the account never spends past the plan');
  d.port.signals('claude', { paidFallback: true, billing: 'usageBilled' });
  await assert.rejects(approve(d), stale);
  assert.equal(d.dispatched.length, 0);
});

test('a turn that began to spend unasked credits goes on elsewhere under Auto', async () => {
  const d = await two();
  d.sent('c', 'x', { area: 'chat' });
  Object.assign(d.last('c'), { vendor: 'claude', model: 'm', effort: 'high', reason: 'reason.route.code.hard' });
  d.turn('c', 'claude');
  d.port.signals('claude', { overageActive: true });
  await settle();
  assert.equal(d.dispatched[0]?.pick.vendor, 'codex');
});

test('what was asked of the model on this PC goes nowhere else', async () => {
  const d = await two();
  d.sent('c', 'x', { area: 'chat' });
  Object.assign(d.last('c'), { vendor: 'local', model: 'mine', ...chosen });
  await d.port.recover('c', d.last('c').id);
  assert.equal(d.last('c').error, 'error.driverStopped');
});

test('work moves only to an AI that may start in that folder, at that level', async () => {
  const root = temporaryFolder('recovery');
  const deep = '.agents/skills/foreign/1/2/3/4/5/6/7/8/notes.md';
  const at = (name: string, file?: string): string => {
    const folder = join(root, name);
    mkdirSync(dirname(join(folder, file ?? 'x')), { recursive: true });
    if (file) writeFileSync(join(folder, file), '{}');
    return folder;
  };
  const cases = [
    ['gemini', 'auto', at('level'), false],
    ['gemini', 'dontAsk', at('hooks', '.agents/hooks.json'), false],
    ['gemini', 'dontAsk', at('deep', deep), false],
    ['codex', 'dontAsk', at('deep', deep), false],
    ['codex', 'dontAsk', at('plain'), true],
    ['gemini', 'dontAsk', at('plain'), true],
  ] as const;
  for (const [other, permissions, folder, moves] of cases) {
    const d = await routingDesk({ installed: ['claude', other], settings: { permissions }, projects: [{ id: 'p', name: 'P', path: folder, separateCopies: true }] as never });
    d.subscribe('claude');
    d.subscribe(other);
    full(d, 'claude', NOW + HOUR);
    Object.assign(d.s.conversations, { folder: async () => folder });
    Object.assign(d.s.store, { keptSkills: async () => ({}) });
    d.sent('c', 'x');
    await d.out('c', 'claude');
    assert.equal(d.dispatched[0]?.pick.vendor, moves ? other : undefined, `${other} ${permissions} ${folder}`);
    assert.equal(d.last('c').waitUntil, moves ? undefined : NOW + HOUR);
  }
});

test('an idle session lets a quota wait wake', async () => {
  const d = await two();
  full(d, 'claude', NOW + HOUR);
  d.sent('c', 'x', { area: 'chat' });
  await d.out('c', 'claude', chosen);
  d.live.set('c', { sid: 3, vendor: 'codex' });
  await d.port.waitForReset('c', d.last('c').id);
  d.port.signals('claude', { reach: 'clear' });
  d.clock.tick(HOUR * 1000);
  await settle();
  assert.equal(d.dispatched[0]?.pick.vendor, 'claude');
});

test('a credit stop retires the session before done', async () => {
  const d = await two();
  d.sent('c', 'x', { area: 'chat' });
  Object.assign(d.last('c'), chosen, { vendor: 'claude' });
  d.turn('c', 'claude');
  const heard = d.s.turns.heard;
  const alive: boolean[] = [];
  d.s.turns.heard = (id, sid, event) => {
    if (event.type === 'done') alive.push(d.live.has(id));
    heard(id, sid, event);
  };
  d.port.signals('claude', { overageActive: true });
  assert.deepEqual(alive, [false]);
});

test('idle credit news spares a new request', async () => {
  const d = await two();
  const reply = d.sent('c', 'x', { area: 'chat' });
  Object.assign(d.last('c'), chosen, { vendor: 'codex' });
  d.live.set('c', { sid: 1, vendor: 'claude' });
  d.running.set('c', { conversation: 'c', reply, sid: 0 });
  d.port.signals('claude', { overageActive: true });
  assert.deepEqual(d.retired, []);
  assert.ok(d.running.has('c'));
});
