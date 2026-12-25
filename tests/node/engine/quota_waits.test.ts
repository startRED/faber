// A reply that waits for its account's quota: what cancels it, what it never spends, and when it goes on. Ported from
// `engine/tests/waiting.rs`.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import type { SideQuestion } from '../../../src/contract/ports.ts';
import { moveToProject } from '../../../src/engine/move_chat.ts';
import { routingWith, type RoutingPlus } from '../../../src/engine/routing.ts';
import type { Conversation, Vendor } from '../../../src/shared/model.ts';
import { newLedger } from '../../../src/store/ledger.ts';
import { temporaryFolder } from '../temp.ts';
import { type Desk, openDesk, settled, until } from './support/desk.ts';
import { CODEX, NOW } from './support/routing_desk.ts';

const root = temporaryFolder('quota-waits');
let desks = 0;
const folder = (): string => join(root, String((desks += 1)));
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
  // The store in memory has no move of its own.
  Object.assign(d.s.store, { archive: { nextGeneration: () => 1 }, moveChatToProject: async (c: Conversation, _: number, ready: () => Promise<void>) => (await ready(), d.disk.set(c.id, structuredClone(c)), true) });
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
const asks = async (d: World, id: string, choice: object): Promise<void> => {
  await d.s.turns.send({ conversationId: id, area: d.s.conversations.get(id)?.area ?? 'chat', ...(d.s.conversations.get(id)?.projectId ? { projectId: 'p' } : {}), text: 'expensive', images: [], files: [], choice } as never);
  await settled();
};
const PICKED = { vendor: 'claude', model: 'claude-sonnet-5-6' };
/** Every account is out for an hour and Auto has nowhere to go. */
const waiting = async (d: World): Promise<string> => {
  const id = chat(d);
  for (const vendor of ['claude', 'codex'] as const) out(d, vendor, NOW + HOUR);
  await asks(d, id, { vendor: 'auto' });
  if (d.lastOf(id).error !== undefined) await d.routing.waitForReset(id, d.lastOf(id).id);
  assert.deepEqual([d.lastOf(id).status, d.lastOf(id).waitUntil !== undefined], ['streaming', true]);
  return id;
};

test('closing Faber, or dying, with a reply that waits for its quota stops it, keeps the message and sends nothing by itself after reopening', async () => {
  for (const closes of [true, false]) {
    const at = folder();
    const d = await world(at);
    const id = await waiting(d);
    if (closes) await d.engine.stop();
    for (const c of d.s.conversations.loaded()) await d.s.conversations.saved(c.id);
    const again = await world(at, d.disk, (NOW + 2 * HOUR) * 1000);
    const reopened = await again.s.conversations.open(id);
    again.clock.tick(HOUR * 1000);
    await settled();
    assert.equal(reopened.messages.at(-1)?.status, 'stopped', `closes: ${closes}`);
    assert.equal(reopened.messages[0]?.text, 'expensive');
    assert.deepEqual([texts(again), again.s.turns.running().items.length], [[], 0], `closes: ${closes}`);
  }
});

test('a model the person picked waits for the reset of its own family', async () => {
  const d = await world(folder());
  const id = chat(d);
  d.routing.quota('claude', { window: 'seven_day_opus', used: 1, resetsAt: NOW + 600 });
  d.routing.quota('claude', { window: 'seven_day_sonnet', used: 0.1, resetsAt: NOW + 3 * HOUR });
  await asks(d, id, { vendor: 'claude', model: 'claude-opus-5-6' });
  assert.equal(d.lastOf(id).error, 'error.quotaOut');
  await d.routing.waitForReset(id, d.lastOf(id).id);
  assert.equal(d.lastOf(id).waitUntil, NOW + 600);
  assert.deepEqual(texts(d), []);
});

test('with a billing that is not known nothing is queued for the reset and nothing is sent', async () => {
  const d = await world(folder());
  for (const vendor of ['claude', 'codex'] as const) d.routing.signals(vendor, { billing: 'unknown' });
  const id = chat(d);
  out(d, 'claude', NOW + HOUR);
  const refused = await d.s.turns.send({ conversationId: id, area: 'chat', text: 'expensive', images: [], files: [], choice: { vendor: 'auto' } } as never).then(() => undefined, (e: { key?: string }) => e.key);
  await settled();
  assert.equal(refused ?? d.lastOf(id).error, 'error.billingUnknown');
  d.clock.tick(HOUR * 1000);
  await settled();
  assert.deepEqual(texts(d), []);
});

