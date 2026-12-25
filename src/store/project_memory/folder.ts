// A project's folder held open while Faber reads or writes its notes. Nothing inside it is reached by path: every folder and
// file is opened from the one above it without following a link, and places that hold sign-ins are refused by name before
// anything is opened.
import { realpath } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { Fail } from '../../shared/failure.ts';
import { type HeldFile, type MemoryDirectory, openMemoryDirectory } from '../../native/index.ts';
import { credentialPiece, environment, relocatedCredentials, secret } from '../permissions/places.ts';
import { retryHeld } from '../../lib/files.ts';
import { utf8 } from '../fault.ts';

export const MAX_BYTES = 256 * 1024;
export const READ = 'error.memory.read';
export const CHANGED = 'error.memory.changed';
export const REFUSED = 'error.memory.refused';
export const WRITE = 'error.memory.write';
export const READ_ONLY = 'error.memory.readOnly';

export const refused = (): Fail => new Fail(REFUSED);
/** The answer; any failure of the system becomes this key. */
export const orFail = async <T>(key: string, work: Promise<T>): Promise<T> => {
  try {
    return await work;
  } catch (e) {
    throw e instanceof Fail ? e : new Fail(key);
  }
};
/** The answer; a failure of any kind is undefined. */
export const orNone = async <T>(work: Promise<T>): Promise<T | undefined> => {
  try {
    return await work;
  } catch {
    return undefined;
  }
};

const WINDOWS = process.platform === 'win32';
/** The form two paths are compared in. A final `..` stays: what it names is for the disk to say. */
export const normal = (path: string): string => {
  const text = path
    .replaceAll('\\', '/')
    .replace(/(?!^)\/{2,}/g, '/')
    .replace(/(?:\/\.)+(?=\/|$)/g, '')
    .replace(/^(?:\/\/\?\/)+/, '')
    .replace(/(?<!\/)\/+$/, '');
  return WINDOWS ? text.toLowerCase() : text;
};
const within = (path: string, folder: string): boolean => path === folder || (path.startsWith(folder) && path[folder.length] === '/');

/** The sign-in folders of the CLIs, by name only: none is ever opened to see what it holds. */
export const privateRoots = (): string[] => [
  ...[environment('USERPROFILE'), environment('HOME')]
    .filter((home) => home !== null)
    .flatMap((home) => ['.claude', '.claude.json', '.codex', '.gemini'].map((name) => normal(join(home, name)))),
  ...relocatedCredentials(environment).map(([path]) => normal(path)),
];
export const isPrivate = (path: string, roots: readonly string[]): boolean => {
  const target = normal(path);
  return roots.some((root) => within(target, root));
};

const absolute = (path: string): boolean => (WINDOWS ? /^(?:[A-Za-z]:[\\/]|[\\/]{2})/.test(path) : path.startsWith('/'));
/** Without the separators it ends with, and the `.` after each. */
const withoutHere = (path: string): string => {
  let end = path.length;
  for (let step = 1; step > 0; end -= step) step = /[\\/]/.test(path[end - 1] ?? '') ? 1 : path[end - 1] === '.' && /[\\/]/.test(path[end - 2] ?? '') ? 2 : 0;
  return path.slice(0, end);
};
/** The folder with everything above it resolved. Itself it is not: the no-follow walk still has to pass it. */
const resolvedRoot = async (path: string, roots: readonly string[]): Promise<string> => {
  if (!absolute(path) || isPrivate(path, roots)) throw refused();
  // `folder/.` is the folder itself; only a drive or a final `..` has no name of its own.
  const bare = withoutHere(path);
  const name = /[\\/]/.test(bare) ? basename(bare) : '..';
  const root = name === '..' ? await orFail(REFUSED, realpath(path)) : join(await orFail(REFUSED, realpath(dirname(bare))), name);
  if (isPrivate(root, roots)) throw refused();
  return root;
};
/** The same places by every name they have: as written, and where a link sends them. Only their location is asked. */
const resolvedPrivate = async (roots: readonly string[]): Promise<string[]> => {
  const places = await Promise.all(roots.flatMap((path) => [orNone(resolvedRoot(path, [])), orNone(realpath(path))]));
  return [...new Set([...roots, ...places.filter((place) => place !== undefined).map(normal)])];
};

