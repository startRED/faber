// The drafts of a person who updates from 2.0, goes back to it and updates again, moved by a real Electron between two real
// browser profiles in a folder of its own. No Faber runs.
//
//   node tests/node/desktop/drafts.proof.mjs [--electron <folder of electron.exe>]
//
// Each step is a process of its own, since a browser holds its profile until it ends: `STEP` is {root, side, type} inside it.
import assert from 'node:assert/strict';
import path from 'node:path';

const OLD = 'http://tauri.localhost';
const NEW = 'faber://app';

if (process.env.STEP) {
  const { app, BrowserWindow, protocol, session } = await import('electron');
  const { BUNDLE, moveFrom2 } = await import('../../../src/desktop/legacy_drafts.ts');
  const { root, side, type } = JSON.parse(process.env.STEP);
  app.setPath('userData', path.join(root, 'electron'));
  protocol.registerSchemesAsPrivileged([{ scheme: 'faber', privileges: { standard: true, secure: true } }]);
  app.on('window-all-closed', () => {});
  app.whenReady().then(async () => {
    const [origin, profile] = side === 'old' ? [OLD, path.join(root, BUNDLE, 'EBWebView', 'Default')] : [NEW, path.join(root, 'window')];
    const own = session.fromPath(profile);
    own.protocol.handle(new URL(origin).protocol.slice(0, -1), () => new Response('<!doctype html>', { headers: { 'Content-Type': 'text/html' } }));
    const page = `${origin}/empty.html`;
    const moved = side === 'old' ? null : await moveFrom2({
      electron: { BrowserWindow, session }, dataDir: path.join(root, 'data'), localAppData: root, profile, temp: root, into: { session: own, page },
      log: (stage, detail) => console.error(stage, detail),
    });
    const window = new BrowserWindow({ show: false, webPreferences: { session: own, sandbox: true } });
    await window.loadURL(page);
    // `type` is {field: [text, picture]}, null for one that was sent. The picture 'unreadable' cannot be packed.
    const holds = await window.webContents.executeJavaScript(`(async (type) => {
      const db = await new Promise((done, fail) => {
        const opening = indexedDB.open('faber.unsent', 1);
        opening.onupgradeneeded = () => opening.result.createObjectStore('attachments');
        opening.onsuccess = () => done(opening.result); opening.onerror = () => fail(opening.error);
      });
      const store = (mode, work) => new Promise((done, fail) => {
        const tx = db.transaction('attachments', mode, { durability: 'strict' });
        const asked = work(tx.objectStore('attachments'));
        tx.oncomplete = () => done(asked.result); tx.onerror = tx.onabort = () => fail(tx.error);
      });
      for (const [key, draft] of Object.entries(type)) {
        const [text, picture] = draft ?? [];
        if (text) localStorage.setItem('faber.unsent.' + key, text); else localStorage.removeItem('faber.unsent.' + key);
        if (picture) {
          await store('readwrite', (all) => all.put({ images: [{ name: 'a.png', mediaType: 'image/png', bytes: new Blob([picture], { type: 'image/png' }) }], files: [], inlined: picture === 'unreadable' ? [1n] : [] }, key));
          localStorage.setItem('faber.unsent-attachments.' + key, '1');
        } else localStorage.removeItem('faber.unsent-attachments.' + key);
      }
      const holds = {};
      for (const name of Object.keys(localStorage).filter((name) => name.startsWith('faber.unsent.')).sort()) {
        const key = name.slice('faber.unsent.'.length);
        const record = localStorage.getItem('faber.unsent-attachments.' + key) === '1' ? await store('readonly', (all) => all.get(key)) : null;
        holds[key] = [localStorage.getItem(name), ...(record ? [await record.images[0].bytes.text()] : [])];
      }
      return holds;
    })(${JSON.stringify(type)})`);
    own.flushStorageData();
    await new Promise((done) => setTimeout(done, 500));
    process.stdout.write(`ANSWER ${JSON.stringify({ moved, holds })}\n`, () => app.quit());
  }).catch((error) => { console.error(error); app.exit(1); });
} else {
  const { spawnSync } = await import('node:child_process');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { parseArgs } = await import('node:util');
  const { values } = parseArgs({ options: { electron: { type: 'string', default: path.resolve('node_modules/electron/dist') } } });
  const root = mkdtempSync(path.join(tmpdir(), 'faber-drafts-proof-'));
  const step = (side, type = {}) => {
    const { status, stdout, stderr } = spawnSync(path.join(values.electron, 'electron.exe'), [import.meta.filename], {
      env: { ...process.env, STEP: JSON.stringify({ root, side, type }) }, encoding: 'utf8', timeout: 90_000, windowsHide: true,
    });
    const answer = /^ANSWER (.*)$/m.exec(stdout)?.[1];
    assert.ok(status === 0 && answer, `${side}: ${status} ${stdout}${stderr}`);
    return JSON.parse(answer);
  };
  try {
    step('old', { chat: ['hello', 'first picture'], sent: ['to be sent'], both: ['base'], still: ['nobody touches it', 'kept picture'] });
    const first = step('new');
    assert.deepEqual(first.holds, { both: ['base'], chat: ['hello', 'first picture'], sent: ['to be sent'], still: ['nobody touches it', 'kept picture'] });
    console.log('ok  updated: every draft and its picture came', first.moved);

    step('new', { sent: null, both: ['written here'] });
    assert.deepEqual(step('new'), { moved: 'done', holds: { both: ['written here'], chat: ['hello', 'first picture'], still: ['nobody touches it', 'kept picture'] } });
    console.log('ok  opened again with 2.0 untouched: nothing moves, and the draft that was sent stays gone');

    step('old', { chat: ['hello, and more in 2.0', 'second picture'], both: ['written there'], added: ['typed after going back'] });
    const second = step('new');
    assert.deepEqual(second.holds, {
      added: ['typed after going back'], both: ['written here\n\nwritten there'], chat: ['hello, and more in 2.0', 'second picture'], still: ['nobody touches it', 'kept picture'],
    });
    console.log('ok  went back to 2.0, typed there and updated again: the new words came, the words written here stay, and the sent draft did not come back', second.moved);
    assert.equal(step('new').moved, 'done');

    step('old', { stuck: ['came without its picture', 'unreadable'], stuck2: ['this too', 'unreadable'] });
    const third = step('new');
    assert.deepEqual([third.moved.failed, third.holds.stuck, third.holds.stuck2], [2, ['came without its picture'], ['this too']]);
    step('new', { stuck: null, stuck2: ['rewritten here'] });
    const fourth = step('new');
    assert.deepEqual([fourth.holds.stuck, fourth.holds.stuck2], [undefined, ['rewritten here']]);
    console.log('ok  a draft whose picture cannot be read: its words came once, and neither came back after it was sent nor was added again after it was rewritten');
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
}
