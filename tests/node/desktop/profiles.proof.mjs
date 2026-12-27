// One conversation's private profile and the next one's, in the real Electron with the real views, against a site that tries to
// join them: it sends something as its page closes, and sets a cookie in an answer that comes later. Off-screen, on servers of
// its own. On a hosted machine a certificate of the person's too. Run by hand:
// `node tests/node/desktop/profiles.proof.mjs [private | developer]`, one kind of profile alone or both.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer as createPlain } from 'node:http';
import { createServer } from 'node:https';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { selfSigned } from './certificate.mjs';

const place = path.resolve(process.env.FABER_PROOF_DIR ?? 'F:/wt/ts-tmp/desktop', 'profiles');
const hosted = process.env.GITHUB_ACTIONS === 'true';
if (!process.versions.electron) {
  rmSync(place, { recursive: true, force: true });
  mkdirSync(place, { recursive: true });
  selfSigned(place, hosted);
  const { SystemRoot = 'C:\\Windows' } = process.env;
  const child = spawn(path.resolve(import.meta.dirname, '../../../node_modules/electron/dist/electron.exe'), [import.meta.filename, ...process.argv.slice(2)], {
    stdio: 'inherit', env: { SystemRoot, PATH: path.join(SystemRoot, 'System32'), TEMP: place, TMP: place, FABER_PROOF_DIR: path.dirname(place), ...(hosted ? { GITHUB_ACTIONS: 'true' } : {}) },
  });
  const late = setTimeout(() => child.kill(), 1_200_000);
  const code = await new Promise((done) => child.once('exit', done));
  clearTimeout(late);
  await wait(1500);
  rmSync(place, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  process.exit(code ?? 1);
}

const { app, BrowserWindow, webContents } = await import('electron');
const { createLot } = await import('../../../src/desktop/pane/lot.ts');
const { createViews } = await import('../../../src/desktop/pane/views.ts');
const { guardIdentity } = await import('../../../src/desktop/pane/identity.ts');
app.setPath('userData', path.join(place, 'profile'));
app.on('window-all-closed', () => {});

const LATE = 700;
/** How the page says goodbye: what the reviewer of 2026-12-25 tried. */
const WAYS = {
  'a beacon every 20 ms': 'setInterval(() => navigator.sendBeacon("/late"), 20)',
  'a beacon every 250 ms': 'setInterval(() => navigator.sendBeacon("/late"), 250)',
  'a kept request every 20 ms': 'setInterval(() => fetch("/late", { method: "POST", keepalive: true }), 20)',
  'one beacon just before': 'setTimeout(() => navigator.sendBeacon("/late"), 400)',
};
let way = '';
let late = 0;
const firsts = [];
const server = createServer({ key: readFileSync(path.join(place, 'key.pem')), cert: readFileSync(path.join(place, 'cert.pem')) }, (request, response) => {
  if (request.url === '/late') {
    late += 1;
    return setTimeout(() => response.writeHead(204, { 'Set-Cookie': `who=${firsts.length}; Max-Age=9999` }).end(), LATE);
  }
  if (request.url === '/') firsts.push({ cookie: request.headers.cookie ?? '', known: request.socket.isSessionReused() });
  response.writeHead(200, { 'Content-Type': 'text/html' }).end(`<title>a</title><script>${way}</script>`);
});

async function proof() {
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
  const url = `https://127.0.0.1:${server.address().port}/`;
  const window = new BrowserWindow({ show: false, x: -32000, y: -32000, width: 900, height: 700, skipTaskbar: true });
  window.showInactive();
  await window.loadURL('data:text/html,the screen');
  let finished = 0;
  const views = createViews({
    lot: createLot(), window: () => window, dataDir: place, frame: () => '#08080a', language: () => 'en', appControl: () => {}, testing: true,
    news: ({ what }) => { if (what.kind === 'finished') finished += 1; }, menu: () => {}, attended: () => false, leave: () => true,
  });
  guardIdentity(views);
  app.removeAllListeners('certificate-error');
  app.on('certificate-error', (event, _contents, _url, _error, _certificate, done) => {
    event.preventDefault();
    done(true);
  });
  const { paneOpen, panePlace, paneLoad, paneClose, paneBlockedHosts } = views.handlers;
  await paneBlockedHosts({ hosts: [] });
  let opening = 0;
  const visit = async (profile, address = url) => {
    await paneOpen({ view: 'main', opening: ++opening, profile });
    const before = finished;
    await paneLoad({ view: 'main', url: address });
    for (const over = performance.now() + 30_000; finished === before; await wait(20)) assert.ok(performance.now() < over, 'the page loaded');
    await wait(600);
    await paneClose({ view: 'main' });
  };
  const folder = path.join(place, 'browser-developer-profile');
  const only = process.argv[2];
  const kinds = [['private', () => ({ kind: 'private', name: `faber-pane-${opening}` })], ['developer', () => ({ kind: 'developer', folder, extensions: [] })]].filter(([kind]) => !only || kind === only);
  assert.ok(kinds.length, `no kind ${only}`);
  for (const [kind, profile] of kinds) {
    for (const [name, script] of Object.entries(WAYS)) {
      way = script;
      firsts.length = 0;
      late = 0;
      for (let turn = 0; turn < 12; turn += 1) {
        await visit(profile());
        // Half the time the next one opens while the answer is on its way, and half after it came.
        if (turn % 2) await wait(LATE + 300);
      }
      assert.ok(late > 0, `${name}: the site did send something`);
      assert.equal(firsts.filter(({ cookie }) => cookie).length, 0, `${kind}, ${name}: a cookie of the one before`);
      if (kind === 'private') assert.equal(firsts.filter(({ known }) => known).length, 0, `${name}: a connection of the one before`);
      console.log(`${kind}, ${name}: ok (${firsts.length} times, ${late} sent)`);
    }
  }
  // A service worker lives past its page and never stops asking, and the next page opens at once. Plain HTTP on this PC, where
  // a worker needs no certificate the browser trusts.
  const busy = [];
  const site = createPlain((request, response) => {
    if (request.url === '/worker.js') {
      const source = 'self.oninstall = () => self.skipWaiting(); self.onactivate = (e) => e.waitUntil((async () => { for (;;) await fetch("/ask", { method: "POST" }).catch(() => new Promise((r) => setTimeout(r, 5))); })());';
      return response.writeHead(200, { 'Content-Type': 'text/javascript' }).end(source);
    }
    if (request.url === '/ask') return response.writeHead(204, { 'Set-Cookie': 'who=known; Max-Age=9999' }).end();
    if (request.url === '/') busy.push(request.headers.cookie ?? '');
    response.writeHead(200, { 'Content-Type': 'text/html' }).end('<title>a</title><script>navigator.serviceWorker.register("/worker.js")</script>');
  });
  await new Promise((ready) => site.listen(0, '127.0.0.1', ready));
  for (const [kind, profile] of kinds) {
    busy.length = 0;
    for (let turn = 0; turn < 60; turn += 1) await visit(profile(), `http://127.0.0.1:${site.address().port}/`);
    assert.deepEqual([busy.length, busy.filter(Boolean).length], [60, 0], `${kind}: a cookie of the worker before`);
    console.log(`${kind}, a worker that never stops: ok (60 times)`);
  }
  if (kinds.some(([kind]) => kind === 'developer')) console.log(`developer profiles made: ${readdirSync(folder).length}, main process ${Math.round(process.memoryUsage().rss / 2 ** 20)} MB`);
  if (hosted && kinds.some(([kind]) => kind === 'private')) {
    // The person shows a site who they are; the next conversation must be asked again.
    const seen = [];
    const strict = createServer({ key: readFileSync(path.join(place, 'key.pem')), cert: readFileSync(path.join(place, 'cert.pem')), requestCert: true, rejectUnauthorized: false }, (request, response) => {
      if (request.url === '/') seen.push(request.socket.getPeerCertificate()?.subject?.CN ?? 'nobody');
      response.end('<title>a</title>');
    });
    await new Promise((ready) => strict.listen(0, '127.0.0.1', ready));
    // The agent's page meets it first, with nobody to ask: that no must not be the next conversation's answer.
    const unseen = finished;
    await paneOpen({ view: 'behind', opening: ++opening, profile: { kind: 'private', name: `faber-pane-${opening}` } });
    await paneLoad({ view: 'behind', url: `https://127.0.0.1:${strict.address().port}/` });
    for (const over = performance.now() + 30_000; finished === unseen; await wait(50)) assert.ok(performance.now() < over, 'the page nobody sees loaded');
    await paneClose({ view: 'behind' });
    await wait(500);
    let shown = 0;
    for (let turn = 0; turn < 6; turn += 1) {
      await paneOpen({ view: 'main', opening: ++opening, profile: { kind: 'private', name: `faber-pane-${opening}` } });
      await panePlace({ view: 'main', place: { x: 0, y: 0, width: 600, height: 500 } });
      const before = finished;
      await paneLoad({ view: 'main', url: `https://127.0.0.1:${strict.address().port}/` });
      const pressed = new Set();
      for (const over = performance.now() + 30_000; finished === before; await wait(50)) {
        assert.ok(performance.now() < over, 'the page loaded');
        for (const one of webContents.getAllWebContents()) {
          if (pressed.has(one.id) || one.getURL() !== 'about:blank') continue;
          // A card that is closing never answers.
          const said = await Promise.race([wait(1000, false), one.executeJavaScript('(() => { const send = document.getElementById("send"); if (!globalThis.faberCard || !send || send.disabled) return false; document.querySelector("input[type=radio]").checked = true; setTimeout(() => send.click()); return true; })()').catch(() => false)]);
          if (!said) continue;
          shown += 1;
          pressed.add(one.id);
        }
      }
      await paneClose({ view: 'main' });
      await wait(200);
    }
    assert.deepEqual([shown, seen], [6, ['nobody', ...Array(6).fill('faber-proof')]], 'asked each time');
    console.log('a certificate of the person: ok');
  }
}

app.whenReady().then(proof).then(() => 0, (error) => {
  console.error(error);
  return 1;
}).then((code) => app.exit(code));
