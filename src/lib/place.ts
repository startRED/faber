// Where Faber lives. By default its data is in `%APPDATA%\Faber`; a person who chose another disk has one small file beside that
// place, `Faber-place.json`, that says where it is. The window, the engine and the command line all ask here. The file also
// carries a move from the request to its last step, so a power cut at any moment leaves one place that counts.
import { existsSync, readFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, parse, relative, sep } from 'node:path';
import { realDisk, replaceFile } from './files.ts';

export const PLACE_FILE = 'Faber-place.json';
export const PROGRAM_LIST = 'resources/installed-files.txt';
const LIMIT = 1024 * 1024;

/** An old place that waits to be deleted: every path in it was Faber's own. */
export interface OldPlace {
  /** The folder the person knows it by. */
  folder: string;
  paths: string[];
  /** The program's folder, of which only the installed files go. */
  program?: string;
  /** The data folder as its disk knows it: another disk may get the letter, with a folder of the same name. */
  id?: string;
  bytes: number;
}
export type Stopped = 'space' | 'interrupted' | 'cancelled' | 'taken' | 'busy' | 'failed';
export interface Outcome {
  at: number;
  /** Why nothing moved; absent when everything did. */
  stopped?: Stopped;
  /** The file or the system's words, for a move that stopped. */
  detail?: string;
}
export interface Asked { data: string; program?: string }
export interface PlaceFile {
  version: 1;
  data: string;
  /** The installed program, once Faber moved it. */
  program?: string;
  /** The installer chose this place and nothing was written there yet. */
  fresh?: true;
  /** A move that waits for the next start; `begun` once it wrote something at the new place: its data folder as the disk knows it. */
  move?: Asked & { begun?: true | string };
  /** The place changed and these steps are not over: each old folder and what stands for it now. */
  finish?: { maps: [from: string, to: string][]; rewrite?: true; tries?: number };
  old?: OldPlace[];
  last?: Outcome;
}
export type Found = { at: 'default' } | { at: 'saved'; file: PlaceFile } | { at: 'broken' };

type Env = Readonly<Record<string, string | undefined>>;
/** Windows' two folders for applications. `FABER_PLACE_DIR` stands in for both, for a proof on a PC with a real Faber. */
export const roamingFolder = (env: Env, given?: string): string | undefined =>
  env.FABER_PLACE_DIR ? join(env.FABER_PLACE_DIR, 'Roaming') : (given ?? (env.APPDATA || undefined));
/** The file that says where Faber is; undefined where Faber does not move. */
export const placeFile = (env: Env): string | undefined => {
  const config = process.platform === 'win32' ? roamingFolder(env) : undefined;
  return config && join(config, PLACE_FILE);
};
export const localFolderOf = (env: Env): string =>
  env.FABER_PLACE_DIR ? join(env.FABER_PLACE_DIR, 'Local') : env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local');

const isPath = (value: unknown): value is string => typeof value === 'string' && isAbsolute(value);
const isOld = (value: unknown): boolean => {
  const old = value as Partial<OldPlace> | null;
  return !!old && isPath(old.folder) && Array.isArray(old.paths) && old.paths.every(isPath) && (old.program === undefined || isPath(old.program)) && (old.id === undefined || typeof old.id === 'string') && typeof old.bytes === 'number';
};
function checked(value: unknown): PlaceFile | undefined {
  const file = value as Partial<PlaceFile> | null;
  if (!file || file.version !== 1 || !isPath(file.data) || (file.program !== undefined && !isPath(file.program))) return undefined;
  if (file.move && (!isPath(file.move.data) || (file.move.program !== undefined && !isPath(file.move.program)))) return undefined;
  if (file.finish && !(Array.isArray(file.finish.maps) && file.finish.maps.every((map) => Array.isArray(map) && map.length === 2 && map.every(isPath)))) return undefined;
  if (file.old && !(Array.isArray(file.old) && file.old.every(isOld))) return undefined;
  return file as PlaceFile;
}

