// Every path of a runtime's folder, and the digests its files are compared by. A name that should not be there is damage; a
// file that cannot be read now is not, and nothing is deleted for it.
import type { BigIntStats } from 'node:fs';
import { createHash } from 'node:crypto';
import { lstat, open, readdir, readFile, readlink, stat } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { setImmediate as breathe } from 'node:timers/promises';
import { revision } from '../../../lib/ids.ts';
import { codeOf, missing } from '../../../lib/files.ts';
import { byteOrder } from '../../../shared/codec/codec.ts';
import { digestOf } from '../../../store/install.ts';

/** What was found is wrong, however often it is read. */
export class Damaged extends Error {}
export type Integrity = 'intact' | 'tampered' | 'cannotCheck';
const WRONG = new Set(['ENOTDIR', 'NotADirectory', 'InvalidData']);
/** Damage says a file is wrong or gone; any other failure says nothing of it. */
export const failureOf = (error: unknown): Integrity => (error instanceof Damaged || missing(error) || WRONG.has(codeOf(error) ?? '') ? 'tampered' : 'cannotCheck');
export const integrityOf = (check: Promise<boolean>): Promise<Integrity> => check.then((right) => (right ? 'intact' : 'tampered'), failureOf);

/** Runs `work` on each, some at a time, and answers in their order. One that fails is told once those beside it have ended. */
export async function each<T, R>(all: readonly T[], work: (one: T, at: number) => Promise<R>, atOnce = 32): Promise<R[]> {
  const done: R[] = [];
  for (let from = 0; from < all.length; from += atOnce) {
    for (const ended of await Promise.allSettled(all.slice(from, from + atOnce).map(async (one, i) => work(one, from + i)))) {
      if (ended.status === 'rejected') throw ended.reason;
      done.push(ended.value);
    }
  }
  return done;
}

const RUN = 500;
/** Sorts by name in the order of its bytes, as the digests are pinned, and lets the engine answer others meanwhile: a runtime
 * has 30,000 files, and one sort of them takes a quarter of a second. */
export async function inByteOrder<T>(all: readonly T[], nameOf: (one: T) => string): Promise<T[]> {
  const before = (a: T, b: T): number => byteOrder(nameOf(a), nameOf(b));
  let runs: T[][] = [];
  for (let from = 0; from < all.length; from += RUN) {
    runs.push(all.slice(from, from + RUN).sort(before));
    await breathe();
  }
  while (runs.length > 1) {
    const longer: T[][] = [];
    for (let i = 0; i < runs.length; i += 2) {
      const [left, right = []] = [runs[i]!, runs[i + 1]];
      const merged: T[] = [];
      for (let [l, r] = [0, 0]; l < left.length || r < right.length;) {
        merged.push(r === right.length || (l < left.length && before(left[l]!, right[r]!) <= 0) ? left[l++]! : right[r++]!);
        if (merged.length % (4 * RUN) === 0) await breathe();
      }
      longer.push(merged);
    }
    runs = longer;
  }
  return runs[0] ?? [];
}

export interface Found {
  /** Under the folder, with `/` between the parts; empty for the folder itself. */
  readonly rel: string;
  readonly path: string;
  readonly kind: 'file' | 'folder' | 'link';
}
const PATHS = 120_000;
const DEPTH = 64;
/** The links uv makes on Unix: the interpreter's names and `lib64`. */
async function uvLink(root: string, rel: string, path: string): Promise<boolean> {
  const inside = basename(root) === '.venv' ? rel : rel.startsWith('.venv/') ? rel.slice('.venv/'.length) : undefined;
  if (inside === undefined) return false;
  return /^bin\/python(?:3(?:\.12)?)?$/.test(inside) || (inside === 'lib64' && (await readlink(path)) === 'lib');
}
/** Every path of a runtime, the folder itself first and always in the same order. Throws for a link, a bytecode file or too much of anything. */
export async function pathsOf(root: string): Promise<Found[]> {
  if (!(await lstat(root)).isDirectory()) throw new Damaged('Invalid runtime path');
  const found: Found[] = [{ rel: '', path: root, kind: 'folder' }];
  let level = [''];
  for (let depth = 1; level.length > 0; depth++) {
    const next: string[] = [];
    for (const folder of level) {
      for (const entry of (await readdir(join(root, folder), { withFileTypes: true })).sort((a, b) => byteOrder(a.name, b.name))) {
        const rel = folder === '' ? entry.name : `${folder}/${entry.name}`;
        const path = join(root, rel);
        if (depth > DEPTH || found.length > PATHS) throw new Damaged('Runtime has too many paths');
        if (extname(entry.name) === '.pyc') throw new Damaged('Unexpected runtime bytecode');
        const kind = entry.isDirectory() ? 'folder' : entry.isFile() ? 'file' : entry.isSymbolicLink() && (await uvLink(root, rel, path)) ? 'link' : undefined;
        if (!kind) throw new Damaged('Unexpected runtime link');
        found.push({ rel, path, kind });
        if (kind === 'folder') next.push(rel);
      }
    }
    level = next;
  }
  return found;
}

