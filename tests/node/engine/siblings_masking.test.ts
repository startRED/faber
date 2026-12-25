// What another agent may read of a diagnostic.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_FAILURE_SCAN_BYTES, TOOL_OUTPUT_CHARS } from '../../../src/contract/driver.ts';
import { DIAGNOSTIC_CHARS, maskedDiagnostic, retainedFailureTail } from '../../../src/engine/siblings/masking.ts';

const HIDDEN = '[sensitive diagnostic line hidden]';

test('known terminal controls go and a line with an unknown one is hidden', () => {
  assert.equal(maskedDiagnostic('\x1b[2J\x1b[1;1H\x1b[1;1fCannot save\nUnknown \x1b]8;;https://example.test/\x07hidden label'), `Cannot save\n${HIDDEN}`);
});

test('a line that may hold a credential is hidden with what goes on under it', () => {
  for (const line of ['Authorization: x', "'api_key' = x", 'my token: x', 'Bearer abc', 'https://user:pass@example.test/']) {
    assert.equal(maskedDiagnostic(`Before\n${line}\n  folded\nAfter`), `Before\n${HIDDEN}\n${HIDDEN}\nAfter`, line);
  }
  assert.equal(maskedDiagnostic('Token usage stayed low\nbroken = yes'), 'Token usage stayed low\nbroken = yes');
  assert.equal(maskedDiagnostic('x'.repeat(17_000)), '[oversized diagnostic hidden]');
});

test('the end of a long failure is masked before it is cut, and the scan is bounded', () => {
  const key = `Preparing files\n-----BEGIN PRIVATE KEY-----\n${'sample-key-line\n'.repeat(300)}\n-----END PRIVATE KEY-----\nCould not open the copy.`;
  const kept = retainedFailureTail(key) ?? '';
  assert.ok(kept.includes('[private key hidden]\nCould not open the copy.') && !kept.includes('sample-key-line'), kept);
  const tail = retainedFailureTail(`${'é'.repeat(5000)}\nLast word`) ?? '';
  assert.deepEqual([[...tail].length, tail.endsWith('Last word')], [DIAGNOSTIC_CHARS, true]);
  assert.ok(retainedFailureTail(`${'1\n'.repeat(40_000)}\x1b[?25l\x1b[1G\x1b[A\x1b[2K\rPermission denied.`)?.endsWith('Permission denied.'));
  assert.equal(retainedFailureTail('x'.repeat(TOOL_OUTPUT_CHARS)), undefined);
  const exact = `${'x'.repeat(MAX_FAILURE_SCAN_BYTES - '\nLast word'.length)}\nLast word`;
  assert.ok(retainedFailureTail(exact)?.endsWith('Last word'));
  assert.equal(retainedFailureTail(`${exact}!`), undefined);
});
