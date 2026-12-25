// Reads a tar.gz entry by entry, with each one's kind, so a link or a second file under one name is refused by its caller
// before it is written.
import { type FileHandle, open } from 'node:fs/promises';
import { createGunzip } from 'node:zlib';

export interface TarEntry {
  /** As the archive says it, in bytes that may not be text. */
  readonly raw: Buffer;
  readonly kind: 'file' | 'folder' | 'other';
  readonly size: number;
  /** Its bytes; what is not read is skipped. */
  pieces(): AsyncGenerator<Buffer>;
}

const BLOCK = 512;
/** A long name or its records. Nothing Faber installs needs more, and an archive must not fill memory. */
const NAME_LIMIT = 1024 * 1024;
const damaged = (why: string): Error => new Error(`Not a package: ${why}`);
const short = (): Error => damaged('it ends too soon');

/** Hands out a stream in the sizes asked for. */
class Pieces {
  readonly #from: AsyncIterator<Buffer>;
  #left: Buffer = Buffer.alloc(0);
  constructor(from: AsyncIterable<Buffer>) {
    this.#from = from[Symbol.asyncIterator]();
  }
  /** Up to `most` bytes; empty at the end. */
  async some(most: number): Promise<Buffer> {
    while (this.#left.length === 0) {
      const { value, done } = await this.#from.next();
      if (done) return Buffer.alloc(0);
      this.#left = value;
    }
    const piece = this.#left.subarray(0, most);
    this.#left = this.#left.subarray(piece.length);
    return piece;
  }
  /** Exactly `length` bytes, or nothing at a clean end. */
  async whole(length: number): Promise<Buffer | undefined> {
    const pieces: Buffer[] = [];
    let left = length;
    while (left > 0) {
      const piece = await this.some(left);
      if (piece.length === 0) {
        if (left === length) return undefined;
        throw short();
      }
      pieces.push(piece);
      left -= piece.length;
    }
    return Buffer.concat(pieces);
  }
  async skip(length: number): Promise<void> {
    for (let left = length; left > 0; ) {
      const piece = await this.some(left);
      if (piece.length === 0) throw short();
      left -= piece.length;
    }
  }
}

const upToZero = (bytes: Buffer): Buffer => bytes.subarray(0, bytes.includes(0) ? bytes.indexOf(0) : bytes.length);
function numberOf(bytes: Buffer): number {
  // The first bit says the number is binary, for a file too long for the digits.
  const text = upToZero(bytes).toString('latin1').trim();
  if (!((bytes[0] ?? 0) & 0x80) && !/^[0-7]*$/.test(text)) throw damaged('a size is not a number');
  const value = (bytes[0] ?? 0) & 0x80 ? Number(BigInt(`0x${bytes.toString('hex')}`) & ((1n << 95n) - 1n)) : Number.parseInt(text || '0', 8);
  if (!Number.isSafeInteger(value) || value < 0) throw damaged('a size is not a number');
  return value;
}
function checkHeader(header: Buffer): void {
  let sum = 8 * 32;
  header.forEach((byte, i) => {
    if (i < 148 || i >= 156) sum += byte;
  });
  if (sum !== numberOf(header.subarray(148, 156))) throw damaged('a checksum does not match');
}
/** What records say of the entry after them. */
interface Recorded {
  path?: Buffer;
  /** npm repeats the size in every record it writes. */
  size?: string;
}
function recordsOf(records: Buffer): Recorded {
  const said: Recorded = {};
  for (let at = 0; at < records.length; ) {
    const space = records.indexOf(32, at);
    const length = Number(records.subarray(at, Math.max(space, at)).toString('latin1'));
    if (space < 0 || !Number.isSafeInteger(length) || length <= space - at || at + length > records.length) throw damaged('a record is not one');
    const record = records.subarray(space + 1, at + length - 1);
    const key = record.subarray(0, Math.max(record.indexOf(61), 0)).toString('latin1');
    if (key === 'path') said.path = record.subarray(5);
    if (key === 'size') said.size = record.subarray(5).toString('latin1');
    if (key.startsWith('GNU.sparse')) throw damaged('this kind of file is not supported');
    at += length;
  }
  return said;
}
function nameOf(header: Buffer): Buffer {
  const own = upToZero(header.subarray(0, 100));
  const prefix = header.subarray(257, 263).toString('latin1') === 'ustar\0' ? upToZero(header.subarray(345, 500)) : Buffer.alloc(0);
  return prefix.length > 0 ? Buffer.concat([prefix, Buffer.from('/'), own]) : own;
}

async function* read(file: FileHandle, cap: number): AsyncGenerator<TarEntry> {
  const source = file.createReadStream({ start: 0, autoClose: false });
  const unzipped = source.pipe(createGunzip());
  source.on('error', (error) => unzipped.destroy(error));
  // Everything the reader sees comes out of the cap, long names included: a small archive that unpacks to gigabytes stops here.
  async function* capped(): AsyncGenerator<Buffer> {
    let left = cap;
    for await (const piece of unzipped as AsyncIterable<Buffer>) {
      yield piece.subarray(0, left);
      if ((left -= piece.length) <= 0) return;
    }
  }
  try {
    const from = new Pieces(capped());
    let said: Recorded = {};
    for (;;) {
      const header = await from.whole(BLOCK);
      if (header === undefined || header.every((byte) => byte === 0)) return;
      checkHeader(header);
      const size = numberOf(header.subarray(124, 136));
      const kind = String.fromCharCode(header[156]!);
      let left = size;
      if (kind === 'L' || kind === 'K' || kind === 'x') {
        if (size > NAME_LIMIT) throw damaged('a name is too long');
        const bytes = (await from.whole(size)) ?? Buffer.alloc(0);
        if (bytes.length !== size) throw short();
        if (kind === 'L') said = { ...said, path: upToZero(bytes) };
        if (kind === 'x') said = { ...said, ...recordsOf(bytes) };
        left = 0;
      } else {
        const raw = said.path ?? nameOf(header);
        // Another size would let two readers see two archives in the same bytes.
        if (said.size !== undefined && said.size !== String(size)) throw damaged('its two sizes of a file differ');
        said = {};
        yield {
          raw, size, kind: kind === '0' || kind === '\0' ? 'file' : kind === '5' ? 'folder' : 'other',
          async *pieces() {
            while (left > 0) {
              const piece = await from.some(left);
              if (piece.length === 0) throw short();
              left -= piece.length;
              yield piece;
            }
          },
        };
      }
      await from.skip(left + ((BLOCK - (size % BLOCK)) % BLOCK));
    }
  } finally {
    unzipped.destroy();
    source.destroy();
  }
}

/** The entries of a tar.gz, in order. At most `cap` bytes are unpacked. */
export async function* tarEntries(path: string, cap: number): AsyncGenerator<TarEntry> {
  const file = await open(path, 'r');
  try {
    yield* read(file, cap);
  } finally {
    await file.close();
  }
}
