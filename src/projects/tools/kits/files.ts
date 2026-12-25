// Folders of catalog tools as Faber checks and copies them: the digest that pins a tool, copies within a budget, and the names
// of copies that are being made or used, which nobody sweeps.
import { createHash, type Hash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, link, lstat, mkdir, open, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { missing } from '../../../lib/files.ts';
import { plain, plainFile, plainFolder } from '../../tool_inventory.ts';
import { inByteOrder } from '../runtime/walk.ts';

/** No tool is larger. A file planted to be huge stops a check before it is read. */
const TOOL_LIMIT = 64 * 1024 * 1024;
const SMALL_FILE = 1024 * 1024;

/** The bytes of a plain file of Faber's own (never a link) small enough to be a ledger, a manifest or a skill. */
export async function smallFile(path: string): Promise<Buffer | undefined> {
  const own = await plain(path);
  return own?.isFile() && own.size <= SMALL_FILE ? readFile(path).catch(() => undefined) : undefined;
}
/** The names in a folder; none when it is not there, and nothing when it cannot be read. */
export const namesOf = (folder: string): Promise<Set<string> | undefined> =>
  readdir(folder).then((names) => new Set(names), (e: unknown) => (missing(e) ? new Set() : undefined));
/** Whether a plain folder holds exactly these names. */
export async function holdsExactly(folder: string, names: Iterable<string>): Promise<boolean> {
  const wanted = new Set(names);
  const found = (await plainFolder(folder)) ? await namesOf(folder) : undefined;
  return found !== undefined && found.size === wanted.size && [...found].every((name) => wanted.has(name));
}
/** Every folder from `root` down to `path` is a plain one. */
export async function plainWay(root: string, path: string): Promise<boolean> {
  let at = root;
  const parts = relative(root, path).split(/[\\/]/).filter((part) => part !== '');
  if (parts.includes('..') || !(await plainFolder(at))) return false;
  for (const part of parts) if (!(await plainFolder((at = join(at, part))))) return false;
  return true;
}

/** The files of a folder, with `/` between the parts of each name. A link planted after an install would be read by the CLIs
 * without being hashed, so one anywhere throws. */
async function filesOf(root: string): Promise<string[]> {
  const files: string[] = [];
  const pending = [''];
  for (let folder = pending.pop(); folder !== undefined; folder = pending.pop()) {
    for (const entry of await readdir(join(root, folder), { withFileTypes: true })) {
      const rel = folder === '' ? entry.name : `${folder}/${entry.name}`;
      if (entry.isDirectory()) pending.push(rel);
      else if (entry.isFile()) files.push(rel);
      else throw new Error(`Not a plain file: ${join(root, rel)}`);
    }
  }
  return inByteOrder(files, (rel) => rel);
}
const PIECE = 1024 * 1024;
/** Hashes `length NUL bytes`, a large file in pieces so that the engine answers others meanwhile. */
async function hashFile(hash: Hash, path: string): Promise<void> {
  const file = await open(path, 'r');
  try {
    const { size } = await file.stat();
    hash.update(`${size}\0`);
    const piece = Buffer.allocUnsafe(Math.min(size, PIECE) + 1);
    let done = 0;
    for (let read = -1; read !== 0 && done <= size; done += read) {
      read = (await file.read(piece, 0, piece.length, done)).bytesRead;
      hash.update(piece.subarray(0, read));
    }
    if (done !== size) throw new Error(`Changed while it was read: ${path}`);
  } finally {
    await file.close();
  }
}
/**
 * The digest that pins a tool: SHA-256 over every file, sorted by its path with forward slashes, each as
 * `path NUL length NUL bytes`. The same tool gives the same digest on every system.
 */
export async function folderDigest(folder: string): Promise<string> {
  const files = await filesOf(folder);
  let total = 0;
  for (const rel of files) if ((total += (await stat(join(folder, rel))).size) > TOOL_LIMIT) throw new Error('Larger than any tool may be');
  const hash = createHash('sha256');
  for (const rel of files) {
    hash.update(`${rel}\0`);
    await hashFile(hash, join(folder, rel));
  }
  return hash.digest('hex');
}

/** What a snapshot may still hold, in bytes. */
export interface Room {
  left: number;
}
export function take(room: Room, bytes: number): void {
  if (bytes > room.left) throw new Error('Catalog snapshot exceeds its size limit');
  room.left -= bytes;
}
/** Refuses a planted destination, a link included. */
export const copyNew = (source: string, target: string): Promise<void> => copyFile(source, target, constants.COPYFILE_EXCL);
/** Copies a tool. `share` gives the copy the store's own files under a second name; a server's files are always copied, since
 * what runs must not change with the store after its check. */
export async function copyChecked(source: string, target: string, room: Room, share: boolean): Promise<void> {
  if (!(await plainFolder(source))) throw new Error('Not a plain tool folder');
  await mkdir(target, { recursive: true });
  if (!(await plainFolder(target))) throw new Error('Not a plain snapshot folder');
  for (const entry of await readdir(source, { withFileTypes: true })) {
    const [from, to] = [join(source, entry.name), join(target, entry.name)];
    if (entry.isDirectory()) {
      await copyChecked(from, to, room, share);
      continue;
    }
    if (!entry.isFile()) throw new Error('A link cannot enter a kit');
    take(room, (await stat(from)).size);
    if (!share || !(await link(from, to).then(() => true, () => false))) await copyNew(from, to);
  }
}

/** Folders in use by this Faber: a copy being made, or a snapshot a session reads. contract-request: the first engine kept a
 * system lock on each folder's `.lease` too, which Node cannot take; it matters only to a second Faber on the same data. */
const used = new Map<string, number>();
export const inUse = (path: string): boolean => used.has(resolve(path));
/** Keeps a folder from the sweep until the answer is called. */
export function keep(path: string): () => void {
  const key = resolve(path);
  used.set(key, (used.get(key) ?? 0) + 1);
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    const left = used.get(key)! - 1;
    if (left > 0) used.set(key, left);
    else used.delete(key);
  };
}

