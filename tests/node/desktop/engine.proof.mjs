// The real desktop app on the real engine, off-screen: a picture of a chat's folder is drawn in the window through a grant
// that ends with its view, a page opens in Faber's browser, and a data folder Faber may not open ends the start. Home, PATH and
// data are all in the proof's own folder. Run by hand: `node tests/node/desktop/engine.proof.mjs`.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { end, endSession, memory, open, page, root } from './window.proof.mjs';

const place = path.resolve(process.env.FABER_PROOF_DIR ?? 'F:/wt/ts-tmp/desktop');
const home = path.join(place, 'home');
const [work, data] = [path.join(home, 'pictures'), path.join(place, 'data', 'engine')];
const [roaming, local] = ['Roaming', 'Local'].map((name) => path.join(home, 'AppData', name));
rmSync(home, { recursive: true, force: true });
rmSync(`${data}-chat-work`, { recursive: true, force: true });
for (const folder of [work, roaming, local]) mkdirSync(folder, { recursive: true });
writeFileSync(path.join(work, 'dot.png'), readFileSync(path.join(root, 'assets/tray-32.png')));
const system = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
const env = {
  FABER_ENGINE_ENTRY: '', FABER_TEST_DIST: path.join(root, 'tests/node/desktop/fixture-screen'),
  HOME: home, USERPROFILE: home, APPDATA: roaming, LOCALAPPDATA: local, PATH: system, Path: system,
};
const server = createServer((_request, response) => response.writeHead(200, { 'Content-Type': 'text/html' }).end('<title>Shop</title><h1>Cart</h1>'));
await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
const site = `http://127.0.0.1:${server.address().port}/`;

const joined = async (of, screen) => {
  for (const over = performance.now() + 120_000; !(await screen.run('typeof ask === "function" && !!document.querySelector("button")').catch(() => false)); await wait(50)) {
    if (!of.running() || performance.now() > over) throw new Error(`the screen never joined the engine\n${of.output()}`);
  }
};
const app = await open({ name: 'engine', env });
const overdue = setTimeout(() => app.child.kill(), 240_000);
try {
  const screen = await page(app, 'faber://app/index.html', 60_000);
  await joined(app, screen);
  const ask = async (command, args = {}) => {
    const { ok, err } = await screen.run(`ask(${JSON.stringify(command)}, ${JSON.stringify(args)})`);
    if (err !== undefined) throw new Error(`${command}: ${JSON.stringify(err)}`);
    return ok;
  };
  console.log(`${Math.round(performance.now() - app.started)} ms: the engine answered`);

  const { id } = await ask('chat_folder', { scratch: false, path: work });
  const lease = await ask('media_enter', { id });
  const token = await ask('media_grant', { id, path: 'dot.png' });
  const drawn = () => screen.run(`new Promise((done) => { const img = new Image(); img.onload = () => done(img.naturalWidth); img.onerror = () => done('refused'); img.src = 'faber-media://localhost/${token}?' + Math.random(); })`);
  const bare = () => screen.run(`new Promise((done) => { const img = new Image(); img.onload = () => done(img.naturalWidth); img.onerror = () => done('refused'); img.src = 'faber-media://localhost/${token}'; })`);
  assert.equal(await bare(), 32, 'the picture is drawn');
  assert.equal(await drawn(), 'refused', 'only the address that was granted');
  await assert.rejects(ask('media_grant', { id, path: '../secret.png' }), /error\.media/);
  await ask('media_leave', { lease });
  assert.match(JSON.stringify(await ask('media_grant', { id, path: 'dot.png' }).catch(String)), /error\.media\.closed/);

  const [project] = await ask('open_folders', { paths: [work, path.join(home, 'missing')] });
  assert.equal(path.basename(project.path), 'pictures', 'a folder becomes a project, one that is gone is left out');

  await ask('site_park', { load: 1, boxId: 0 });
  assert.equal(await ask('site_open', { id, url: site }), true);
  assert.equal(await ask('site_place', { load: 1, boxId: 1, x: 100, y: 80, width: 600, height: 500 }), true);
  let seen;
  for (let tries = 0; tries < 60 && seen?.page?.title !== 'Shop'; tries++) {
    await wait(100);
    seen = await ask('test_site_probe', { capture: true });
  }
  assert.deepEqual([seen.shown, seen.owner, seen.page?.text, seen.private], [true, id, 'Cart', true]);
  assert.deepEqual([seen.x, seen.y, seen.width, seen.height].map((n) => Math.round(n / seen.scale)), [100, 80, 600, 500]);
  assert.ok(seen.picture.length > 1000);
  await ask('test_site_refuse_once');
  assert.equal(await ask('site_go', { id, url: site }), false);
  assert.match((await ask('test_app_control', { input: { app: 'faber-test', action: 'read' } })).text, /Seen by/);

  const used = memory(app);
  console.log(JSON.stringify({ privateMb: used.total, processes: used.rows.map(({ kind, private: own }) => `${kind} ${own}`) }));
  void screen.run('faberShell.window.close()').catch(() => {});
  assert.equal(await end(app), 0);
  console.log('engine: ok');

  // Windows signs out with a page open: the engine still ends by itself, though this process answers it nothing meanwhile.
  const signing = await open({ name: 'engine', env, keep: true });
  try {
    const again = await page(signing, 'faber://app/index.html', 60_000);
    await joined(signing, again);
    await again.run(`ask('site_park', { load: 1, boxId: 0 }).then(() => ask('site_open', ${JSON.stringify({ id, url: site })})).then(() => ask('site_place', { load: 1, boxId: 1, x: 100, y: 80, width: 600, height: 500 }))`);
    console.log(await endSession(signing));
    assert.equal(await end(signing), 0);
    const [said] = readFileSync(path.join(data, 'startup.log'), 'utf8').match(/session-end .*/) ?? [];
    console.log(said);
    assert.match(said, /saved/);
  } finally {
    if (signing.running()) signing.child.kill();
  }

  // The chats' folder without the data folder that names it: Faber never takes it for its own.
  const refused = await open({ name: 'engine', env });
  assert.equal(await Promise.race([refused.ended, wait(60_000, 'late')]), 1);
  assert.match(readFileSync(path.join(data, 'startup.log'), 'utf8'), /refused .*leftover/);
  console.log('refusal: ok');
} catch (error) {
  console.error(error, app.output().slice(-3000));
  process.exitCode = 1;
}
clearTimeout(overdue);
if (app.running()) app.child.kill();
for (const folder of [home, data, `${data}-chat-work`]) rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
process.exit();
