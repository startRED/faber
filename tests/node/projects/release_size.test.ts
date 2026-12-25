import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { gunzipSync, gzipSync } from 'node:zlib';
import { RELEASE_LIMIT, unpackTar, unpackZip } from '../../../src/projects/tools/unpack.ts';
import { temporaryFolder } from '../temp.ts';
import { saved, tarOf, zipOf } from './support/tool_files.ts';

test('a release that declares more than its room is refused before a byte of the file is written', async () => {
  const dir = temporaryFolder('release-size');
  const zip = zipOf([['oversized.bin', 'x']], { bend: (central) => void central.writeUInt32LE(RELEASE_LIMIT + 1, 24) });
  const tar = gunzipSync(tarOf([['oversized.bin', 'x']]));
  tar.write(`${(RELEASE_LIMIT + 1).toString(8).padStart(11, '0')}\0`, 124);
  tar.write('        ', 148);
  tar.write(`${tar.subarray(0, 512).reduce((a, b) => a + b, 0).toString(8).padStart(6, '0')}\0 `, 148);
  for (const [name, unpack, bytes] of [['zip', unpackZip, zip], ['tar', unpackTar, gzipSync(tar)]] as const) {
    const dest = join(dir, name);
    await assert.rejects(unpack(saved(dir, bytes), dest), /error\.tools\.size/, name);
    assert.equal(existsSync(join(dest, 'oversized.bin')), false, name);
  }
});
