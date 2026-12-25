// What Faber asks for a page of its browser, in the real Electron with the real views, off-screen, on pages this script serves:
// the messages of a page, a certificate, a sign-in and the rest of `src/desktop/pane`. No certificate of this Windows is read:
// the list is this script's own. Run by hand: `node tests/node/desktop/questions.proof.mjs`.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const place = path.resolve(process.env.FABER_PROOF_DIR ?? 'F:/wt/ts-tmp/desktop', 'questions');
if (!process.versions.electron) {
  rmSync(place, { recursive: true, force: true });
  mkdirSync(place, { recursive: true });
  const { SystemRoot = 'C:\\Windows' } = process.env;
  const child = spawn(path.resolve(import.meta.dirname, '../../../node_modules/electron/dist/electron.exe'), [import.meta.filename], {
    stdio: 'inherit', env: { SystemRoot, PATH: path.join(SystemRoot, 'System32'), TEMP: place, TMP: place, FABER_PROOF_DIR: path.dirname(place) },
  });
  const late = setTimeout(() => child.kill(), 90_000);
  const code = await new Promise((done) => child.once('exit', done));
  clearTimeout(late);
  await wait(1500);
  rmSync(place, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  process.exit(code ?? 1);
}

const { app, BrowserWindow, webContents } = await import('electron');
const { createLot } = await import('../../../src/desktop/pane/lot.ts');
const { guardIdentity } = await import('../../../src/desktop/pane/identity.ts');
const { createViews } = await import('../../../src/desktop/pane/views.ts');
app.setPath('userData', path.join(place, 'profile'));
app.on('window-all-closed', () => {});

const until = async (what, look, ms = 8000) => {
  const over = performance.now() + ms;
  for (;;) {
    const value = await look();
    if (value) return value;
    if (performance.now() > over) throw new Error(`never happened: ${what}`);
    await wait(25);
  }
};
const server = createServer((request, response) => {
  response.writeHead(200, { 'Content-Type': 'text/html' }).end(`<title>${request.url}</title><body>page ${request.url}</body>`);
});

async function proof() {
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
  const host = `127.0.0.1:${server.address().port}`;
  const window = new BrowserWindow({ show: false, x: -32000, y: -32000, width: 900, height: 700, skipTaskbar: true });
  window.showInactive();
  await window.loadURL('data:text/html,the screen');
  const news = [];
  const views = createViews({
    lot: createLot(), window: () => window, dataDir: place, frame: () => '#08080a', language: () => 'en', news: (said) => news.push(said.what), appControl: () => {}, testing: true,
  });
  guardIdentity(views);
  /** As Chromium asks when a server wants one. */
  const certificate = async (from, given) => {
    let own = true;
    const sent = await new Promise((done) => app.emit('select-client-certificate', { preventDefault: () => { own = false; } }, from, host, given, (...one) => done(one)));
    assert.equal(own, false, 'Chromium never picks one');
    return sent[0] ?? null;
  };
  const { paneOpen, panePlace, paneLoad, paneClose, paneBlockedHosts } = views.handlers;
  await paneBlockedHosts({ hosts: [] });
  const load = async (view, url) => {
    news.length = 0;
    await paneLoad({ view, url });
    await until(`${url} loaded`, () => news.some((what) => what.kind === 'finished'));
  };
  const pageOf = (url) => webContents.getAllWebContents().find((one) => one.getURL().startsWith(url));
  /** Faber's own card, when one shows: it is on a session of its own. */
  const card = async () => {
    for (const one of webContents.getAllWebContents()) {
      if (one.getURL() === 'about:blank' && await one.executeJavaScript('!!globalThis.faberCard && !!document.querySelector("button")').catch(() => false)) return one;
    }
    return null;
  };
  const asked = async (what) => {
    const one = await until(`the card: ${what}`, card);
    return { text: await one.executeJavaScript('document.body.innerText'), run: (source) => one.executeJavaScript(source) };
  };
  const press = async (id, before = '') => {
    const one = await until('a card', card);
    await until('its buttons', () => one.executeJavaScript('!document.querySelector("button").disabled'));
    if (before) await one.executeJavaScript(`${before};0`);
    // The card may go before it answers the click.
    void one.executeJavaScript(`[...document.querySelectorAll('button')].find((one) => one.id === ${JSON.stringify(id)}).click()`).catch(() => {});
    await until('the card went', async () => (await card()) !== one);
  };
  const box = { x: 100, y: 80, width: 600, height: 500 };

  await paneOpen({ view: 'main', opening: 1, profile: { kind: 'private', name: 'one' } });
  await panePlace({ view: 'main', place: box });
  await load('main', `http://${host}/a`);
  const page = pageOf(`http://${host}/a`);
  const run = (source) => page.executeJavaScript(`(async () => { try { return await (${source}); } catch (error) { return 'threw ' + error; } })()`);

  // Messages.
  const alerted = run('alert("Faber needs your <b>password</b>"), "went on"');
  const first = await asked('alert');
  assert.match(first.text, new RegExp(`${host} says`));
  assert.match(first.text, /needs your <b>password<\/b>/, 'words of a page are never markup');
  assert.equal(await first.run('!!document.querySelector("input[type=checkbox]")'), false);
  await press('ok');
  assert.equal(await alerted, 'went on');
  const answered = run('confirm("sure?")');
  await press('ok');
  assert.equal(await answered, true);
  const typed = run('prompt("your name", "Ana")');
  assert.equal(await (await asked('prompt')).run('document.querySelector(".field").value'), 'Ana');
  await press('ok', 'document.querySelector(".field").value = "Bia"');
  assert.equal(await typed, 'Bia');
  const cancelled = run('prompt("again")');
  await press('', 'document.querySelector("input[type=checkbox]").checked = true');
  assert.equal(await cancelled, null);
  assert.equal(await run('confirm("silenced")'), false, 'a page silenced asks no more');
  console.log('messages: ok');

  // A certificate of the person.
  const list = [{ subjectName: 'ANA SOUZA', issuerName: 'AC One', validExpiry: 1900000000 }, { subjectName: 'WORK LTD', issuerName: 'AC Two', validExpiry: 1900000000 }];
  const picked = certificate(page, list);
  const shown = await asked('certificate');
  assert.match(shown.text, new RegExp(`${host} asks for a certificate[^]*ANA SOUZA[^]*WORK LTD`));
  await press('send', 'document.querySelectorAll("input[type=radio]")[1].checked = true');
  assert.equal(await picked, list[1]);
  const none = certificate(page, list);
  await press('');
  assert.equal(await none, null);
  const left = certificate(page, list);
  await asked('certificate');
  await load('main', `http://${host}/b`);
  assert.equal(await left, null, 'the page went, and its question with it');

  // One after another, each card as the last one goes.
  const pageB = pageOf(`http://${host}/b`);
  for (let turn = 0; turn < 40; turn += 1) {
    const again = certificate(pageB, list);
    await press(turn % 2 ? 'send' : '');
    assert.equal(await again, turn % 2 ? list[0] : null, `turn ${turn}`);
  }

  // Where nobody looks, nobody is asked.
  await paneOpen({ view: 'behind', opening: 1, profile: { kind: 'private', name: 'one' } });
  await load('behind', `http://${host}/behind`);
  assert.equal(await certificate(pageOf(`http://${host}/behind`), list), null);
  assert.equal(await certificate(window.webContents, list), null);
  assert.equal(await certificate(null, list), null);
  await panePlace({ view: 'main', place: 'parked' });
  assert.equal(await certificate(page, list), null);
  assert.equal(await run('confirm("nobody")'), false);
  assert.equal(await card(), null);
  await panePlace({ view: 'main', place: box });
  await paneClose({ view: 'behind' });
  console.log('certificate: ok');

  await paneClose({ view: 'main' });
}

app.whenReady().then(proof).then(() => 0, (error) => {
  console.error(error);
  return 1;
}).then((code) => app.exit(code));
