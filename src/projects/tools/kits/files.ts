// Folders of catalog tools as Faber checks and copies them: the digest that pins a tool, copies within a budget, and the names
// of copies that are being made or used, which nobody sweeps.
import { createHash, type Hash, randomUUID } from 'node:crypto';
import { constants, type Stats } from 'node:fs';
import { copyFile, link, lstat, mkdir, open, readdir, readFile, rm, stat } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { setImmediate as breathe } from 'node:timers/promises';
import { missing } from '../../../lib/files.ts';
import { type Closable, lockFile } from '../../../native/index.ts';
import { plain, plainFile, plainFolder } from '../../tool_inventory.ts';
import { each, inByteOrder } from '../runtime/walk.ts';

/** No tool is larger. A file planted to be huge stops a check before it is read. */
const TOOL_LIMIT = 64 * 1024 * 1024;
const SMALL_FILE = 1024 * 1024;

/** The bytes of a plain file of Faber's own (never a link) small enough to be a ledger, a manifest or a skill. */
export async function smallFile(path: string, most = SMALL_FILE): Promise<Buffer | undefined> {
  const own = await plain(path);
  return own?.isFile() && own.size <= most ? readFile(path).catch(() => undefined) : undefined;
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

/** So many files are read at once. After a start of the computer or of Faber, each of the catalog's 20,000 small files waits for
 * the disk and the antivirus: read one by one they held the first conversations for minutes. */
const AT_ONCE = 16;
/** The files of a folder, with `/` between the parts of each name. A link planted after an install would be read by the CLIs
 * without being hashed, so one anywhere throws. */
export async function filesUnder(root: string): Promise<string[]> {
  const files: string[] = [];
  for (let level = ['']; level.length > 0;) {
    const next: string[] = [];
    const listed = await each(level, async (folder) => ({ folder, entries: await readdir(join(root, folder), { withFileTypes: true }) }), AT_ONCE);
    for (const { folder, entries } of listed) {
      for (const entry of entries) {
        const rel = folder === '' ? entry.name : `${folder}/${entry.name}`;
        if (entry.isDirectory()) next.push(rel);
        else if (entry.isFile()) files.push(rel);
        else throw new Error(`Not a plain file: ${join(root, rel)}`);
      }
    }
    level = next;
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
/** The bytes of a file of this size, and no more of one that grew. */
async function readExactly(path: string, size: number): Promise<Buffer> {
  const file = await open(path, 'r');
  try {
    const bytes = Buffer.allocUnsafe(size + 1);
    let done = 0;
    for (let read = -1; read !== 0 && done <= size; done += read) read = (await file.read(bytes, done, bytes.length - done, done)).bytesRead;
    if (done !== size) throw new Error(`Changed while it was read: ${path}`);
    return bytes.subarray(0, size);
  } finally {
    await file.close();
  }
}
/**
 * The digest that pins a tool: SHA-256 over every file, sorted by its path with forward slashes, each as
 * `path NUL length NUL bytes`. The same tool gives the same digest on every system.
 */
export async function folderDigest(folder: string): Promise<string> {
  const files = await filesUnder(folder);
  const sizes = await each(files, async (rel) => (await stat(join(folder, rel))).size, AT_ONCE);
  if (sizes.reduce((total, size) => total + size, 0) > TOOL_LIMIT) throw new Error('Larger than any tool may be');
  const hash = createHash('sha256');
  let hashed = 0;
  for (let from = 0; from < files.length; from += AT_ONCE) {
    const some = files.slice(from, from + AT_ONCE);
    // Read together, hashed in their order. A large file is read by itself below, a piece at a time.
    const read = await each(some, async (rel, at) => (sizes[from + at]! <= PIECE ? readExactly(join(folder, rel), sizes[from + at]!) : undefined), AT_ONCE);
    for (const [at, rel] of some.entries()) {
      hash.update(`${rel}\0`);
      const bytes = read[at];
      if (!bytes) await hashFile(hash, join(folder, rel));
      else {
        hash.update(`${bytes.length}\0`).update(bytes);
        // Sixteen of the largest would hold the engine: it answers others after each megabyte.
        if ((hashed += bytes.length) < PIECE) continue;
        hashed = 0;
        await breathe();
      }
    }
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

/** Snapshots a session of this Faber reads. */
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
/** Locks the mark of a copy, so no Faber on the same data sweeps it. Nothing when one is sweeping that name right now. */
async function lockMark(path: string): Promise<Closable | undefined> {
  const lock = await lockFile(markerOf(path));
  // A sweep may have removed the mark between its making and its lock, which would then guard nothing.
  if (lock && (await plainFile(markerOf(path)))) return lock;
  lock?.close();
  return undefined;
}
/** A name nobody has yet for a folder or a file, which stays out of every sweep, of another Faber too, until it is done. */
export async function temporaryCopy(root: string, prefix: (typeof COPIES)[number] | typeof DOWNLOAD): Promise<TemporaryCopy> {
  if (!(await plainFolder(root))) throw new Error('Not a plain tool store');
  for (let tries = 0; tries < 3; tries++) {
    const path = join(root, `${prefix}${randomUUID()}`);
    const lock = await lockMark(path);
    if (!lock) continue;
    return {
      path,
      async done() {
        // What is still open in some program stays with its mark, for a later sweep.
        const gone = await rm(path, { recursive: true, force: true }).then(() => true, () => false);
        lock.close();
        if (gone) await rm(markerOf(path), { force: true }).catch(() => {});
      },
    };
  }
  throw new Error('The tool store is being cleaned');
}

const COPIES = ['.kit-staging-', '.staging-', '.trash-'] as const;
const DOWNLOAD = '.download-';
/** The first engine and older versions leave no mark beside a download: one this old is nobody's. */
const DOWNLOAD_AGE = 24 * 60 * 60 * 1000;
/** Removes copies and downloads that were cut short. */
export async function sweepCopies(root: string): Promise<void> {
  const names = [...((await namesOf(root)) ?? [])].filter((name) => [...COPIES, DOWNLOAD].some((prefix) => name.startsWith(prefix)));
  for (const name of new Set(names.map((one) => (one.endsWith(MARKER) ? one.slice(0, -MARKER.length) : one)))) {
    await sweepCopy(join(root, name), name.startsWith(DOWNLOAD)).catch(() => {});
  }
}
async function sweepCopy(path: string, download: boolean): Promise<void> {
  const look = (at: string): Promise<Stats | undefined> => lstat(at).catch((e: unknown) => {
    if (missing(e)) return undefined;
    throw e;
  });
  const [own, mark] = [await look(path), await look(markerOf(path))];
  // Only what Faber makes under this name: a link, or a mark that is not a file, was planted and is left for the person.
  if (own && !(await (download ? plainFile : plainFolder)(path))) return;
  if (!mark) {
    if (own && (!download || Date.now() - own.mtimeMs > DOWNLOAD_AGE)) await rm(path, { recursive: true, force: true });
    return;
  }
  if (!(await plainFile(markerOf(path)))) return;
  const lock = await lockFile(markerOf(path));
  if (!lock) return;
  try {
    await rm(path, { recursive: true, force: true });
  } finally {
    lock.close();
  }
  await rm(markerOf(path), { force: true });
}
/** Whether a Faber, this one or another, holds the mark. One that is not there is held by nobody. */
export async function markFree(marker: string): Promise<boolean> {
  if (await lstat(marker).then(() => false, missing)) return true;
  // A mark that is not a file was planted.
  const lock = (await plainFile(marker)) ? await lockFile(marker).catch(() => null) : null;
  lock?.close();
  return lock !== null;
}
