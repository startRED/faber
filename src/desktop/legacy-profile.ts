// What an earlier Faber kept in its web view and nowhere else: unsent words and their attachments, the layout of the sidebar
// and the last place. A copy of that profile is read at its old address, once; the profile itself is never opened or changed,
// so Faber 2.0 still finds everything.
import { BrowserWindow, session, type Session } from 'electron';
import { existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { draftsOf, type Kept, oldProfiles, snapshot } from './old-profile.ts';
import { PROFILE } from './rules.ts';
import { BLANK } from './screen.ts';

/** Written once everything is over: a normal start reads only this. */
const DONE = 'imported.json';

// The two halves run inside blank pages, as text: one reads the copy, the other writes the new profile.
const READ = `(async () => {
  const entries = Object.entries(localStorage);
  const open = await new Promise((resolve, reject) => {
    const opening = indexedDB.open('faber.unsent', 1);
    let fresh = false;
    opening.onupgradeneeded = () => { fresh = true; opening.transaction.abort(); };
    opening.onerror = () => fresh ? resolve(null) : reject(opening.error);
    opening.onsuccess = () => resolve(opening.result);
  });
  if (!open) return { entries, records: [] };
  const store = open.transaction('attachments').objectStore('attachments');
  const all = (request) => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
  const [keys, values] = await Promise.all([all(store.getAllKeys()), all(store.getAll())]);
  open.close();
  const text = (blob) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result).split(',', 2)[1] ?? '');
    reader.readAsDataURL(blob);
  });
  const pack = async (value) => {
    if (value instanceof Blob) return { __blob: await text(value), type: value.type };
    if (Array.isArray(value)) return Promise.all(value.map(pack));
    if (value && typeof value === 'object') return Object.fromEntries(await Promise.all(Object.entries(value).map(async ([k, v]) => [k, await pack(v)])));
    return value;
  };
  return { entries, records: await Promise.all(keys.map(async (key, i) => [key, await pack(values[i])])) };
})()`;
const WRITE = `(async (kept) => {
  const unpack = (value) => {
    if (value && typeof value.__blob === 'string') return new Blob([Uint8Array.from(atob(value.__blob), (c) => c.charCodeAt(0))], { type: value.type });
    if (Array.isArray(value)) return value.map(unpack);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, unpack(v)]));
    return value;
  };
  if (kept.records.length) {
    const db = await new Promise((resolve, reject) => {
      const opening = indexedDB.open('faber.unsent', 1);
      opening.onupgradeneeded = () => opening.result.createObjectStore('attachments');
      opening.onerror = () => reject(opening.error);
      opening.onsuccess = () => resolve(opening.result);
    });
    await new Promise((resolve, reject) => {
      const tx = db.transaction('attachments', 'readwrite', { durability: 'strict' });
      for (const [key, value] of kept.records) tx.objectStore('attachments').put(unpack(value), key);
      tx.oncomplete = resolve;
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
    db.close();
  }
  for (const [key, value] of kept.entries) localStorage.setItem(key, value);
  return localStorage.length;
})`;

async function inPage<T>(at: string, ses: Session, code: string): Promise<T> {
  const page = new BrowserWindow({ show: false, webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false } });
  try {
    page.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    await page.loadURL(at);
    return (await page.webContents.executeJavaScript(code)) as T;
  } finally {
    page.destroy();
  }
}

/** What a copied profile holds, read at the address it was kept under. */
async function readCopy(copy: string, origin: string): Promise<Kept> {
  const ses = session.fromPath(copy, { cache: false });
  ses.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
  const blank = () => new Response('', { headers: { 'Content-Type': 'text/html', 'Content-Security-Policy': "default-src 'none'" } });
  ses.protocol.handle(new URL(origin).protocol.slice(0, -1), blank);
  return inPage<Kept>(origin, ses, READ);
}

/** Before the screen loads for the first time. Reads the newest old profile there is; answers what it brought, for the log. */
export async function importOldProfile(dataDir: string, localAppData: string | null): Promise<string | null> {
  const profile = path.join(dataDir, PROFILE);
  const done = path.join(profile, DONE);
  if (existsSync(done)) return null;
  const copy = path.join(profile, 'old-profile');
  let brought = 'nothing';
  try {
    for (const [index, old] of oldProfiles(dataDir, localAppData).entries()) {
      const to = path.join(copy, String(index));
      await rm(to, { recursive: true, force: true });
      if (!(await snapshot(old, to))) continue;
      const kept = await readCopy(to, old.origin);
      // A profile with nothing of Faber's in it (one a test or an old version left empty) is not the one that was used.
      if (!kept.entries.some(([key]) => key.startsWith('faber.'))) continue;
      await inPage(BLANK, session.defaultSession, `${WRITE}(${JSON.stringify(kept)})`);
      session.defaultSession.flushStorageData();
      brought = `entries=${kept.entries.length} attachments=${kept.records.length}`;
      break;
    }
    await mkdir(profile, { recursive: true });
    await writeFile(done, `${JSON.stringify({ brought })}\n`);
    return brought;
  } finally {
    // Chromium can hold the copy's locks until Faber ends; the next start's own cleanup takes what is left.
    await rm(copy, { recursive: true, force: true }).catch(() => {});
  }
}

/** The unsent fields of the Electron Faber of 2026, for a screen that says it never took them; null when there are none. */
export async function legacyDrafts(dataDir: string, completed: readonly string[]): Promise<unknown> {
  const copy = path.join(dataDir, PROFILE, 'old-drafts');
  await rm(copy, { recursive: true, force: true });
  try {
    const old = { root: path.join(dataDir, 'webview'), origin: 'faber://app/' };
    return (await snapshot(old, copy)) ? draftsOf(await readCopy(copy, old.origin), completed) : null;
  } finally {
    await rm(copy, { recursive: true, force: true }).catch(() => {});
  }
}
