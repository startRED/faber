import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasSecret, scanSecrets } from '../../../src/projects/project/proof.ts';
import { passingTests } from '../../../src/projects/project/proof/output/node.ts';

test('TAP omits skipped cases and limits the sample', () => {
  const got = passingTests(
    'TAP version 13\nok 1 - skipped # SKIP\nok 2 - café\nok 3 - done\nok 4 - item\nok 5 - example\nok 6 - sample\nok 7 - last\n# tests 7\n# suites 0\n# pass 6\n# fail 0\n',
  ) ?? '';
  for (const word of ['6 of 7', 'café', 'sample']) assert.ok(got.includes(word), word);
  assert.ok(!got.includes('skipped') && !got.includes('last'));
});

test('incomplete or mixed tallies do not claim coverage', () => {
  for (const text of ['✔ ready (1ms)', '# tests 2\n# pass 3\n# fail 0', '# tests 2\n# pass 1\n# fail 1', '# tests 3\n# tests 3\n# pass 3\n# fail 0'])
    assert.equal(passingTests(text), undefined, text);
  assert.equal(passingTests('ℹ tests 0\nℹ suites 0\nℹ pass 0\nℹ fail 0'), '0 of 0 tests passed');
});

test('nested suites only contribute the reported count', () => {
  for (const [header, prefix] of [['▶ group\n  ✔ first (1ms)\n✔ group (2ms)', 'ℹ'], ['TAP version 13\n    ok 1 - first\nok 1 - group', '#']])
    assert.equal(passingTests(`${header}\n${prefix} tests 1\n${prefix} suites 1\n${prefix} pass 1\n${prefix} fail 0`), '1 of 1 tests passed');
});

test('console lines that resemble checks do not replace real names', () => {
  assert.equal(passingTests('✔ started worker (1ms)\n✔ opens a document (2ms)\nℹ tests 1\nℹ suites 0\nℹ pass 1\nℹ fail 0'), '1 of 1 tests passed');
});

test('truncated, mixed or unidentified output does not supply test names', () => {
  const footer = '# tests 1\n# suites 0\n# pass 1\n# fail 0';
  for (const text of [`ok 1 - first\n${footer}`, `TAP version 13\nok 1 - first\n... (42 bytes left out here; the log has them)\n${footer}`, `TAP version 13\nok 1 - first\n${footer}\n${footer}`])
    assert.equal(passingTests(text), undefined, text);
});

test('a secret is found by its shape and never quoted', () => {
  const aws = `AKIA${'A'.repeat(16)}`;
  assert.deepEqual(scanSecrets(`key ${aws}`), [{ pattern: 'aws_access_key', snippet: '[redacted]' }]);
  for (const secret of ['-----BEGIN PRIVATE KEY-----', `ghp_${'a'.repeat(36)}`, `github_pat_${'a'.repeat(40)}`, `sk-proj-${'a'.repeat(32)}`, `glpat-${'a'.repeat(26)}`]) assert.ok(hasSecret(`x ${secret}`), secret);
  for (const plain of ['', 'AKIA short', 'ghp_short', 'sk-proj-x', 'the private key']) assert.equal(hasSecret(plain), false, plain);
});
