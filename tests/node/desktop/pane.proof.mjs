// Opens the real desktop app off-screen and drives Faber's browser for real: the person's page, the agent's, a picture of a
// local app, an extension and the agent's own view of the app, on pages this script serves. The pane's rules run in the stub
// engine as they do in the real one. Run by hand: `node tests/node/desktop/pane.proof.mjs`.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { mouseOver } from '../../screen/driver/mouse.ts';
import { end, memory, open, page, root } from './window.proof.mjs';

const asked = [];
const server = createServer((request, response) => {
  asked.push(request.url);
  if (request.url === '/away') return response.writeHead(302, { Location: 'http://blocked.test/secret' }).end();
  if (request.url === '/file') return response.writeHead(200, { 'Content-Disposition': 'attachment; filename="x.txt"' }).end('file');
  if (request.url === '/missing.js') return response.writeHead(404).end();
  // Says something only once it was drawn, as many pages do.
  if (request.url === '/drawn') return response.end('<title>Drawn</title><h1>Not yet</h1><script>requestAnimationFrame(() => requestAnimationFrame(() => { document.querySelector("h1").textContent = "Drawn now"; }))</script>');
  response.writeHead(200, { 'Content-Type': 'text/html' }).end(request.url === '/two'
    ? '<title>Second</title><h1>Second page</h1>'
    : `<title>First</title><style>html { -webkit-app-region: drag; height: 100% }</style><h1>First page</h1><a href="/two">Go on</a><button onclick="this.textContent='Pressed'">Press me</button>
       <input aria-label="Name"><script>document.cookie = 'who=' + (document.cookie || 'nobody'); console.error('broken thing at http://127.0.0.1/x?token=abc');</script><script src="/missing.js"></script>`);
});
await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
const base = `http://127.0.0.1:${server.address().port}`;

const app = await open({ name: 'pane', args: ['--use-fake-device-for-media-stream'], env: { FABER_TEST_DIST: path.join(root, 'tests/node/desktop/fixture-screen') } });
const until = async (what, look, ms = 30_000) => {
  const over = performance.now() + ms;
  for (;;) {
    const value = await look();
    if (value) return value;
    if (performance.now() > over) throw new Error(`never happened: ${what}\n${app.output()}`);
    await wait(50);
  }
};
// Says how far it got, and never waits for ever.
let step = 'opening';
const at = (name) => { step = name; console.log(`${Math.round(performance.now() - app.started)} ms: ${name}`); };
const overdue = setTimeout(() => {
  console.error(`stuck at: ${step}`, app.output());
  app.child.kill();
  process.exit(1);
}, 300_000);
const times = {};
const timed = async (name, work) => {
  const from = performance.now();
  const value = await work();
  times[name] = Math.round(performance.now() - from);
  return value;
};

