// Unpacks the archives official releases come in (ZIP and tar.gz). No name in one may write outside the folder it goes to.
import { createReadStream } from 'node:fs';
import { type FileHandle, mkdir, open } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { crc32, createGunzip, createInflateRaw } from 'node:zlib';

/** The path an archive's entry may be written to, under the folder it goes to. Throws for one that could lead elsewhere. */
export function sanitizeArchivePath(path: string): string {
  const names = path.split(process.platform === 'win32' ? /[\\/]/ : '/');
  if (names[0] === '' || (process.platform === 'win32' && /^[A-Za-z]:/.test(path))) {
    throw new Error(path === '' ? 'Invalid path in archive: ""' : `Absolute path not allowed in archive: ${JSON.stringify(path)}`);
  }
  if (names.includes('..')) throw new Error(`Parent directory traversal in archive path: ${JSON.stringify(path)}`);
  const clean = names.filter((name) => name !== '' && name !== '.');
  if (clean.length === 0) throw new Error(`Invalid path in archive: ${JSON.stringify(path)}`);
  return join(...clean);
}
/** Where an entry goes. A name with a zero or, on Windows, a colon (a second stream of another file) names no file of its own. */
function placeOf(dest: string, name: string): string {
  if (name.includes('\0') || (process.platform === 'win32' && name.slice(2).includes(':'))) throw new Error(`Unsafe path in archive: ${JSON.stringify(name)}`);
  return join(dest, sanitizeArchivePath(name));
}

// ---- ZIP ----

interface Entry {
  name: string;
  method: number;
  crc: number;
  packed: number;
  size: number;
  at: number;
}
const END = 0x06054b50;
const END64 = 0x06064b50;
const LOCATOR64 = 0x07064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const damaged = (why: string): Error => new Error(`Failed to read ZIP archive: ${why}`);

async function bytesAt(file: FileHandle, at: number, length: number): Promise<Buffer> {
  const bytes = Buffer.alloc(length);
  for (let done = 0; done < length; ) {
    const { bytesRead } = await file.read(bytes, done, length - done, at + done);
    if (bytesRead === 0) throw damaged('it ends too soon');
    done += bytesRead;
  }
  return bytes;
}
const big = (bytes: Buffer, at: number): number => {
  const value = bytes.readBigUInt64LE(at);
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw damaged('a size is out of range');
  return Number(value);
};

/** Where the list of entries is. */
async function directoryOf(file: FileHandle): Promise<{ at: number; length: number; count: number }> {
  const { size } = await file.stat();
  const tail = await bytesAt(file, Math.max(size - 65_557, 0), Math.min(size, 65_557));
  let end = tail.length - 22;
  while (end >= 0 && !(tail.readUInt32LE(end) === END && end + 22 + tail.readUInt16LE(end + 20) === tail.length)) end--;
  if (end < 0) throw damaged('no end of the list of files');
  const found = { count: tail.readUInt16LE(end + 10), length: tail.readUInt32LE(end + 12), at: tail.readUInt32LE(end + 16) };
  // A long archive says it in a second record before this one.
  if (end < 20 || tail.readUInt32LE(end - 20) !== LOCATOR64) return found;
  const long = await bytesAt(file, big(tail, end - 12), 56);
  if (long.readUInt32LE(0) !== END64) throw damaged('its second end is not one');
  return { count: big(long, 32), length: big(long, 40), at: big(long, 48) };
}

