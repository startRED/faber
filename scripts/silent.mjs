// TEMPORARY, only on a check branch: one part of the repeated update at a time, again and again, until this machine goes silent.
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync, rmSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { calling } from './package-run.mjs';
const { APPDATA, LOCALAPPDATA, RUNNER_TEMP, SystemRoot, PART } = process.env;
const did = (text) => appendFileSync(path.join(RUNNER_TEMP, 'tries.log'), `${new Date().toISOString()} did: ${text}\n`);
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const run = (program, args) => { const r = spawnSync(program, args, { windowsHide: true, encoding: 'utf8', timeout: 180_000 }); return r.status ?? `${r.error}`; };
const two = path.join(RUNNER_TEMP, 'two.exe');
const next = path.resolve('signed', readdirSync('signed').find((name) => name.endsWith('setup.exe')));
const exe = path.join(LOCALAPPDATA, 'Faber/faber.exe');
const data = path.join(APPDATA, 'Faber');
const cli = path.join(LOCALAPPDATA, 'Faber/bin/faber.exe');
const end = () => run('taskkill.exe', ['/F', '/IM', 'faber.exe', '/IM', 'msedgewebview2.exe']);
const clear = () => { for (const f of [data, path.join(LOCALAPPDATA, 'io.github.startred.faber')]) rmSync(f, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); };
const open = () => spawn(exe, ['--autostart'], { detached: true, stdio: 'ignore' }).unref();
const until = Date.now() + 21 * 60_000;
const parts = {
  // Both installers and the new Faber, no address, no certificate, no callers.
  async install() {
    did(`2.0 over it: ${run(two, ['/S'])}`);
    did(`the new one over it: ${run(next, ['/S'])}`);
    open(); await wait(4000);
    did(`ended every Faber: ${end()}`);
    await wait(1000); clear(); did('removed the data');
  },
  // Only the machine's own settings that the proof changes; no Faber at all.
  async feed() {
    const pfx = path.join(RUNNER_TEMP, 'feed.pfx');
    did(`certificate: ${run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
      $cert = New-SelfSignedCertificate -DnsName 'github.com' -Type SSLServerAuthentication -CertStoreLocation 'Cert:\\LocalMachine\\My'
      Export-Certificate -Cert $cert -FilePath '${pfx}.cer' | Out-Null
      Import-Certificate -FilePath '${pfx}.cer' -CertStoreLocation 'Cert:\\LocalMachine\\Root' | Out-Null`])}`);
    const hosts = path.join(SystemRoot, 'System32/drivers/etc/hosts');
    const before = readFileSync(hosts);
    appendFileSync(hosts, '\r\n127.0.0.1 github.com\r\n');
    did(`hosts changed, names emptied: ${run('ipconfig.exe', ['/flushdns'])}`);
    await wait(5000);
    writeFileSync(hosts, before);
    did('hosts put back');
    await wait(2000);
  },
  // The new Faber opened, asked without a pause, and ended.
  async calls() {
    if (!parts.ready) { did(`installed: ${run(next, ['/S'])}`); parts.ready = true; }
    const callers = calling(cli, ['--json', '--no-start', '--data', data, 'status'], process.env);
    open(); await wait(8000);
    did(`called ${JSON.stringify(await callers.stop())}`);
    did(`ended every Faber: ${end()}`);
    await wait(1000); clear(); did('removed the data');
  },
  // Shows whether a machine that starts again would have been seen.
  async restart() { await wait(60_000); did('starts again'); run('shutdown.exe', ['/r', '/f', '/t', '0']); await wait(600_000); },
};
for (let i = 1; Date.now() < until; i += 1) { did(`==== ${PART} ${i}`); await parts[PART](); }
console.log(readFileSync(path.join(RUNNER_TEMP, 'tries.log'), 'utf8').slice(-3000));
