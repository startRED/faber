// A conversation an agent starts under Auto takes the model, the effort or the stated work it was given, and a wait that was
// marked stops Keep going. Ported from `engine/tests/session_control.rs`.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import type { Routing, Services, SideQuestion } from '../../../src/contract/ports.ts';
import { autoArchive } from '../../../src/engine/auto_archive.ts';
import { plans } from '../../../src/engine/plans.ts';
import { routingWith } from '../../../src/engine/routing.ts';
import { siblings } from '../../../src/engine/siblings.ts';
import { Fail } from '../../../src/shared/failure.ts';
import type { Conversation, Vendor } from '../../../src/shared/model.ts';
import { newLedger } from '../../../src/store/ledger.ts';
import { temporaryFolder } from '../temp.ts';
import { type Desk, openDesk, settled } from './support/desk.ts';
import { libraryWorld } from './library/world.ts';
import { CODEX, NOW } from './support/routing_desk.ts';
import { quietWaits } from './support/quiet.ts';

const root = temporaryFolder('started-work');
let desks = 0;
const folder = (): string => join(root, String((desks += 1)));
const HOUR = 3600;
const nothing = { code: 1, stdout: new Uint8Array(), stderr: new Uint8Array(), cut: false };
type World = Desk & { readonly routing: Routing; readonly asked: SideQuestion[]; readonly answer: (said: string | null) => void };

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
      launcher: { cli: (vendor: Vendor) => (vendor !== 'claude' ? undefined : { command: 'none', prefix: [] }), refresh: async () => {} },
      programs: { run: async () => nothing }, drivers: { codex: { models: async () => CODEX } },
    } as never,
    replaced: {
      siblings, plans,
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
  const routing = d.s.routing;
  for (const vendor of ['claude', 'codex'] as const) routing.signals(vendor, { billing: 'subscription', paidFallback: false, plan: 'max' });
  return { ...d, routing, asked, answer: (said) => answers.shift()?.(said) };
};
const lead = async (d: World): Promise<string> => {
  const { id } = d.s.conversations.create({ area: 'project', projectId: 'p', choice: PICKED });
  await d.s.turns.sendByItself(id, 'Lead', { why: 'wake.asked' });
  await settled();
  return id;
};
const PICKED = { vendor: 'claude', model: 'claude-haiku-5-5' } as const;
const children = (d: World, by: string): readonly Conversation[] => [...d.s.conversations.loaded()].filter((c) => c.startedBy === by) as unknown as Conversation[];
/** Starts one and gives the conversation it made, or why none was. */
const starts = async (d: World, by: string, more: object): Promise<Conversation | string> => {
  const before = new Set(children(d, by).map((c) => c.id));
  try {
    await d.call('start_conversation', { by, title: 'Part', brief: 'Do it', ai: 'auto', ...more } as never);
  } catch (e) {
    return e instanceof Fail ? (e.detail ?? e.key) : String(e);
  }
  await settled();
  const made = children(d, by).find((c) => !before.has(c.id)) as Conversation;
  d.done(made.id);
  await settled();
  return made;
};

test('a start under Auto takes an effort, a model or the stated work without asking who reads it, and a refused one makes nothing', async () => {
  const d = await world(folder());
  const by = await lead(d);
  const effort = (await starts(d, by, { effort: 'high' })) as Conversation;
  const reply = effort.messages[1]!;
  assert.deepEqual([reply.reason, effort.choice?.vendor], ['reason.route.code.hard', 'auto']);
  assert.equal(d.asked.filter((q) => q.part === 'router').length, 0, 'stated work is never sent to be read');
  const model = (await starts(d, by, { model: 'haiku' })) as Conversation;
  assert.deepEqual([model.choice?.vendor, model.choice?.model], ['claude', 'haiku']);
  assert.match((await starts(d, by, { model: 'unknown' })) as string, /model/);
  assert.match((await starts(d, by, { effort: 'maximum' })) as string, /effort/);
  const named = (await starts(d, by, { ai: 'claude', kind: 'code', difficulty: 'hard', scope: 'tight' })) as Conversation;
  assert.equal(named.choice?.model, reply.model, 'the row Auto takes for the same work, not the everyday model');
  assert.equal(named.choice?.effort, reply.acts?.find((a) => a.kind === 'route')?.params?.effort);
  d.routing.signals('claude', { billing: 'usageBilled' });
  const count = children(d, by).length;
  assert.match((await starts(d, by, { model: 'haiku' })) as string, /billed/);
  assert.equal(children(d, by).length, count);
});

test('a conversation that marked it is waiting does not go on by Keep going', async () => {
  const after = async (marks: boolean) => {
    const d = await world(folder());
    const by = await lead(d);
    await d.call('keep_going', { id: by, on: true });
    if (marks) await d.call('mark_waiting', { by, on: [], note: 'review' } as never);
    d.says(by, { type: 'text', text: 'Part one.' });
    d.done(by);
    await settled();
    // Before the wait's own check falls due.
    d.clock.tick(200_000);
    await settled();
    const c = d.s.conversations.get(by);
    return [c?.messages.length, c?.queued?.length ?? 0, c?.waitingOn?.note];
  };
  assert.deepEqual(await after(false), [4, 0, undefined], 'unmarked it goes on');
  assert.deepEqual(await after(true), [2, 0, 'review']);
});

test('nothing puts away by itself a conversation that waits, however quiet it has been', async () => {
  const w = await libraryWorld([{ id: 'site', name: 'Site', path: 'x' }]);
  const services = Object.assign(Object.create(w.services) as Services, {
    switches: { automatic: () => true, off: () => false }, checks: { stop: () => {} }, waits: { ...quietWaits, off: () => {} }, pulls: { followed: () => null },
    turns: { busy: () => false, current: () => undefined, showQueue: () => {} },
  });
  const messages = [{ id: 'q', role: 'user', text: 'go', at: 0 }, { id: 'a', role: 'assistant', text: 'done', at: 0, status: 'done', wrapUp: { recap: 'done', done: true, outcome: 'done' } }] as const;
  for (const [id, waitingOn] of [['waits', { note: 'review', since: 0, until: 1 }], ['rests', undefined]] as const) {
    services.conversations.create({ id, area: 'project', projectId: 'site', title: id, updatedAt: 0, messages: [...messages], ...(waitingOn ? { waitingOn } : {}) });
    await w.services.conversations.saved(id);
    await autoArchive(services, async () => ({ state: 'open' })).finished(id);
  }
  assert.deepEqual(['waits', 'rests'].map((id) => services.conversations.get(id)?.archivedAt !== undefined), [false, true]);
});
