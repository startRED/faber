// What the verifier weighs when it is idle and after many runs. Ported from `engine/tests/verify_cost.rs`, over the heap, since
// the whole process of a test run says nothing about one object. No process starts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { testClock } from '../../../src/lib/clock.ts';
import { ok, verifier } from '../../../src/projects/verify.ts';
import { temporaryFolder } from '../temp.ts';
import { passing, request, verify } from './verify_support.ts';

setFlagsFromString('--expose-gc');
const gc = runInNewContext('gc') as () => void;
const MIB = 1024 * 1024;
const heap = (): number => (gc(), gc(), process.memoryUsage().heapUsed);

test('an idle verifier weighs little, and two hundred checks leave its memory flat', async () => {
  const folder = temporaryFolder('verify-cost');
  const runner = passing();
  const before = heap();
  const made = verifier({ runner, clock: testClock() });
  assert.ok(heap() - before <= 15 * MIB);
  // Each run changes a file's hash, so no pass is reused and every run does the whole work.
  const run = async (n: number): Promise<void> => {
    const outcome = await verify(made, request(folder, 'fast', { 'ui/a.ts': `h${n}` }, { commands: ['cargo fmt --all --check'] }));
    assert.equal(ok(outcome), true);
    // The fake's own record is not the verifier's memory.
    runner.started.length = runner.capped.length = runner.memories.length = 0;
  };
  for (let n = 0; n < 20; n += 1) await run(n);
  const first = heap();
  for (let n = 20; n < 220; n += 1) await run(n);
  const grew = heap() - first;
  assert.ok(grew <= 5 * MIB, `200 checks grew the heap by ${(grew / MIB).toFixed(1)} MiB`);
});