function entriesOf(list: Buffer, count: number): Entry[] {
  const entries: Entry[] = [];
  for (let at = 0; entries.length < count; ) {
    if (at + 46 > list.length || list.readUInt32LE(at) !== CENTRAL) throw damaged('its list of files is not one');
    const [names, extras, comment] = [list.readUInt16LE(at + 28), list.readUInt16LE(at + 30), list.readUInt16LE(at + 32)];
    const flags = list.readUInt16LE(at + 8);
    const raw = list.subarray(at + 46, at + 46 + names);
    if (flags & 1) throw damaged('it is encrypted');
    const entry: Entry = {
      // Without the mark of UTF-8 the letters past ASCII depend on the machine that wrote them; only a folder name needs them.
      name: raw.toString(flags & 0x800 ? 'utf8' : 'latin1'),
      method: list.readUInt16LE(at + 10), crc: list.readUInt32LE(at + 16), packed: list.readUInt32LE(at + 20), size: list.readUInt32LE(at + 24), at: list.readUInt32LE(at + 42),
    };
    longSizes(entry, list.subarray(at + 46 + names, at + 46 + names + extras));
    entries.push(entry);
    at += 46 + names + extras + comment;
  }
  return entries;
}
/** A size or place too long for its field is in the extra field, in this order. */
function longSizes(entry: Entry, extra: Buffer): void {
  for (let at = 0; at + 4 <= extra.length; at += 4 + extra.readUInt16LE(at + 2)) {
    if (extra.readUInt16LE(at) !== 1) continue;
    let from = at + 4;
    for (const field of ['size', 'packed', 'at'] as const) {
      if (entry[field] !== 0xffff_ffff) continue;
      if (from + 8 > extra.length) throw damaged('a long size is cut');
      entry[field] = big(extra, from);
      from += 8;
    }
  }
}

/** Writes a new file and checks that what came is what the list says. */
async function unpack(archive: string, from: number, entry: Entry, out: string): Promise<void> {
  let crc = 0;
  let size = 0;
  const count = new Transform({
    transform(piece: Buffer, _, done) {
      crc = crc32(piece, crc);
      size += piece.length;
      if (size > entry.size) done(new Error('longer than it says'));
      else done(null, piece);
    },
  });
  const target = await open(out, 'w');
  try {
    if (entry.packed > 0) {
      const packed = createReadStream(archive, { start: from, end: from + entry.packed - 1 });
      await (entry.method === 0 ? pipeline(packed, count, target.createWriteStream()) : pipeline(packed, createInflateRaw(), count, target.createWriteStream()));
    }
  } finally {
    await target.close();
  }
  if (size !== entry.size || crc !== entry.crc) throw new Error('Invalid checksum');
}