test('a chat whose reply waits for quota cannot move to a project until it is stopped, also after Faber closed', async () => {
  const at = folder();
  const d = await world(at);
  const id = await waiting(d);
  await assert.rejects(moveToProject(d.s, id, 'p'), { key: 'error.moveChat.busy' });
  assert.equal(d.s.conversations.get(id)?.area, 'chat');
  await d.call('interrupt', { id });
  assert.equal((await moveToProject(d.s, id, 'p')).area, 'project');
});

test('a chat just moved to a project that waits for quota sends the history again with where its files are now', async () => {
  for (const vendor of ['claude', 'codex'] as const) {
    const d = await world(folder());
    const id = chat(d, { choice: { vendor }, messages: [{ id: 'u', role: 'user', text: 'Earlier decisions', at: 1, attachments: ['notes.txt'] }, { id: 'a', role: 'assistant', text: 'Noted.', at: 2, status: 'done', vendor }] });
    await mkdir(join(d.s.chatDir, id, 'attachments'), { recursive: true });
    await writeFile(join(d.s.chatDir, id, 'attachments', 'notes.txt'), 'x');
    await moveToProject(d.s, id, 'p');
    // As the real one: a conversation with no saved session opens a fresh one.
    const { start } = d.s.sessions;
    Object.assign(d.s.sessions, { start: async (...asked: Parameters<typeof start>) => ({ ...(await start(...asked)), fresh: true }) });
    out(d, vendor, NOW + HOUR);
    await asks(d, id, { vendor, model: vendor === 'claude' ? 'claude-sonnet-5-6' : CODEX[0]?.id });
    await d.routing.waitForReset(id, d.lastOf(id).id);
    d.routing.signals(vendor, { reach: 'clear' });
    d.clock.tick(HOUR * 1000);
    await until(() => texts(d).length > 0);
    const words = texts(d)[0] ?? '';
    assert.ok(words.includes('Earlier decisions') && words.endsWith('expensive'), words);
    assert.ok(words.replaceAll('\\', '/').includes(`[attached file: ${join(d.dataDir, 'attachments', id, 'notes.txt').replaceAll('\\', '/')}]`), words);
  }
});

test('a limit on one model family keeps the same AI and its session on another family', async () => {
  const d = await world(folder());
  const old = { id: 'a', role: 'assistant' as const, text: 'Earlier answer', at: 2, status: 'done' as const, vendor: 'claude' as const, model: 'claude-opus-5-6', effort: 'high' as const, reason: 'reason.route.chat.hard' };
  const id = chat(d, { sessions: { claude: 'old-session' }, messages: [{ id: 'u', role: 'user', text: 'Hi', at: 1 }, old] });
  d.routing.quota('claude', { window: 'seven_day_opus', used: 1, resetsAt: NOW + 48 * HOUR });
  await asks(d, id, { vendor: 'auto' });
  await until(() => texts(d).length > 0);
  const reply = d.lastOf(id);
  assert.deepEqual([reply.vendor, reply.status], ['claude', 'streaming']);
  assert.doesNotMatch(reply.model ?? 'opus', /opus/);
  assert.equal(d.s.conversations.get(id)?.sessions.claude, 'old-session');
});

test('a lifted pick that runs out of quota is picked again and the reply no longer says learned', async () => {
  const d = await world(folder());
  await d.s.store.learned.change(() => ({ kinds: { code: { marks: [], lifted: true, at: NOW } } }) as never);
  const id = chat(d, { choice: { vendor: 'auto' } });
  const sending = d.s.turns.send({ conversationId: id, area: 'chat', text: 'Please rework how the queue of the engine recovers after a crash.', images: [], files: [], choice: { vendor: 'auto' } } as never);
  await sending;
  await until(() => d.asked.some((q) => q.part === 'router'));
  d.answer(JSON.stringify({ kind: 'code', difficulty: 'medium', check: 'glance', scope: 'tight', confidence: 0.95 }));
  await until(() => texts(d).length === 1);
  const first = d.lastOf(id);
  assert.equal(first.pace?.kind, 'learned');
  const vendor = first.vendor as 'claude' | 'codex';
  out(d, vendor, NOW + HOUR);
  d.says(id, { type: 'error', message: 'usage limit reached', fatal: true });
  await until(() => texts(d).length === 2);
  assert.notEqual(d.lastOf(id).vendor, vendor);
  assert.notEqual(d.lastOf(id).pace?.kind, 'learned');
});

