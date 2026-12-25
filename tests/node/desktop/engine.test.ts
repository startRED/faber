import assert from 'node:assert/strict';
import { test } from 'node:test';
import { goneWithin } from '../../../src/desktop/hold.ts';

test('this process stands still until the other one is gone, and never longer than it may', () => {
  let looks = 3;
  assert.equal(goneWithin(() => looks-- > 0, 5000), true);
  assert.equal(looks, -1, 'and not one look more');
  const from = performance.now();
  assert.equal(goneWithin(() => true, 60), false);
  assert.ok(performance.now() - from < 1000);
});
