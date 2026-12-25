// Faber as a person has it: its own folders, one instance, its messages on the screen. That is no run for anybody's computer,
// so it only goes on a hosted machine that has no Faber: `node tests/node/desktop/person.proof.mjs`. FABER_PROOF_PROGRAM is a
// packed Faber to try instead of this checkout, built to hear the test variables (an installed one ignores them).
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { parkedPagesDraw } from './parked.mjs';
import { endSession, freePort, page, root } from './window.proof.mjs';

const data = path.join(process.env.APPDATA ?? '', 'Faber');
if (process.env.GITHUB_ACTIONS !== 'true' || existsSync(data)) throw new Error('only on a hosted machine with no Faber');
const { SystemRoot, APPDATA, LOCALAPPDATA, USERPROFILE, TEMP, TMP } = process.env;
const packed = process.env.FABER_PROOF_PROGRAM;
const program = packed ?? path.join(root, 'node_modules/electron/dist/electron.exe');
const port = await freePort();
const stub = path.join(root, 'tests/node/desktop/stub-engine.ts');

function start(env = {}) {
  const child = spawn(program, packed ? [] : [root], { stdio: 'inherit', env: {
    SystemRoot, windir: SystemRoot, SystemDrive: 'C:', ComSpec: `${SystemRoot}\\System32\\cmd.exe`, APPDATA, LOCALAPPDATA, USERPROFILE, TEMP, TMP, PATH: `${SystemRoot}\\System32;${SystemRoot}`,
    FABER_CDP_PORT: String(port), FABER_TEST_DIST: path.join(root, 'tests/node/desktop/fixture-screen'), ...env,
  } });
  let code;
  const ended = new Promise((done) => child.once('exit', (now) => done((code = now))));
  return { child, port, ended, running: () => code === undefined, output: () => '' };
}
/** The programs of Faber that are no part of another one. */
const mains = () => execFileSync('powershell', ['-NoProfile', '-Command', "Get-CimInstance Win32_Process -Filter \"Name='${path.basename(program)}'\" | ? { $_.CommandLine -notmatch '--type=' } | % { $_.ProcessId }"], { encoding: 'utf8' })
  .split(/\s+/).filter(Boolean).map(Number);
const until = async (what, look, ms = 60_000) => {
  for (const over = performance.now() + ms; !(await look()); await wait(100)) if (performance.now() > over) throw new Error(`never happened: ${what}`);
};
const joined = async (app) => {
  const screen = await page(app, 'faber://app/index.html');
  await until('the screen joined the engine', () => screen.run('typeof ask === "function" && !!document.querySelector("button")').catch(() => false));
  return screen;
};
const log = () => readFileSync(path.join(data, 'startup.log'), 'utf8');
const within = (app, ms, what) => Promise.race([app.ended, wait(ms).then(() => { throw new Error(what); })]);

try {
  // The engine breaks with words not sent, and the person opens Faber by its icon instead of the message's button.
  const first = start({ FABER_ENGINE_ENTRY: stub });
  const screen = await joined(first);
  // With the window open and the switches a person's Faber has.
  await parkedPagesDraw(async (command, args = {}) => {
    const { ok, err } = await screen.run(`ask(${JSON.stringify(command)}, ${JSON.stringify(args)})`);
    if (err !== undefined) throw new Error(typeof err === 'string' ? err : JSON.stringify(err));
    return ok;
  }, 'faber-live');
  console.log('pages out of sight draw themselves: ok');
  await screen.run('localStorage.setItem("typed", "just now")');
  void screen.run('ask("crash")').catch(() => {});
  await until('Faber told of the engine', () => /engine engine 7/.test(log()));
  await wait(2000);
  assert.ok(first.running(), 'the message is up');
  const second = start({ FABER_ENGINE_ENTRY: stub });
  assert.equal(await within(second, 20_000, 'a second Faber stayed beside the first'), 0);
  await within(first, 20_000, 'the first Faber did not open again');
  const again = await joined({ port, running: () => true, output: () => '' });
  assert.equal(await again.run('localStorage.getItem("typed")'), 'just now');
  assert.equal(mains().length, 1, 'one Faber');
  console.log('opened again after the engine broke: ok');
  for (const pid of mains()) process.kill(pid);
  await until('it ended', () => mains().length === 0);

  // The real engine marks its run; the end of the session takes the mark away, or the next start tells of a crash.
  const marker = path.join(data, 'running.marker');
  const real = start();
  await until('the run is marked', () => existsSync(marker));
  await page(real, 'faber://app/index.html');
  console.log(await endSession(real));
  assert.equal(await within(real, 20_000, 'Faber did not end with the session'), 0);
  assert.ok(!existsSync(marker), 'the run ended cleanly');
  assert.match(log(), /session-end \S* ?saved/);
  console.log('the end of the session: ok');
} finally {
  for (const pid of mains()) process.kill(pid);
}
process.exit(0);
