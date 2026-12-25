// The settings of src/host/heap.ts still work in this version of V8. What they do for the whole app is measured by the screen
// scenario of the long session.
import '../../../src/host/heap.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { getHeapSpaceStatistics } from 'node:v8';
import { Worker } from 'node:worker_threads';

const LOAD = `
  const text = JSON.stringify(Array.from({ length: 60 }, (_, id) => ({ id, tools: Array.from({ length: 35 }, (_, t) => ({ t, output: 'a line of output '.repeat(220) })) })));
  for (let i = 0; i < 30; i += 1) JSON.parse(text);
`;
const small = (spaces: ReturnType<typeof getHeapSpaceStatistics>): void => {
  const mb = (spaces.find((s) => s.space_name === 'new_space')?.physical_space_size ?? NaN) / 1024 / 1024;
  assert.ok(mb <= 8, `the space for new objects takes ${mb.toFixed(1)} MB`);
};

test('thirty large conversations read and dropped leave the space for new objects small', () => {
  // The same words run here and in the worker.
  new Function(LOAD)();
  small(getHeapSpaceStatistics());
});

test('a worker thread made later keeps to the same', async () => {
  const worker = new Worker(`${LOAD} require('node:worker_threads').parentPort.postMessage(require('node:v8').getHeapSpaceStatistics());`, { eval: true });
  const spaces = await new Promise<ReturnType<typeof getHeapSpaceStatistics>>((done, fail) => void worker.once('message', done).once('error', fail));
  await worker.terminate();
  small(spaces);
});
