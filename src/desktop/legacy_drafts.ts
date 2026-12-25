// The one-time move of what Faber 2.0 kept only in its window's browser storage: text never sent, its attachments, the open
// place, the layout, the reading comfort. Nothing else holds it, and Electron keeps its storage in another folder under
// another origin, so without this a person would lose the drafts at the update.
//
// 2.0's profile is never opened, only copied: going back to 2.0 finds it as it was. Both sides read and write through a
// page of their own origin that no script of ours runs on, before the real screen exists. A key the new storage already
// holds is never replaced.
import type { BrowserWindow, BrowserWindowConstructorOptions, Session } from 'electron';
import { type Dirent } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, open, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';

/** Where 2.0's shell (Tauri) keeps the window's profile unless another was chosen: named after the bundle. */
export const BUNDLE = 'io.github.startred.faber';
/** Left in the new profile's folder once the move is over. */
export const MARKER = 'moved-from-2';
const READER = 'faber-draft-reader-';
const PREFIX = 'faber.';
const MAX_SNAPSHOT = 1024 * 1024 * 1024;
/** A move that keeps failing is given up after this many starts: the screen must not wait for it for ever. */
const TRIES = 3;
const LIMIT_MS = 30_000;

/** A browser profile and the origin the screen had in it. */
export interface Source { root: string; origin: string }

/** The places an earlier Faber kept its screen's storage, the most recent kind first; the one it used is the first that
 * exists. 2.0 took `webview-tauri2` inside the data folder when it came from the Electron 1.0, and otherwise its own folder.
 * The last one is that Electron 1.0 itself, for someone who never ran 2.0. */
export function sources(dataDir: string, localAppData: string): Source[] {
  const tauri = 'http://tauri.localhost';
  return [
    { root: path.join(dataDir, 'webview-tauri2', 'EBWebView', 'Default'), origin: tauri },
    { root: path.join(localAppData, BUNDLE, 'EBWebView', 'Default'), origin: tauri },
    { root: path.join(dataDir, 'webview'), origin: 'faber://app' },
  ];
}

const missing = (error: unknown): boolean => (error as NodeJS.ErrnoException | null)?.code === 'ENOENT';

export async function findSource(places: readonly Source[]): Promise<Source | null> {
  for (const place of places) {
    try {
      if ((await lstat(path.join(place.root, 'Local Storage', 'leveldb'))).isDirectory()) return place;
    } catch (error) {
      if (!missing(error)) throw error;
    }
  }
  return null;
}

async function copyStore(from: string, to: string, room: { left: number }, depth = 0): Promise<void> {
  if (depth > 8) throw new Error('the old storage is nested too deep');
  let entries: Dirent[];
  try {
    entries = await readdir(from, { withFileTypes: true });
  } catch (error) {
    if (missing(error) && depth === 0) return;
    throw error;
  }
  await mkdir(to, { recursive: true });
  for (const entry of entries) {
    // The lock says a browser has the folder open; the copy gets its own.
    if (entry.name === 'LOCK') continue;
    const [source, target] = [path.join(from, entry.name), path.join(to, entry.name)];
    if (entry.isDirectory()) await copyStore(source, target, room, depth + 1);
    else if (entry.isFile()) {
      room.left -= (await lstat(source)).size;
      if (room.left < 0) throw new Error('the old storage is over the size limit');
      await copyFile(source, target);
    } else throw new Error('the old storage holds a link');
  }
}

/** The folder names of an origin in a browser's IndexedDB: `http://tauri.localhost` is `http_tauri.localhost_0`. */
export function databaseFolders(origin: string): string[] {
  const { protocol, hostname, port } = new URL(origin);
  const name = `${protocol.slice(0, -1)}_${hostname}_${port || '0'}.indexeddb`;
  return [`${name}.leveldb`, `${name}.blob`];
}

/** Copies the two stores the screen used, and only those, into the new folder `to`. The original is only read. */
export async function snapshot(source: Source, to: string, limit = MAX_SNAPSHOT): Promise<void> {
  const room = { left: limit };
  for (const store of [['Local Storage', 'leveldb'], ...databaseFolders(source.origin).map((name) => ['IndexedDB', name])]) {
    let at = source.root;
    // A linked folder on the way would copy something else.
    for (const part of store) {
      at = path.join(at, part);
      const found = await lstat(at).catch((error: unknown) => { if (missing(error)) return null; throw error; });
      if (found && !found.isDirectory()) throw new Error('the old storage holds a link');
      if (!found) break;
    }
    await copyStore(path.join(source.root, ...store), path.join(to, ...store), room);
  }
}

