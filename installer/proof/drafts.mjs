// What a window profile of the new Faber holds, for the install proof: run by a plain Electron over a copy of the profile,
// because an installed Faber takes no debugger. It answers one line of JSON.
//
//   electron installer/proof/drafts.mjs <copy of the profile>
import { BrowserWindow, app, protocol } from 'electron';

const READ = `(async () => {
  const local = Object.fromEntries(Object.entries(localStorage));
  const db = await new Promise((resolve) => {
    const opening = indexedDB.open('faber.unsent', 1);
    opening.onupgradeneeded = () => opening.transaction.abort();
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = () => resolve(null);
  });
  const record = db && await new Promise((resolve) => {
    const request = db.transaction('attachments').objectStore('attachments').get('chat');
    request.onsuccess = () => resolve(request.result);
  });
  if (!record) return { local, attachments: null };
  const size = async ({ bytes, ...rest }) => ({ ...rest, type: bytes.type, size: bytes.size, first: new Uint8Array(await bytes.arrayBuffer())[0] });
  return { local, attachments: { images: await Promise.all(record.images.map(size)), files: await Promise.all(record.files.map(size)) } };
})()`;

app.setPath('userData', process.argv.at(-1));
protocol.registerSchemesAsPrivileged([{ scheme: 'faber', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
app.whenReady().then(async () => {
  protocol.handle('faber', () => new Response('<!doctype html><title>Faber</title>', { headers: { 'Content-Type': 'text/html' } }));
  const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
  await window.loadURL('faber://app/empty.html');
  process.stdout.write(`${JSON.stringify(await window.webContents.executeJavaScript(READ))}\n`, () => app.exit(0));
}).catch((error) => {
  console.error(error);
  app.exit(1);
});
