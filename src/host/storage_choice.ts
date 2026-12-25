// Where new copies and tools go: the data folder, or a `Faber-storage` folder the person chose on another drive. The choice
// is kept beside the data folder, never in it, and every place it ever named stays closed to agents.
import { lstat, mkdir, readdir, readFile, realpath, rm, rmdir, stat, statfs, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { Buffer } from 'node:buffer';
import type { Services } from '../contract/ports.ts';
import { realDisk, replaceFile } from '../lib/files.ts';
import { validId, newEpoch } from '../lib/ids.ts';
import { keyedMutex } from '../lib/mutex.ts';
import { pathWithin, sameFolder } from '../projects/project/git.ts';
import { realPath } from '../projects/project/lease.ts';
import { home } from '../projects/project_settings.ts';
import { storageChoiceSaved } from '../shared/codec/host.ts';
import { decode, encode } from '../shared/codec/json.ts';
import { Fail } from '../shared/failure.ts';
import type { StorageChoice, StorageChoiceSaved } from '../shared/host.ts';
import { checkedFolder } from '../store/permissions.ts';
import { protectExternalStorage } from '../store/roots.ts';
import { CHOICE_FILE, externalRootName, ownsExternalRoot } from '../store/storage.ts';
import { localFolder } from './folder.ts';

const UNREADABLE = 'reason.storage.unreadable';
const CHANGE_UNREADABLE = 'error.storage.unreadable';
const LIMIT = 64 * 1024;
const TOOL_FOLDERS = ['plugin', 'plugin/skills', 'servers', 'runtimes', 'plugins', 'disabled', 'removed', 'replacements'];

/** A plain file of at most `LIMIT` bytes; undefined when there is none, throws for anything else. */
async function readSaved(file: string): Promise<StorageChoiceSaved | undefined> {
  let meta;
  try {
    meta = await lstat(file);
  } catch (e) {
    if ((e as { code?: string }).code === 'ENOENT') return undefined;
    throw e;
  }
  if (!meta.isFile() || meta.size > LIMIT) throw new Error('not a choice file');
  const bytes = await readFile(file);
  if (bytes.length > LIMIT) throw new Error('not a choice file');
  const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as Partial<StorageChoiceSaved>;
  // serde takes a missing folder for none, and a missing list of places for damage.
  return decode(storageChoiceSaved, JSON.stringify({ ...value, folder: value.folder ?? null }));
}
const writeSaved = async (file: string, saved: StorageChoiceSaved): Promise<void> => {
  const text = encode(storageChoiceSaved, saved);
  if (Buffer.byteLength(text) > LIMIT) throw new Error('the choice is too large');
  await replaceFile(realDisk, file, text);
};

const lstatOk = (path: string): Promise<boolean> => lstat(path).then(() => true, () => false);
const accepted = (path: string): Promise<boolean> => realPath(path).then(() => true, () => false);

/** A folder inside a git work tree or another storage folder is refused: what cleans those would take the copies along. */
async function insideRepositoryOrStorage(folder: string): Promise<boolean> {
  for (let dir = folder; ; dir = dirname(dir)) {
    if (basename(dir) === 'Faber-storage' || (await lstatOk(join(dir, '.git')))) return true;
    if (dirname(dir) === dir) return false;
  }
}
/** Agents write in a project's folder: a chosen folder inside one would put every copy within a session's reach. */
export const insideAProject = (folder: string, projects: readonly string[]): boolean => projects.some((project) => pathWithin(folder, project));

export const allowedFolder = (folder: string, data: string, homeFolder: string | undefined, unix: boolean): boolean => {
  if (pathWithin(folder, data) || (homeFolder !== undefined && sameFolder(folder, homeFolder))) return false;
  if (!unix || !folder.startsWith('/')) return true;
  const [first, second, third] = folder.split('/').filter((part) => part !== '').map((part) => part.toLowerCase());
  if (first === undefined) return false;
  // `/run` is the system's own and empties at logout, except the drives mounted under `/run/media`.
  if (first === 'run') return second === 'media' && third !== undefined;
  return !['system', 'library', 'usr', 'bin', 'sbin', 'etc', 'var', 'private', 'opt', 'dev', 'proc', 'sys', 'tmp', 'boot', 'lib', 'lib64'].includes(first);
};

async function writable(folder: string): Promise<boolean> {
  const probe = join(folder, `.faber-${newEpoch().slice(0, 12)}`);
  try {
    await writeFile(probe, '', { flag: 'wx' });
    await rm(probe);
    return true;
  } catch {
    return false;
  }
}

/** The `Faber-storage` folder of a chosen place when it passes every check; `initialize` makes and marks a new one. */
export async function validate(folder: string, data: string, roots: readonly string[], initialize: boolean): Promise<string | undefined> {
  // A link anywhere on the way is refused before anything follows it.
  if (!(await accepted(folder))) return undefined;
  const chosen = await localFolder(folder).catch(() => undefined);
  if (chosen === undefined || (await checkedFolder(chosen)) === null) return undefined;
  const base = await localFolder(data).catch(() => data);
  const homeFolder = home();
  const realHome = homeFolder === undefined ? undefined : await realpath(homeFolder).catch(() => undefined);
  const root = join(chosen, 'Faber-storage');
  const unix = process.platform !== 'win32';
  if ((await insideRepositoryOrStorage(chosen)) || !allowedFolder(folder, data, homeFolder, unix) || !allowedFolder(chosen, base, realHome, unix) || pathWithin(base, root)) return undefined;
  if (!(await accepted(root))) return undefined;
  if (!roots.includes(root)) {
    if (!initialize) return undefined;
    try {
      await mkdir(root);
    } catch {
      return undefined;
    }
    try {
      await writeFile(join(root, '.faber-owner'), data);
    } catch {
      await rmdir(root).catch(() => {});
      return undefined;
    }
  }
  if (!(await ownsExternalRoot(data, root))) return undefined;
  for (const child of ['copies', 'tools']) {
    const path = join(root, child);
    if (!(await accepted(path))) return undefined;
    if ((await stat(path).catch(() => null)) && !(await writable(path))) return undefined;
  }
  for (const child of TOOL_FOLDERS) {
    const path = join(root, 'tools', ...child.split('/'));
    if (!(await accepted(path))) return undefined;
    const found = await stat(path).catch(() => null);
    if (found && !found.isDirectory()) return undefined;
  }
  return (await writable(root)) ? root : undefined;
}

const entries = async (folder: string): Promise<string[]> => {
  if (!(await accepted(folder))) return [];
  const found = await readdir(folder, { withFileTypes: true }).catch(() => []);
  return found.filter((entry) => entry.isFile() && entry.name.endsWith('.json')).map((entry) => join(folder, entry.name));
};
const jsonOf = async (path: string, limit: number): Promise<unknown> => {
  if (!(await accepted(path)) || (await stat(path)).size > limit) return undefined;
  return JSON.parse(await readFile(path, 'utf8')) as unknown;
};

/** When the choice is unreadable, the places of tools installed elsewhere come back from their location records. */
async function toolRoots(data: string): Promise<string[]> {
  const found: string[] = [];
  for (const path of await entries(join(data, 'tools', 'locations'))) {
    const tools = await jsonOf(path, LIMIT).catch(() => undefined);
    if (typeof tools !== 'string') continue;
    const root = dirname(tools);
    if (basename(tools) === 'tools' && externalRootName(root) && !pathWithin(root, data)) found.push(root);
  }
  return found;
}
/** And the places of existing copies, from the paths their conversations saved. */
async function copyRoots(data: string): Promise<string[]> {
  const found: string[] = [];
  for (const path of await entries(join(data, 'conversations'))) {
    const record = (await jsonOf(path, 512 * 1024 * 1024).catch(() => undefined)) as { id?: unknown; copy?: { path?: unknown } | null } | undefined;
    const id = record?.id;
    const copy = record?.copy?.path;
    if (typeof id !== 'string' || typeof copy !== 'string' || basename(path, '.json') !== id || !validId(id)) continue;
    const root = dirname(dirname(copy));
    if (externalRootName(root) && !pathWithin(root, data) && sameFolder(join(root, 'copies', id), copy)) found.push(root);
  }
  return found;
}

const newProfile = async (data: string): Promise<boolean> =>
  readdir(data).then(
    (found) => found.length === 0,
    (e: unknown) => (e as { code?: string }).code === 'ENOENT',
  );
async function lowSpace(data: string): Promise<boolean> {
  for (let dir = resolve(data); ; dir = dirname(dir)) {
    if ((await stat(dir).catch(() => null))?.isDirectory()) return statfs(dir).then((s) => s.bavail * s.bsize < 10_000_000_000, () => false);
    if (dirname(dir) === dir || !dir.includes(sep)) return false;
  }
}

const sortedRoots = (roots: Iterable<string>): string[] => [...new Set(roots)].sort();

export interface Choice {
  status(): StorageChoice;
  /** Where new copies and tools go (null: the data folder), and every place that was ever chosen. */
  configuration(): { fresh: string | null; roots: readonly string[] };
  /** The folder the person picked, as picked; null for none. */
  picked(): string | null;
  /** Throws why the choice cannot be changed, and falls back to the data folder when the file became unreadable. */
  writable(): Promise<void>;
  /** Saves `folder` (null: the data folder). Answers the status, or throws. */
  save(folder: string | null): Promise<StorageChoice>;
}

/** `isolated`: a test or a run with a data folder of its own, which never reads or writes a choice beside it. */
export async function openChoice(data: string, isolated: boolean): Promise<Choice> {
  const file = join(dirname(data), CHOICE_FILE);
  let saved: StorageChoiceSaved = { folder: null, roots: [] };
  let status: StorageChoice = { folder: data, custom: false, locked: isolated, notice: null, ask: false };
  const protectedRoots = new Set<string>();
  const protect = (roots: readonly string[]): void => {
    for (const root of roots) {
      if (protectedRoots.has(root)) continue;
      protectedRoots.add(root);
      protectExternalStorage(root);
    }
  };
  if (!isolated) {
    try {
      const found = await readSaved(file);
      if (found === undefined) {
        if (await newProfile(data)) status.ask = await lowSpace(data);
      } else {
        status.custom = found.folder !== null;
        if (found.folder !== null) {
          const root = await validate(found.folder, data, found.roots, false);
          if (root !== undefined) status.folder = root;
          else status.notice = 'reason.storage.default';
        }
        saved = { folder: found.folder, roots: sortedRoots(found.roots.filter(externalRootName)) };
      }
    } catch {
      status.notice = UNREADABLE;
      saved = { folder: null, roots: sortedRoots([...(await copyRoots(data)), ...(await toolRoots(data))]) };
    }
  }
  protect(saved.roots);

  const changes = keyedMutex();
  const fallBack = (): void => {
    if (status.notice !== UNREADABLE) status = { folder: data, custom: false, locked: false, notice: UNREADABLE, ask: false };
  };
  const writableChoice = async (): Promise<StorageChoiceSaved> => {
    if (isolated) throw new Fail('error.storage.choice');
    let now: StorageChoiceSaved | undefined;
    try {
      now = await readSaved(file);
    } catch {
      fallBack();
      throw new Fail(CHANGE_UNREADABLE);
    }
    if (now) return { folder: now.folder, roots: sortedRoots([...now.roots.filter(externalRootName), ...saved.roots]) };
    if (status.notice === UNREADABLE) throw new Fail(CHANGE_UNREADABLE);
    return { folder: null, roots: [...saved.roots] };
  };

  return {
    status: () => ({ ...status }),
    configuration: () => ({ fresh: status.folder === data ? null : status.folder, roots: saved.roots }),
    picked: () => saved.folder,
    writable: async () => void (await writableChoice()),
    save: (folder) =>
      changes.run('choice', async () => {
        const before = await writableChoice();
        const root = folder === null ? undefined : await validate(folder, data, before.roots, true);
        if (folder !== null && root === undefined) throw new Fail('error.storage.choice');
        const created = root !== undefined && !before.roots.includes(root);
        const next = { folder, roots: sortedRoots(root === undefined ? before.roots : [...before.roots, root]) };
        try {
          await writeSaved(file, next);
        } catch {
          if (created && root !== undefined && (await ownsExternalRoot(data, root))) {
            await rm(join(root, '.faber-owner')).catch(() => {});
            await rmdir(root).catch(() => {});
          }
          throw new Fail('error.store.write');
        }
        saved = next;
        protect(next.roots);
        status = { folder: root ?? data, custom: folder !== null, locked: false, notice: null, ask: false };
        return { ...status };
      }),
  };
}

const opened = new WeakMap<Services, Promise<Choice>>();
/** The one choice of a running engine: `app` shows it, `storage` changes it, `copies` reads it. */
export const choiceOf = (s: Services): Promise<Choice> => {
  let choice = opened.get(s);
  // contract-request: `storageChoice` on `Services`: the host opens it before it writes anything in the data folder.
  const first = (s as Services & { storageChoice?: Choice }).storageChoice;
  if (!choice) opened.set(s, (choice = first ? Promise.resolve(first) : openChoice(s.dataDir, s.test)));
  return choice;
};