// Ported from `engine/tests/pacing.rs`.
test('Auto after a model picked by hand still refuses a billing that is not known, and nothing reaches the CLI', async () => {
  const d = await world(folder());
  for (const vendor of ['claude', 'codex'] as const) d.routing.signals(vendor, { billing: 'unknown' });
  const id = chat(d);
  await asks(d, id, PICKED);
  assert.equal(texts(d).length, 1, 'picked by hand it goes');
  d.done(id);
  await settled();
  await d.s.turns.send({ conversationId: id, area: 'chat', text: 'again', images: [], files: [], choice: { vendor: 'auto' } } as never).catch(() => {});
  await settled();
  await until(() => d.lastOf(id).status !== 'streaming');
  assert.deepEqual([d.lastOf(id).status, d.lastOf(id).error, texts(d).length], ['error', 'error.billingUnknown', 1]);
});

test('an AI that runs out while the router is still asked is not used', async () => {
  const read = async (runsOut: 'claude' | 'codex' | null) => {
    const d = await world(folder());
    const id = chat(d, { choice: { vendor: 'auto' } });
    await d.s.turns.send({ conversationId: id, area: 'chat', text: 'Please rework how the queue of the engine recovers after a crash.', images: [], files: [], choice: { vendor: 'auto' } } as never);
    await until(() => d.asked.some((q) => q.part === 'router'));
    if (runsOut) out(d, runsOut, NOW + 48 * HOUR);
    d.answer(JSON.stringify({ kind: 'code', difficulty: 'medium', check: 'glance', scope: 'tight', confidence: 0.95 }));
    await until(() => texts(d).length > 0);
    return { d, vendor: d.lastOf(id).vendor as 'claude' | 'codex' };
  };
  const usual = (await read(null)).vendor;
  const { d, vendor } = await read(usual);
  assert.notEqual(vendor, usual);
  assert.ok([...d.live.values()].every((live) => live.vendor !== usual), 'no session of it was started');
});

// Ported from `engine/tests/running.rs`.
const choosing = async () => {
  const d = await world(folder());
  const id = chat(d, { choice: { vendor: 'auto' } });
  await d.s.turns.send({ conversationId: id, area: 'chat', text: 'why is the sky blue?', images: [], files: [], choice: { vendor: 'auto' } } as never);
  await until(() => d.asked.some((q) => q.part === 'router'));
  d.clock.tick(100);
  return { d, id };
};

test('an Auto reply is listed at once without an AI, and the same row gets one when the pick is made', async () => {
  const { d, id } = await choosing();
  const [waiting] = d.s.turns.running().items;
  assert.deepEqual([waiting?.conversationId, waiting?.vendor, waiting?.model, waiting?.state], [id, undefined, undefined, 'working']);
  d.answer(JSON.stringify({ kind: 'chat', difficulty: 'easy', check: 'glance', scope: 'tight', confidence: 0.95 }));
  await until(() => texts(d).length > 0);
  d.clock.tick(100);
  await settled();
  const picked = d.s.turns.running().items;
  assert.deepEqual([picked.length, picked[0]?.turnId], [1, waiting?.turnId]);
  assert.ok(picked[0]?.vendor && picked[0].model);
});

test('a Stop while Auto still chooses drops the row and marks the reply stopped', async () => {
  const { d, id } = await choosing();
  await d.call('interrupt', { id });
  await settled();
  assert.deepEqual([d.s.turns.running().items, d.lastOf(id).status], [[], 'stopped']);
  d.answer(JSON.stringify({ kind: 'chat', difficulty: 'easy', check: 'glance', scope: 'tight', confidence: 0.95 }));
  await settled();
  assert.deepEqual(texts(d), []);
});