const identity = ({ dev, ino, size, mtimeNs, ctimeNs }: BigIntStats): string => `${dev}:${ino}:${size}:${mtimeNs}:${ctimeNs}`;
/** Changes with any change of any file: its identity, its size, and its change time too, which no program can set back. */
export async function stampOf(root: string): Promise<string> {
  const parts = await each(await pathsOf(root), async ({ rel, path, kind }) => {
    const own = await lstat(path, { bigint: true });
    if (kind === 'folder') return rel;
    if (kind === 'file') return `${rel}\0${identity(own)}`;
    const there = await stat(path, { bigint: true }).then(identity, () => '');
    return `${rel}\0${identity(own)}\0${there}\0${await readlink(path)}`;
  }, 64);
  const hash = createHash('sha256');
  for (let from = 0; from < parts.length; from += RUN) {
    hash.update(`${parts.slice(from, from + RUN).join('\n')}\n`);
    await breathe();
  }
  return hash.digest('hex');
}

const SMALL = 1024 * 1024;
const fileDigest = async (path: string, size: number): Promise<string> => (size <= SMALL ? revision(await readFile(path)) : digestOf(path));
/** Whether a plain file has this digest, and this size when one is pinned. */
export async function fileIs(path: string, sha256: string, size?: number): Promise<boolean> {
  const own = await lstat(path);
  if (!own.isFile() || (size !== undefined && own.size !== size)) return false;
  return (await fileDigest(path, own.size)) === sha256;
}
/** Whether a file Faber wrote still reads as it did. The first engine wrote the texts of its own build, which a Windows build
 * may have carried with `\r\n`; no other difference passes. */
export async function textIs(path: string, expected: string): Promise<boolean> {
  if (!(await lstat(path)).isFile()) return false;
  const bytes = await readFile(path);
  return bytes.equals(Buffer.from(expected)) || bytes.equals(Buffer.from(expected.replaceAll('\n', '\r\n')));
}

const FILES = 100_000;
export const ENV_LIMIT = 12 * 1024 * 1024 * 1024;
const length = (size: number): Buffer => {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64LE(BigInt(size));
  return bytes;
};
/** One entry of a tree's digest: its name, its length and its bytes. */
export async function addEntry(hash: ReturnType<typeof createHash>, name: string, size: number, pieces: AsyncIterable<Uint8Array>): Promise<void> {
  hash.update(name).update('\0').update(length(size));
  for await (const piece of pieces) hash.update(piece);
}
async function* read(path: string): AsyncGenerator<Buffer> {
  const file = await open(path, 'r');
  try {
    for (;;) {
      const piece = Buffer.allocUnsafe(256 * 1024);
      const { bytesRead } = await file.read(piece, 0, piece.length);
      if (bytesRead === 0) return;
      yield piece.subarray(0, bytesRead);
    }
  } finally {
    await file.close();
  }
}
/** The digest of a tree of plain files. */
export async function treeDigest(root: string): Promise<string> {
  const files = await inByteOrder((await pathsOf(root)).filter(({ kind }) => kind !== 'folder'), ({ rel }) => rel);
  if (files.some(({ kind }) => kind === 'link')) throw new Damaged('Linked environment file');
  if (files.length > FILES) throw new Damaged('Environment has too many files');
  const hash = createHash('sha256');
  let left = ENV_LIMIT;
  for (const { rel, path } of files) {
    const { size } = await stat(path);
    if ((left -= size) < 0) throw new Damaged('Environment too large');
    await addEntry(hash, rel, size, read(path));
  }
  return hash.digest('hex');
}
