// What Faber asks for a page of its browser, in the real Electron with the real views, off-screen, on pages this script serves:
// the messages of a page, a certificate, a sign-in and the rest of `src/desktop/pane`. No certificate of this Windows is read:
// the list is this script's own. Run by hand: `node tests/node/desktop/questions.proof.mjs`.
// `--first` ends after the first question of a fresh start and says how long its card took.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createSecure } from 'node:https';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { selfSigned } from './certificate.mjs';

const place = path.resolve(process.env.FABER_PROOF_DIR ?? 'F:/wt/ts-tmp/desktop', 'questions');
if (!process.versions.electron) {
  rmSync(place, { recursive: true, force: true });
  mkdirSync(place, { recursive: true });
  const { SystemRoot = 'C:\\Windows' } = process.env;
  selfSigned(place);
  const child = spawn(path.resolve(import.meta.dirname, '../../../node_modules/electron/dist/electron.exe'), [import.meta.filename, ...process.argv.slice(2)], {
    stdio: 'inherit', env: { SystemRoot, PATH: path.join(SystemRoot, 'System32'), TEMP: place, TMP: place, FABER_PROOF_DIR: path.dirname(place) },
  });
  const late = setTimeout(() => {
    console.error('the time was over');
    child.kill();
  }, 600_000);
  const code = await new Promise((done) => child.once('exit', done));
  clearTimeout(late);
  await wait(1500);
  rmSync(place, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  process.exit(code ?? 1);
}

const { app, BrowserWindow, webContents } = await import('electron');
// Match desktop/main.ts: Chromium otherwise treats this off-screen window as covered and defers geolocation.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
const { createLot } = await import('../../../src/desktop/pane/lot.ts');
const { guardIdentity } = await import('../../../src/desktop/pane/identity.ts');
const { createViews } = await import('../../../src/desktop/pane/views.ts');
app.setPath('userData', path.join(place, 'profile'));
app.on('window-all-closed', () => {});

// A new page process took 7 seconds here while this PC was short of memory: the limit is for what never comes.
const until = async (what, look, ms = 30_000) => {
  const over = performance.now() + ms;
  for (;;) {
    const value = await look();
    if (value) return value;
    if (performance.now() > over) throw new Error(`never happened: ${what}`);
    await wait(25);
  }
};
// The smallest page of PDF there is.
const PDF = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj trailer<</Root 1 0 R>>';
const answer = (request, response) => {
  if (request.url === '/closed' && request.headers.authorization !== `Basic ${Buffer.from('ana:open sesame').toString('base64')}`) {
    return response.writeHead(401, { 'WWW-Authenticate': 'Basic realm="the shop"' }).end('closed');
  }
  if (request.url === '/paper') return response.writeHead(200, { 'Content-Type': 'application/pdf' }).end(PDF);
  response.writeHead(200, { 'Content-Type': 'text/html' }).end(`<title>${request.url}</title><body>page ${request.url} apple apple <input><a href="/elsewhere">go</a></body>`);
};
const server = createServer(answer);

async function proof() {
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
  const host = `127.0.0.1:${server.address().port}`;
  const window = new BrowserWindow({ show: false, x: -32000, y: -32000, width: 900, height: 700, skipTaskbar: true });
  window.showInactive();
  await window.loadURL('data:text/html,the screen');
  const news = [];
  const menus = [];
  const left = [];
  let goes = true;
  let attended = true;
  const views = createViews({
    lot: createLot(), window: () => window, dataDir: place, frame: () => '#08080a', language: () => 'en', news: (said) => news.push(said.what), appControl: () => {}, testing: true,
    menu: (items) => menus.push(items), attended: () => attended, leave: (asked) => { left.push(asked); return goes; },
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
  const escape = async () => {
    const one = await until('a card', card);
    void one.executeJavaScript('dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); 0').catch(() => {});
    await until('the card went', async () => (await card()) !== one);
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
  const from = performance.now();
  const alerted = run('alert("Faber needs your <b>password</b>"), "went on"');
  const first = await asked('alert').catch((error) => {
    // Whether the card's page is stuck, or the computer never ran it.
    const pages = webContents.getAllWebContents().filter((one) => one.getURL() === 'about:blank' || one.getURL() === '');
    const work = new Map(app.getAppMetrics().map(({ pid, cpu, memory }) => [pid, `${cpu.cumulativeCPUUsage} s of processor, ${memory.workingSetSize} KB`]));
    for (const one of pages) console.error(`a card: loading ${one.isLoading()}, crashed ${one.isCrashed()}, process ${one.getOSProcessId()}: ${work.get(one.getOSProcessId())}`);
    throw error;
  });
  console.log(`the first card: ${Math.round(performance.now() - from)} ms`);
  assert.match(first.text, new RegExp(`${host} says`));
  assert.match(first.text, /needs your <b>password<\/b>/, 'words of a page are never markup');
  assert.equal(await first.run('!!document.querySelector("input[type=checkbox]")'), false);
  await press('ok');
  assert.equal(await alerted, 'went on');
  if (process.argv.includes('--first')) return paneClose({ view: 'main' });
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
  const unanswered = certificate(page, list);
  await asked('certificate');
  await load('main', `http://${host}/b`);
  assert.equal(await unanswered, null, 'the page went, and its question with it');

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
  assert.match((await asked('a fresh profile after an unseen certificate')).text, /fresh profile/);
  await press('reopen');
  assert.ok(news.some((what) => what.kind === 'reopen' && what.url === page.getURL()));
  await panePlace({ view: 'main', place: 'parked' });
  assert.equal(await certificate(page, list), null);
  await paneBlockedHosts({ hosts: ['127.0.0.1'] });
  await panePlace({ view: 'main', place: box });
  await wait(200);
  assert.equal(await card(), null, 'no certificate retry for a blocked address');
  await paneBlockedHosts({ hosts: [] });
  await paneClose({ view: 'behind' });
  console.log('certificate: ok');

  // A site behind a user name and a password.
  const here = () => page;
  await paneLoad({ view: 'main', url: `http://${host}/closed` });
  const signing = await asked('sign-in');
  assert.match(signing.text, new RegExp(`${host} asks for a user name and password`));
  assert.doesNotMatch(signing.text, /not protected/, 'this computer needs no protection from itself');
  await press('send', 'const [user, word] = document.querySelectorAll(".field"); user.value = "ana"; word.value = "open sesame"');
  await until('the page behind it', () => here().executeJavaScript('document.body.innerText.includes("page /closed")').catch(() => false));
  console.log('sign-in: ok');

  // A site with a certificate this computer does not trust.
  const secure = createSecure({ key: readFileSync(path.join(place, 'key.pem')), cert: readFileSync(path.join(place, 'cert.pem')) }, answer);
  await new Promise((ready) => secure.listen(0, '127.0.0.1', ready));
  const own = `127.0.0.1:${secure.address().port}`;
  await paneOpen({ view: 'behind', opening: 2, profile: { kind: 'private', name: 'one' } });
  await paneLoad({ view: 'behind', url: `https://${own}/agent` });
  await paneLoad({ view: 'main', url: `https://${own}/a` });
  const risky = await asked('not private');
  assert.match(risky.text, new RegExp(`${own} is not private[^]*ERR_CERT_AUTHORITY_INVALID`));
  await press('');
  await wait(300);
  assert.ok(!webContents.getAllWebContents().some((one) => one.getTitle() === '/a' || one.getTitle() === '/agent'), 'nothing of it was shown');
  await paneLoad({ view: 'main', url: `https://${own}/b` });
  await press('pass');
  await until('the site', () => here().getTitle() === '/b');
  await load('main', `https://${own}/c`);
  assert.equal(await card(), null, 'the same certificate is not asked about twice');
  await paneClose({ view: 'behind' });
  console.log('untrusted certificate: ok');

  // What a page asks the person for.
  const now = () => { const page = here(); return (source) => page.executeJavaScript(source, true); };
  assert.equal(await now()('Notification.requestPermission()'), 'denied', 'a site never speaks under Faber\'s name');
  const look = 'new Promise((done) => navigator.geolocation.getCurrentPosition(() => done("told"), (e) => done(e.code)))';
  assert.equal(await now()('document.visibilityState'), 'visible', 'the page can ask for location');
  // Observe both promises from the start: if the card times out, closing the page rejects the pending request.
  const location = async (answer) => {
    const [result] = await Promise.all([now()(look), asked('location').then(answer)]);
    return result;
  };
  for (let times = 0; times < 3; times += 1) {
    assert.equal(await location(escape), 1);
  }
  assert.equal(await now()(look), 1, 'closed three times, it is asked no more');
  await load('main', `https://${own}/d`);
  const where = await location(({ text }) => {
    assert.match(text, new RegExp(`${own} wants to know where you are`));
    return press('block');
  });
  assert.equal(where, 1, 'refused');
  assert.equal(await now()(look), 1, 'and it stays so, unasked');
  console.log('permissions: ok');

  // A film shown whole stays in the page's box.
  assert.equal(await now()('document.body.requestFullscreen().then(() => !!document.fullscreenElement, String)'), true);
  assert.equal(window.isFullScreen(), false);
  assert.deepEqual(await now()('[innerWidth, innerHeight]'), [600, 500]);
  await now()('document.exitFullscreen()');
  console.log('fullscreen: ok');

  // Words not saved.
  const guarded = 'addEventListener("beforeunload", (event) => event.preventDefault())';
  await load('main', `http://${host}/form`);
  await now()(guarded);
  goes = false;
  await paneLoad({ view: 'main', url: `http://${host}/next` });
  await until('the question', () => left.length === 1);
  // They change their mind at once: Chromium drops that load while the page still hears the first answer.
  for (let turn = 0; turn < 12; turn += 1) {
    goes = true;
    await load('main', `http://${host}/next`);
    await load('main', `http://${host}/form`);
    await now()(guarded);
    goes = false;
    const before = left.length;
    await paneLoad({ view: 'main', url: `http://${host}/next` });
    await until('the question again', () => left.length > before);
    if (turn % 2) await wait(5);
  }
  left.splice(1);
  assert.match(left[0].text, new RegExp(host));
  await wait(200);
  assert.equal(here().getTitle(), '/form', 'they stayed');
  goes = true;
  await load('main', `http://${host}/next`);
  assert.equal(left.length, 2);
  await now()(guarded);
  attended = false;
  await load('main', `http://${host}/alone`);
  assert.equal(left.length, 2, 'nobody there, nobody asked');
  console.log('leaving: ok');

  await now()(guarded);
  goes = false;
  await views.handlers.paneCall({ view: 'main', method: 'Page.reload', params: { live: true } });
  await wait(200);
  assert.equal(left.length, 2);
  attended = true;
  window.emit('focus');
  await until('live reload waits for focus before asking', () => left.length === 3);
  await wait(200);
  attended = false;
  news.length = 0;
  here().reload();
  await until('Stay ends the live reload before a later manual reload', () => news.some((what) => what.kind === 'finished'));
  await now()(guarded);
  const leave = () => views.handlers.paneCall({ view: 'main', method: 'Faber.leave', params: {} });
  const loadURL = page.loadURL;
  const hung = Promise.withResolvers();
  try {
    page.loadURL = () => hung.promise;
    assert.equal(await leave(), 'timeout', 'a hung page can still be closed');
  } finally {
    page.loadURL = loadURL;
    hung.resolve();
  }
  assert.equal(await leave(), false, 'Stay keeps the tab');
  assert.equal(left.length, 4, 'an explicit close asks even after focus moved');
  attended = true;
  assert.equal(here().getTitle(), '/alone');
  await wait(200);
  goes = true;
  await now()('document.querySelector("input").value = "draft"');
  assert.equal(await leave(), true, 'Leave permits the tab step');
  assert.equal(await now()('document.querySelector("input").value'), 'draft', 'Leave preserves the document until the tab step succeeds');
  assert.equal(await views.handlers.paneCall({ view: 'main', method: 'Faber.leave', params: { confirmed: true } }), true, 'Leave unloads the tab');
  assert.equal(here().getURL(), 'about:blank');
  assert.equal(left.length, 5);
  attended = false;
  await load('main', `http://${host}/alone`);
  await now()(guarded);
  goes = false;
  await views.handlers.paneCall({ view: 'main', method: 'Page.reload', params: { live: true } });
  assert.equal(await leave(), false);
  await wait(200);
  attended = true;
  window.emit('focus');
  await until('Stay preserves a live reload waiting for focus', () => left.length === 7);
  await wait(200);
  goes = true;
  attended = false;
  await load('main', `http://${host}/alone`);

  // Words looked for, by the keys the page leaves.
  // A page hears keys only when it has the focus, which this run never takes from anybody.
  await page.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  const key = async (keyCode, modifiers = []) => {
    here().sendInputEvent({ type: 'keyDown', keyCode, modifiers });
    here().sendInputEvent({ type: 'keyUp', keyCode, modifiers });
    await wait(150);
  };
  // Chromium drops the keys of a page that has not drawn yet.
  const drawn = () => now()('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 200))))');
  await drawn();
  await key('F', ['control']);
  const bar = await until('the bar', card);
  const tall = () => window.contentView.children.find((view) => view.webContents === bar)?.getBounds().height ?? 0;
  await until('the bar at its height', () => tall() > 30 && tall() < 80);
  await bar.executeJavaScript('const field = document.querySelector("input"); field.value = "apple"; field.dispatchEvent(new Event("input"))');
  const count = (text) => until(`${text} of the bar`, () => bar.executeJavaScript(`document.querySelector("output").textContent === ${JSON.stringify(text)}`));
  await count('1 of 2');
  await bar.executeJavaScript('document.getElementById("next").click()');
  await count('2 of 2');
  await bar.executeJavaScript('document.getElementById("close").click()').catch(() => {});
  await until('the bar went', async () => !(await card()));
  await now()('addEventListener("keydown", (event) => event.preventDefault())');
  await key('F', ['control']);
  await wait(600);
  assert.equal(await card(), null, 'a page that takes the key keeps it');
  assert.equal(await now()('typeof faberKey'), 'undefined', 'and cannot press the browser\'s');
  news.length = 0;
  await key('F5');
  assert.deepEqual(news.filter(({ kind }) => kind === 'key'), [{ kind: 'key', key: 'reload' }]);
  console.log('keys: ok');

  // The right button.
  for (const button of ['mouseDown', 'mouseUp']) here().sendInputEvent({ type: button, x: 300, y: 300, button: 'right', clickCount: 1 });
  const menu = await until('the menu', () => menus.at(-1));
  assert.deepEqual(menu.map((item) => item.label ?? '-'), ['Back', 'Forward', 'Reload', '-', 'Find…', 'Print…']);
  assert.equal(menu[0].enabled, true);
  console.log('menu: ok');

  // A paper.
  await paneLoad({ view: 'main', url: `http://${host}/paper` });
  await until('the paper', () => here().mainFrame.framesInSubtree.some((frame) => frame.url.startsWith('chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/')));
  await wait(500);
  const viewer = here().mainFrame.framesInSubtree.find((frame) => frame.url.startsWith('chrome-extension://'));
  assert.equal(await viewer.executeJavaScript('!!document.querySelector("pdf-viewer")'), true);
  console.log('paper: ok');

  await paneClose({ view: 'main' });
}

app.whenReady().then(proof).then(() => 0, (error) => {
  console.error(error);
  return 1;
}).then((code) => app.exit(code));
