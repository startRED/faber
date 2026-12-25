import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inBatches } from '../../../src/lib/batch.ts';

test('many small questions are asked a few at a time and answered in their order', async () => {
  let [under, most] = [0, 0];
  const answers = await inBatches(Array.from({ length: 70 }, (_, i) => i), async (i) => {
    most = Math.max(most, ++under);
    await new Promise((done) => setTimeout(done, i % 3));
    under--;
    return i * 2;
  });
  assert.deepEqual(answers, Array.from({ length: 70 }, (_, i) => i * 2));
  assert.equal(most, 32);
  assert.deepEqual(await inBatches([], () => assert.fail()), []);
  await assert.rejects(inBatches([1, 2], (i) => { if (i === 2) throw new Error('no'); }), /no/);
});
