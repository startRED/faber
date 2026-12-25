// Turns nobody is there for, over the real sessions and a CLI that only listens: they wait for room in the memory. The queue
// itself is in worker_memory.test.ts.
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { sessionFrom, type SessionOpen } from '../../../src/contract/driver.ts';
import { installGate } from '../../../src/engine/install_gate.ts';
import { sessionsWith } from '../../../src/engine/sessions.ts';
import { BETWEEN_READINGS } from '../../../src/engine/worker_memory.ts';
import { temporaryFolder } from '../temp.ts';
import { openDesk, settled } from './support/desk.ts';

const root = temporaryFolder('worker-memory-turn');
after(() => rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }));
let desks = 0;
const GIB = 1024 ** 3;

/** `native`: the system's own reading, with `members` as the processes of each session. */
const world = async (native?: object, members: () => { pid: number; created: bigint }[] = () => []) => {
  /** What was handed to a CLI, in its order. */
  const sent: string[] = [];
  const now = { room: false, whyNot: null as string | null };
  const driver = {
    probe: async () => {}, runs: (mode: string) => mode, canFork: () => false, close: async () => {},
    open: (_start: SessionOpen) => sessionFrom(
      (command) => void (command.kind === 'send' && sent.push(command.turn.text)), undefined,
      { root: { pid: 7, created: 1n }, retired: false, members, activeCount: () => members().length } as never,
    ),
  };
  const d = await openDesk({
    folder: join(root, `${(desks += 1)}`),
    world: { drivers: { claude: driver }, native } as never,
    replaced: {
      sessions: sessionsWith({ measured: true, ...(native ? {} : { snapshot: async () => ({ used: GIB, total: 16 * GIB, available: now.room ? 4 * GIB : GIB }) }) }),
      tools: () => ({ port: { busy: () => false, tuning: async () => ({}), own: async () => undefined, standing: async () => ({ all: '' }), delivery: async () => ({ servers: [], own: { servers: [] }, disabledServers: [], release: () => {} }) } as never }),
    },
  });
  const { whyNot } = d.s.routing;
  Object.assign(d.s.routing, { whyNot: (...asked: Parameters<typeof whyNot>) => now.whyNot ?? whyNot(...asked) });
  const until = async (n: number): Promise<void> => {
    for (let i = 0; i < 200 && sent.length < n; i += 1) await new Promise((done) => setTimeout(done, 5));
    await settled();
  };
  return {
    d, sent, now, until,
    async byItself(text: string): Promise<string> {
      const { id } = d.s.conversations.create({ area: 'chat', choice: { vendor: 'claude' } });
      await d.s.turns.sendByItself(id, text, { why: 'wake.asked' });
      await settled();
      return id;
    },
    async reading(): Promise<void> {
      d.clock.tick(BETWEEN_READINGS);
      await settled();
    },
  };
};

test('a turn nobody asked for waits for room, one for each reading, and the person’s starts at once', async () => {
  const w = await world();
  const first = await w.byItself('First.');
  const second = await w.byItself('Second.');
  assert.deepEqual([w.d.lastOf(first).status, w.d.lastOf(second).status, w.d.s.turns.busy(first)], ['streaming', 'streaming', true]);
  await w.d.call('send', { req: { area: 'chat', text: 'Mine.', images: [], files: [], choice: { vendor: 'claude' } } } as never);
  await w.until(1);
  assert.equal(w.sent.length, 1);
  assert.match(w.sent[0] as string, /Mine\./);
  await w.reading();
  assert.equal(w.sent.length, 1);
  w.now.room = true;
  await w.reading();
  await w.until(2);
  assert.match(w.sent[1] as string, /First\./);
  assert.equal(w.sent.length, 2, 'the next reading counts what this one takes');
  await w.reading();
  await w.until(3);
  assert.match(w.sent[2] as string, /Second\./);
});

test('Stop ends a turn that waits, and room that comes later starts nothing', async () => {
  const w = await world();
  const id = await w.byItself('Work.');
  const gate = installGate(w.d.s, async () => null);
  assert.throws(() => gate.admit(), /activeOperations/);
  await w.d.call('interrupt', { id } as never);
  await settled();
  assert.deepEqual([w.d.lastOf(id).status, w.d.s.turns.busy(id)], ['stopped', false]);
  assert.equal((w.d.s.sessions as { workWaits?(): boolean }).workWaits?.(), false);
  gate.admit()();
  w.now.room = true;
  await w.reading();
  await w.until(1);
  assert.deepEqual([w.sent, w.d.s.sessions.live(id)], [[], undefined]);
});

test('a reply that ends with an error while it waits leaves the queue', async () => {
  const w = await world();
  const id = await w.byItself('Work.');
  assert.equal((w.d.s.sessions as { workWaits?(): boolean }).workWaits?.(), true);
  w.d.s.turns.fail({ conversation: id, reply: w.d.lastOf(id).id }, 'error.driverStopped');
  assert.equal((w.d.s.sessions as { workWaits?(): boolean }).workWaits?.(), false);
});

test('after the wait the account is asked again', async () => {
  const w = await world();
  const id = await w.byItself('Work.');
  w.now.whyNot = 'error.billedPerUse';
  w.now.room = true;
  await w.reading();
  await settled();
  assert.deepEqual([w.sent, w.d.lastOf(id).status, w.d.lastOf(id).error], [[], 'error', 'error.billedPerUse']);
});

test('a reply that starts again was let in already', async () => {
  const w = await world();
  w.now.room = true;
  const id = await w.byItself('Work.');
  await w.until(1);
  w.now.room = false;
  const { sid } = w.d.s.sessions.live(id) ?? { sid: 0 };
  assert.ok(sid > 0);
  assert.ok((w.d.s.turns as { startAgain?(id: string): boolean }).startAgain?.(id));
  await w.until(2);
  assert.equal(w.sent.length, 2);
});

test('the processes of a session are measured, also after it was let go, and nothing waits once the engine stops', async () => {
  const asked: number[][] = [];
  const native = {
    residentBytes: async (all: readonly { pid: number }[]) => (asked.push(all.map(({ pid }) => pid)), Promise.reject(new Error('not known'))),
    processes: async () => Promise.reject(new Error('not known')),
  };
  const members = [{ pid: 7, created: 1n }];
  const w = await world(native, () => members);
  await w.d.call('send', { req: { area: 'chat', text: 'Mine.', images: [], files: [], choice: { vendor: 'claude' } } } as never);
  await w.until(1);
  const [{ id } = { id: '' }] = [...w.d.s.conversations.loaded()];
  await w.byItself('Work.');
  assert.deepEqual(asked, [[7]]);
  w.d.s.sessions.retire(id, true);
  await w.reading();
  assert.deepEqual(asked, [[7], [7]]);
  await w.d.engine.stop();
  assert.equal((w.d.s.sessions as { workWaits?(): boolean }).workWaits?.(), false);
  await assert.rejects(w.d.s.sessions.room('late', 'late', new AbortController().signal), { name: 'AbortError' });
});
