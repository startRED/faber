// How the real desktop app ends when something goes wrong, off-screen, on data of its own: an engine that dies, one that
// refuses the data folder, the page of the screen's checks, and a start at login. Hidden, Faber ends with a code instead of its
// message, which nobody would see. Run by hand: `node tests/node/desktop/ends.proof.mjs`.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { end, endSession, open, page, root, small } from './window.proof.mjs';

const env = { FABER_TEST_DIST: path.join(root, 'tests/node/desktop/fixture-screen') };
const startup = (app) => readFileSync(path.join(app.data, 'startup.log'), 'utf8');
const LIMIT = 120_000;
const until = async (what, look) => {
  for (const over = performance.now() + LIMIT; !(await look()); await wait(50)) {
    if (performance.now() > over) throw new Error(`never happened: ${what}`);
  }
};
const ready = (screen) => until('the screen joined the engine', () => screen.run('typeof ask === "function" && !!document.querySelector("button")').catch(() => false));
/** Opens the app, does `work` on it and leaves nothing running. */
async function run(name, options, work) {
  const app = await open({ name, ...options, env: { ...env, ...options.env } });
  const overdue = setTimeout(() => app.child.kill(), 2 * LIMIT);
  try {
    await work(app);
    console.log(`${name}: ok`);
  } catch (error) {
    console.error(`${name}:`, error, app.output());
    process.exitCode = 1;
  } finally {
    clearTimeout(overdue);
    if (app.running()) app.child.kill();
    await app.ended;
  }
}

await run('engine-dies', {}, async (app) => {
  const screen = await page(app);
  await ready(screen);
  void screen.run('ask("crash")').catch(() => {});
  assert.equal(await end(app), 1);
  assert.match(startup(app), /engine engine 7/);
});
await run('engine-refuses', { env: { FABER_STUB_REFUSE: '1' } }, async (app) => {
  assert.equal(await end(app), 1);
  assert.match(startup(app), /refused link/);
  assert.ok(!startup(app).includes(app.data), 'no path of the person in a log');
});
const report = path.join(process.env.FABER_PROOF_DIR ?? 'F:/wt/ts-tmp/desktop', 'data', 'checks.json');
rmSync(report, { force: true });
await run('checks', { env: { FABER_CHECKS_OUT: report, FABER_CHECKS_FILTER: 'one' } }, async (app) => {
  const screen = await page(app, 'faber://app/index.html?checks');
  assert.equal(await screen.run('window.__faberChecksFilter'), 'one');
  void screen.run('faberShell.invoke("report_checks", { json: "{\\"passed\\":1}" })').catch(() => {});
  assert.equal(await end(app), 0);
  assert.equal(readFileSync(report, 'utf8'), '{"passed":1}');
});
rmSync(report, { force: true });
await run('login', { args: ['--autostart'], env: { FABER_CHECKS_OUT: report } }, async (app) => {
  await until('the report', () => existsSync(report) || assert.ok(app.running()));
  assert.deepEqual(JSON.parse(readFileSync(report, 'utf8')), { windowCount: 0 });
  rmSync(report);
  assert.equal((await fetch(`http://127.0.0.1:${app.port}/json/list`).then((r) => r.json())).length, 0);
});

// Windows signs out, or an installer opened by hand needs the files: with the window open, and with only the tray.
for (const [name, how, args] of [['signing-out', [], []], ['installing', ['-Installer'], []], ['signing-out-in-tray', [], ['--autostart']]]) {
  await run(name, { args, env: args.length ? { FABER_CHECKS_OUT: report } : {} }, async (app) => {
    if (args.length) {
      await until('the report', () => existsSync(report));
      rmSync(report);
      // Another program asks Faber to close, as `taskkill` does with no `/F`: it stays, and still hears the end after that.
      execFileSync(`${small.SystemRoot}\\System32\\taskkill.exe`, ['/PID', String(app.child.pid)], { stdio: 'ignore' });
      await wait(1000);
      assert.ok(app.running(), 'Faber stays in the tray');
    } else {
      const screen = await page(app);
      await ready(screen);
      await screen.run('localStorage.setItem("typed", "just now")');
    }
    console.log(`${name}: ${await endSession(app, ...how)}`);
    assert.equal(await end(app), 0);
    assert.ok(existsSync(path.join(app.data, 'saved')), 'the engine saved before the end');
    const [said] = startup(app).match(/session-end .*/) ?? [];
    console.log(said);
    assert.match(said, /saved/);
  });
  if (!args.length) {
    await run(name, { keep: true }, async (app) => {
      const screen = await page(app, 'faber://app/index.html');
      await ready(screen);
      assert.equal(await screen.run('localStorage.getItem("typed")'), 'just now', 'and the screen\'s own words too');
      void screen.run('faberShell.window.close()').catch(() => {});
      assert.equal(await end(app), 0);
    });
  }
}

// What Faber 2.0 and the Electron 1.0 kept in their windows and nowhere else, over the first and the second start.
const place = path.resolve(process.env.FABER_PROOF_DIR ?? 'F:/wt/ts-tmp/desktop');
const data = path.join(place, 'data', 'drafts');
rmSync(data, { recursive: true, force: true });
const [two, one] = [path.join(data, 'webview-tauri2', 'EBWebView', 'Default'), path.join(data, 'webview')];
for (const [folder, origin, words] of [[two, 'http://tauri.localhost', 'from two'], [one, 'faber://app', 'from one']]) {
  mkdirSync(folder, { recursive: true });
  const seeded = spawnSync(path.join(root, 'node_modules/electron/dist/electron.exe'), [path.join(import.meta.dirname, 'seed-drafts.mjs')], {
    encoding: 'utf8', timeout: 30_000, env: { ...small, SEED: JSON.stringify({ folder, origin, words }) },
  });
  assert.equal(seeded.status, 0, seeded.stderr);
}
const files = () => [two, one].flatMap((folder) => readdirSync(folder, { recursive: true }).map((name) => `${name} ${statSync(path.join(folder, String(name))).mtimeMs}`)).sort();
const before = files();
const picture = `new Promise((done, fail) => { const opening = indexedDB.open('faber.unsent', 1); opening.onerror = fail; opening.onsuccess = () => {
  const asked = opening.result.transaction('attachments').objectStore('attachments').get('chat'); asked.onsuccess = () => asked.result.images[0].bytes.text().then(done); }; })`;
for (const start of ['first', 'second']) {
  await run('drafts', { keep: true }, async (app) => {
    // The move has a blank page of the same origin open meanwhile.
    const screen = await page(app, 'faber://app/index.html');
    await ready(screen);
    assert.equal(await screen.run('localStorage.getItem("faber.unsent.chat")'), start === 'first' ? 'from two' : 'typed since');
    assert.equal(await screen.run(picture), 'from two picture');
    const log = readFileSync(path.join(app.data, 'startup.log'), 'utf8');
    assert.equal(log.match(/drafts-moved/g)?.length, 1, `the drafts move once: ${log}`);
    const exported = await screen.run('faberShell.invoke("legacy_draft_export", { completed: [] })');
    assert.deepEqual([exported.drafts[0].text, atob(exported.drafts[0].attachments.images[0].bytes), exported.incomplete], ['from one', 'from one picture', false]);
    await screen.run('localStorage.setItem("faber.unsent.chat", "typed since")');
    void screen.run('faberShell.window.close()').catch(() => {});
    assert.equal(await end(app), 0);
  });
}
assert.deepEqual(files(), before, 'the old profiles are as they were');
process.exit();
