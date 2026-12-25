// The files of a storage move: a tree copied and flushed file by file, read back by content, and never followed through a link.
import { createHash } from 'node:crypto';
import { chmod, type FileHandle, lstat, mkdir, open, readdir, rm, rmdir, symlink, unlink } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { type Disk as FileDisk, missing, realDisk, replaceFile } from '../../../lib/files.ts';
import { openCatalogFile } from '../../../native/index.ts';
import { realPath } from '../../project/lease.ts';
import { linked } from '../../tool_inventory.ts';
import { mustBePlain } from '../plain.ts';
import { runtimeLink } from '../replacement/fingerprint.ts';
import { spaceAt } from '../runtime.ts';

/** What tests replace of the disk: the free space of the destination and the flush of a folder's entries. */
export interface MoveDisk {
  free(folder: string): Promise<number>;
  readonly flush: FileDisk['flush'];
}
export const moveDisk: MoveDisk = { free: spaceAt, flush: realDisk.flush };
/** Hears each piece read; what it throws ends the work. */
export type Tick = (bytes: number) => void | Promise<void>;

const PIECE = 1024 * 1024;

export const exists = (path: string): Promise<boolean> =>
  lstat(path).then(() => true, (e: unknown) => {
    if (missing(e)) return false;
    throw e;
  });
/** Deletes a tree. A link is removed itself, never what it leads to. */
export async function removeTree(path: string): Promise<void> {
  if (!(await exists(path))) return;
  const own = await lstat(path);
  if (own.isDirectory() && !(await linked(path, own))) return rm(path, { recursive: true, force: true });
  await unlink(path).catch(() => rmdir(path));
}
/** Makes a folder and its missing parents, flushing the parent of each: a power cut cannot lose one a later step relies on. */
export async function makeDirs(path: string, disk: MoveDisk): Promise<void> {
  const parent = dirname(path);
  // One that is there is flushed again: the call that made it may have failed at the flush.
  if (await exists(path)) return parent === path ? undefined : disk.flush(parent);
  await makeDirs(parent, disk);
  await mkdir(path).catch((e: unknown) => {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
  });
  await disk.flush(parent);
}
/** Writes a small file so that, once this answers, it survives a crash. */
export async function writeDurable(path: string, text: string, disk: MoveDisk): Promise<void> {
  await makeDirs(dirname(path), disk);
  await replaceFile({ ...realDisk, flush: disk.flush }, path, text);
}
export async function removeDurable(path: string, disk: MoveDisk): Promise<void> {
  if (!(await exists(path))) return;
  await unlink(path);
  await disk.flush(dirname(path));
}

const FOLDERS = ['', 'plugin', 'plugin/skills', 'plugins', 'runtimes', 'servers', 'disabled', 'runtime-pins', 'locations', 'forgotten'];
/** Throws unless a `tools` folder and those a move writes in are plain folders, reached through no link. */
export async function mustBePlainRoot(tools: string): Promise<void> {
  // FOLDERS is parent first. The only nested shelf rechecks all parents after the scan.
  await realPath(tools);
  for (const name of FOLDERS) {
    const path = join(tools, name);
    if (await exists(path)) await mustBePlain(path, 'folder');
  }
  await realPath(join(tools, 'plugin/skills'));
}

/** A tree as it was read: each path under its root ('' for the root) and what it is, contents and mode included. */
export type Manifest = ReadonlyMap<string, string>;
export const sameTree = (a: Manifest, b: Manifest): boolean => a.size === b.size && [...a].every(([path, node]) => b.get(path) === node);

