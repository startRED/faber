// The app of the install proof (scripts/prove-install.mjs): a window that says its version and lists its data folder, with
// the real updater and the real move of 2.0's drafts. After each start it writes `smoke-<version>.json` into the data
// folder, which is what the proof reads. It never ships.
import { BrowserWindow, app, net, protocol, session } from 'electron';
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { BUNDLE, moveFrom2 } from '../../src/desktop/legacy_drafts.ts';
import { createUpdater } from '../../src/desktop/update.ts';
import { log } from '../../src/desktop/update/notes.ts';

if (process.argv.includes('--version')) {
  process.stdout.write(`Faber ${app.getVersion()}\n`);
  app.exit(0);
}

const appData = app.getPath('appData');
const localAppData = process.env.LOCALAPPDATA ?? path.join(appData, '..', 'Local');
const dataDir = process.env.FABER_DATA_DIR ?? path.join(appData, 'Faber');
// Beside 2.0's `EBWebView`, in the folder the README and the uninstaller already name; never `<data>\webview`, which makes a
// 2.0 that comes back believe it must import an Electron 1.0 again, and lose its own drafts.
const profile = process.env.FABER_PROFILE ?? path.join(localAppData, BUNDLE, 'window');
const tray = process.argv.includes('--autostart');
app.setPath('userData', profile);
app.setAppUserModelId(BUNDLE);
protocol.registerSchemesAsPrivileged([{ scheme: 'faber', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

interface Proof { key?: string; feed?: string; dirty?: boolean }
const proofFile = path.join(process.resourcesPath, 'smoke.json');
const proof = existsSync(proofFile) ? (JSON.parse(readFileSync(proofFile, 'utf8')) as Proof) : {};

const DUMP = `(async () => {
  const local = Object.fromEntries(Object.entries(localStorage));
  const db = await new Promise((resolve) => {
    const opening = indexedDB.open('faber.unsent', 1);
    opening.onupgradeneeded = () => opening.transaction.abort();
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = () => resolve(null);
  });
  if (!db) return { local, attachments: null };
  const record = await new Promise((resolve) => { const r = db.transaction('attachments').objectStore('attachments').get('chat'); r.onsuccess = () => resolve(r.result); });
  db.close();
  if (!record) return { local, attachments: null };
  const sum = async (blob) => ({ type: blob.type, size: blob.size, sum: new Uint8Array(await blob.arrayBuffer()).reduce((a, b) => (a * 31 + b) >>> 0, 7) });
  return { local, attachments: {
    images: await Promise.all(record.images.map(async (item) => ({ ...item, bytes: await sum(item.bytes) }))),
    files: await Promise.all(record.files.map(async (item) => ({ ...item, bytes: await sum(item.bytes) }))),
    inlined: record.inlined,
  } };
})()`;

async function start(): Promise<void> {
  protocol.handle('faber', () => new Response('<!doctype html><meta charset="utf-8"><title>Faber</title><pre id="text"></pre>', { headers: { 'Content-Type': 'text/html' } }));
  const began = performance.now();
  const moved = await moveFrom2({
    electron: { BrowserWindow, session }, dataDir, localAppData, profile, temp: tmpdir(),
    into: { session: session.defaultSession, page: 'faber://app/empty.html' }, log: (stage, detail) => log(dataDir, stage, detail),
  });
  const moveMs = Math.round(performance.now() - began);

  let window: BrowserWindow | null = null;
  const report: Record<string, unknown> = {
    version: app.getVersion(), exe: process.execPath, args: process.argv.slice(1), profile, moved, moveMs, data: readdirSync(dataDir),
  };
  const save = () => writeFileSync(path.join(dataDir, `smoke-${app.getVersion()}.json`), JSON.stringify(report, null, 2));
  window = new BrowserWindow({ show: false, width: 700, height: 500, webPreferences: { sandbox: true } });
  await window.loadURL('faber://app/index.html');
  report.screen = await window.webContents.executeJavaScript(DUMP);
  if (tray) {
    window.destroy();
    window = null;
  } else {
    const text = `Faber ${app.getVersion()}\n${dataDir}\n\n${(report.data as string[]).join('\n')}`;
    await window.webContents.executeJavaScript(`document.getElementById('text').textContent = ${JSON.stringify(text)}`);
    window.show();
  }

  const updater = createUpdater({
    version: app.getVersion(), exe: process.execPath, dataDir, packaged: app.isPackaged, hidden: false, customData: false,
    fetch: (url, init) => net.fetch(url, init), previews: () => false,
    windowVisible: () => window !== null, draftDirty: () => proof.dirty === true,
    closeAdmission: async () => () => {}, noteResume: async () => {}, shutDown: async () => {},
    exit: () => app.exit(0), relaunch: (inTray) => { app.relaunch({ args: inTray ? ['--autostart'] : [] }); app.exit(0); },
    announce: (shown) => { report.update = shown; save(); },
    ...(proof.key ? { key: proof.key } : {}), ...(proof.feed ? { feed: () => proof.feed! } : {}),
  });
  report.update = updater.status();
  report.pid = process.pid;
  report.ready = true;
  save();
  void updater.keepUpdated(new AbortController().signal);
  // The proof presses "Update ready, restart" by leaving this file.
  const press = path.join(dataDir, 'smoke-restart');
  setInterval(() => {
    if (!existsSync(press)) return;
    rmSync(press, { force: true });
    updater.restartNow().catch((error: unknown) => { report.restart = String(error); save(); });
  }, 300);
}

if (app.requestSingleInstanceLock()) {
  app.on('window-all-closed', () => {});
  app.whenReady().then(start).catch((error: unknown) => {
    writeFileSync(path.join(dataDir, 'smoke-error.txt'), String((error as Error)?.stack ?? error));
    app.exit(1);
  });
} else app.exit(0);