/** The project's folder, open. `close` it, or hold it with `using`. */
export class Project {
  readonly root: string;
  readonly dir: MemoryDirectory;
  readonly roots: readonly string[];
  private constructor(root: string, dir: MemoryDirectory, roots: readonly string[]) {
    this.root = root;
    this.dir = dir;
    this.roots = roots;
  }
  static async open(path: string, places: readonly string[] = privateRoots()): Promise<Project> {
    const roots = await resolvedPrivate(places);
    const dir = await orFail(REFUSED, openMemoryDirectory(await resolvedRoot(path, roots)));
    try {
      // Short names of Windows are known only now that the folder is held.
      const root = await orFail(REFUSED, dir.resolvedPath());
      if (isPrivate(root, roots)) throw refused();
      return new Project(root, dir, roots);
    } catch (e) {
      dir.close();
      throw e;
    }
  }
  close(): void {
    this.dir.close();
  }
  [Symbol.dispose](): void {
    this.close();
  }
  /** Whether a path below the project is one of the places never opened. */
  private(relative: string): boolean {
    return isPrivate(`${this.root}/${relative}`, this.roots);
  }
  identity(): Promise<string> {
    return orFail(READ, this.dir.identity());
  }
  /** Runs `work` with the folder of `path` held, and the last name in it. */
  async beside<T>(path: string, work: (dir: MemoryDirectory, name: string) => Promise<T>): Promise<T> {
    const cut = path.lastIndexOf('/');
    using dir = await orFail(REFUSED, this.dir.under(path.slice(0, Math.max(cut, 0))));
    return await work(dir, path.slice(cut + 1));
  }
}

/** The file of this name, to read. One that is being replaced at this moment is still held by its last write: that passes. */
export const opened = (dir: MemoryDirectory, name: string): Promise<HeldFile> => orFail(REFUSED, retryHeld(() => dir.file(name, false)));

/** The start of a file, at most `limit` bytes and one more that tells it is longer. */
export const readUpTo = async (file: HeldFile, limit: number): Promise<Buffer> => {
  const { size } = await file.metadata();
  const bytes = await file.read(0, Math.min(size, limit) + 1);
  return bytes.length > size ? file.read(0, limit + 1) : bytes;
};
/** The text of these bytes. */
export const textOf = (bytes: Uint8Array): string => {
  try {
    return utf8(bytes);
  } catch {
    throw new Fail(READ);
  }
};
/** The whole file, at most `limit` bytes; READ when it is longer. */
export const readWhole = async (dir: MemoryDirectory, name: string, limit = MAX_BYTES): Promise<Buffer> => {
  using file = await opened(dir, name);
  const bytes = await orFail(READ, readUpTo(file, limit));
  if (bytes.length > limit) throw new Fail(READ);
  return bytes;
};

// ---- Paths a project's own text names ----

const privateName = (part: string): boolean => part.toLowerCase() === '.git' || credentialPiece(part.toLowerCase());
/** A path below the project that names no private place, as text: nothing is opened. */
export const plainRelative = (path: string): boolean =>
  !/[\\:\0]/.test(path) && path.split('/').every((part) => part !== '' && part !== '.' && part !== '..' && !privateName(part)) && !secret(path, true);

const FILES = new Set('rs ts tsx js jsx mjs md json toml yaml yml txt py go html css luau lua'.split(' '));
/** Whether a name between backticks is a file of the project: a word alone needs a known ending, so a setting is no file. */
export const isReference = (name: string): boolean => {
  if (/[\s`$|<>"?*]/u.test(name) || !plainRelative(name)) return false;
  const ending = /[^/]\.([^./]*)$/.exec(name)?.[1];
  return ending !== undefined && (FILES.has(ending) || name.includes('/'));
};

const withoutDevice = (path: string): string => path.replace(/^\\\\\?\\(UNC\\)?/i, (_, unc: string | undefined) => (unc ? '\\\\' : ''));
/** Refuses an open file or folder whose real place is outside the project or private, before a byte of it is read. */
export const checkOpened = (project: Project, opened: string | null): void => {
  if (opened === null) throw refused();
  const [path, root] = [withoutDevice(opened), withoutDevice(project.root)];
  const separator = WINDOWS ? '\\' : '/';
  const inside = path === root || path.startsWith(root.endsWith(separator) ? root : root + separator);
  if (!inside || secret(path, true) || path.split(separator).some(privateName) || isPrivate(path, project.roots)) throw refused();
};

/** Whether the project holds this file, as a file of its own that no link leads to. Its contents are not read. */
export const holdsFile = async (project: Project, path: string): Promise<boolean> => {
  if (!plainRelative(path) || project.private(path)) return false;
  const found = project.beside(path, async (dir, name) => {
    using file = await opened(dir, name);
    checkOpened(project, await file.resolvedPath());
    return true;
  });
  return (await orNone(found)) ?? false;
};
