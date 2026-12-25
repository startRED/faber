// The exact bytes of a stored copy, whatever they are: a person confirms the replacement of this copy and no other, and a copy
// that is brought back is compared with it. Unlike a catalog digest it does not say the copy is good.
import { createHash, type Hash } from 'node:crypto';
import { chmod, lstat, mkdir, open, readdir, readlink, stat, symlink } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative } from 'node:path';
import { openCatalogFile } from '../../../native/index.ts';
import { byteOrder } from '../../../shared/codec/codec.ts';
import { mustBePlain } from '../plain.ts';
import { SERVER_LIMIT } from '../unpack.ts';

/** The most a copy may hold. */
export interface Bounds {
  readonly bytes: number;
  readonly paths: number;
  readonly depth: number;
}
const RUNTIME: Bounds = { bytes: 24 * 1024 ** 3, paths: 120_000, depth: 64 };
const TOOL: Bounds = { bytes: SERVER_LIMIT, paths: 20_000, depth: 64 };
export const boundsOf = (runtime: boolean): Bounds => (runtime ? RUNTIME : TOOL);
/** A receipt may hold two copies and what is written about them. */
export const receiptBounds = (runtime: boolean): Bounds => {
  const { bytes, paths } = boundsOf(runtime);
  return { bytes: 2 * bytes + 2 * 1024 * 1024, paths: 2 * paths + 64, depth: 65 };
};
const isFile = (path: string): Promise<boolean> => stat(path).then((own) => own.isFile(), () => false);
const isRuntime = async (folder: string): Promise<boolean> => (await isFile(join(folder, 'instructions/SKILL.md'))) && isFile(join(folder, 'source'));

const PYTHON = /^python[0-9.]*$/;
/** Where a link leads that uv made in a runtime on Unix: it is data here, never followed. Throws for any other link. */
export async function runtimeLink(root: string, path: string): Promise<string | undefined> {
  if (!(await lstat(path)).isSymbolicLink()) return undefined;
  const parts = relative(root, path).split('/');
  const at = process.platform === 'win32' ? -1 : parts.lastIndexOf('.venv', parts.length - 2);
  const venv = join(root, ...parts.slice(0, at + 1));
  const inVenv = at >= 0 || basename(root) === '.venv';
  if (inVenv && (await isRuntime(dirname(venv)))) {
    const target = await readlink(path);
    const interpreter = dirname(path) === join(venv, 'bin') && PYTHON.test(basename(path)) && (isAbsolute(target) || !target.includes('/')) && PYTHON.test(basename(target));
    if (interpreter || (path === join(venv, 'lib64') && target === 'lib')) return target;
  }
  throw new Error('The stored copy contains an unsupported link');
}

const PIECE = 256 * 1024;
async function* bytesOf(root: string, rel: string): AsyncGenerator<Buffer, void> {
  using file = await openCatalogFile(root, rel);
  for (let at = 0; ;) {
    const piece = await file.read(at, PIECE);
    if (piece.length === 0) return;
    yield piece;
    at += piece.length;
  }
}
async function filesOf(root: string, { paths, depth }: Bounds): Promise<string[]> {
  const files: string[] = [];
  let [left, level] = [paths, ['']];
  await mustBePlain(root, 'folder');
  for (let deep = 0; level.length > 0; deep++) {
    const next: string[] = [];
    for (const folder of level) {
      for (const entry of await readdir(join(root, folder), { withFileTypes: true })) {
        if (--left < 0) throw new Error('Catalog copy has too many paths');
        const rel = folder === '' ? entry.name : `${folder}/${entry.name}`;
        const path = join(root, rel);
        if (entry.isDirectory()) {
          if (deep >= depth) throw new Error('Catalog copy is too deeply nested');
          await mustBePlain(path, 'folder');
          next.push(rel);
          continue;
        }
        if ((await runtimeLink(root, path)) === undefined) await mustBePlain(path, 'file');
        files.push(rel);
      }
    }
    level = next;
  }
  return files.sort(byteOrder);
}
async function addFile(hash: Hash, root: string, rel: string, room: number): Promise<number> {
  using file = await openCatalogFile(root, rel);
  const { size } = await file.metadata();
  if (size > room) throw new Error('Catalog copy is too large');
  hash.update(`${rel}\0${size}\0`);
  let read = 0;
  while (read <= size) {
    const piece = await file.read(read, PIECE);
    if (piece.length === 0) break;
    read += piece.length;
    hash.update(piece);
  }
  if (read !== size) throw new Error('The catalog copy changed during confirmation');
  return size;
}
export async function fingerprint(folder: string, bounds?: Bounds): Promise<string> {
  const most = bounds ?? boundsOf(await isRuntime(folder));
  const hash = createHash('sha256');
  let room = most.bytes;
  for (const rel of await filesOf(folder, most)) {
    const target = await runtimeLink(folder, join(folder, rel));
    if (target === undefined) room -= await addFile(hash, folder, rel, room);
    else hash.update(`${rel}\0link\0${target}\0`);
  }
  return hash.digest('hex');
}

async function copyFileOf(from: string, name: string, to: string, room: { bytes: number }): Promise<void> {
  const { mode } = await stat(join(from, name));
  const file = await open(to, 'wx');
  try {
    for await (const piece of bytesOf(from, name)) {
      if ((room.bytes -= piece.length) < 0) throw new Error('The retained copy grew during recovery');
      await file.writeFile(piece);
    }
  } finally {
    await file.close();
  }
  await chmod(to, mode);
}
/** Copies a kept folder into the new folder `dest`. `copied` runs after each file. */
export async function copyOriginal(source: string, dest: string, { bytes, paths, depth }: Bounds, copied: () => void | Promise<void>): Promise<void> {
  const room = { bytes, paths };
  const copy = async (from: string, to: string, deep: number): Promise<void> => {
    await mustBePlain(from, 'folder');
    if (deep > depth) throw new Error('The retained copy is too deeply nested');
    await mkdir(to);
    for (const entry of await readdir(from, { withFileTypes: true })) {
      if (--room.paths < 0) throw new Error('The retained copy has too many paths');
      const [path, target] = [join(from, entry.name), join(to, entry.name)];
      const link = await runtimeLink(source, path);
      if (link !== undefined) await symlink(link, target);
      else if (entry.isDirectory()) await copy(path, target, deep + 1);
      else {
        await copyFileOf(from, entry.name, target, room);
        await copied();
      }
    }
  };
  await copy(source, dest, 0);
}
