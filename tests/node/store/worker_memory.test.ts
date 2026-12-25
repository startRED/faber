import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ProcessIdentity } from '../../../src/native/index.ts';
import { type OwnedTree, type Read, Registry, sampleMembers, systemReading } from '../../../src/store/worker_memory.ts';

const identity = (pid: number, created: number): ProcessIdentity => ({ pid, created: BigInt(created) });
const [root, child] = [identity(42, 10), identity(43, 11)];
/** A tree whose members a test changes. It has nothing that could end one: sampling never may. */
const tree = (members: () => ProcessIdentity[], left = (): number => members().length): OwnedTree & { retired: boolean } => ({ root, retired: false, members, activeCount: left });
const every =
  (bytes: number): Read =>
  async (members) => ({ processes: members.map((m) => [m, bytes] as const), total: 1000, available: 500 });

test('memory is asked only of the exact owned members, and a failure is passed on', async () => {
  const seen: unknown[] = [];
  const registry = new Registry(async (members) => {
    seen.push(members);
    if (seen.length > 1) throw new Error('identity changed around the resident-memory query');
    return every(123)(members);
  });
  registry.register(tree(() => [root, child]));
  assert.deepEqual(await registry.snapshot(), { used: 246, total: 1000, available: 500 });
  await assert.rejects(registry.snapshot(), /identity changed/);
  assert.deepEqual(seen, [[root, child], [root, child]]);
});

test('each real process counts once, root included', () => {
  const reading = { processes: [[identity(42, 10), 100], [child, 40], [identity(9, 90), 900]] as const, total: 1000, available: 500 };
  assert.deepEqual(sampleMembers([root, child, root, child], reading), { used: 140, total: 1000, available: 500 });
});

test('reused or missing processes, overflow and a broken system reading are refused', () => {
  const at = (members: ProcessIdentity[], processes: [ProcessIdentity, number][], total = 1000, available = 500) => () => sampleMembers(members, { processes, total, available });
  assert.throws(at([root], [[identity(42, 11), 90]]));
  assert.throws(at([root], []));
  assert.throws(at([root, child], [[root, Number.MAX_SAFE_INTEGER], [child, 1]]));
  assert.throws(at([], [], 0, 0));
  assert.throws(at([], [], 100, 101));
});

test('a tree is kept once however many sessions share it, and goes only when it is known to be empty', async () => {
  const registry = new Registry(every(99));
  let members = [root];
  const shared = tree(() => members);
  registry.register(shared);
  registry.register(shared);
  registry.register(tree(() => members));
  registry.register(undefined);
  assert.equal(registry.size, 1);
  assert.equal((await registry.snapshot()).used, 99);
  members = [];
  assert.equal((await registry.snapshot()).used, 0);
  assert.equal(registry.size, 0);
  // The driver saw it end.
  registry.register(shared);
  shared.retired = true;
  await registry.snapshot();
  assert.equal(registry.size, 0);
});

test('an unknown list or one that changed meanwhile is no sample', async () => {
  const registry = new Registry(every(1));
  registry.register(
    tree(() => {
      throw new Error('container sample failed');
    }),
  );
  await assert.rejects(registry.snapshot(), /container sample failed/);
  const changing = new Registry(every(1));
  changing.register(tree(() => [], () => 1));
  await assert.rejects(changing.snapshot(), /changed during/);
  assert.equal(changing.size, 1);
});

test('the system is asked for each process once', async () => {
  const asked: unknown[] = [];
  const read = systemReading({
    residentBytes: async (all) => {
      asked.push(all);
      return all.map((_, i) => i + 1);
    },
    processes: async () => [],
  });
  const { processes, total, available } = await read([root, child, identity(42, 10)]);
  assert.deepEqual(processes.map(([, bytes]) => bytes), [1, 2]);
  assert.equal(asked.length, 1);
  assert.ok(total >= available && available > 0);
});

test('without the private counter the process list answers on Windows', { skip: process.platform !== 'win32' }, async () => {
  const read = systemReading({
    residentBytes: async () => {
      throw new Error('missing counter');
    },
    processes: async () => [{ ...root, parent: 1, name: 'x', cpu: 0, privateBytes: 77 }],
  });
  assert.equal(sampleMembers([root], await read([root])).used, 77);
});
