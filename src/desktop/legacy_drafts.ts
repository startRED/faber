// The move of what Faber 2.0 kept only in its window's browser storage: text never sent, its attachments, the open place, the
// layout, the reading comfort. Nothing else holds it, and Electron keeps its storage in another folder under another origin, so
// without this a person would lose the drafts at the update. It runs again whenever that storage changed: a person who went
// back to 2.0 and typed there finds those drafts here too.
//
// 2.0's profile is never opened, only copied: going back to 2.0 finds it as it was. Both sides read and write through a
// page of their own origin that no script of ours runs on, before the real screen exists. What 2.0 did not change since the
// last move stays there, or a draft already sent here would come back; words typed here are never dropped (`meet`).
import type { BrowserWindow, BrowserWindowConstructorOptions, Session } from 'electron';
import { createHash } from 'node:crypto';
import { type Dirent } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, open, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { removeFolder } from '../store/removal.ts';

/** Where 2.0's shell (Tauri) keeps the window's profile unless another was chosen: named after the bundle. */
export const BUNDLE = 'io.github.startred.faber';
/** Left in the new profile's folder by a move: `Seen`. */
export const MARKER = 'moved-from-2';
const READER = 'faber-draft-reader-';
/** The whole name `mkdtemp` gives one: the temporary folder is everybody's. */
const OURS = /^faber-draft-reader-[A-Za-z0-9]{6}$/;
/** Put in it first and removed last: the name alone does not say whose it is, and a browser fills `profile` beside it. */
const SIGNED = 'faber-made-this';
const profileOf = (folder: string): string => path.join(folder, 'profile');
const readerIn = async (temp: string): Promise<string> => {
  const folder = await mkdtemp(path.join(temp, READER));
  await writeFile(path.join(folder, SIGNED), '');
  await mkdir(profileOf(folder));
  return folder;
};
/** What a browser still holds stays with the mark, for a later start. */
const dropReader = (folder: string): Promise<void> =>
  removeFolder(profileOf(folder), 0).then(() => removeFolder(folder, 0)).catch(() => {});
/** Longer than any move takes: a younger one may be read right now by another Faber, with other data. */
const ABANDONED_MS = 2 * 60_000;
const PREFIX = 'faber.';
/** The fields of `ui/unsent.ts`: the text, the mark of its attachments, and how far 2.0's own import of a 1.0 draft came. */
const [KEPT, ATTACHED, IMPORTED] = ['faber.unsent.', 'faber.unsent-attachments.', 'faber.legacy-drafts-imported.'];
const interrupted = (stored: ReadonlyMap<string, string>, key: string) =>
  stored.get(IMPORTED + key) === 'pending' || stored.get('faber.tauri-drafts-imported.' + key) === 'pending';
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

/** The two stores the screen used, by their folders inside the profile. */
const storesOf = (source: Source): string[][] => [['Local Storage', 'leveldb'], ...databaseFolders(source.origin).map((name) => ['IndexedDB', name])];

/** What tells one state of the old storage from another: every file of it by name, size and time. A browser that has it open
 * writes there at once, so this changes whenever 2.0 ran. */
async function stateOf(source: Source): Promise<string> {
  const seen = createHash('sha256').update(source.root);
  for (const store of storesOf(source)) {
    const folder = path.join(source.root, ...store);
    const names = await readdir(folder, { recursive: true }).catch((error: unknown) => { if (missing(error)) return []; throw error; });
    for (const name of names.sort()) {
      const file = await lstat(path.join(folder, name)).catch((error: unknown) => { if (missing(error)) return null; throw error; });
      if (file?.isFile() && path.basename(name) !== 'LOCK') seen.update(`\n${store.at(-1)}/${name} ${file.size} ${file.mtimeMs}`);
    }
  }
  return seen.digest('hex');
}

