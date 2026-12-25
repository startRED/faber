// How the real desktop app ends when something goes wrong, off-screen, on data of its own: an engine that dies, one that
// refuses the data folder, the page of the screen's checks, and a start at login. Hidden, Faber ends with a code instead of its
// message, which nobody would see. Run by hand: `node tests/node/desktop/ends.proof.mjs`.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { end, open, page, root } from './window.proof.mjs';

const env = { FABER_TEST_DIST: path.join(root, 'tests/node/desktop/fixture-screen') };
const startup = (app) => readFileSync(path.join(app.data, 'startup.log'), 'utf8');
/** Opens the app, does `work` on it and leaves nothing running. */
async function run(name, options, work) {
  const app = await open({ name, ...options, env: { ...env, ...options.env } });
  const overdue = setTimeout(() => app.child.kill(), 40_000);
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
  while (!(await screen.run('typeof ask === "function" && !!document.querySelector("button")'))) await wait(50);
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
  while (!existsSync(report)) {
    assert.ok(app.running());
    await wait(50);
  }
  assert.deepEqual(JSON.parse(readFileSync(report, 'utf8')), { windowCount: 0 });
  assert.equal((await fetch(`http://127.0.0.1:${app.port}/json/list`).then((r) => r.json())).length, 0);
});
process.exit();