export const MARKER = '.lease';
/** The mark beside a copy being made. It outlives a crash without changing what the copy holds. */
export const markerOf = (path: string): string => `${path}${MARKER}`;
export interface TemporaryCopy {
  readonly path: string;
  /** Removes what is left of it. */
  done(): Promise<void>;
}
/** A name for a folder nobody has yet, which stays out of every sweep until it is done. */
export async function temporaryCopy(root: string, prefix: string): Promise<TemporaryCopy> {
  if (!(await plainFolder(root))) throw new Error('Not a plain tool store');
  const path = join(root, `${prefix}${randomUUID()}`);
  const release = keep(path);
  try {
    await writeFile(markerOf(path), '', { flag: 'wx' });
  } catch (e) {
    release();
    throw e;
  }
  return {
    path,
    async done() {
      await rm(path, { recursive: true, force: true }).catch(() => {});
      await rm(markerOf(path), { force: true }).catch(() => {});
      release();
    },
  };
}

const COPIES = ['.kit-staging-', '.staging-', '.trash-'];
/** Removes copies that were cut short. */
export async function sweepCopies(root: string): Promise<void> {
  for (const name of (await namesOf(root)) ?? []) {
    if (!COPIES.some((prefix) => name.startsWith(prefix))) continue;
    const path = join(root, name);
    if (name.endsWith(MARKER)) {
      const copy = path.slice(0, -MARKER.length);
      const alone = await lstat(copy).then(() => false, missing);
      if (alone && !inUse(copy) && (await plainFile(path))) await rm(path, { force: true }).catch(() => {});
      continue;
    }
    const mark = await lstat(markerOf(path)).then((own) => own.isFile(), missing);
    if (inUse(path) || !mark || !(await plainFolder(path))) continue;
    await rm(path, { recursive: true, force: true }).catch(() => {});
    await rm(markerOf(path), { force: true }).catch(() => {});
  }
}