/** Copies the two stores the screen used, and only those, into the new folder `to`. The original is only read. */
export async function snapshot(source: Source, to: string, limit = MAX_SNAPSHOT): Promise<void> {
  const room = { left: limit };
  for (const store of storesOf(source)) {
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

/** What the last move left behind: the state of the old storage it saw (null: there was none), what each draft there was, and
 * how many times in a row that state could not be moved. */
export interface Seen { storage: string | null; drafts: Record<string, string>; failed: number }

export function seenOf(marker: string | null): Seen | null {
  try {
    const { storage, drafts, failed } = JSON.parse(marker ?? '') as Partial<Seen>;
    return (storage === null || typeof storage === 'string') && drafts && typeof failed === 'number' ? { storage, drafts, failed } : null;
  } catch {
    return null;
  }
}

/** Whether a move is due: the first one, a storage that changed since, or one that failed fewer than `TRIES` times. */
export const due = (seen: Seen | null, storage: string | null): boolean =>
  !seen || seen.storage !== storage || (seen.failed > 0 && seen.failed < TRIES);

/** One field's unsent text and its attachments, packed as text. */
export interface Draft { text: string | null; files: string | null }
export const digestOf = ({ text, files }: Draft): string => createHash('sha256').update(JSON.stringify([text, files])).digest('hex');

/** What becomes of a field both may hold, or null to leave ours alone. `last` is the older one's draft at the last move: with
 * it unchanged there, whatever happened here since (sent, deleted, rewritten) stands. With both changed neither text is lost, and
 * our attachments stay. When the last move could only bring the words, just the files are new. */
export function meet(theirs: Draft, ours: Draft, last?: string): Draft | null {
  const empty = ({ text, files }: Draft) => text === null && files === null;
  if (empty(theirs) || digestOf(theirs) === last) return null;
  if (digestOf(ours) === last) return theirs;
  if (digestOf({ text: theirs.text, files: null }) === last) return ours.files === null ? { text: ours.text, files: theirs.files } : null;
  if (empty(ours)) return theirs;
  const [here, there] = [ours.text ?? '', theirs.text ?? ''];
  const text = here.startsWith(there) ? ours.text : there.startsWith(here) ? theirs.text : `${here}\n\n${there}`;
  const met = { text, files: ours.files ?? theirs.files };
  return digestOf(met) === digestOf(ours) ? null : met;
}

// The scripts below run in the pages. A picture or file is a Blob, which cannot cross to this process: it goes as text
// under a name no draft uses. The record is walked without knowing its fields, so one a later version added is moved too.
const DATABASE = `(create) => new Promise((resolve, reject) => {
  const opening = indexedDB.open('faber.unsent', 1);
  opening.onupgradeneeded = () => { if (create) opening.result.createObjectStore('attachments'); else opening.transaction.abort(); };
  opening.onerror = () => create ? reject(opening.error) : resolve(null);
  opening.onsuccess = () => resolve(opening.result);
})`;
const LIST = `(() => {
  const local = Object.keys(localStorage).filter((key) => key.startsWith(${JSON.stringify(PREFIX)})).map((key) => [key, localStorage.getItem(key)]);
  return { local };
})()`;
const readOne = (key: string, remaining?: number): string => `(async (key, remaining) => {
  const db = await (${DATABASE})(false);
  if (!db) return undefined;
  const record = await new Promise((resolve, reject) => {
    const request = db.transaction('attachments').objectStore('attachments').get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).finally(() => db.close());
  let size = 0;
  if (remaining !== undefined) {
    size = 4 * JSON.stringify(record.inlined).length;
    for (const item of [...record.images, ...record.files]) {
      if (!(item.bytes instanceof Blob)) throw new Error('Missing attachment bytes');
      size += item.bytes.size + 4 * ((item.name?.length ?? 0) + item.bytes.type.length);
    }
    if (size > remaining) return { size };
  }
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
  if (remaining !== undefined) return { size, record: await pack(record) };
  return JSON.stringify(await pack(record));
})(${JSON.stringify(key)}, ${remaining})`;
const writeFiles = (key: string, files: string | null): string => `(async (key, record) => {
  const unpack = (value) => {
    if (Array.isArray(value)) return value.map(unpack);
    if (!value || typeof value !== 'object') return value;
    if (typeof value['faber:blob'] === 'string') {
      return new Blob([Uint8Array.from(atob(value['faber:blob']), (c) => c.charCodeAt(0))], { type: value.type });
    }
    return Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, unpack(inner)]));
  };
  const db = await (${DATABASE})(true);
  await new Promise((resolve, reject) => {
    const change = db.transaction('attachments', 'readwrite', { durability: 'strict' });
    const store = change.objectStore('attachments');
    if (record === null) store.delete(key); else store.put(unpack(record), key);
    change.oncomplete = () => resolve();
    change.onabort = change.onerror = () => reject(change.error);
  });
  db.close();
})(${JSON.stringify(key)}, JSON.parse(${JSON.stringify(files ?? 'null')}))`;
const writeDraft = (key: string, { text, files }: Draft): string => `((key, text, attached) => {
  const mark = ${JSON.stringify(ATTACHED)} + key;
  if (text === null) localStorage.removeItem(${JSON.stringify(KEPT)} + key); else localStorage.setItem(${JSON.stringify(KEPT)} + key, text);
  if (attached) localStorage.setItem(mark, '1'); else localStorage.removeItem(mark);
  if (localStorage.getItem(${JSON.stringify(IMPORTED)} + key) === 'pending') localStorage.setItem(${JSON.stringify(IMPORTED)} + key, '1');
})(${JSON.stringify(key)}, ${JSON.stringify(text)}, ${files !== null})`;
const writeLocal = (local: [string, string][]): string => `(() => {
  let written = 0;
  for (const [key, value] of ${JSON.stringify(local)}) {
    if (localStorage.getItem(key) === null) { localStorage.setItem(key, value); written += 1; }
  }
  return written;
})()`;

export interface Moved { local: number; attachments: number; failed: number }
type Run = (script: string) => Promise<unknown>;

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

async function hidden<T>(move: Move, session: Session, page: string, over: AbortSignal, work: (run: Run) => Promise<T>): Promise<T> {
  over.throwIfAborted();
  const window = new move.electron.BrowserWindow({
    show: false, webPreferences: { session, sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false },
  });
  const destroy = () => window.destroy();
  over.addEventListener('abort', destroy, { once: true });
  try {
    await window.loadURL(page);
    return await work((script) => {
      over.throwIfAborted();
      return window.webContents.executeJavaScript(script);
    });
  } finally {
    over.removeEventListener('abort', destroy);
    if (!over.aborted) destroy();
  }
}

/** Copies an old profile into `folder` and opens an empty page of its origin there, for `work` to read. */
async function reading<T>(move: Move, source: Source, folder: string, limit: number, work: (read: Run, over: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const over = controller.signal;
  const late = Promise.withResolvers<never>();
  const timer = setTimeout(() => {
    // Destroy both pages before releasing the composer, even if executeJavaScript never answers.
    controller.abort();
    late.reject(new Error('legacy draft reader timed out'));
  }, limit);
  try {
    return await Promise.race([readCopy(), late.promise]);
  } finally {
    clearTimeout(timer);
  }

  async function readCopy(): Promise<T> {
    await snapshot(source, folder);
    over.throwIfAborted();
    const old = move.electron.session.fromPath(folder, { cache: false });
    const { protocol } = new URL(source.origin);
    const page = `${source.origin}/moving.html`;
    // Nothing of the old profile can reach the network: the one empty page is answered here, everything else is refused.
    old.webRequest.onBeforeRequest((request, answer) => answer({ cancel: request.url !== page }));
    old.protocol.handle(protocol.slice(0, -1), () => new Response('<!doctype html>', {
      headers: { 'Content-Type': 'text/html', 'Content-Security-Policy': "default-src 'none'" },
    }));
    try {
      return await hidden(move, old, page, over, (read) => work(read, over));
    } finally {
      await old.clearStorageData().catch(() => {});
    }
  }
}

/** The keys of the fields a storage holds something unsent in. */
const fieldsOf = (local: Iterable<string>): string[] =>
  [...new Set([...local].flatMap((key) => [KEPT, ATTACHED].filter((prefix) => key.startsWith(prefix)).map((prefix) => key.slice(prefix.length))))].sort();

async function draftIn(run: Run, stored: ReadonlyMap<string, string>, key: string): Promise<Draft> {
  // Half of a 1.0 draft that 2.0 was still taking over, which it hides too.
  if (interrupted(stored, key) || stored.get(ATTACHED + key) === 'forget') return { text: null, files: null };
  const attached = stored.get(ATTACHED + key) === '1';
  const files = attached ? await run(readOne(key)) : null;
  if (attached && (typeof files !== 'string' || files === 'null')) throw new Error('A saved attachment record is missing');
  return { text: stored.get(KEPT + key) ?? null, files: typeof files === 'string' ? files : null };
}

/** Moves what is due; `drafts` holds what the last move saw of each field, and then what this one saw. Nothing is written once
 * it is `over`: the person may be typing in the same fields by then. */
const carry = (move: Move, source: Source, folder: string, drafts: Record<string, string>): Promise<Moved> =>
  reading(move, source, folder, LIMIT_MS, (read, over) => hidden(move, move.into.session, move.into.page, over, async (write) => {
    const [theirs, ours] = [new Map((await read(LIST) as Listed).local), new Map((await write(LIST) as Listed).local)];
    const moved: Moved = { local: 0, attachments: 0, failed: 0 };
    const bring = async (key: string, draft: Draft, last?: string) => {
      const met = meet(draft, await draftIn(write, ours, key), last);
      if (!met) return;
      // A timeout between writes must never leave a marker pointing at a deleted record.
      const removing = met.files === null && ours.get(ATTACHED + key) === '1';
      if (removing) await write(writeDraft(key, met));
      await write(writeFiles(key, met.files));
      if (!removing) await write(writeDraft(key, met));
      if (met.text !== null) moved.local += 1;
      if (met.files !== null) moved.attachments += 1;
    };
    for (const key of fieldsOf(theirs.keys())) {
      over.throwIfAborted();
      if (ours.get(ATTACHED + key) === 'forget') continue;
      try {
        const draft = await draftIn(read, theirs, key);
        if (draft.text === null && draft.files === null) continue;
        await bring(key, draft, drafts[key]);
        drafts[key] = digestOf(draft);
      } catch {
        over.throwIfAborted();
        // Its words at least, and only once. The next start tries the files again.
        moved.failed += 1;
        if (ours.get(ATTACHED + key) === '1') continue;
        const words = { text: theirs.get(KEPT + key) ?? null, files: null };
        await bring(key, words, drafts[key]).then(() => { drafts[key] = digestOf(words); }, () => {});
      }
    }
    over.throwIfAborted();
    const others = [...theirs].filter(([key]) => !key.startsWith(KEPT) && !key.startsWith(ATTACHED));
    moved.local += await write(writeLocal(others)) as number;
    return moved;
  }));

/** What a page of the old origin answers to `LIST`. */
interface Listed { local: [string, string][] }
interface Packed { 'faber:blob': string; type: string }
interface OldAttachment { name?: string; mediaType?: string; bytes: Packed }
interface OldRecord { images: OldAttachment[]; files: OldAttachment[]; inlined: unknown }

/** The unsent fields of an old profile, in the shape `ui/unsent.ts` takes; `completed` ones stay out. */
export async function draftsOf(local: readonly [string, string][], read: Run, completed: readonly string[]) {
  const stored = new Map(local);
  const done = new Set(completed);
  const pack = ({ name, mediaType, bytes }: OldAttachment) => ({ name, mediaType, type: bytes.type, bytes: bytes['faber:blob'] });
  const drafts = [];
  const limit = 24 * 1024 * 1024;
  let remaining = limit;
  let incomplete = false;
  let more = false;
  for (const key of fieldsOf(stored.keys())) {
    if (done.has(key)) continue;
    if (drafts.length >= 256) { more = true; break; }
    if (interrupted(stored, key)) { incomplete = true; continue; }
    const marker = stored.get(ATTACHED + key);
    if (marker === 'forget') continue;
    const text = stored.get(KEPT + key) ?? null;
    let size = 4 * (key.length + (text?.length ?? 0));
    try {
      let record: OldRecord | undefined;
      if (marker === '1') {
        const result = await read(readOne(key, remaining - size)) as { size: number; record?: OldRecord };
        size += result.size;
        record = result.record;
      }
      if (size > limit) { incomplete = true; continue; }
      if (size > remaining) { more = true; break; }
      if (marker === '1' && !record) { incomplete = true; continue; }
      const attachments = record && { images: record.images.map(pack), files: record.files.map(pack), inlined: record.inlined };
      drafts.push({ key, text, attachments });
      remaining -= size;
    } catch {
      incomplete = true;
    }
  }
  const place = stored.get('faber.place');
  return { drafts, place: place !== undefined && place.length <= 4096 ? place : null, incomplete, more };
}

/** The unsent fields of the Electron 1.0, for a screen that says it never took all of them (2.0 took them field by field,
 * and one it could not take waits in the old profile). Null when there never was a 1.0. */
export async function draftsFrom1(move: Move, completed: readonly string[]): Promise<unknown> {
  const source = await findSource(sources(move.dataDir, move.localAppData).filter(({ origin }) => origin.startsWith('faber:')));
  if (!source) return null;
  const folder = await readerIn(move.temp);
  try {
    return await reading(move, source, profileOf(folder), 25_000, async (read) => {
      const { local } = await read(LIST) as Listed;
      return draftsOf(local, read, completed);
    });
  } finally {
    await dropReader(folder);
  }
}

/** Removes the copies earlier starts left: a browser holds its folder open until the program ends. */
export async function sweep(temp: string): Promise<void> {
  for (const name of await readdir(temp).catch(() => [] as string[])) {
    if (!OURS.test(name)) continue;
    const folder = path.join(temp, name);
    const signed = await lstat(path.join(folder, SIGNED)).catch(() => null);
    if (signed?.isFile() && Date.now() - signed.mtimeMs > ABANDONED_MS) await dropReader(folder);
  }
}

/** Moves 2.0's screen storage into the new one, before the window opens. Never throws and never takes longer than `LIMIT_MS`
 * after `ready`: a move that failed is tried again at the next start, and until then the old profile still has everything.
 * While `ready` says no or the old browser is open nothing is read or marked, and it does not count as a try. */
export async function moveFrom2(move: Move, ready: Promise<boolean> = Promise.resolve(true)): Promise<Moved | 'done' | 'none' | 'failed' | 'later'> {
  const file = path.join(move.profile, MARKER);
  const seen = seenOf(await readFile(file, 'utf8').catch(() => null));
  // Before the answer: the copy of the start that moved them could not go while that Faber ran.
  await sweep(move.temp);
  const look = async () => {
    const source = await findSource(sources(move.dataDir, move.localAppData));
    return { source, storage: source && await stateOf(source) };
  };
  const UNREADABLE = 'unreadable';
  if (!due(seen, await look().then(({ storage }) => storage, () => UNREADABLE))) return 'done';
  // Whether this start goes on at all: a person sent back to 2.0 writes more drafts there.
  if (!(await ready)) return 'later';
  const drafts = { ...seen?.drafts };
  let storage: string | null = UNREADABLE;
  const failed = () => (seen?.storage === storage ? seen.failed : 0) + 1;
  const mark = (times: number) => {
    const text = JSON.stringify({ storage, drafts, failed: times } satisfies Seen);
    return mkdir(move.profile, { recursive: true }).then(() => writeFile(file, text)).catch(() => {});
  };
  let folder: string | null = null;
  try {
    const { source } = await look();
    if (source && !(await browserClosed(source))) {
      move.log?.('drafts-move-later', 'the older window is still open');
      return 'later';
    }
    storage = source && await stateOf(source);
    if (!source) {
      await mark(0);
      return 'none';
    }
    folder = await readerIn(move.temp);
    const moved = await carry(move, source, profileOf(folder), drafts);
    move.into.session.flushStorageData();
    await mark(moved.failed ? failed() : 0);
    move.log?.('drafts-moved', `${moved.local} fields, ${moved.attachments} attachments, ${moved.failed} failed`);
    return moved;
  } catch (error) {
    move.into?.session.flushStorageData();
    await mark(failed());
    move.log?.('drafts-move-failed', error instanceof Error ? error.message : 'unknown');
    return 'failed';
  } finally {
    if (folder) await dropReader(folder);
  }
}