/** Resolves once no browser has the profile of `source` open: what was typed last reaches the disk as it closes. False when it
 * is still open after `withinMs`. The browser holds its `lockfile` for as long as it runs; one left by a power cut is free. */
export async function browserClosed(source: Source, withinMs = 20_000): Promise<boolean> {
  const lock = path.join(path.basename(source.root) === 'Default' ? path.dirname(source.root) : source.root, 'lockfile');
  const until = performance.now() + withinMs;
  for (;;) {
    try {
      await (await open(lock, 'r+')).close();
      return true;
    } catch (error) {
      if (missing(error)) return true;
      if (performance.now() >= until) return false;
    }
    await pause(100);
  }
}

/** Whether a move is due, from the text of the marker: none yet, or fewer than `TRIES` that failed. */
export function due(marker: string | null): boolean {
  if (marker === null) return true;
  const failed = /^failed (\d+)$/.exec(marker.trim());
  return failed !== null && Number(failed[1]) < TRIES;
}

export function failedAgain(marker: string | null): string {
  const before = /^failed (\d+)$/.exec(marker?.trim() ?? '');
  return `failed ${Number(before?.[1] ?? 0) + 1}`;
}

// The two scripts below run in the pages. A picture or file is a Blob, which cannot cross to this process: it goes as text
// under a name no draft uses. The record is walked without knowing its fields, so one a later version added is moved too.
const DATABASE = `(create) => new Promise((resolve, reject) => {
  const opening = indexedDB.open('faber.unsent', 1);
  opening.onupgradeneeded = () => { if (create) opening.result.createObjectStore('attachments'); else opening.transaction.abort(); };
  opening.onerror = () => create ? reject(opening.error) : resolve(null);
  opening.onsuccess = () => resolve(opening.result);
})`;
const LIST = `(async () => {
  const local = Object.keys(localStorage).filter((key) => key.startsWith(${JSON.stringify(PREFIX)})).map((key) => [key, localStorage.getItem(key)]);
  const db = await (${DATABASE})(false);
  if (!db) return { local, keys: [] };
  const keys = await new Promise((resolve, reject) => {
    const request = db.transaction('attachments').objectStore('attachments').getAllKeys();
    request.onsuccess = () => resolve(request.result.filter((key) => typeof key === 'string'));
    request.onerror = () => reject(request.error);
  });
  db.close();
  return { local, keys };
})()`;
const readOne = (key: string): string => `(async (key) => {
  const db = await (${DATABASE})(false);
  const record = await new Promise((resolve, reject) => {
    const request = db.transaction('attachments').objectStore('attachments').get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  db.close();
  const pack = async (value) => {
    if (value instanceof Blob) {
      const text = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',', 2)[1] ?? '');
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(value);
      });
      return { 'faber:blob': text, type: value.type };
    }
    if (Array.isArray(value)) return Promise.all(value.map(pack));
    if (value && typeof value === 'object') {
      return Object.fromEntries(await Promise.all(Object.entries(value).map(async ([name, inner]) => [name, await pack(inner)])));
    }
    return value;
  };
  return JSON.stringify(await pack(record));
})(${JSON.stringify(key)})`;
const writeOne = (key: string, record: string): string => `(async (key, record) => {
  const unpack = (value) => {
    if (Array.isArray(value)) return value.map(unpack);
    if (!value || typeof value !== 'object') return value;
    if (typeof value['faber:blob'] === 'string') {
      return new Blob([Uint8Array.from(atob(value['faber:blob']), (c) => c.charCodeAt(0))], { type: value.type });
    }
    return Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, unpack(inner)]));
  };
  if (localStorage.getItem('faber.unsent-attachments.' + key) !== null) return;
  const db = await (${DATABASE})(true);
  await new Promise((resolve, reject) => {
    const change = db.transaction('attachments', 'readwrite', { durability: 'strict' });
    change.objectStore('attachments').put(unpack(record), key);
    change.oncomplete = () => resolve();
    change.onabort = change.onerror = () => reject(change.error);
  });
  db.close();
})(${JSON.stringify(key)}, JSON.parse(${JSON.stringify(record)}))`;
const writeLocal = (local: [string, string][]): string => `(() => {
  let written = 0;
  for (const [key, value] of ${JSON.stringify(local)}) {
    if (localStorage.getItem(key) === null) { localStorage.setItem(key, value); written += 1; }
  }
  return written;
})()`;

