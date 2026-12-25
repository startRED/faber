// TEMPORARY, only on a check branch: one part of the repeated update at a time, again and again, until this machine goes silent.
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, openSync, readFileSync, rmSync, readdirSync } from 'node:fs';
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
const holds = path.join(RUNNER_TEMP, 'holders.log');
const powershell = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.resolve('scripts/holders.ps1'), '-File', exe];
if (PART !== 'restart') { spawn('powershell.exe', [...powershell, '-Out', holds], { stdio: ['ignore', openSync(path.join(RUNNER_TEMP, 'watcher.txt'), 'a'), openSync(path.join(RUNNER_TEMP, 'watcher.txt'), 'a')], windowsHide: true }).unref();
  for (let i = 0; !existsSync(holds) && i < 600; i += 1) await wait(100);
  did(`the watcher: ${existsSync(holds) ? 'works' : readFileSync(path.join(RUNNER_TEMP, 'watcher.txt'), 'utf8')}`); }
/** Until nobody has had Faber's program open for a while. */
const free = async () => {
  for (let since = null, i = 0; i < 1200; i += 1) {
    const last = readFileSync(holds, 'utf8').trim().split('\n').at(-1) ?? '';
    if (/holds: (no file)?\s*$/.test(last)) { since ??= Date.now(); if (Date.now() - since > 1500) return; } else since = null;
    await wait(50);
  }
  did('somebody still has it open after a minute');
};
const reader = () => spawn(process.execPath, ['-e', 'require("fs").openSync(process.argv[1], "r"); setInterval(() => {}, 1000)', exe], { stdio: 'ignore' });
const until = Date.now() + 10 * 60_000;
const setup = (what, program) => { did(`${what}: starts`); did(`${what}: ${run(program, ['/S'])}`); };
const openAndEnd = async () => { open(); did('opened'); await wait(4000); did('ends every Faber'); did(`ended every Faber: ${end()}`); await wait(1000); clear(); did('removed the data'); };
const parts = {
  // A program that only reads faber.exe while an installer runs over it: is it ended?
  async holder() {
    for (const [name, program] of [['2.0', two], ['the new one', next]]) {
      setup(name, program); await free();
      const child = reader(); await wait(1500);
      did(`${name}: a program that only reads faber.exe runs: ${child.exitCode === null && child.signalCode === null}`);
      setup(`${name} over itself`, program); await wait(500);
      did(`${name}: IT STILL RUNS: ${child.exitCode === null && child.signalCode === null} (${child.exitCode} ${child.signalCode})`);
      child.kill(); await wait(1000);
    }
  },
  async watch() { await parts.install(); },
  // The same, but no installer starts while somebody else has Faber's program open.
  async wait() { await free(); setup('2.0', two); await free(); setup('the new one', next); await openAndEnd(); },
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
