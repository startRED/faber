// The files of a folder read whole within bounds and following no link, and the one hash Faber knows them by.
import { createHash } from 'node:crypto';
import type { Stats } from 'node:fs';
import { lstat, opendir } from 'node:fs/promises';
import { join } from 'node:path';
import { byteOrder } from '../../shared/codec/codec.ts';
import { paced } from '../../store/pace.ts';
import { linked, startOf } from '../tool_inventory.ts';

/** Path with `/` between its parts, and contents, in the order of the paths. */
export type Files = readonly (readonly [string, Uint8Array])[];
export interface Limits {
  readonly files: number;
  readonly bytes: number;
  /** What is left out by its name, at any depth. */
  readonly skip?: (name: string) => boolean;
}
/** A skill is a guide with a few references, never a download. */
export const SKILL_LIMITS: Limits = { files: 64, bytes: 1024 * 1024 };

/** Names in a folder, at most `most`. Closed before a file is read, so a concurrent writer never meets an open listing. */
export async function namesIn(folder: string, most: number): Promise<string[]> {
  const names: string[] = [];
  if (most <= 0) return names;
  for await (const entry of await opendir(folder)) {
    names.push(entry.name);
    if (names.length >= most) break;
  }
  return names;
}
/** A name the system could not give as text cannot be told to a tool. */
export const isText = (name: string): boolean => name.isWellFormed() && !name.includes('\ufffd');

type Entry = readonly [rel: string, own: Stats];
/** The names of every file under a folder, in order, with none opened. Throws past the limits and at a link. */
async function entriesWithin(root: string, limits: Limits): Promise<Entry[]> {
  const out: Entry[] = [];
  const pending = [''];
  const most = limits.files * 2;
  let seen = 0;
  for (let folder = pending.pop(); folder !== undefined; folder = pending.pop()) {
    const names = (await namesIn(join(root, folder), most + 1)).filter((name) => !limits.skip?.(name));
    seen += names.length;
    if (seen > most) throw new Error('too many entries');
    const found = await Promise.all(names.map(async (name): Promise<Entry> => {
      const rel = folder === '' ? name : `${folder}/${name}`;
      const path = join(root, rel);
      const own = await lstat(path);
      if (await linked(path, own)) throw new Error('a link');
      return [rel, own];
    }));
    for (const [rel, own] of found) {
      if (own.isDirectory()) pending.push(rel);
      else if (!own.isFile() || out.length >= limits.files) throw new Error('not a plain file, or too many files');
      else out.push([rel, own]);
    }
  }
  // Said by the sizes alone: a folder far past the limit is not read to find out.
  if (out.reduce((total, [, own]) => total + own.size, 0) > limits.bytes) throw new Error('too large');
  return out.sort(([a], [b]) => byteOrder(a, b));
}
async function filesOf(root: string, entries: readonly Entry[], limits: Limits): Promise<Files> {
  const out: [string, Buffer][] = [];
  let total = 0;
  for (const [rel] of entries) {
    const bytes = await startOf(join(root, rel), limits.bytes);
    total += bytes.length;
    if (total > limits.bytes) throw new Error('too large');
    out.push([rel, bytes]);
  }
  return out;
}
/** Every file under a folder. Throws past the limits, at a link and at what cannot be read. */
export const filesWithin = async (root: string, limits: Limits): Promise<Files> => filesOf(root, await entriesWithin(root, limits), limits);

const LF = 10;
const CR = 13;
/** A text whose every line ends the Windows way, with plain line ends; anything else as it is. */
function plainLines(bytes: Uint8Array): Uint8Array {
  let at = bytes.indexOf(LF);
  if (at < 0 || bytes.includes(0)) return bytes;
  for (; at >= 0; at = bytes.indexOf(LF, at + 1)) if (bytes[at - 1] !== CR) return bytes;
  return Buffer.from(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length).toString('latin1').replaceAll('\r\n', '\n'), 'latin1');
}

/**
 * The same form as the catalog's folder digest: every file as `path NUL length NUL bytes`, sorted by path. A text file whose
 * every line ends the Windows way counts with plain line ends, so a checkout that turns them all is still the skill that was
 * recorded. One such line among plain ones counts as it is: a single added carriage return can change what a script does.
 */
export function digest(files: Files): string {
  const hash = createHash('sha256');
  for (const [rel, whole] of files) {
    const bytes = plainLines(whole);
    hash.update(`${rel}\0${bytes.length}\0`).update(bytes);
  }
  return hash.digest('hex');
}

/** What is hashed at a time. */
const PIECE = 256 * 1024;
/** The same hash for files a project may make large: others get their turn between the pieces. */
export async function digestPaced(files: Files): Promise<string> {
  const hash = createHash('sha256');
  const rest = paced();
  for (const [rel, bytes] of files) {
    // How many of its lines end the Windows way, when all do.
    let turned = 0;
    if (!bytes.includes(0)) {
      for (let at = bytes.indexOf(LF); at >= 0; at = bytes.indexOf(LF, at + 1)) {
        if (bytes[at - 1] !== CR) {
          turned = 0;
          break;
        }
        turned += 1;
        if (turned % 4096 === 0) await rest();
      }
    }
    hash.update(`${rel}\0${bytes.length - turned}\0`);
    for (let from = 0; from < bytes.length;) {
      let to = Math.min(from + PIECE, bytes.length);
      // A line end stays in one piece.
      if (turned > 0 && to < bytes.length && bytes[to - 1] === CR) to -= 1;
      const piece = bytes.subarray(from, to);
      hash.update(turned > 0 ? plainLines(piece) : piece);
      from = to;
      await rest();
    }
  }
  return hash.digest('hex');
}

/** What the disk says of a folder's files, or of one file, without opening any: another one after any write to them. */
const marked = (entries: readonly Entry[], limits: Limits): string => JSON.stringify([limits.files, limits.bytes, ...entries.map(([rel, own]) => [rel, own.dev, own.ino, own.size, own.mtimeMs, own.ctimeMs])]);
/** A file written this short a time ago may be written again under the same time. */
const SETTLED_MS = 2_000;
const REMEMBERED = 256;
const known = new Map<string, readonly [mark: string, digest: string | undefined]>();
/**
 * `digest` of a folder, or of one file under an empty name; nothing for a folder with no file. Asked at every message of a
 * project, so the files are read again only when the disk says that one changed. Throws as `filesWithin`.
 */
export async function digestAt(path: string, own: Stats, limits: Limits): Promise<string | undefined> {
  const now = Date.now();
  const folder = own.isDirectory();
  if (!folder && own.size > limits.bytes) throw new Error('too large');
  const entries: Entry[] = folder ? await entriesWithin(path, limits) : [['', own]];
  const mark = marked(entries, limits);
  const before = known.get(path);
  if (before?.[0] === mark) return before[1];
  known.delete(path);
  const files = await filesOf(path, entries, limits);
  const digest = folder && files.length === 0 ? undefined : await digestPaced(files);
  // The mark is from before the reading, so what changed meanwhile has another.
  if (entries.every(([, { mtimeMs, ctimeMs }]) => Math.max(mtimeMs, ctimeMs) < now - SETTLED_MS)) {
    known.set(path, [mark, digest]);
    if (known.size > REMEMBERED) known.delete(known.keys().next().value!);
  }
  return digest;
}

export const sameFiles = (a: Files, b: Files): boolean =>
  a.length === b.length && a.every(([rel, bytes], i) => rel === b[i]![0] && Buffer.compare(bytes, b[i]![1]) === 0);