export interface Moved { local: number; attachments: number; failed: number }

/** What the move needs of Electron and of the new screen. */
export interface Move {
  electron: {
    BrowserWindow: new (options: BrowserWindowConstructorOptions) => BrowserWindow;
    session: { fromPath(path: string, options?: { cache: boolean }): Session };
  };
  dataDir: string;
  localAppData: string;
  /** The new screen's profile folder (Electron's `userData`): the marker is left there. */
  profile: string;
  temp: string;
  /** The new screen's session and an empty page of its origin, with no script on it. */
  into: { session: Session; page: string };
  log?: (stage: string, detail: string) => void;
}

async function hidden<T>(move: Move, session: Session, page: string, work: (run: (script: string) => Promise<unknown>) => Promise<T>): Promise<T> {
  const window = new move.electron.BrowserWindow({
    show: false, webPreferences: { session, sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false },
  });
  try {
    await window.loadURL(page);
    return await work((script) => window.webContents.executeJavaScript(script));
  } finally {
    window.destroy();
  }
}

/** Copies an old profile into `folder` and opens an empty page of its origin there, for `work` to read. */
async function reading<T>(move: Move, source: Source, folder: string, work: (read: (script: string) => Promise<unknown>) => Promise<T>): Promise<T> {
  await snapshot(source, folder);
  const old = move.electron.session.fromPath(folder, { cache: false });
  const { protocol } = new URL(source.origin);
  const page = `${source.origin}/moving.html`;
  // Nothing of the old profile can reach the network: the one empty page is answered here, everything else is refused.
  old.webRequest.onBeforeRequest((request, answer) => answer({ cancel: request.url !== page }));
  old.protocol.handle(protocol.slice(0, -1), () => new Response('<!doctype html>', {
    headers: { 'Content-Type': 'text/html', 'Content-Security-Policy': "default-src 'none'" },
  }));
  try {
    return await hidden(move, old, page, work);
  } finally {
    await old.clearStorageData().catch(() => {});
  }
}

const carry = (move: Move, source: Source, folder: string): Promise<Moved> =>
  reading(move, source, folder, (read) => hidden(move, move.into.session, move.into.page, async (write) => {
    const { local, keys } = await read(LIST) as Listed;
    const moved: Moved = { local: 0, attachments: 0, failed: 0 };
    const lost = new Set<string>();
    for (const key of keys) {
      try {
        await write(writeOne(key, await read(readOne(key)) as string));
        moved.attachments += 1;
      } catch {
        moved.failed += 1;
        lost.add(`faber.unsent-attachments.${key}`);
      }
    }
    // The mark that says a draft has attachments goes after them, so a draft never points at files that did not come.
    moved.local = await write(writeLocal(local.filter(([key]) => !lost.has(key)))) as number;
    return moved;
  }));

/** What a page of the old origin answers to `LIST`. */
interface Listed { local: [string, string][]; keys: string[] }
interface Packed { 'faber:blob': string; type: string }
interface OldAttachment { name?: string; mediaType?: string; bytes: Packed }
interface OldRecord { images: OldAttachment[]; files: OldAttachment[]; inlined: unknown }

