// What a test puts between the history and the disk is its own, also when that test is over before its work is.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { during, endsAtWrite, wentBack } from './cuts.ts';

test('a test that goes on after its time is over ends no process of another one', async () => {
  const [late, other] = [await wentBack(), await wentBack()];
  const gate = Promise.withResolvers<void>();
  let waiting = false;
  // Stuck in the middle of a swap, as a test on a busy PC is when its time is over.
  const stuck = endsAtWrite(8, () => during(async (name, real, asked) => {
    if (name === 'mutate') {
      waiting = true;
      await gate.promise;
    }
    return real(...asked);
  }, () => late.s.redo(late.id, 4)));
  const { restored, recovery } = await other.s.redo(other.id, 4);
  assert.deepEqual([waiting, restored.sort(), recovery], [true, ['a', 'b'], false]);
  gate.resolve();
  assert.equal((await stuck).whole, false, 'its own work still ends there');
});
