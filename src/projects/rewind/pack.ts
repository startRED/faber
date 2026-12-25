// Git PACK and IDX v2 files with SHA-256 names and no deltas, as `git` itself reads them. The caller checks the files it
// reads, asks for room first, and decides when a finished pack counts as saved.
import { createHash } from 'node:crypto';
import { constants, crc32, deflateSync, inflateSync } from 'node:zlib';
import type { HeldFile } from '../../native/index.ts';

const BLOCK = 1024 * 1024;
const FILE_LIMIT = 8 * 1024 * 1024;
const PACK_LIMIT = 65 * 1024 * 1024;
const PATH_LIMIT = 20_000;
/** What a stream may take beyond its own bytes. */
const SLACK = 64 * 1024;
const HEAD = Buffer.from('PACK\0\0\0\x02\0\0\0\0', 'latin1');
const TRAILER = 32;

export interface Entry {
  readonly oid: string;
  readonly offset: number;
  readonly bytes: number;
  readonly crc: number;
}
const invalid = (): Error => new Error('the pack is not valid');

/** Git's name of a file's bytes. */
export const blobName = (bytes: Uint8Array): string => createHash('sha256').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
/** Stored blocks keep the format without spending seconds compressing a project. */
export const stored = (bytes: Uint8Array): Buffer => deflateSync(bytes, { level: constants.Z_NO_COMPRESSION, chunkSize: Math.max(64, bytes.length + 1024) });

/** The type and size that stand before an entry's stream. */
function entryHead(length: number): Buffer {
  const head: number[] = [];
  let byte = 0x30 | (length & 15);
  for (let rest = length >>> 4; ; rest >>>= 7) {
    head.push(byte | (rest === 0 ? 0 : 128));
    if (rest === 0) return Buffer.from(head);
    byte = rest & 127;
  }
}

export interface Finished {
  /** The pack's own hash, which names it. */
  readonly checksum: string;
  readonly index: Buffer;
}
/** One pack being written to an empty file. */
export class Batch {
  readonly file: HeldFile;
  readonly #entries = new Map<string, Entry>();
  /** Where the next entry goes, once all of `#waiting` is in the file: a small write per file would cost more than reading it. */
  #end = HEAD.length;
  #waiting: Buffer[] = [];
  #held = 0;
  /** A write failed, so entries already given out may be missing: this pack is never finished. */
  #broken = false;

  private constructor(file: HeldFile) {
    this.file = file;
  }
  static async start(file: HeldFile): Promise<Batch> {
    if ((await file.metadata()).size !== 0) throw invalid();
    await file.write(0, HEAD);
    return new Batch(file);
  }
  get count(): number {
    return this.#entries.size;
  }
  get size(): number {
    return this.#end;
  }

  /** The bytes are in memory whole, so a source that failed never reached the pack. They may still wait there: only a
   * finished pack holds them. */
  async add(bytes: Uint8Array): Promise<Entry> {
    if (this.#broken || bytes.length > FILE_LIMIT || this.#entries.size >= PATH_LIMIT) throw invalid();
    const oid = blobName(bytes);
    const existing = this.#entries.get(oid);
    if (existing) return existing;
    const [head, stream] = [entryHead(bytes.length), stored(bytes)];
    const offset = this.#end;
    const end = offset + head.length + stream.length;
    if (end > PACK_LIMIT - TRAILER) throw invalid();
    const entry: Entry = { oid, offset, bytes: bytes.length, crc: crc32(stream, crc32(head)) };
    this.#entries.set(oid, entry);
    this.#waiting.push(head, stream);
    this.#held += head.length + stream.length;
    this.#end = end;
    if (this.#held >= BLOCK) await this.#write();
    return entry;
  }
  async #write(): Promise<void> {
    const [bytes, at] = [Buffer.concat(this.#waiting), this.#end - this.#held];
    this.#waiting = [];
    this.#held = 0;
    if (bytes.length === 0) return;
    this.#broken = true;
    await this.file.write(at, bytes);
    this.#broken = false;
  }

  /** Does not flush: the caller flushes the finished file before anything names it. */
  async finish(): Promise<Finished> {
    if (this.#broken) throw invalid();
    await this.#write();
    const count = Buffer.alloc(4);
    count.writeUInt32BE(this.#entries.size);
    await this.file.write(8, count);
    // Hashed from the file itself, so what is named is what the disk has.
    const hash = createHash('sha256');
    for (let at = 0; at < this.#end; ) {
      const piece = await this.file.read(at, Math.min(BLOCK, this.#end - at));
      if (piece.length === 0) throw invalid();
      hash.update(piece);
      at += piece.length;
    }
    const checksum = hash.digest();
    await this.file.write(this.#end, checksum);
    return { checksum: checksum.toString('hex'), index: indexOf([...this.#entries.values()], checksum) };
  }
}

function indexOf(entries: readonly Entry[], checksum: Buffer): Buffer {
  const sorted = entries.toSorted((a, b) => (a.oid < b.oid ? -1 : 1));
  const words = (values: readonly number[]): Buffer => {
    const out = Buffer.alloc(values.length * 4);
    values.forEach((value, i) => out.writeUInt32BE(value, i * 4));
    return out;
  };
  const digests = sorted.map((entry) => Buffer.from(entry.oid, 'hex'));
  const fanout = Array.from({ length: 256 }, () => 0);
  for (const digest of digests) fanout[digest[0] as number]! += 1;
  for (let i = 1; i < 256; i++) fanout[i]! += fanout[i - 1] as number;
  // A pack stays below 65 MiB, so no offset ever needs the table for those past 2 GiB.
  const body = Buffer.concat([
    Buffer.from('\xfftOc\0\0\0\x02', 'latin1'), words(fanout), ...digests, words(sorted.map((entry) => entry.crc)), words(sorted.map((entry) => entry.offset)), checksum,
  ]);
  return Buffer.concat([body, createHash('sha256').update(body).digest()]);
}

/** How many bytes from an entry's start can belong to it. */
export const entryReach = (bytes: number): number => 5 + bytes + SLACK;
/** The one entry `source` starts with. A damaged or cut stream, or one of another size, is never accepted. */
export function readEntry(source: Uint8Array, bytes: number): Buffer {
  if (bytes > FILE_LIMIT) throw invalid();
  let at = 0;
  const next = (): number => {
    const byte = source[at++];
    if (byte === undefined) throw invalid();
    return byte;
  };
  let byte = next();
  if (((byte >> 4) & 7) !== 3) throw invalid();
  let size = byte & 15;
  for (let shift = 4; byte & 128; shift += 7) {
    if (shift >= 25) throw invalid();
    byte = next();
    size |= (byte & 127) << shift;
  }
  if (size !== bytes) throw invalid();
  const out = inflateSync(source.subarray(at, at + bytes + SLACK), { maxOutputLength: Math.max(1, bytes) });
  if (out.length !== bytes) throw invalid();
  return out;
}