/** The unsent fields of an old profile, in the shape `ui/unsent.ts` takes; `completed` ones stay out. */
export function draftsOf(local: readonly [string, string][], records: ReadonlyMap<string, unknown>, completed: readonly string[]): unknown {
  const [KEPT, ATTACHED] = ['faber.unsent.', 'faber.unsent-attachments.'];
  const stored = new Map(local);
  const keys = new Set([...stored.keys()].flatMap((key) => [KEPT, ATTACHED].filter((prefix) => key.startsWith(prefix)).map((prefix) => key.slice(prefix.length))));
  const pack = ({ name, mediaType, bytes }: OldAttachment) => ({ name, mediaType, type: bytes.type, bytes: bytes['faber:blob'] });
  let incomplete = false;
  const drafts = [...keys].sort().filter((key) => !completed.includes(key)).flatMap((key) => {
    const marker = stored.get(ATTACHED + key);
    const record = marker === '1' ? (records.get(key) as OldRecord | undefined) : undefined;
    if (marker === '1' && !record) incomplete = true;
    if (marker === 'forget' || (marker === '1' && !record)) return [];
    const attachments = record && { images: record.images.map(pack), files: record.files.map(pack), inlined: record.inlined };
    return [{ key, text: stored.get(KEPT + key) ?? null, attachments }];
  });
  return { drafts, place: stored.get('faber.place') ?? null, incomplete, more: false };
}

/** The unsent fields of the Electron 1.0, for a screen that says it never took all of them (2.0 took them field by field,
 * and one it could not take waits in the old profile). Null when there never was a 1.0. */
export async function draftsFrom1(move: Move, completed: readonly string[]): Promise<unknown> {
  const source = await findSource(sources(move.dataDir, move.localAppData).filter(({ origin }) => origin.startsWith('faber:')));
  if (!source) return null;
  const folder = await mkdtemp(path.join(move.temp, READER));
  try {
    return await reading(move, source, folder, async (read) => {
      const { local, keys } = await read(LIST) as Listed;
      const records = new Map<string, unknown>();
      for (const key of keys) records.set(key, JSON.parse(await read(readOne(key)) as string));
      return draftsOf(local, records, completed);
    });
  } finally {
    await rm(folder, { recursive: true, force: true }).catch(() => {});
  }
}

/** Removes the copies earlier starts left: a browser holds its folder open until the program ends. */
export async function sweep(temp: string): Promise<void> {
  for (const name of await readdir(temp).catch(() => [] as string[])) {
    if (name.startsWith(READER)) await rm(path.join(temp, name), { recursive: true, force: true }).catch(() => {});
  }
}

/** Moves 2.0's screen storage into the new one, once, before the window opens. Never throws and never takes longer than
 * `LIMIT_MS` after `ready`: a move that failed is tried again at the next start, and until then the old profile still has
 * everything. While `ready` says no or the old browser is open nothing is read or marked, and it does not count as a try. */
export async function moveFrom2(move: Move, ready: Promise<boolean> = Promise.resolve(true)): Promise<Moved | 'done' | 'none' | 'failed' | 'later'> {
  const file = path.join(move.profile, MARKER);
  const marker = await readFile(file, 'utf8').catch(() => null);
  // Before the answer: the copy of the start that moved them could not go while that Faber ran.
  await sweep(move.temp);
  if (!due(marker)) return 'done';
  // Whether this start goes on at all: a person sent back to 2.0 writes more drafts there.
  if (!(await ready)) return 'later';
  const mark = (text: string) => mkdir(move.profile, { recursive: true }).then(() => writeFile(file, text)).catch(() => {});
  let folder: string | null = null;
  try {
    const source = await findSource(sources(move.dataDir, move.localAppData));
    if (!source) {
      await mark('none');
      return 'none';
    }
    if (!(await browserClosed(source))) {
      move.log?.('drafts-move-later', 'the older window is still open');
      return 'later';
    }
    folder = await mkdtemp(path.join(move.temp, READER));
    const late = new AbortController();
    const moved = await Promise.race([
      carry(move, source, folder).finally(() => late.abort()),
      pause(LIMIT_MS, undefined, { signal: late.signal }).then(() => { throw new Error('the move took too long'); }),
    ]);
    move.into.session.flushStorageData();
    await mark(moved.failed ? failedAgain(marker) : 'done');
    move.log?.('drafts-moved', `${moved.local} fields, ${moved.attachments} attachments, ${moved.failed} failed`);
    return moved;
  } catch (error) {
    await mark(failedAgain(marker));
    move.log?.('drafts-move-failed', error instanceof Error ? error.message : 'unknown');
    return 'failed';
  } finally {
    if (folder) await rm(folder, { recursive: true, force: true }).catch(() => {});
  }
}