/** What the file beside the default place says. One that cannot be read is never taken for none: Faber would open empty. */
export function readPlace(config: string): Found {
  let text: string;
  try {
    text = readFileSync(join(config, PLACE_FILE), 'utf8');
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? { at: 'default' } : { at: 'broken' };
  }
  try {
    const file = text.length > LIMIT ? undefined : checked(JSON.parse(text.replace(/^\uFEFF/, '')));
    return file ? { at: 'saved', file } : { at: 'broken' };
  } catch {
    return { at: 'broken' };
  }
}
export const defaultData = (config: string): string => join(config, 'Faber');
/** The saved file, or what stands for it while Faber never moved. Throws when it cannot be read. */
export function placeNow(config: string): PlaceFile {
  const found = readPlace(config);
  if (found.at === 'broken') throw new Error(`${PLACE_FILE} cannot be read`);
  return found.at === 'saved' ? found.file : { version: 1, data: defaultData(config) };
}
/** Saves it whole or not at all. At the default place with nothing left to remember there is no file: that a move went well is nothing to tell. */
export async function savePlace(config: string, file: PlaceFile): Promise<void> {
  const path = join(config, PLACE_FILE);
  const { data, program: _program, version: _version, ...rest } = file;
  if (rest.last && !rest.last.stopped) delete rest.last;
  const plain = samePlace(data, defaultData(config)) && !Object.values(rest).some((value) => value !== undefined && !(Array.isArray(value) && value.length === 0));
  if (plain) return rm(path, { force: true });
  await replaceFile(realDisk, path, JSON.stringify(file));
}
/** Once a place told by the installer holds data, a start without it is a disk that is away, no first start. */
export async function settled(config: string): Promise<void> {
  const found = readPlace(config);
  if (found.at !== 'saved' || !found.file.fresh || !holdsData(found.file.data)) return;
  const { fresh: _fresh, ...rest } = found.file;
  await savePlace(config, rest);
}
/** The data folder of a Faber with no folder of its own given. */
export function placedData(config: string): string {
  if (process.platform !== 'win32') return defaultData(config);
  const found = readPlace(config);
  return found.at === 'saved' ? found.file.data : defaultData(config);
}

const folded = (path: string): string => (process.platform === 'win32' ? path.toLowerCase() : path);
export const samePlace = (a: string, b: string): boolean => relative(folded(a), folded(b)) === '';
/** Whether `path` is `folder` or lies in it, by name. */
export const inPlace = (path: string, folder: string): boolean => {
  const way = relative(folded(folder), folded(path));
  return way === '' || (way !== '..' && !way.startsWith(`..${sep}`) && !isAbsolute(way));
};

/** The bundle's folder in `%LOCALAPPDATA%`, where the window's profile is by default. */
const BUNDLE = 'io.github.startred.faber';
export interface Layout {
  data: string;
  /** The private work of the chats, beside the data (src/host/world.ts). */
  chat: string;
  /** The window's profile. */
  window: string;
  /** The compiled scripts, made again at any time. */
  compiled: string;
  /** Downloads of updates; undefined: the system's temporary folder. */
  updates: string | undefined;
  /** What the person sees as "the place": the folder that holds all of it, or the data folder at the default place. */
  folder: string;
}
export function layoutOf(data: string, config: string, local: string): Layout {
  const chat = join(dirname(data), `${basename(data)}-chat-work`);
  if (samePlace(data, defaultData(config))) return { data, chat, window: join(local, BUNDLE, 'window'), compiled: join(local, BUNDLE, 'compiled'), updates: undefined, folder: data };
  const home = dirname(data);
  return { data, chat, window: join(home, 'window'), compiled: join(home, 'compiled'), updates: join(home, 'updates'), folder: home };
}
/** The place in the folder a person chose. */
export const placeIn = (home: string): { data: string; program: string } => ({ data: join(home, 'data'), program: join(home, 'app') });

/** Whether what is in `data` is on another disk than the person's own folders: one that may be away. */
export const apart = (data: string, config: string): boolean => folded(parse(data).root) !== folded(parse(config).root);
/** The same for the data of this Faber, once the person chose its place. */
export function movedApart(data: string, env: Env = process.env): boolean {
  const config = roamingFolder(env);
  if (process.platform !== 'win32' || !config) return false;
  const found = readPlace(config);
  return found.at === 'saved' && samePlace(found.file.data, data) && apart(data, config);
}
/** Whether a Faber wrote its data here. */
export const holdsData = (data: string): boolean => ['chat-workspace.json', 'conversations', 'settings.json'].some((name) => existsSync(join(data, name)));

/** What a start does before the app opens; null for the ordinary start. */
export type Mode = { do: 'lost'; file: PlaceFile | null } | { do: 'move'; file: PlaceFile } | { do: 'finish'; file: PlaceFile } | { do: 'other'; program: string };
export function modeOf(found: Found, exe: string): Mode | null {
  if (found.at === 'default') return null;
  if (found.at === 'broken') return { do: 'lost', file: null };
  const { file } = found;
  if (file.fresh ? !existsSync(parse(file.data).root) : !holdsData(file.data)) return { do: 'lost', file };
  if (file.move) return { do: 'move', file };
  if (file.finish) return { do: 'finish', file };
  // A shortcut of somebody's own still opens the program that was left behind.
  const next = file.program && join(file.program, 'faber.exe');
  if (next && file.old?.some(({ program }) => program !== undefined && samePlace(program, dirname(exe))) && existsSync(next)) return { do: 'other', program: next };
  return null;
}
