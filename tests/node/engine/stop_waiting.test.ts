// Stop on a reply no CLI is working on: it waits for its quota, or moves to another AI. The real routing, turns and
// conversations, with accounts the test sets and sessions that only listen.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { SideQuestion } from '../../../src/contract/ports.ts';
import { routingWith, type RoutingPlus } from '../../../src/engine/routing.ts';
import type { Conversation, Message, Vendor } from '../../../src/shared/model.ts';
import { newLedger } from '../../../src/store/ledger.ts';
import { temporaryFolder } from '../temp.ts';
import { type Desk, openDesk, settled } from './support/desk.ts';
import { CODEX, NOW } from './support/routing_desk.ts';

const HOUR = 3600;
const nothing = { code: 1, stdout: new Uint8Array(), stderr: new Uint8Array(), cut: false };
type World = Desk & { readonly routing: RoutingPlus; readonly asked: SideQuestion[]; readonly answer: (said: string | null) => void };

const world = async (folder: string, disk = new Map<string, Conversation>(), start = NOW * 1000): Promise<World> => {
  const kept = <T>(first: T) => {
    let now = first;
    return { now: () => now, forSpending: async () => now, change: async (change: (now: T) => T) => (now = change(now)) };
  };
  const asked: SideQuestion[] = [];
  const answers: ((said: string | null) => void)[] = [];
  const d = await openDesk({
    folder, disk, start,
    world: {
      launcher: { cli: (vendor: Vendor) => (vendor === 'gemini' ? undefined : { command: 'none', prefix: [] }), refresh: async () => {} },
      programs: { run: async () => nothing }, drivers: { codex: { models: async () => CODEX } },
    } as never,
    replaced: {
      routing: (s) => {
        Object.assign(s.store, { ledger: kept(newLedger()), learned: kept({ kinds: {} }), localModels: kept({ models: [] }) });
        return routingWith({ env: () => [], offset: () => 0 })(s);
      },
    },
  });
  // A summary, or any other question on the side, waits for the test.
  Object.assign(d.s.sessions, { ask: (question: SideQuestion) => (asked.push(question), new Promise<string | null>((done) => {
    answers.push(done);
    question.stop?.addEventListener('abort', () => done(null));
  })) });
  await settled();
  const routing = d.s.routing as RoutingPlus;
  for (const vendor of ['claude', 'codex'] as const) routing.signals(vendor, { billing: 'subscription', paidFallback: false, plan: 'max' });
  return { ...d, routing, asked, answer: (said) => answers.shift()?.(said) };
};
const out = ({ routing }: World, vendor: 'claude' | 'codex', at: number): void => {
  routing.quota(vendor, { window: 'five_hour', used: 1, resetsAt: at });
  routing.signals(vendor, { reach: { out: at } });
};
const back = async (d: World, ms: number): Promise<void> => {
  for (const vendor of ['claude', 'codex'] as const) d.routing.signals(vendor, { reach: 'clear' });
  d.clock.tick(ms);
  await settled();
};
const send = async (d: World, id: string, text: string): Promise<void> => {
  await d.s.turns.send({ conversationId: id, area: 'chat', text, images: [], files: [], choice: { vendor: 'claude', model: 'claude-sonnet-5-6' } } as never);
  await settled();
};
const texts = (d: World): string[] => d.commands.flatMap(({ command }) => (command.kind === 'send' ? [command.turn.text] : []));
const chat = (d: World, more: Partial<Conversation> = {}): string => d.s.conversations.create({ area: 'chat', choice: { vendor: 'claude' }, ...more }).id;
/** The person picked the model, its quota ran out, and they said "wait". */
const waiting = async (d: World): Promise<string> => {
  const id = chat(d);
  out(d, 'claude', NOW + HOUR);
  await send(d, id, 'expensive');
  assert.equal(d.lastOf(id).error, 'error.quotaOut');
  await d.routing.waitForReset(id, d.lastOf(id).id);
  assert.deepEqual([d.lastOf(id).status, d.lastOf(id).waitUntil], ['streaming', NOW + HOUR]);
  return id;
};
const left = ({ status, waitUntil, error, recovery, permissions, openingSession }: Readonly<Message>) => ({ status, waitUntil, error, recovery, permissions, openingSession });
const STOPPED = { status: 'stopped', waitUntil: undefined, error: undefined, recovery: undefined, permissions: undefined, openingSession: undefined };

