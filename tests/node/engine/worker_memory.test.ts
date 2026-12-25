import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EngineNews } from '../../../src/contract/news.ts';
import type { Message } from '../../../src/shared/model.ts';
import { BETWEEN_READINGS, unattended, workerMemory } from '../../../src/engine/worker_memory.ts';
import { fits } from '../../../src/engine/worker_memory/policy.ts';
import { eventBus } from '../../../src/lib/bus.ts';
import { testClock } from '../../../src/lib/clock.ts';
import type { Snapshot } from '../../../src/store/worker_memory.ts';
import { settled } from './support/desk.ts';

const GIB = 1024 ** 3;
const ROOM: Snapshot = { used: GIB, total: 16 * GIB, available: 4 * GIB };
const never = new AbortController().signal;

const pc = ({ measured = true, snapshot = async (): Promise<Snapshot> => ROOM } = {}) => {
  const clock = testClock();
  const news = eventBus<EngineNews>((_name, e) => assert.fail(String(e)));
  let readings = 0;
  const memory = workerMemory({ clock, news, native: {} as never }, {
    measured,
    snapshot: () => {
      readings += 1;
      return snapshot();
    },
  });
  const log: string[] = [];
  return {
    memory, news, log,
    readings: () => readings,
    ask(key: string, conversation = 'owner', stop = never): void {
      memory.room(key, conversation, stop).then(() => log.push(`${key} in`), (e: Error) => log.push(`${key} ${e.name}`));
    },
    async pass(ms = BETWEEN_READINGS): Promise<void> {
      clock.tick(ms);
      await settled();
    },
  };
};

test('two GiB stay free for the person', () => {
  assert.ok(!fits({ used: GIB, total: 16 * GIB, available: 2 * GIB - 1 }));
  assert.ok(fits({ used: GIB, total: 16 * GIB, available: 2 * GIB }));
});

test('all of its processes together use less than half of the memory', () => {
  const at = (used: number): boolean => fits({ used, total: 16 * GIB, available: 4 * GIB });
  assert.deepEqual([at(8 * GIB - 1), at(8 * GIB), at(9 * GIB)], [true, false, false]);
});

test('a reading that cannot be true has no room', () => {
  assert.ok(!fits({ used: 0, total: 0, available: 0 }));
  assert.ok(!fits({ used: 0, total: GIB, available: 2 * GIB }));
  assert.ok(!fits({ used: 0, total: 8 * GIB, available: 9 * GIB }));
});

test('work waits while the memory is short or unknown, then goes in its order, one for each reading', async () => {
  let now: () => Snapshot = () => {
    throw new Error('unknown');
  };
  const d = pc({ snapshot: async () => now() });
  d.ask('first');
  d.ask('second');
  await d.pass(0);
  assert.deepEqual([d.log, d.readings()], [[], 1], 'the first reading is at once');
  now = () => ({ ...ROOM, available: GIB });
  await d.pass();
  assert.deepEqual([d.log, d.readings(), d.memory.waiting()], [[], 2, true]);
  now = () => ROOM;
  await d.pass(BETWEEN_READINGS - 1);
  assert.equal(d.readings(), 2);
  await d.pass(1);
  assert.deepEqual(d.log, ['first in']);
  await d.pass();
  assert.deepEqual([d.log, d.memory.waiting()], [['first in', 'second in'], false]);
  await d.pass(60_000);
  assert.equal(d.readings(), 4, 'with nothing waiting nobody reads');
});

test('a Stop and a conversation that went take out their own work only', async () => {
  const d = pc();
  const stop = new AbortController();
  d.ask('helper:old', 'owner', stop.signal);
  d.ask('gone', 'removed');
  d.ask('other', 'another');
  stop.abort();
  d.news.say('gone', { conversation: 'removed', removed: true });
  await d.pass(0);
  assert.deepEqual(d.log, ['helper:old AbortError', 'gone AbortError', 'other in']);
  d.ask('late', 'owner', stop.signal);
  await d.pass();
  assert.deepEqual([d.log.at(-1), d.memory.waiting()], ['late AbortError', false]);
});

