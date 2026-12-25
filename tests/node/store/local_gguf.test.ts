import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { answers, type ByteSource, LIMIT, of, read } from '../../../src/store/local_models/gguf.ts';

const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
};
const u64 = (n: bigint) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(n);
  return b;
};
const text = (s: string) => Buffer.concat([u64(BigInt(Buffer.byteLength(s))), Buffer.from(s)]);
const head = (tensors: bigint, fields: bigint) => Buffer.concat([Buffer.from('GGUF'), u32(3), u64(tensors), u64(fields)]);
function sample(fields: [string, string][], tensors: string[] = []): Buffer {
  return Buffer.concat([
    head(BigInt(tensors.length), BigInt(fields.length)),
    ...fields.flatMap(([key, v]) => [text(key), ...(/^\d+$/.test(v) ? [u32(4), u32(Number(v))] : [u32(8), text(v)])]),
    ...tensors.map(text),
  ]);
}

test('the header says what the settings need and stops before the words', () => {
  const bytes = sample(
    [
      ['general.architecture', 'big'],
      ['general.type', 'model'],
      ['big.context_length', '1048576'],
      ['big.expert_count', '256'],
      ['big.nextn_predict_layers', '1'],
      ['tokenizer.ggml.tokens', 'never read'],
    ],
    ['a', 'b'],
  );
  const header = read(bytes.subarray(0, bytes.length - 30));
  assert.deepEqual([header.architecture, header.context], ['big', 1_048_576]);
  assert.ok(header.experts && header.drafts && answers(header));
  assert.equal(answers(read(sample([['general.architecture', 'small'], ['small.pooling_type', '1']]))), false);
  assert.equal(answers(read(sample([['general.architecture', 'a'], ['a.context_length', '2048']]))), false);
  assert.equal(read(sample([['split.no', '1']], ['table.weight'])).lone, 'table.weight');
  assert.equal(read(sample([['general.type', 'adapter']])).silent, true);
});

test('a list of empty words, which costs no bytes to announce, is given up early', () => {
  const asked: number[] = [];
  const start = Buffer.concat([head(0n, 1n), text('a.strings'), u32(9), u32(8), u64(1_000_000_000n)]);
  const source: ByteSource = (into, position) => {
    asked.push(position);
    into.fill(0);
    if (position < start.length) start.copy(into, 0, position);
    return into.length;
  };
  assert.throws(() => read(source), /invalid data/);
  assert.ok((asked.at(-1) ?? 0) < 1024 * 1024, `${asked.at(-1)}`);
});

test('lists are passed over, and a length of more than 32 bits is no context', () => {
  const list = (of: number, count: bigint, body: Buffer) => Buffer.concat([u32(9), u32(of), u64(count), body]);
  const bytes = Buffer.concat([
    head(0n, 5n),
    text('a.strings'),
    list(8, 2n, Buffer.concat([text('x'), text('é')])),
    text('a.numbers'),
    list(5, 3n, Buffer.alloc(12)),
    text('a.flag'),
    u32(7),
    Buffer.alloc(1),
    text('.context_length'),
    u32(10),
    u64(2n ** 32n),
    text('.expert_count'),
    u32(10),
    u64(2n),
  ]);
  const header = read(bytes);
  assert.equal(header.context, undefined);
  assert.equal(header.experts, true);
});

test('a file that lies about its sizes is refused instead of filling the memory', () => {
  const huge = 2n ** 64n - 1n;
  const lies = [
    Buffer.concat([head(1n, huge), u64(huge)]),
    Buffer.concat([head(0n, 1n), text('k'), u32(8), u64(2n ** 60n)]),
    Buffer.concat([head(0n, 1n), text('k'), u32(9), u32(10), u64(huge)]),
    Buffer.concat([head(0n, 1n), text('k'), u32(9), u32(8), u64(huge)]),
    Buffer.concat([head(0n, 1n), text('k'), u32(9), u32(9), u64(1n)]),
    Buffer.concat([head(0n, 1n), text('k'), u32(99)]),
    head(0n, huge),
    Buffer.from('PK\x03\x04'),
  ];
  for (const bytes of lies) assert.throws(() => read(bytes));
});

test('no more than the first 16 MB of a file is ever read', () => {
  let furthest = 0;
  const start = Buffer.concat([head(0n, 1n), text('k'), u32(9), u32(0), u64(BigInt(LIMIT))]);
  const endless: ByteSource = (into, position) => {
    into.fill(0);
    into.set(start.subarray(position, position + into.length));
    furthest = Math.max(furthest, position + into.length);
    return into.length;
  };
  assert.throws(() => read(endless));
  assert.ok(furthest <= LIMIT);
});

test('a file on the disk is read in pieces', async () => {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'gguf-'));
  try {
    const file = path.join(folder, 'm.gguf');
    await writeFile(file, sample([['general.architecture', 'a'], ['a.note', 'x'.repeat(200_000)], ['a.context_length', '40960']]));
    assert.equal(of(file).context, 40_960);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
