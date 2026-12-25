import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { crc32, deflateSync } from 'node:zlib';
import { openRoot, type HeldFile } from '../../../../src/native/index.ts';
import { Batch, readEntry } from '../../../../src/projects/rewind/pack.ts';
import { newFolder } from './support.ts';

const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const newFile = async (): Promise<[HeldFile, string]> => {
  const folder = newFolder('pack');
  const root = await openRoot(folder);
  const file = await root.privateCreate('one.pack');
  root.close();
  return [file, join(folder, 'one.pack')];
};

test('a pack and its index are in the SHA-256 git format', async () => {
  const [file, path] = await newFile();
  const batch = await Batch.start(file);
  const a = await batch.add(Buffer.from('first'));
  const b = await batch.add(Buffer.from('second'));
  const { size } = batch;
  assert.equal((await batch.add(Buffer.from('first'))).offset, a.offset);
  assert.equal(batch.size, size, 'a file with the same bytes is packed once');
  assert.equal(batch.count, 2);
  const { checksum, index } = await batch.finish();
  file.close();
  const packed = readFileSync(path);
  const end = packed.length - 32;
  assert.equal(packed.toString('latin1', 0, 12), 'PACK\0\0\0\x02\0\0\0\x02');
  assert.equal(packed.toString('hex', end), sha(packed.subarray(0, end)));
  assert.equal(checksum, packed.toString('hex', end));
  assert.equal(readEntry(packed.subarray(a.offset), 5).toString(), 'first');
  assert.equal(readEntry(packed.subarray(b.offset), 6).toString(), 'second');
  assert.equal(a.oid, sha(Buffer.from('blob 5\0first')));
  assert.equal(a.crc, crc32(packed.subarray(a.offset, b.offset)));
  assert.equal(b.crc, crc32(packed.subarray(b.offset, end)));
  assert.equal(index.toString('latin1', 0, 8), '\xfftOc\0\0\0\x02');
  const first = [a, b].map((entry) => Number.parseInt(entry.oid.slice(0, 2), 16));
  for (let i = 0; i < 256; i++) assert.equal(index.readUInt32BE(8 + i * 4), first.filter((byte) => byte <= i).length);
  for (const [i, entry] of [a, b].sort((x, y) => (x.oid < y.oid ? -1 : 1)).entries()) {
    assert.equal(index.toString('hex', 1032 + i * 32, 1064 + i * 32), entry.oid);
    assert.equal(index.readUInt32BE(1096 + i * 4), entry.crc);
    assert.equal(index.readUInt32BE(1104 + i * 4), entry.offset);
  }
  assert.equal(index.toString('hex', index.length - 64, index.length - 32), checksum);
  assert.equal(index.toString('hex', index.length - 32), sha(index.subarray(0, index.length - 32)));
});

test('an entry of another size, cut short or damaged is never accepted', async () => {
  const [file, path] = await newFile();
  const batch = await Batch.start(file);
  const { offset } = await batch.add(Buffer.from('contents'));
  const end = batch.size;
  await batch.finish();
  file.close();
  const packed = readFileSync(path).subarray(offset, end);
  assert.equal(readEntry(packed, 8).toString(), 'contents');
  assert.throws(() => readEntry(packed, 7));
  assert.throws(() => readEntry(packed.subarray(0, packed.length - 1), 8));
  packed[packed.length - 6]! ^= 1;
  assert.throws(() => readEntry(packed, 8), 'the checksum of the stream no longer fits');
  packed[packed.length - 6]! ^= 1;
  packed[0] = 0x28;
  assert.throws(() => readEntry(packed, 8), 'not a file');
});

test('empty and compressed entries, as another writer may make them, are read', () => {
  assert.equal(readEntry(Buffer.concat([Buffer.from([0x30]), deflateSync(Buffer.alloc(0))]), 0).length, 0);
  const contents = Buffer.alloc(2 * 1024 * 1024, 'x');
  assert.ok(readEntry(Buffer.concat([Buffer.from([0xb0, 0x80, 0x80, 0x08]), deflateSync(contents, { level: 1 })]), contents.length).equals(contents));
});

test('a write that failed leaves no entry, and the pack is only finished when nothing is left after it', async () => {
  const [file, path] = await newFile();
  let fail = false;
  // The disk took part of it, then was full.
  const flaky = new Proxy(file, {
    get: (target, name) => {
      if (name === 'write' && fail) return async (at: number, bytes: Uint8Array) => (await target.write(at, bytes.subarray(0, 10)), Promise.reject(new Error('full')));
      const value = Reflect.get(target, name, target) as unknown;
      return typeof value === 'function' ? (value as () => unknown).bind(target) : value;
    },
  });
  const batch = await Batch.start(flaky);
  const a = await batch.add(Buffer.from('first'));
  fail = true;
  await assert.rejects(batch.add(Buffer.alloc(5000, 'b')));
  fail = false;
  assert.equal(batch.count, 1);
  await assert.rejects(batch.finish(), 'bytes of the failed entry may stand after the hash');
  await batch.add(Buffer.alloc(6000, 'c'));
  const { checksum } = await batch.finish();
  file.close();
  const packed = readFileSync(path);
  assert.equal(packed.toString('hex', packed.length - 32), checksum);
  assert.equal(readEntry(packed.subarray(a.offset), 5).toString(), 'first');
});

test('a file or a pack past its limit is refused', async () => {
  const [file] = await newFile();
  const batch = await Batch.start(file);
  await assert.rejects(batch.add(Buffer.alloc(8 * 1024 * 1024 + 1)));
  for (let i = 0; i < 8; i++) await batch.add(Buffer.alloc(8 * 1024 * 1024, i));
  await assert.rejects(batch.add(Buffer.alloc(8 * 1024 * 1024, 9)), 'the ninth would pass 65 MiB');
  assert.equal(batch.count, 8);
  file.close();
});
