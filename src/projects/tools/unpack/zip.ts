// Reads a ZIP entry by entry, so its caller sees every name, kind and size before a byte is written. The reader of
// `store/install` writes what it finds; a tool's archive is refused whole for one bad entry.
import { type FileHandle, open } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { setImmediate as breathe } from 'node:timers/promises';
import { crc32, createInflateRaw } from 'node:zlib';

export interface ZipEntry {
  readonly name: string;
  /** What the list says it holds; `pieces` throws when it holds anything else. */
  readonly size: number;
  readonly folder: boolean;
  readonly link: boolean;
}
interface Placed extends ZipEntry {
  readonly method: number;
  readonly crc: number;
  readonly packed: number;
  readonly at: number;
}
export interface Zip {
  readonly entries: readonly ZipEntry[];
  /** The entry's bytes, checked against its size and checksum. */
  pieces(entry: ZipEntry): AsyncGenerator<Buffer>;
  close(): Promise<void>;
}

const END = 0x06054b50;
const END64 = 0x06064b50;
const LOCATOR64 = 0x07064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
/** The list of files of the largest archive a tool may be is far below this. */
const LIST_LIMIT = 64 * 1024 * 1024;
/** A repository's archive lists all its files, whatever part of it a tool is. */
const ENTRIES = 200_000;
const damaged = (why: string): Error => new Error(`Not a ZIP archive: ${why}`);
/** The letters past ASCII of a name that does not say it is UTF-8. */
const CP437 = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0';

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

/** The list of files and how many it holds. */
async function listOf(file: FileHandle): Promise<{ list: Buffer; count: number }> {
  const { size } = await file.stat();
  const tail = await bytesAt(file, Math.max(size - 65_557, 0), Math.min(size, 65_557));
  let end = tail.length - 22;
  while (end >= 0 && !(tail.readUInt32LE(end) === END && end + 22 + tail.readUInt16LE(end + 20) === tail.length)) end--;
  if (end < 0) throw damaged('no end of the list of files');
  let [count, length, at] = [tail.readUInt16LE(end + 10), tail.readUInt32LE(end + 12), tail.readUInt32LE(end + 16)];
  // A long archive says it in a second record before this one.
  if (end >= 20 && tail.readUInt32LE(end - 20) === LOCATOR64) {
    const long = await bytesAt(file, big(tail, end - 12), 56);
    if (long.readUInt32LE(0) !== END64) throw damaged('its second end is not one');
    [count, length, at] = [big(long, 32), big(long, 40), big(long, 48)];
  }
  if (length > LIST_LIMIT || at + length > size) throw damaged('its list of files is cut');
  return { list: await bytesAt(file, at, length), count };
}

/** The engine answers others after so much of the list. */
const STEP = { entries: 500, bytes: 256 * 1024 };
async function entriesOf(list: Buffer, count: number): Promise<Placed[]> {
  if (count > ENTRIES) throw damaged('it holds too many files');
  const entries: Placed[] = [];
  let paused = 0;
  for (let at = 0; entries.length < count; ) {
    if (entries.length % STEP.entries === STEP.entries - 1 || at - paused > STEP.bytes) {
      paused = at;
      await breathe();
    }
    if (at + 46 > list.length || list.readUInt32LE(at) !== CENTRAL) throw damaged('its list of files is not one');
    const [names, extras, comment] = [list.readUInt16LE(at + 28), list.readUInt16LE(at + 30), list.readUInt16LE(at + 32)];
    const next = at + 46 + names + extras + comment;
    if (next > list.length) throw damaged('its list of files is cut');
    const flags = list.readUInt16LE(at + 8);
    if (flags & 1) throw damaged('it is encrypted');
    const raw = list.subarray(at + 46, at + 46 + names);
    const name = flags & 0x800 ? raw.toString('utf8') : [...raw].map((byte) => (byte < 128 ? String.fromCharCode(byte) : CP437[byte - 128])).join('');
    const unix = list.readUInt8(at + 5) === 3 ? list.readUInt16LE(at + 40) : 0;
    entries.push({
      name, method: list.readUInt16LE(at + 10), crc: list.readUInt32LE(at + 16),
      ...sizesOf(list, at, list.subarray(at + 46 + names, at + 46 + names + extras)),
      folder: /[\\/]$/.test(name), link: (unix & 0o120000) === 0o120000,
    });
    at = next;
  }
  return entries;
}
/** The sizes and the place of an entry. One too long for its field is in the extra field, in this order. */
function sizesOf(list: Buffer, at: number, extra: Buffer): Pick<Placed, 'size' | 'packed' | 'at'> {
  const found = { size: list.readUInt32LE(at + 24), packed: list.readUInt32LE(at + 20), at: list.readUInt32LE(at + 42) };
  for (let from = 0; from + 4 <= extra.length; from += 4 + extra.readUInt16LE(from + 2)) {
    if (extra.readUInt16LE(from) !== 1) continue;
    let place = from + 4;
    for (const field of ['size', 'packed', 'at'] as const) {
      if (found[field] !== 0xffff_ffff) continue;
      if (place + 8 > extra.length) throw damaged('a long size is cut');
      found[field] = big(extra, place);
      place += 8;
    }
  }
  return found;
}

const PIECE = 256 * 1024;
async function* rawPieces(file: FileHandle, at: number, length: number): AsyncGenerator<Buffer> {
  for (let done = 0; done < length; done += PIECE) yield await bytesAt(file, at + done, Math.min(PIECE, length - done));
}
async function* piecesOf(file: FileHandle, { name, method, crc, packed, size, at }: Placed): AsyncGenerator<Buffer> {
  if (method !== 0 && method !== 8) throw damaged(`compression ${method} is not supported`);
  const local = await bytesAt(file, at, 30);
  if (local.readUInt32LE(0) !== LOCAL) throw damaged('a file is not where the list says');
  const from = at + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
  let [sum, left] = [0, size];
  if (packed > 0) {
    // A read stream of the handle itself would close it for the next entry.
    const source = Readable.from(rawPieces(file, from, packed));
    const out = method === 0 ? source : source.pipe(createInflateRaw());
    source.on('error', (error) => out.destroy(error));
    try {
      for await (const piece of out as AsyncIterable<Buffer>) {
        sum = crc32(piece, sum);
        left -= piece.length;
        if (left < 0) break;
        yield piece;
      }
    } finally {
      out.destroy();
      source.destroy();
    }
  }
  if (left !== 0) throw new Error(`${name} is not the size the archive says`);
  if (sum !== crc) throw new Error(`Invalid checksum: ${name}`);
}

/** Opens an archive; the caller closes it. */
export async function openZip(path: string): Promise<Zip> {
  const file = await open(path, 'r');
  try {
    const { list, count } = await listOf(file);
    const entries = await entriesOf(list, count);
    return { entries, pieces: (entry) => piecesOf(file, entry as Placed), close: () => file.close() };
  } catch (e) {
    await file.close();
    throw e;
  }
}