export async function extractZip(archive: string, dest: string): Promise<void> {
  const file = await open(archive, 'r');
  try {
    const { at, length, count } = await directoryOf(file);
    if (at + length > (await file.stat()).size) throw damaged('its list of files is cut');
    for (const entry of entriesOf(await bytesAt(file, at, length), count)) {
      const out = placeOf(dest, entry.name);
      if (/[\\/]$/.test(entry.name)) {
        await mkdir(out, { recursive: true });
        continue;
      }
      if (entry.method !== 0 && entry.method !== 8) throw damaged(`compression ${entry.method} is not supported`);
      const local = await bytesAt(file, entry.at, 30);
      if (local.readUInt32LE(0) !== LOCAL) throw damaged('a file is not where the list says');
      await mkdir(dirname(out), { recursive: true });
      await unpack(archive, entry.at + 30 + local.readUInt16LE(26) + local.readUInt16LE(28), entry, out).catch((error: unknown) => {
        throw new Error(`Failed to extract file ${JSON.stringify(out)}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
      });
    }
  } finally {
    await file.close();
  }
}

// ---- tar.gz ----

const BLOCK = 512;
/** Reads a stream in the sizes asked for. */
class Pieces {
  readonly #from: AsyncIterator<Buffer>;
  #left: Buffer = Buffer.alloc(0);
  constructor(from: Readable) {
    this.#from = from[Symbol.asyncIterator]() as AsyncIterator<Buffer>;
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
  /** Hands over `length` bytes piece by piece. */
  async each(length: number, take: (piece: Buffer) => Promise<unknown> | void): Promise<void> {
    for (let left = length; left > 0; ) {
      const piece = await this.some(left);
      if (piece.length === 0) throw new Error('Failed to read tar entry: it ends too soon');
      await take(piece);
      left -= piece.length;
    }
  }
  async whole(length: number): Promise<Buffer> {
    const pieces: Buffer[] = [];
    await this.each(length, (piece) => void pieces.push(piece));
    return Buffer.concat(pieces);
  }
}
const textOf = (bytes: Buffer): string => bytes.subarray(0, bytes.includes(0) ? bytes.indexOf(0) : bytes.length).toString('utf8');
function numberOf(bytes: Buffer): number {
  // The first bit says the number is binary, for a file too long for the digits.
  const value = (bytes[0] ?? 0) & 0x80 ? Number(BigInt(`0x${bytes.toString('hex')}`) & ((1n << 95n) - 1n)) : Number.parseInt(textOf(bytes).trim() || '0', 8);
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Failed to read tar entry: a size is not a number');
  return value;
}
function checkHeader(header: Buffer): void {
  let sum = 8 * 32;
  header.forEach((byte, i) => {
    if (i < 148 || i >= 156) sum += byte;
  });
  if (sum !== numberOf(header.subarray(148, 156))) throw new Error('Failed to read tar entry: its checksum does not match');
}
/** What `pax` records say of the entry after them. npm repeats the size in every one it writes. */
interface Pax {
  path?: string;
  size?: string;
}
function paxOf(records: Buffer): Pax {
  const said: Pax = {};
  for (let at = 0; at < records.length; ) {
    const space = records.indexOf(32, at);
    const length = Number(records.subarray(at, space).toString());
    if (space < 0 || !Number.isSafeInteger(length) || length <= space - at) throw new Error('Failed to read tar entry: a record is not one');
    const record = records.subarray(space + 1, at + length - 1).toString('utf8');
    if (record.startsWith('path=')) said.path = record.slice(5);
    if (record.startsWith('size=')) said.size = record.slice(5);
    if (record.startsWith('GNU.sparse')) throw new Error('Failed to read tar entry: this kind of file is not supported');
    at += length;
  }
  return said;
}
/** The long names no release needs are bounded, so an archive cannot fill memory. */
const NAME_LIMIT = 1024 * 1024;

export async function extractTarGz(archive: string, dest: string): Promise<void> {
  const source = createReadStream(archive);
  const unzipped = createGunzip();
  const flow = pipeline(source, unzipped).catch(() => {});
  try {
    const from = new Pieces(unzipped);
    let named: Pax = {};
    for (;;) {
      const first = await from.some(BLOCK);
      if (first.length === 0) return;
      const header = first.length === BLOCK ? first : Buffer.concat([first, await from.whole(BLOCK - first.length)]);
      if (header.every((byte) => byte === 0)) return;
      checkHeader(header);
      const size = numberOf(header.subarray(124, 136));
      const kind = String.fromCharCode(header[156] ?? 0);
      const padding = (BLOCK - (size % BLOCK)) % BLOCK;
      if (kind === 'L' || kind === 'x' || kind === 'g' || kind === 'K') {
        if (size > NAME_LIMIT) throw new Error('Failed to read tar path: it is too long');
        const said = await from.whole(size);
        if (kind === 'L') named = { ...named, path: textOf(said) };
        if (kind === 'x') named = { ...named, ...paxOf(said) };
      } else {
        if (kind === 'S') throw new Error('Failed to read tar entry: this kind of file is not supported');
        const prefix = header.subarray(257, 263).toString('latin1') === 'ustar\0' ? textOf(header.subarray(345, 500)) : '';
        const own = textOf(header.subarray(0, 100));
        const out = placeOf(dest, named.path ?? (prefix ? `${prefix}/${own}` : own));
        // Another size would let two readers see two archives in the same bytes.
        if (named.size !== undefined && named.size !== String(size)) throw new Error('Failed to read tar entry: its two sizes differ');
        named = {};
        if (kind === '5') {
          await mkdir(out, { recursive: true });
          await from.each(size, () => {});
        } else {
          await mkdir(dirname(out), { recursive: true });
          const target = await open(out, 'w');
          try {
            // A link becomes an empty file, never a link.
            await from.each(size, (piece) => target.writeFile(piece));
          } finally {
            await target.close();
          }
        }
      }
      await from.each(padding, () => {});
    }
  } finally {
    source.destroy();
    unzipped.destroy();
    await flow;
  }
}
