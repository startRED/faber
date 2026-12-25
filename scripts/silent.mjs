// TEMPORARY, only on a check branch: one part of the repeated update at a time, again and again, until this machine goes silent.
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync, rmSync, readdirSync } from 'node:fs';
import path from 'node:path';
const { APPDATA, LOCALAPPDATA, RUNNER_TEMP, PART } = process.env;
const did = (text) => appendFileSync(path.join(RUNNER_TEMP, 'tries.log'), `${new Date().toISOString()} did: ${text}\n`);
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const run = (program, args) => { const r = spawnSync(program, args, { windowsHide: true, encoding: 'utf8', timeout: 180_000 }); return r.status ?? `${r.error}`; };
const two = path.join(RUNNER_TEMP, 'two.exe');
const next = path.resolve('signed', readdirSync('signed').find((name) => name.endsWith('setup.exe')));
const exe = path.join(LOCALAPPDATA, 'Faber/faber.exe');
const end = () => run('taskkill.exe', ['/F', '/IM', 'faber.exe', '/IM', 'msedgewebview2.exe']);
const clear = () => { for (const [folder, mine] of [[APPDATA, /^Faber/], [LOCALAPPDATA, /^io\.github\.startred\.faber$/]]) for (const name of readdirSync(folder)) if (mine.test(name)) rmSync(path.join(folder, name), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); };
const open = () => spawn(exe, ['--autostart'], { detached: true, stdio: 'ignore' }).unref();
const until = Date.now() + 10 * 60_000;
const setup = (what, program) => { did(`${what}: starts`); did(`${what}: ${run(program, ['/S'])}`); };
const openAndEnd = async () => { open(); did('opened'); await wait(4000); did('ends every Faber'); did(`ended every Faber: ${end()}`); await wait(1000); clear(); did('removed the data'); };
const parts = {
  // Both, one over the other, the new one opened.
  async install() { setup('2.0', two); setup('the new one', next); await openAndEnd(); },
  // The new Faber is never on this machine.
  async two() { setup('2.0', two); await openAndEnd(); },
  // 2.0 is never on this machine.
  async new() { setup('the new one', next); await openAndEnd(); },
  // The new Faber installed once, then only opened and ended.
  async kill() { if (!parts.ready) { setup('the new one', next); parts.ready = true; } await openAndEnd(); },
  // Both installers, nothing ever opened.
  async files() { setup('2.0', two); setup('the new one', next); await wait(1000); clear(); did('removed the data'); },
  // Shows whether a machine that starts again would have been seen.
  async restart() { await wait(60_000); did('starts again'); run('shutdown.exe', ['/r', '/f', '/t', '0']); await wait(600_000); },
};
for (let i = 1; Date.now() < until; i += 1) { did(`==== ${PART} ${i}`); await parts[PART](); }
console.log(readFileSync(path.join(RUNNER_TEMP, 'tries.log'), 'utf8').slice(-3000));
