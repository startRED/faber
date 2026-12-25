import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Worker } from 'node:worker_threads';

// Node's own list of the modules of its it has loaded.
const loaded = (): boolean => ['dns', 'dns/promises'].some((name) => (process as unknown as { moduleLoadList: string[] }).moduleLoadList.includes(`NativeModule ${name}`));

test('the engine starts without the system\'s names, and a worker is the first to use them', async () => {
  assert.ok(!loaded(), 'or this test says nothing');
  await import('../../../src/host/serve.ts');
  await import('../../../src/host/tools.ts');
  assert.ok(!loaded(), 'a module of the engine loads `dns`: that holds the start for as long as Windows needs to list its network cards');
  const { namesReady } = await import('../../../src/lib/names.ts');
  let opened = 0;
  const open = async (): Promise<void> => void opened++;
  await Promise.all([namesReady(open), namesReady(open)]);
  await namesReady(open);
  assert.equal(opened, 1);
  assert.ok(!loaded());
});

test('the thread that goes first is one, and it is gone when the names are ready', async () => {
  const threads: Worker[] = [];
  const made = (worker: Worker): void => void threads.push(worker);
  process.on('worker', made);
  const { namesReady } = await import(`../../../src/lib/names.ts?${'own'}`) as typeof import('../../../src/lib/names.ts');
  await Promise.all([namesReady(), namesReady()]);
  process.off('worker', made);
  // A thread that has ended has no number any more.
  const numbers = threads.map((worker) => worker.threadId);
  await Promise.all(threads.map((worker) => worker.terminate()));
  assert.deepEqual(numbers, [-1]);
  assert.ok(!loaded());
});
