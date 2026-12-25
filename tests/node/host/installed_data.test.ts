import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installedOf } from '../../../src/host/run.ts';

test("only a real run learns where the installed Faber's data is, whatever a test is told", () => {
  assert.equal(installedOf(false, 'X:/throwaway/Faber'), 'X:/throwaway/Faber');
  assert.equal(installedOf(true, 'X:/throwaway/Faber'), null);
  assert.equal(installedOf(false, null), null);
});
