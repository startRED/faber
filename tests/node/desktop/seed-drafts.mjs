// An Electron program that leaves what an earlier Faber's window kept: unsent words, a picture with them and the last place.
// ends.proof.mjs starts it, with SEED = {folder, origin, words}: Electron ends at once over an argument that is an address.
import { app, BrowserWindow, protocol, session } from 'electron';
import path from 'node:path';

const { folder, origin, words } = JSON.parse(process.env.SEED);
const scheme = new URL(origin).protocol.slice(0, -1);
app.setPath('userData', path.join(folder, '..', 'seeding'));
if (scheme !== 'http') protocol.registerSchemesAsPrivileged([{ scheme, privileges: { standard: true, secure: true } }]);
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const old = session.fromPath(folder);
  old.protocol.handle(scheme, () => new Response('<!doctype html>', { headers: { 'Content-Type': 'text/html' } }));
  const window = new BrowserWindow({ show: false, webPreferences: { session: old, sandbox: true } });
  await window.loadURL(`${origin}/index.html`);
  await window.webContents.executeJavaScript(`(async (words) => {
    localStorage.setItem('faber.unsent.chat', words);
    localStorage.setItem('faber.unsent-attachments.chat', '1');
    localStorage.setItem('faber.place', '{"area":"chat"}');
    const db = await new Promise((done) => {
      const opening = indexedDB.open('faber.unsent', 1);
      opening.onupgradeneeded = () => opening.result.createObjectStore('attachments');
      opening.onsuccess = () => done(opening.result);
    });
    const record = { images: [{ name: 'a.png', mediaType: 'image/png', bytes: new Blob([words + ' picture'], { type: 'image/png' }) }], files: [], inlined: [] };
    await new Promise((done) => { const tx = db.transaction('attachments', 'readwrite', { durability: 'strict' }); tx.objectStore('attachments').put(record, 'chat'); tx.oncomplete = done; });
    db.close();
  })(${JSON.stringify(words)})`);
  old.flushStorageData();
  await new Promise((done) => setTimeout(done, 500));
  app.quit();
}).catch((error) => { console.error(error); app.exit(1); });