try {
  const screen = await page(app);
  await until('the screen joined the engine', () => screen.run('typeof ask === "function" && !!document.querySelector("button")'), 60_000);
  const ask = async (command, args = {}) => {
    const { ok, err } = await screen.run(`ask(${JSON.stringify(command)}, ${JSON.stringify(args)})`);
    if (err !== undefined) throw new Error(typeof err === 'string' ? err : JSON.stringify(err));
    return ok;
  };
  const heard = (event) => screen.run(`heard.filter((h) => h.event === ${JSON.stringify(event)}).map((h) => h.payload)`);

  at("The person's page");
  await ask('site_park', { load: 7, boxId: 0 });
  await timed('firstPage', async () => {
    assert.equal(await ask('site_open', { id: 'c1', url: `${base}/` }), true);
    await until('the page finished', async () => (await heard('faber:site')).includes(`${base}/`));
  });
  assert.equal(await ask('site_place', { load: 7, boxId: 1, x: 600, y: 80, width: 600, height: 500 }), true);
  const site = await page(app, base);
  await until('the page took its box', () => site.run('innerWidth === 600 && innerHeight === 500'));
  if (process.platform === 'win32') {
    // The page says it is a title bar. Windows must take it for a page, or a click on it drags Faber's window.
    const mouse = await mouseOver(app.child.pid);
    await until('Windows to take the site for a page', async () => (await mouse.hit([[900, 400]]))[0] === 1, 5000);
    await site.run(`document.body.appendChild(document.createElement('div')).attachShadow({mode:'closed'}).innerHTML =
      '<style>b::before{content:"";position:fixed;inset:0;-webkit-app-region:drag!important;pointer-events:none}</style><b></b>'`);
    await site.run('requestAnimationFrame(() => requestAnimationFrame(() => { window.shadowDrawn = true; }))');
    await until('the shadow tree to draw', () => site.run('window.shadowDrawn'), 5000);
    assert.equal((await mouse.hit([[900, 400]]))[0], 1, 'a shadow tree cannot drag the window');
    mouse.close();
  }
  assert.equal(await site.run('typeof faberShell + typeof process + typeof require'), 'undefinedundefinedundefined');
  assert.doesNotMatch(await site.run('navigator.userAgent'), /Electron|Faber/i);
  assert.match(await site.run('fetch("faber://app/index.html").then(() => "reached", String)'), /TypeError/);
  assert.equal(await site.run('navigator.mediaDevices.getUserMedia({ audio: true }).then(() => "granted", (e) => e.name)'), 'NotAllowedError');
  const errors = await until('the errors came', async () => {
    const list = await ask('site_errors', { id: 'c1' });
    return list.length > 1 && list;
  });
  assert.ok(errors.some((e) => e.text === 'broken thing at 127.0.0.1/x'), JSON.stringify(errors));
  assert.ok(errors.some((e) => e.network && e.text === '/missing.js' && e.at === '404'), JSON.stringify(errors));

  at("It goes nowhere it may not, whoever asks");
  assert.equal(await site.run('window.open("http://127.0.0.1/pop?x=1")'), null);
  for (const away of ['http://blocked.test/', '/away', '/file', 'faber://app/index.html']) {
    step = away;
    await site.run(`location.href = ${JSON.stringify(away)}; 1`);
    await wait(400);
    assert.equal(await site.run('location.pathname + document.title'), '/First', away);
  }
  await assert.rejects(ask('site_go', { id: 'c1', url: 'http://blocked.test/' }), /blockedHost/);

  at("Its keys");
  await site.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 't', code: 'KeyT', windowsVirtualKeyCode: 84, modifiers: 2 });
  times.keyReported = (await until('the key', async () => (await heard('faber:site-key'))[0], 1500).catch(() => 'not by DevTools input'));

  at("Pick mode");
  const picking = ask('site_pick', { id: 'c1', on: true });
  await wait(300);
  const box = await site.run('(() => { const b = document.querySelector("button").getBoundingClientRect(); return { x: b.x + 5, y: b.y + 5 }; })()');
  await site.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...box });
  for (const type of ['mousePressed', 'mouseReleased']) await site.send('Input.dispatchMouseEvent', { type, ...box, button: 'left', clickCount: 1 });
  const pick = await picking;
  assert.equal(pick.picked?.name, 'Press me', JSON.stringify(pick).slice(0, 300));
  assert.equal(await site.run('document.querySelector("button").textContent'), 'Press me', 'the page never got the click');

  at("The page rests while Faber is minimized, and only then");
  const frames = () => site.run('new Promise((done) => { let n = 0; const next = () => { n += 1; requestAnimationFrame(next); }; requestAnimationFrame(next); setTimeout(() => done(n), 1000); })');
  assert.ok(await frames() > 10, 'in sight it draws');
  await screen.run('faberShell.window.minimize()');
  await until('the page rests', async () => (await site.run('document.visibilityState')) === 'hidden', 5000);
  assert.equal(await frames(), 0);

  // From here on Faber stays minimized: the agent's pages draw all the same.
  at("The agent, once the person left the page");
  await ask('site_park', { load: 7, boxId: 1 });
  const { tabs } = await ask('tabs', { id: 'c1' });
  const agent = (request, conversation = 'c1', tab = tabs[0].id) => ask('agent', { conversation, tab, request });
  const opened = await timed('agentOpen', () => agent({ kind: 'open', url: `${base}/` }));
  assert.match(opened.text, /First page/);
  assert.ok(opened.picture > 1000, 'a picture of a page nobody sees');
  assert.match((await agent({ kind: 'click', target: 'Press me' })).text, /Pressed/);
  assert.equal((await agent({ kind: 'type', target: 'Name', text: 'Ana', submit: false })).url, `${base}/`);
  const two = await agent({ kind: 'click', target: 'Go on' });
  assert.equal(two.title, 'Second');
  assert.equal((await agent({ kind: 'back' })).title, 'First');
  const sizes = await agent({ kind: 'sizes', sizes: [{ width: 390, height: 844, scale: 3, screen: 'phone' }, { width: 1440, height: 900, scale: 1, screen: 'pc' }] });
  assert.equal(sizes.looks.length, 2);

  at("A page nobody ever saw draws itself before it is read");
  assert.match((await agent({ kind: 'open', url: `${base}/drawn` }, 'c4', 't1')).text, /Drawn now/);

  at("Another conversation gets a profile of its own");
  const other = await agent({ kind: 'open', url: `${base}/` }, 'c2', 't1');
  assert.equal(other.title, 'First');
  const fresh = await page(app, base);
  assert.equal(await fresh.run('document.cookie'), 'who=nobody', 'no cookie of the first conversation');

  at("A picture of a local app, and none of anything else");
  assert.ok((await timed('capture', () => ask('capture', { url: `${base}/two` }))) > 1000);
  assert.equal(await ask('capture', { url: 'https://example.com/' }), null);
  const used = memory(app);

  at("A page that dies is told once, and the next open is fresh");
  void fresh.send('Page.crash');
  await wait(800);
  await assert.rejects(agent({ kind: 'read' }, 'c2', 't1'), /the page crashed; open it again/);
  assert.match((await agent({ kind: 'open', url: `${base}/two` }, 'c2', 't1')).text, /Second page/);

  at("Extension developer mode");
  const fixture = (enabled) => [{ folder: path.join(root, 'tests', 'node', 'desktop', 'fixture-extension'), enabled }];
  await ask('settings', { extensionDevMode: true, browserExtensions: fixture(true) });
  await ask('site_open', { id: 'c3', url: `${base}/` });
  await until('the extension marked the page', async () => {
    const marked = await page(app, base).catch(() => null);
    const said = await marked?.run('document.documentElement.dataset.fixture ?? ""').catch(() => '');
    marked?.close();
    return said === 'on';
  });
  assert.equal((await ask('site_extensions'))[0].name, 'Fixture');
  // Turned off with the pane closed: the profile is still there, and must not go on running it.
  await ask('site_tab', { id: 'c3', step: 'close', tab: (await ask('tabs', { id: 'c3' })).tabs[0].id });
  await ask('settings', { browserExtensions: fixture(false) });
  await wait(500);
  await ask('site_open', { id: 'c3', url: `${base}/` });
  await wait(700);
  const without = await page(app, base);
  assert.equal(await without.run('document.documentElement.dataset.fixture ?? "none"'), 'none', 'an extension that is off never runs');
  without.close();
  await ask('settings', { extensionDevMode: false });
  await wait(500);
  await ask('site_open', { id: 'c3', url: `${base}/` });
  await wait(700);
  const plainPage = await page(app, base);
  assert.equal(await plainPage.run('document.documentElement.dataset.fixture ?? "none"'), 'none', 'the usual profile runs no extension');
  assert.equal(await plainPage.run('document.cookie'), 'who=nobody');

  at("The agent's own view of the app");
  const control = (input, conversation = 'c1') => ask('agent', { conversation, tab: 't1', request: { kind: 'app', input: { app: 'faber-test', ...input } } });
  const seen = await timed('appView', () => control({ action: 'read' }));
  assert.match(seen.text, /Seen by the agent of c1/);
  assert.doesNotMatch(seen.text, /Secret/, 'a password field is never listed');
  assert.ok(seen.picture > 1000);
  const [, number] = /(\d+) BUTTON Count/.exec(seen.text);
  assert.equal((await control({ action: 'click', ref: Number(number) })).title, 'Clicked 1');
  assert.equal(await screen.run('document.title'), 'Fixture screen', 'the person\'s own screen was never touched');
  await assert.rejects(control({ action: 'click', ref: 999 }), /read again/);
  await assert.rejects(control({ action: 'read' }, 'c2'), /close an app session first/);
  assert.deepEqual(JSON.parse((await control({ action: 'mic' })).text), { microphone: 'NotAllowedError', camera: 'NotAllowedError' });
  await ask('say', { payload: { type: 'message', conversationId: 'c1', message: { status: 'done' } } });
  await wait(300);
  assert.match((await control({ action: 'read' }, 'c2')).text, /the agent of c2/, 'the end of an answer closed the first one');

  assert.ok(!asked.some((url) => url.includes('secret')));
  console.log(JSON.stringify({ times, privateMbWithTwoPages: used.total, processes: used.rows }, null, 1));
  void screen.run('faberShell.window.close()').catch(() => {});
  assert.equal(await end(app), 0);
  if (app.output().trim()) console.log(app.output().trim());
} catch (error) {
  console.error(error, app.output());
  process.exitCode = 1;
}
clearTimeout(overdue);
if (app.running()) app.child.kill();
// The views' connections would keep this process waiting.
process.exit();