test('when the last one leaves, the next reading is not made', async () => {
  const d = pc({ snapshot: async () => ({ ...ROOM, available: 0 }) });
  const stop = new AbortController();
  d.ask('only', 'owner', stop.signal);
  await d.pass(0);
  stop.abort();
  await d.pass(60_000);
  assert.deepEqual([d.log, d.readings()], [['only AbortError'], 1]);
});

test('the same work asked again keeps its place, and the older one never starts', async () => {
  const d = pc({ snapshot: async () => ROOM });
  d.ask('turn');
  d.ask('next');
  d.ask('turn');
  await d.pass(0);
  assert.deepEqual(d.log, ['turn AbortError', 'turn in']);
  await d.pass();
  assert.equal(d.log.at(-1), 'next in');
});

test('nothing starts while an install holds new work, nor once the engine closed', async () => {
  const d = pc();
  d.news.say('held', { on: true });
  d.ask('one');
  await d.pass(0);
  assert.deepEqual(d.log, []);
  d.news.say('held', { on: false });
  await d.pass();
  assert.deepEqual(d.log, ['one in']);
  d.ask('two');
  d.memory.close();
  d.ask('three');
  await d.pass();
  assert.deepEqual(d.log.slice(1).sort(), ['three AbortError', 'two AbortError']);
});

test('where the app does not measure, work starts at once', async () => {
  const d = pc({ measured: false });
  d.ask('one');
  await d.pass(0);
  assert.deepEqual([d.log, d.readings()], [['one in'], 0]);
});

test('a reply is unattended when Faber or an agent began it, never when the person did', () => {
  const m = (id: string, role: Message['role'], why?: string): Message => ({ id, role, text: '', at: 1, ...(why ? { wake: { why } } : {}) }) as Message;
  const first = [m('ask', 'user'), m('reply', 'assistant')];
  const later = (why?: string): Message[] => [...first, m('more', 'user', why), m('later', 'assistant')];
  assert.ok(!unattended({ messages: first }, 'reply'));
  assert.ok(unattended({ messages: first, startedBy: 'parent' }, 'reply'), 'the brief of an agent');
  assert.ok(!unattended({ messages: later(), startedBy: 'parent' }, 'later'), 'the person wrote in it afterwards');
  assert.ok(unattended({ messages: later('wake.asked'), startedBy: 'parent' }, 'later'));
  assert.ok(!unattended({ messages: later('wake.approvedPlan'), startedBy: 'parent' }, 'later'), 'an approval is the person\'s own');
  assert.ok(!unattended({ messages: later('wake.asked') }, 'missing'));
});

test('a session counts from the moment its process runs until the process is gone, also after it was let go', async () => {
  const clock = testClock();
  const news = eventBus<EngineNews>((_name, e) => assert.fail(String(e)));
  const read: number[] = [];
  const native = {
    residentBytes: async (all: readonly { pid: number }[]) => (read.push(...all.map(({ pid }) => pid)), all.map(() => 1)),
    processes: async () => [],
  };
  const memory = workerMemory({ clock, news, native: native as never }, { measured: true });
  const look = async (): Promise<number[]> => {
    const stop = new AbortController();
    memory.room('one', 'owner', stop.signal).catch(() => {});
    await settled();
    stop.abort();
    return read.splice(0);
  };
  const root = { pid: 7, created: 1n };
  let members = [root];
  const session: { tree?: unknown } = {};
  const disown = memory.owns(session as never);
  assert.deepEqual(await look(), [], 'its CLI does not run yet');
  session.tree = { root, retired: false, members: () => members, activeCount: () => members.length };
  assert.deepEqual(await look(), [7]);
  disown();
  assert.deepEqual(await look(), [7], 'it still ends');
  members = [];
  assert.deepEqual([await look(), await look()], [[], []]);
});
