// The test edition: this Faber packed under a name of its own (`node scripts/dev-edition.mjs package`), to be tried beside the
// installed one. What makes it one is the `edition` field of its package.json, which no variable and no switch can take away.
// It has a data folder of its own and never opens, or comes near, the installed Faber's.
import { closeSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { readPlace } from './lib/place.ts';

export interface Edition {
  /** The name of its window, folder and shortcuts. */
  readonly name: string;
  /** Windows groups its windows and notices by this, as its installer's shortcuts say it. */
  readonly id: string;
}

/** The edition packed at `root`, or null for the real Faber and for a run from the repository. */
export function editionAt(root: string): Edition | null {
  const { edition } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { edition?: Edition };
  if (edition === undefined) return null;
  // Half a name would share a folder with somebody: it is no edition and no Faber either.
  if (!/^[A-Za-z][A-Za-z0-9]{0,40}$/.test(edition.name) || /^faber$/i.test(edition.name) || !edition.id) throw new Error('This package has no name of its own');
  return edition;
}

type Env = Readonly<Record<string, string | undefined>>;

/** The folders on other drives where the installed Faber was told to keep work copies and tools (host/storage_choice.ts). A list
 * nobody can read names none: 2.0 itself then goes back to its data folder. */
function storageOf(roaming: string): string[] {
  try {
    const { folder, roots } = JSON.parse(readFileSync(path.join(roaming, 'Faber-storage.json'), 'utf8')) as { folder?: unknown; roots?: unknown };
    return [folder, ...(Array.isArray(roots) ? (roots as unknown[]) : [])].filter((place) => typeof place === 'string' && path.isAbsolute(place)) as string[];
  } catch {
    return [];
  }
}

/** Where the person moved the installed Faber to, with its window's profile and its program, and the old places it still knows. */
function placeOf(roaming: string): string[] {
  const found = readPlace(roaming);
  if (found.at !== 'saved') return [];
  const { data, program, move, old } = found.file;
  return [data, move?.data].filter((folder) => folder !== undefined).flatMap((folder) => [folder, path.join(path.dirname(folder), `${path.basename(folder)}-chat-work`)])
    .concat(path.basename(data) === 'data' ? [path.dirname(data)] : [], program ?? [], old?.flatMap(({ paths }) => paths) ?? []);
}

/** Everything of the installed Faber: its data, the chats' files beside it, its storage on other drives and its window's
 * profile. `config` is what Windows itself calls the folder of the applications' data; a variable may say another, and then
 * both count. */
export function installedPlaces(env: Env, config?: string): string[] {
  const roaming = new Set([config, env.APPDATA, path.join(homedir(), 'AppData', 'Roaming')].filter((folder) => folder !== undefined && folder !== ''));
  const local = new Set([env.LOCALAPPDATA, path.join(homedir(), 'AppData', 'Local')].filter((folder) => folder !== undefined && folder !== ''));
  return [
    ...[...roaming].flatMap((folder) => [path.join(folder as string, 'Faber'), path.join(folder as string, 'Faber-chat-work'), ...storageOf(folder as string), ...placeOf(folder as string)]),
    ...[...local].map((folder) => path.join(folder as string, 'io.github.startred.faber')),
  ];
}

/** `folder` with every link and short name on its way followed, as far as it is there. A drive that is away has none. */
function real(folder: string): string {
  for (let at = path.resolve(folder), rest = ''; ; rest = path.join(path.basename(at), rest), at = path.dirname(at)) {
    try {
      return path.join(realpathSync.native(at), rest);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      if (path.dirname(at) === at) return path.join(at, rest);
    }
  }
}
const inside = (folder: string, outer: string): boolean => {
  const way = path.relative(outer, folder);
  return way === '' || (way !== '..' && !way.startsWith(`..${path.sep}`) && !path.isAbsolute(way));
};
/** Which folder it is, whatever it is called; undefined while it is not there. */
const identity = (folder: string): string | undefined => {
  const found = statSync(folder, { bigint: true, throwIfNoEntry: false });
  return found && `${found.dev}:${found.ino}`;
};
/** Whether `folder` is `outer` or lies in it under another name: a substituted drive, a share of this computer. */
function insideByIdentity(folder: string, outer: string): boolean {
  const wanted = identity(outer);
  if (wanted === undefined) return false;
  for (let at = folder; ; at = path.dirname(at)) {
    if (identity(at) === wanted) return true;
    if (path.dirname(at) === at) return false;
  }
}
/** Whether two folders are one, or one holds the other. What cannot be looked at counts as one: the answer is a refusal. */
export function touches(one: string, other: string): boolean {
  try {
    const [a, b] = [real(one), real(other)];
    return inside(a, b) || inside(b, a) || insideByIdentity(a, b) || insideByIdentity(b, a);
  } catch {
    return true;
  }
}

/** The start would open the installed Faber's data. */
export class InstalledData extends Error {
  readonly folder: string;
  constructor(folder: string) {
    super(`the test edition never opens ${folder}`);
    this.folder = folder;
  }
}

/** The start would use a folder that is not the edition's: it has files and no mark, or a name that programs read as another. */
export class NotItsFolder extends Error {
  readonly folder: string;
  constructor(folder: string) {
    super(`the test edition uses only an empty folder or its own, not ${folder}`);
    this.folder = folder;
  }
}

/** In a data folder the edition made. Without it nothing in the folder is the edition's to change or remove. */
export const MARK = 'test-edition.json';
interface Mark {
  readonly edition: string;
  /** The real path of the folder it was made for: copied to any other, or reached by a link, it says nothing. */
  readonly folder: string;
  /** The first question was answered: with a copy of the conversations, or without one. */
  readonly started?: { readonly brought: boolean; readonly at: string };
}
/** The mark in `data`; undefined when there is none, or one nobody can read. */
export function markOf(data: string): Mark | undefined {
  const file = path.join(data, MARK);
  try {
    if (!lstatSync(file).isFile()) return undefined;
    const mark = JSON.parse(readFileSync(file, 'utf8')) as Partial<Mark> | null;
    return typeof mark?.edition === 'string' ? (mark as Mark) : undefined;
  } catch {
    return undefined;
  }
}
export function isOwn(edition: Edition, data: string): boolean {
  const mark = markOf(data);
  if (mark?.edition !== edition.name || typeof mark.folder !== 'string') return false;
  try {
    return path.relative(mark.folder, realpathSync.native(data)) === '';
  } catch {
    return false;
  }
}
/** Whether nothing is there. The mark itself, cut in the middle, is nothing yet: it is written before anything else. */
function empty(folder: string): boolean {
  try {
    return readdirSync(folder, { withFileTypes: true }).every((entry) => entry.isFile() && (entry.name === MARK || entry.name === `${MARK}.new`));
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT';
  }
}
/** Makes an empty or missing `data` the edition's, before anything else is written there. Any other folder is refused as it is. */
export function claim(edition: Edition, data: string): void {
  if (isOwn(edition, data)) return;
  if (!empty(data) || !empty(`${data}-chat-work`)) throw new NotItsFolder(data);
  mkdirSync(data, { recursive: true });
  write(data, { edition: edition.name });
}
/** Writes down that the first question was answered. */
export function begin(edition: Edition, data: string, brought: boolean): void {
  if (!isOwn(edition, data)) throw new NotItsFolder(data);
  write(data, { edition: edition.name, started: { brought, at: new Date().toISOString() } });
}
/** On the disk before it takes the old one's place: a power cut leaves one that is whole. */
function write(data: string, mark: Omit<Mark, 'folder'>): void {
  const file = path.join(data, MARK);
  rmSync(`${file}.new`, { force: true });
  const open = openSync(`${file}.new`, 'wx');
  try {
    writeFileSync(open, JSON.stringify({ ...mark, folder: realpathSync.native(data) }));
    fsyncSync(open);
  } finally {
    closeSync(open);
  }
  renameSync(`${file}.new`, file);
}

/** Everything the edition keeps, in one folder of its own: its uninstaller takes away this one and nothing else. */
export const homeOf = (edition: Edition, config: string): string => path.join(config, edition.name);

/**
 * The edition's data folder: the one built in. `FABER_DATA_DIR` counts for nothing here, since a 2.0 may hear it too; only a test
 * names another, as `told`. Throws `InstalledData` when
 * it, or a folder in it that is a link, is or touches anything of the installed Faber, and `NotItsFolder` for one with files
 * the edition did not make. This only looks: nothing is made or written before `claim`.
 */
export function dataOf(edition: Edition, env: Env, config: string, told?: string): string {
  const data = told ?? path.join(homeOf(edition, config), 'data');
  if (!path.isAbsolute(data)) throw new InstalledData(data);
  // Windows' own programs drop a dot or a space at the end of a name, so git and the browser would work in another folder.
  if (data.split(/[\\/]/).some((part) => /[. ]$/.test(part) && part !== '.' && part !== '..')) throw new NotItsFolder(data);
  const closed = installedPlaces(env, config);
  const refuse = (folder: string): void => {
    if (closed.some((place) => touches(folder, place))) throw new InstalledData(folder);
  };
  refuse(data);
  for (const folder of [data, path.dirname(data)]) {
    for (const entry of links(folder)) refuse(path.join(folder, entry));
  }
  if (!isOwn(edition, data) && (!empty(data) || !empty(`${data}-chat-work`))) throw new NotItsFolder(data);
  return data;
}
/** The edition's command line speaks to the edition alone: `--data` may only name its own folder. */
export function onlyOwn(data: string, args: readonly string[]): void {
  for (const told of namedData(args)) if (path.relative(data, path.resolve(told)) !== '') throw new NotItsFolder(told);
}
/** The folders a command line names with `--data`, in either way of writing it. */
export const namedData = (args: readonly string[]): string[] =>
  args.flatMap((arg, i) => (arg === '--data' ? [args[i + 1] ?? ''] : arg.startsWith('--data=') ? [arg.slice('--data='.length)] : [])).filter((folder) => folder !== '');
function links(folder: string): string[] {
  try {
    return readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isSymbolicLink()).map((entry) => entry.name);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}