const inside = (relative: string, name: string): string => (relative === '' ? name : `${relative}/${name}`);
/** The names in a folder. One no other system could hold is not Faber's, and such a tree is not moved. */
async function childrenOf(folder: string): Promise<string[]> {
  const names = await readdir(folder);
  if (names.some((name) => name.includes('\\') || !name.isWellFormed())) throw new Error('A name of the tree is not portable');
  return names.sort();
}
type Kind = { readonly is: 'folder' | 'file'; readonly size: number; readonly mode: number; readonly mtimeMs: number } | { readonly is: 'link'; readonly target: string };
/** Throws for anything but a plain folder, a plain file and the interpreter links uv makes in a runtime on Unix. */
async function kindOf(tools: string, path: string): Promise<Kind> {
  const own = await lstat(path);
  if (await linked(path, own)) {
    const target = await runtimeLink(tools, path);
    if (target === undefined) throw new Error('The stored copy contains a linked path');
    return { is: 'link', target };
  }
  if (!own.isDirectory() && !own.isFile()) throw new Error('The stored copy contains an invalid path');
  return { is: own.isDirectory() ? 'folder' : 'file', size: own.size, mode: process.platform === 'win32' ? 0 : own.mode & 0o777, mtimeMs: own.mtimeMs };
}

/** Reads a file whole, and writes it to `to` when given. Answers its length and digest. */
export async function hashFile(path: string, { to, tick }: { to?: FileHandle; tick?: Tick } = {}): Promise<{ length: number; digest: string }> {
  using file = await openCatalogFile(dirname(path), basename(path));
  const hash = createHash('sha256');
  let length = 0;
  for (;;) {
    const piece = await file.read(length, PIECE);
    if (piece.length === 0) return { length, digest: hash.digest('hex') };
    hash.update(piece);
    if (to) await to.writeFile(piece);
    length += piece.length;
    await tick?.(piece.length);
  }
}
const fileNode = ({ length, digest }: { length: number; digest: string }, mode: number): string => `file ${length} ${digest} ${mode}`;

/** Reads a tree whole, every byte of it. */
export async function readTree(tools: string, root: string, tick: Tick): Promise<Manifest> {
  const manifest = new Map<string, string>();
  const read = async (path: string, relative: string): Promise<void> => {
    const kind = await kindOf(tools, path);
    if (kind.is === 'link') manifest.set(relative, `link ${kind.target}`);
    else if (kind.is === 'file') manifest.set(relative, fileNode(await hashFile(path, { tick }), kind.mode));
    else {
      manifest.set(relative, 'folder');
      for (const name of await childrenOf(path)) await read(join(path, name), inside(relative, name));
    }
  };
  await read(root, '');
  return manifest;
}
async function copyFile(from: string, to: string, { mode, mtimeMs }: { mode: number; mtimeMs: number }, tick: Tick): Promise<string> {
  const output = await open(to, 'wx');
  try {
    const read = await hashFile(from, { to: output, tick });
    if (process.platform !== 'win32') await output.chmod(mode);
    // Python trusts a runtime's bytecode only while each source keeps the time it was compiled against.
    await output.utimes(mtimeMs / 1000, mtimeMs / 1000);
    await output.sync();
    return fileNode(read, mode);
  } finally {
    await output.close();
  }
}
/** Copies a tree to a place where nothing is, and answers what was read of the source. Every file and folder is flushed. */
export async function copyTree(tools: string, root: string, dest: string, disk: MoveDisk, tick: Tick): Promise<Manifest> {
  const manifest = new Map<string, string>();
  const copy = async (from: string, to: string, relative: string): Promise<void> => {
    const kind = await kindOf(tools, from);
    if (kind.is === 'link') {
      await symlink(kind.target, to);
      manifest.set(relative, `link ${kind.target}`);
    } else if (kind.is === 'file') manifest.set(relative, await copyFile(from, to, kind, tick));
    else {
      await mkdir(to);
      manifest.set(relative, 'folder');
      for (const name of await childrenOf(from)) await copy(join(from, name), join(to, name), inside(relative, name));
      if (process.platform !== 'win32') await chmod(to, kind.mode);
      await disk.flush(to);
    }
  };
  await copy(root, dest, '');
  return manifest;
}
/** What a tree takes. Throws when it cannot be read whole or holds a link of its own. */
export async function treeBytes(tools: string, path: string): Promise<number> {
  const kind = await kindOf(tools, path);
  if (kind.is !== 'folder') return kind.is === 'file' ? kind.size : 0;
  let sum = 0;
  for (const name of await childrenOf(path)) sum += await treeBytes(tools, join(path, name));
  return sum;
}
