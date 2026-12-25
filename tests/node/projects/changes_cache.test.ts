// What git remembers of a file, trusted only when every part of it is understood and matches the disk.
import assert from 'node:assert/strict';
import { lstatSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { cached, identity, matchesDisk } from '../../../src/projects/changes/cache.ts';
import { WINDOWS } from '../../../src/store/permissions/path.ts';
import { temporaryFolder } from '../temp.ts';

const OID = '1'.repeat(40);
const NAME = 'a\tfile.txt';
const debug = (path: string): string => `100644 ${OID} 0\t${path}\0  ctime: 20:100\n  mtime: 30:200\n  dev: 0\tino: 0\n  uid: 0\tgid: 0\n  size: 100\tflags: 0\n`;

test('the exact regular file and every debug field are needed', () => {
  const read = (text: string) => cached(Buffer.from(text), NAME, ['100644', OID]);
  const good = read(debug(NAME));
  assert.deepEqual([good?.ctime, good?.mtime, good?.size], [20_000_000_100n, 30_000_000_200n, 100n]);
  const sample = debug(NAME);
  for (const bad of [sample.slice(0, -10), debug('different.txt'), sample + sample, sample.replace('flags: 0', 'flags: 8000'), sample.replace('mtime:', 'unknown:')]) assert.equal(read(bad), null);
  assert.equal(identity(Buffer.from(`100644 ${OID} 1\tfile\0`), 'file', false), null, 'a file in conflict');
  assert.deepEqual(identity(Buffer.from(`100644 blob ${'2'.repeat(40)} 100\tfile\0`), 'file', true), ['100644', '2'.repeat(40)]);
});

test('only a file written before the index, with the same facts, is taken as untouched', () => {
  const path = join(temporaryFolder('cache'), 'large.txt');
  writeFileSync(path, 'x'.repeat(1024));
  const file = lstatSync(path, { bigint: true });
  const low = (value: bigint) => BigInt.asUintN(32, value);
  const cache = {
    mtime: file.mtimeNs, size: file.size,
    ...(WINDOWS ? { ctime: file.birthtimeNs, dev: 0n, ino: 0n, uid: 0n, gid: 0n } : { ctime: file.ctimeNs, dev: low(file.dev), ino: low(file.ino), uid: file.uid, gid: file.gid }),
  };
  const later = file.mtimeNs + 1_000_000_000n;
  assert.equal(matchesDisk(cache, file, '100644', later), true);
  assert.equal(matchesDisk(cache, file, '100644', file.mtimeNs), false, 'written in the same moment as the index: it may have changed since');
  assert.equal(matchesDisk({ ...cache, size: cache.size + 1n }, file, '100644', later), false);
  assert.equal(matchesDisk({ ...cache, ctime: cache.ctime + 1n }, file, '100644', later), false);
});