test('Stop ends a reply that waits for its quota: nothing goes at the reset, and what is typed next goes at once', async () => {
  const d = await world(temporaryFolder('stop-waiting'));
  const id = await waiting(d);
  const ended: string[] = [];
  d.s.news.on('turnEnded', (e) => void ended.push(`${e.reply}:${e.stopped}`));
  const reply = d.lastOf(id).id;
  d.s.conversations.message(id, reply, (m) => void (m.openingSession = true));
  const before = d.told.length;
  await d.call('interrupt', { id });
  assert.deepEqual(left(d.lastOf(id)), STOPPED);
  assert.ok(d.told.slice(before).some((e) => e.type === 'message' && e.conversationId === id && e.message.id === reply && !e.message.openingSession));
  assert.deepEqual(ended, [`${reply}:true`]);
  assert.equal(d.s.turns.running().items.some((item) => item.conversationId === id), false);
  await back(d, 2 * HOUR * 1000);
  assert.deepEqual(texts(d), []);
  await send(d, id, 'something else');
  assert.equal(texts(d).length, 1);
  assert.match(texts(d)[0] ?? '', /something else$/);
});

test('a second Stop, and one on a reply that ended for its quota, leave no way for it to go on', async () => {
  const d = await world(temporaryFolder('stop-waiting'));
  const id = chat(d);
  out(d, 'claude', NOW + HOUR);
  await send(d, id, 'expensive');
  const reply = d.lastOf(id).id;
  const ended: string[] = [];
  d.s.news.on('turnEnded', (e) => void ended.push(e.reply));
  await d.call('interrupt', { id });
  await d.call('interrupt', { id });
  assert.deepEqual(left(d.lastOf(id)), STOPPED);
  assert.deepEqual(ended, [], 'its end was told when its quota ran out');
  await assert.rejects(async () => d.routing.waitForReset(id, reply), { key: 'error.permission.stale' });
});

const LONG = 'word '.repeat(60_000);
const before = (): Partial<Conversation> => ({ messages: [
  { id: 'u0', role: 'user', text: LONG, at: 1 },
  { id: 'a0', role: 'assistant', text: LONG, at: 2, status: 'done', vendor: 'claude', model: 'claude-sonnet-5-6' },
] as Message[] });
/** The other AI is told a summary first. Stop comes while it is written. */
const stopsTheMove = async (d: World, id: string): Promise<void> => {
  const sent = texts(d).length;
  const [summary] = d.asked.filter((q) => q.part === 'recovery');
  assert.ok(summary, 'the summary is being written');
  assert.equal(d.lastOf(id).status, 'streaming');
  await d.call('interrupt', { id });
  assert.equal(summary.stop?.aborted, true);
  d.answer('A summary.');
  await settled();
  assert.deepEqual(left(d.lastOf(id)), STOPPED);
  assert.equal(texts(d).length, sent);
};
test('Stop while the summary for another AI is written: the writer is let go and the other AI gets nothing', async () => {
  const d = await world(temporaryFolder('stop-waiting'));
  const id = chat(d, before());
  out(d, 'claude', NOW + HOUR);
  await send(d, id, 'expensive');
  await d.call('move_turn', { id, turnId: d.lastOf(id).id });
  await settled();
  await stopsTheMove(d, id);
});
test('the same for a reply that was cut in the middle, whose turn is still open', async () => {
  const d = await world(temporaryFolder('stop-waiting'));
  const id = chat(d, before());
  // Paid credits stand behind the plan, so it is cut at once.
  d.routing.signals('claude', { paidFallback: true });
  await d.s.turns.sendByItself(id, 'Do the work.', { why: 'wake.asked' });
  await settled();
  assert.equal(texts(d).length, 1);
  out(d, 'claude', NOW + HOUR);
  await settled();
  assert.ok(d.s.turns.current(id), 'its turn is open');
  await stopsTheMove(d, id);
});

test('Faber closed after that Stop: the reply is stopped on the disk too, and nothing brings it back', async () => {
  const folder = temporaryFolder('stop-waiting');
  const d = await world(folder);
  const id = await waiting(d);
  await d.call('interrupt', { id });
  await settled();
  await d.engine.stop();
  assert.equal(d.disk.get(id)?.messages.at(-1)?.status, 'stopped');
  const again = await world(folder, d.disk, (NOW + 2 * HOUR) * 1000);
  again.clock.tick(HOUR * 1000);
  await settled();
  assert.equal((await again.s.conversations.open(id)).messages.at(-1)?.status, 'stopped');
  assert.deepEqual(texts(again), []);
});
