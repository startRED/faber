// A store used for a long time holds very many files: that alone refuses no command.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { unlinkedStore } from '../../../src/store/permissions/scan.ts';
import { temporaryFolder } from '../temp.ts';

test('a store with ten thousand files is still looked through whole, so approved commands are not all refused', async () => {
  const data = temporaryFolder('many');
  for (let i = 0; i < 10_000; i += 1) writeFileSync(join(data, `${i}`), '');
  assert.deepEqual(await unlinkedStore(data), []);
});
