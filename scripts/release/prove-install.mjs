// Proves the Windows installer (docs/dev/windows-installer.md) with the real app: from nothing, over a real Faber 2.0
// through 2.0's own updater, both open at once, a failed install, this Faber's own updates, going back to 2.0, and the
// uninstall. It also measures both on the same machine.
//
//   node scripts/release/prove-install.mjs --build   builds the installers the proof uses, with a key made for this run
//   node scripts/release/prove-install.mjs           runs it: only on a fresh GitHub-hosted Windows, since both Fabers share the
//                                            person's own folders and registry keys
//
// 2.0 trusts only the owner's key, which this never looks for. The proof changes the public key inside its installed copy
// of the public 2.0.0 for its own, byte for byte of the same length; nothing else of 2.0 is touched.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, createPrivateKey, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { appendFileSync, copyFileSync, cpSync, createReadStream, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { freemem } from 'node:os';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { folderHeld, programsNamed } from '../../src/native/index.ts';
import { dist } from '../dist.mjs';
import { exerciseInstall } from './probe-install.mjs';
import { calling, closeWindow, consoles, eventually, faber, holdersOf, onScreen, powershell, processesOf, standIn } from './package-run.mjs';

assert.equal(process.platform, 'win32');
const root = path.resolve(import.meta.dirname, '../..');
const made = path.join(root, 'dist-installer');
const keyFile = path.join(made, 'proof-key.json');
const GOOD = '2.1.0';
const BAD = '2.0.9';
const NEXT = '2.1.2';
const TWO = { version: '2.0.0', sha256: '5e80e47bdea8e55f14f8cd7f5c8ddea22d6a195d8970f9f406f0639fa1dc8142' };
const REAL_KEY = 'dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDZFN0Q4QTY3QzlFMEI1MjIKUldRaXRlREpaNHA5YmdtQ0ZoNHJoMnJpOGJBWWNIWEtDK3R1QXF4YmY2UGpYd2VhZk5OcENHOTYK';
const asset = (version) => `Faber_${version}_x64-setup.exe`;

async function build() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const id = randomBytes(8);
  const line = Buffer.concat([Buffer.from('Ed'), id, publicKey.export({ format: 'der', type: 'spki' }).subarray(12)]).toString('base64');
  const shown = Buffer.from(id).reverse().toString('hex').toUpperCase();
  const pub = Buffer.from(`untrusted comment: minisign public key: ${shown}\n${line}\n`).toString('base64');
  assert.equal(pub.length, REAL_KEY.length);
  mkdirSync(made, { recursive: true });
  const sizes = {};
  // The one that is measured is compressed as a release is; the others only have to install.
  for (const [version, define] of [[GOOD, []], [NEXT, ['FAST', 'DIE_ONCE']], [BAD, ['FAST', 'FAIL_AFTER_SWAP']]]) {
    const { installer, megabytes, installedMegabytes } = await dist({ version, define, key: pub });
    sizes[version] = { downloadMB: Math.round(megabytes), installedMB: Math.round(installedMegabytes) };
    console.log(path.basename(installer), sizes[version]);
  }
  writeFileSync(keyFile, JSON.stringify({ pub, id: id.toString('hex'), pem: privateKey.export({ format: 'pem', type: 'pkcs8' }), size: sizes[GOOD] }));
}

const report = { steps: [] };
const reportFile = path.join(process.env.RUNNER_TEMP ?? '', 'faber-proof', 'report.json');
/** Written as it goes: a machine that is lost half way still says how far it came. */
const keep = (more) => {
  Object.assign(report, more, { minutes: Math.round(performance.now() / 6000) / 10, freeMB: Math.round(freemem() / 1e6) });
  writeFileSync(reportFile, JSON.stringify(report, null, 2));
};
const said = (step, detail) => {
  report.steps.push(detail === undefined ? step : { [step]: detail });
  keep();
  console.log(`ok  ${step}${detail === undefined ? '' : `  ${JSON.stringify(detail)}`}`);
};

const run = (file, args, options = {}) => spawnSync(file, args, { windowsHide: true, encoding: 'utf8', timeout: 180_000, ...options });
/** Ends every Faber and 2.0's browser, by name. Never `/T`: a child is found by its parent's number, and Windows gives the number
 * of a program that ended to a new one, so a Faber could pass for the parent of this machine's own agent. */
const endFabers = () => run('taskkill.exe', ['/F', '/IM', 'faber.exe', '/IM', 'msedgewebview2.exe']);
async function prove() {
  assert.ok(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted', 'Only on a fresh GitHub-hosted Windows');
  const { APPDATA, LOCALAPPDATA, RUNNER_TEMP, SystemRoot } = process.env;
  const BUNDLE = 'io.github.startred.faber';
  const data = path.join(APPDATA, 'Faber');
  const profile = path.join(LOCALAPPDATA, BUNDLE);
  // Not the default folder, with a space: 2.0 people choose their own.
  const place = path.join(RUNNER_TEMP, 'my apps', 'Faber');
  const exe = path.join(place, 'faber.exe');
  const work = path.join(RUNNER_TEMP, 'faber-proof');
  const UNINSTALL = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Faber';
  const RUN = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
  const links = [path.join(APPDATA, 'Microsoft/Windows/Start Menu/Programs/Faber.lnk'), path.join(process.env.USERPROFILE, 'Desktop/Faber.lnk')];
  const { pub, id, pem, size } = JSON.parse(readFileSync(keyFile, 'utf8'));
  const secret = createPrivateKey(pem);
  mkdirSync(work, { recursive: true });

  const reg = (key, name) => {
    const result = run('reg.exe', ['query', key, ...(name === '' ? ['/ve'] : ['/v', name])]);
    return result.status === 0 ? /REG_\w+\s+(.*?)\r?\n/.exec(result.stdout)?.[1] : undefined;
  };
  const processes = () => JSON.parse(powershell(`ConvertTo-Json -Compress -InputObject @(Get-CimInstance Win32_Process | Where-Object { $_.Name -like 'faber*.exe' -or $_.Name -like 'Faber-setup*' } | Select-Object ProcessId,ExecutablePath,CommandLine)`) || '[]');
  const world = path.join(work, 'world');
  /** The new Faber where it is installed, and the same place while 2.0 is in it. */
  const here = faber({ folder: place, env: process.env, data });
  /** A copy of the public 2.0.0 that stays when the update replaces the installed one. */
  const older = faber({ folder: path.join(RUNNER_TEMP, 'two', 'Faber'), env: process.env, data });
  const stop = async () => {
    endFabers();
    await eventually('Faber did not end', () => processes().length === 0, 30_000);
  };
  const install = (file, line) => {
    // 2.0's own installer ends every program that has the faber.exe it replaces open, also one that only reads it. This machine's
    // agent reads what was just run, and without it the machine is lost.
    if (path.basename(file) === asset(TWO.version)) for (const old of [exe, path.join(LOCALAPPDATA, 'Faber/faber.exe')]) if (existsSync(old)) holdersOf(old, 60_000);
    const began = performance.now();
    const result = run(file, [line], { windowsVerbatimArguments: true });
    return { code: result.status, ms: Math.round(performance.now() - began) };
  };
  const open = (args = []) => spawn(exe, args, { detached: true, stdio: 'ignore' }).unref();
  const walk = (at, under = '') => readdirSync(path.join(at, under), { withFileTypes: true })
    .flatMap((entry) => (entry.isDirectory() ? walk(at, `${under}${entry.name}/`) : [`${under}${entry.name}`])).sort();
  const digest = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
  const answers = (version, it = here) => eventually(`Faber ${version} did not open`, () => it.ask('status').version === version, 300_000);
  const saved = (id) => JSON.parse(readFileSync(path.join(data, 'conversations', `${id}.json`), 'utf8')).messages.map(({ text }) => text);
  /** What the new Faber's window keeps, read from a copy of its profile by a plain Electron. */
  const drafts3 = () => {
    const copy = path.join(work, 'profile');
    rmSync(copy, { recursive: true, force: true });
    cpSync(path.join(profile, 'window'), copy, { recursive: true });
    const read = run(path.join(root, 'node_modules/electron/dist/electron.exe'), [path.join(root, 'installer/proof/drafts.mjs'), copy]);
    assert.equal(read.status, 0, read.stderr);
    return JSON.parse(read.stdout.trim().split('\n').at(-1));
  };
  /** The titles of a process's visible windows. */
  const windows = (pid) => powershell(`Add-Type -TypeDefinition 'using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
    public static class W { delegate bool Each(IntPtr w, IntPtr p);
      [DllImport("user32.dll")] static extern bool EnumWindows(Each each, IntPtr p); [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr w);
      [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr w, out uint pid);
      [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr w, StringBuilder t, int n); [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
      public static List<string> Of(uint pid) { var all = new List<string>(); EnumWindows((w, p) => { uint by; GetWindowThreadProcessId(w, out by);
        if (by == pid && IsWindowVisible(w)) { var t = new StringBuilder(200); GetWindowText(w, t, 200); all.Add((w == GetForegroundWindow() ? "in front: " : "behind: ") + t); } return true; }, IntPtr.Zero); return all; } }';
    [W]::Of(${pid})`).split(/\r?\n/).filter(Boolean);
  /** What a process's windows say. */
  const textOf = (pid) => powershell(`Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes; $a = [Windows.Automation.AutomationElement];
    $mine = New-Object Windows.Automation.PropertyCondition($a::ProcessIdProperty, ${pid});
    $a::RootElement.FindAll('Children', $mine) | ForEach-Object { $_.FindAll('Descendants', [Windows.Automation.Condition]::TrueCondition) } | ForEach-Object { $_.Current.Name }`);
  /** Five starts with a window, by the program's own `startup.log`, and the memory of all its processes after 30 s at rest. */
  const measured = async (it) => {
    const log = path.join(data, 'startup.log');
    const shown = () => (existsSync(log) ? [...readFileSync(log, 'utf8').matchAll(/shown=(\d+)ms/g)].map((found) => Number(found[1])) : []);
    const before = shown().length;
    let memory;
    for (let i = 0; i < 5; i += 1) {
      const { pid } = it.open();
      await eventually('No window was noted', () => shown().length === before + i + 1, 60_000);
      if (i === 4) {
        await pause(30_000);
        memory = JSON.parse(powershell(`$all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId; $mine = @(${pid});
          do { $n = $mine.Count; $mine = @($mine + ($all | Where-Object { $mine -contains $_.ParentProcessId -and $mine -notcontains $_.ProcessId } | ForEach-Object ProcessId)) } while ($mine.Count -gt $n);
          $sum = 0; Get-CimInstance Win32_PerfRawData_PerfProc_Process | Where-Object { $mine -contains $_.IDProcess } | ForEach-Object { $sum += $_.WorkingSetPrivate };
          ConvertTo-Json -Compress @{ processes = $mine.Count; privateMB = [math]::Round($sum / 1e6) }`));
      }
      await stop();
    }
    const times = shown().slice(before);
    return { windowMs: times, medianMs: times.toSorted((a, b) => a - b)[2], ...memory };
  };
  /** Every file of the data folder but the logs, by what is in it. */
  const contents = () => Object.fromEntries(walk(data).filter((name) => !/\.(log|lock|tmp)$|^webview|^channel\//.test(name)).map((name) => {
    try { return [name, digest(path.join(data, name))]; } catch { return [name, 'busy']; }
  }));
  const changed = (before, after) => [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((name) => before[name] !== after[name]).sort();
  const updateLog = () => (existsSync(path.join(data, 'update.log')) ? readFileSync(path.join(data, 'update.log'), 'utf8') : '');
  const failed = () => (existsSync(path.join(data, 'update-failed')) ? JSON.parse(readFileSync(path.join(data, 'update-failed'), 'utf8')) : null);

  // ---- the feed: `github.com` on this machine only, with a certificate it trusts
  let offer = { version: TWO.version, file: path.join(made, asset(GOOD)) };
  const requests = [];
  const manifest = () => {
    const bytes = readFileSync(offer.file);
    const comment = `timestamp:1\tfile:${asset(offer.version)}\tversion:${offer.version}`;
    const signature = sign(null, createHash('blake2b512').update(bytes).digest(), secret);
    const global = sign(null, Buffer.concat([signature, Buffer.from(comment)]), secret);
    const text = ['untrusted comment: proof', Buffer.concat([Buffer.from('ED'), Buffer.from(id, 'hex'), signature]).toString('base64'), `trusted comment: ${comment}`, global.toString('base64'), ''].join('\n');
    const url = `https://github.com/startRED/faber/releases/download/v${offer.version}/${asset(offer.version)}`;
    return Buffer.from(JSON.stringify({ version: offer.version, notes: '', pub_date: new Date().toISOString(), platforms: { 'windows-x86_64': { signature: Buffer.from(text).toString('base64'), url } } }));
  };
  const hosts = path.join(SystemRoot, 'System32/drivers/etc/hosts');
  const hostsBefore = readFileSync(hosts);
  /** Whether github.com is the feed of this proof. The machine itself needs the real one, so it never lasts longer than a case.
   * Out there no Faber finds an update it could install: each trusts this proof's key alone. */
  const feeding = (on) => {
    writeFileSync(hosts, on ? Buffer.concat([hostsBefore, Buffer.from('\r\n127.0.0.1 github.com\r\n')]) : hostsBefore);
    run('ipconfig.exe', ['/flushdns']);
  };
  const pfx = path.join(work, 'feed.pfx');
  const thumbprint = powershell(`
    $cert = New-SelfSignedCertificate -DnsName 'github.com' -Type SSLServerAuthentication -CertStoreLocation 'Cert:\\LocalMachine\\My'
    Export-PfxCertificate -Cert $cert -FilePath '${pfx}' -Password (ConvertTo-SecureString 'proof' -Force -AsPlainText) | Out-Null
    Export-Certificate -Cert $cert -FilePath '${pfx}.cer' | Out-Null
    Import-Certificate -FilePath '${pfx}.cer' -CertStoreLocation 'Cert:\\LocalMachine\\Root' | Out-Null
    $cert.Thumbprint`);
  const feed = createServer({ pfx: readFileSync(pfx), passphrase: 'proof' }, (req, res) => {
    requests.push(`${req.headers['user-agent']} ${req.url}`);
    // The question carries a number of its own, so that no cache answers it.
    if (req.url.split('?')[0] === '/startRED/faber/releases/latest/download/latest.json') res.end(manifest());
    else if (req.url === `/startRED/faber/releases/download/v${offer.version}/${asset(offer.version)}`) {
      res.writeHead(200, { 'Content-Length': statSync(offer.file).size });
      createReadStream(offer.file).pipe(res);
    } else res.writeHead(404).end();
  });

  // ---- 2.0's own page, through WebView2's debugging port
  const evaluated = async (script) => {
    const target = await eventually('2.0 did not open its page', async () =>
      (await (await fetch('http://127.0.0.1:9333/json')).json()).find((item) => item.type === 'page' && item.url.startsWith('http://tauri.localhost')));
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = () => reject(new Error('no debugging socket')); });
    try {
      return await new Promise((resolve, reject) => {
        socket.onmessage = ({ data: text }) => {
          const { result } = JSON.parse(text);
          if (result?.exceptionDetails) reject(new Error(JSON.stringify(result.exceptionDetails.exception)));
          else resolve(result?.result?.value);
        };
        socket.onclose = () => reject(new Error('2.0 closed'));
        socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: script, awaitPromise: true, returnByValue: true } }));
      });
    } finally { socket.close(); }
  };
  const page = async (script) => {
    // The browser lists the address before the page is there, and an empty page keeps nothing.
    await eventually("2.0's page did not load", () => evaluated(`location.origin === 'http://tauri.localhost' && document.readyState === 'complete'`));
    return evaluated(script);
  };
  // The runner's account is elevated, where WebView2 ignores the environment variable for this and reads the machine's policy.
  const POLICY = 'HKLM\\Software\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments';
  assert.equal(run('reg.exe', ['add', POLICY, '/v', 'faber.exe', '/d', '--remote-debugging-port=9333 --remote-allow-origins=*', '/f']).status, 0);
  const invoke = (name) => `window.__TAURI_INTERNALS__.invoke('${name}')`;
  const TEXT = 'Rascunho que nunca enviei: ação, 你好, "aspas" \\ e\nduas linhas';
  const DRAFTS = `JSON.stringify(Object.entries(localStorage).filter(([key]) => key.startsWith('faber.unsent')).sort())`;

  // The person looks for the update and presses "Update ready, restart". 2.0 also looks by itself when it opens; a look that
  // meets that one is refused, so it is asked again.
  const pressRestart = async () => {
    await eventually('2.0 did not keep the update', async () => (await page(`${invoke('update_check')}.catch(() => null)`))?.phase === 'ready');
    await page(`void ${invoke('update_restart')}`).catch(() => {});
  };

  const patchTwo = () => {
    const bytes = readFileSync(exe);
    const at = bytes.indexOf(REAL_KEY);
    assert.ok(at > 0 && bytes.indexOf(REAL_KEY, at + 1) < 0, "2.0's key is in its program once");
    bytes.write(pub, at, 'latin1');
    writeFileSync(exe, bytes);
  };
  const registered = (version, folder) => {
    assert.equal(reg(UNINSTALL, 'DisplayVersion'), version);
    assert.equal(reg(UNINSTALL, 'InstallLocation'), `"${folder}"`);
    assert.equal(reg(UNINSTALL, 'UninstallString'), `"${path.join(folder, 'uninstall.exe')}"`);
    assert.equal(reg('HKCU\\Software\\github\\Faber', ''), folder);
    const names = powershell(`(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' | Where-Object { $_.DisplayName -like 'Faber*' } | Measure-Object).Count`);
    assert.equal(names, '1', "one Faber in Windows' list of apps");
  };
  const uninstall = async (folder) => {
    // Without `_?=` the uninstaller goes on from a copy and answers at once, as it does for a person.
    assert.equal(install(path.join(folder, 'uninstall.exe'), '/S').code, 0);
    await eventually('The uninstall did not end', () => !existsSync(path.join(folder, 'uninstall.exe')) && reg(UNINSTALL, 'DisplayName') === undefined, 60_000);
    await pause(1500);
  };

  try {
    await new Promise((resolve, reject) => { feed.once('error', reject); feed.listen(443, '127.0.0.1', resolve); });
    feeding(true);

    // ==== from nothing
    keep({ now: 'from nothing', pid: process.pid });
    assert.ok(!existsSync(data) && reg(UNINSTALL, 'DisplayName') === undefined, 'a runner without Faber');
    standIn(path.join(APPDATA, 'npm'), world);
    const standard = path.join(LOCALAPPDATA, 'Faber');
    const zero = install(path.join(made, asset(GOOD)), '/S');
    assert.equal(zero.code, 0);
    registered(GOOD, standard);
    assert.ok(links.every((link) => existsSync(link)), 'the Start menu and desktop shortcuts');
    const clean = faber({ folder: standard, env: process.env, data });
    const opened = clean.open();
    await answers(GOOD, clean);
    const only = await clean.say('Só "aspas" & %PATH% e \\ barra');
    assert.equal(saved(only).length, 2);
    await eventually('The window did not show', () => windows(opened.pid).length > 0, 60_000);
    await stop();
    await uninstall(standard);
    assert.ok(!existsSync(standard) && links.every((link) => !existsSync(link)));
    assert.equal(saved(only).length, 2, 'the data folder stays');
    // With its record gone, the chats' own folder would be somebody else's to the next Faber.
    for (const folder of [data, `${data}-chat-work`]) rmSync(folder, { recursive: true });
    rmSync(profile, { recursive: true, force: true });
    said('installed from nothing, opened, answered a message, uninstalled with nothing left', { installMs: zero.ms, ...size });

    // ==== the person chooses where Faber is: at the first install, and later with everything it has
    keep({ now: 'the first install into folders of another disk' });
    const disk = path.join(work, 'disk.vhdx');
    const letter = 'P:';
    const diskpart = (...lines) => {
      const script = path.join(work, 'disk.txt');
      writeFileSync(script, `${lines.join('\r\n')}\r\n`);
      const { status, stdout } = run('diskpart.exe', ['/s', script]);
      assert.equal(status, 0, stdout);
    };
    diskpart(`create vdisk file="${disk}" maximum=20000 type=expandable`, `select vdisk file="${disk}"`, 'attach vdisk', 'create partition primary', 'format fs=ntfs quick label=Other', `assign letter=${letter[0]}`);
    const other = `${letter}\\`;
    const small = path.join(APPDATA, 'Faber-place.json');
    const placed = () => JSON.parse(readFileSync(small, 'utf8'));
    const asked = (...args) => {
      const { status, stdout, stderr } = run(path.join(SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'scripts/release/install-asked.ps1'), ...args], { timeout: 600_000 });
      assert.equal(status, 0, `${stdout}${stderr}`);
      return Object.fromEntries(stdout.trim().split(/\r?\n/).map((line) => /^(\w+): (.*)$/.exec(line)?.slice(1)).filter(Boolean));
    };
    const ticked = (folder) => {
      const { status, stderr } = run(path.join(SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'scripts/release/uninstall-ticked.ps1'), '-Uninstaller', path.join(folder, 'uninstall.exe')]);
      assert.equal(status, 0, stderr);
    };
    {
      // Nothing chosen: the two pages offer the usual places, and no file is left to say so.
      const plain = asked('-Installer', path.join(made, asset(GOOD)));
      assert.deepEqual([plain.program, plain.data], [standard, data]);
      registered(GOOD, standard);
      assert.ok(!existsSync(small) && !existsSync(data));
      await uninstall(standard);

      const program = path.join(other, 'Apps', 'Faber');
      const home = path.join(other, 'My "things"'.replaceAll('"', "'"), 'Faber data');
      const chosen = asked('-Installer', path.join(made, asset(GOOD)), '-Program', program, '-Wrong', program, '-Data', home);
      assert.equal(chosen.data, `${program}-data`);
      assert.match(chosen.refused, /another folder/);
      registered(GOOD, program);
      assert.deepEqual(placed(), { version: 1, data: path.join(home, 'data'), fresh: true });
      const it = faber({ folder: program, env: process.env, data: path.join(home, 'data') });
      it.open();
      await answers(GOOD, it);
      const first = await it.say('The first message, on the other disk');
      assert.equal(placed().fresh, undefined, 'from now on a missing disk is no first start');
      assert.ok(existsSync(path.join(home, 'window')) && !existsSync(data) && !existsSync(path.join(profile, 'window')), 'nothing of it is on C:');
      await stop();
      ticked(program);
      await eventually('The uninstall did not end', () => reg(UNINSTALL, 'DisplayName') === undefined, 60_000);
      await pause(1500);
      assert.ok(!existsSync(path.join(home, 'window')) && !existsSync(path.join(home, 'compiled')), 'the box takes the window of the other disk too');
      assert.equal(it.read(first).length, 2, 'and leaves the conversations');
      // Installed again, Faber knows where they are.
      assert.equal(install(path.join(made, asset(GOOD)), `/S /D=${program}`).code, 0);
      it.open();
      await answers(GOOD, it);
      await it.say('Still here', first);
      await stop();
      await uninstall(program);
      rmSync(small);
      // As after Windows was installed again: the folder with the conversations is chosen, and they are there.
      assert.equal(install(path.join(made, asset(GOOD)), `/S /DATA="${home}" /D=${program}`).code, 0);
      it.open();
      await answers(GOOD, it);
      assert.equal(it.read(first).length, 4);
      await it.say('Found again', first);
      await stop();
      await uninstall(program);
      rmSync(small);
      rmSync(path.join(other, 'My \'things\''), { recursive: true });
      rmSync(path.join(other, 'Apps'), { recursive: true });
      said('the first install asked for both folders: the usual ones by just going on, another disk by choice, and it came back to its conversations', { offered: chosen.data, refused: chosen.refused, page: plain.page });
    }

    keep({ now: 'an installed Faber goes from C: to another disk with everything' });
    {
      // Windows still remembers the folder of the one before.
      assert.equal(install(path.join(made, asset(GOOD)), `/S /D=${standard}`).code, 0);
      const repo = path.join(RUNNER_TEMP, 'its project');
      mkdirSync(repo);
      const git = (at, ...args) => { const { status, stdout, stderr } = run('git.exe', ['-C', at, '-c', 'user.name=Proof', '-c', 'user.email=proof@example.invalid', ...args]); assert.equal(status, 0, stderr); return stdout.trim(); };
      git(repo, 'init', '-b', 'main');
      writeFileSync(path.join(repo, 'readme.md'), 'The project');
      git(repo, 'add', '.');
      git(repo, 'commit', '-m', 'first');
      mkdirSync(path.join(data, 'tools', 'mine'), { recursive: true });
      writeFileSync(path.join(data, 'tools', 'mine', 'tool.txt'), 'a tool');
      writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ setup: 'done', tutorialDone: true, defaultModel: { vendor: 'claude', model: 'claude-haiku-5-5', effort: 'low' } }));
      writeFileSync(path.join(data, 'projects.json'), JSON.stringify([{ id: 'its', name: 'Its project', path: repo }]));
      run('reg.exe', ['add', RUN, '/v', 'Faber', '/d', `"${path.join(standard, 'faber.exe')}" --autostart`, '/f']);
      const record = (at, one) => JSON.parse(readFileSync(path.join(at, 'conversations', `${one}.json`), 'utf8'));
      const speak = async (it, at, text, to) => {
        const one = it.ask('call', 'send', JSON.stringify({ req: { conversationId: to ?? null, area: 'project', projectId: 'its', text, images: [], files: [], choice: { vendor: 'claude' } }, access: null }));
        await eventually(`No answer to "${text}"`, () => { const { messages } = record(at, one); return messages.at(-2)?.text === text && messages.at(-1).status === 'done'; }, 60_000);
        return one;
      };
      clean.open();
      await answers(GOOD, clean);
      const chat = await clean.say('Before the move');
      const work1 = await speak(clean, data, 'In a copy, before the move');
      const copyWas = record(data, work1).copy.path;
      writeFileSync(path.join(copyWas, 'unsaved.txt'), 'not committed');

      const main = () => clean.processes().find((row) => !row.line.includes('--type=') && !row.line.includes('main.js')).pid;
      const home = path.join(other, 'Faber');
      const [at, program] = [path.join(home, 'data'), path.join(home, 'app')];
      const moved = faber({ folder: program, env: process.env, data: at });
      // The person's own way: the button in Settings, the folder dialog of Windows, the size, and the restart.
      const said2 = (key) => new RegExp(`'${key.replaceAll('.', '\\.')}': ['"]([^'"{]+)`).exec(readFileSync(path.join(root, 'ui/locales/en.ts'), 'utf8'))[1].trim();
      const press = (it, key, which) => eventually(`"${said2(key)}" is not in the window`, () => {
        const at = it.processes().find((row) => !row.line.includes('--type=') && !row.line.includes('main.js')).pid;
        const pressed = onScreen(at, said2(key), which);
        // What a version brought opens over the window once: it is read and closed, as a person does.
        if (!pressed) onScreen(at, said2('notes.continue'));
        if (!pressed) throw new Error(`it shows: ${onScreen(at).filter((line) => !/^(Pane|Group)/.test(line)).join('; ').slice(0, 3000)}`);
        return pressed;
      }, 90_000);
      await press(clean, 'settings.open');
      spawn(path.join(SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'scripts/release/install-asked.ps1'), '-Pick', other, '-Owner', String(main())], { stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true });
      await press(clean, 'set.place.change');
      const fits = await eventually('The size did not come', () => onScreen(main()).find((line) => /free/.test(line) && /P:|fits|move/i.test(line)), 120_000);
      const before = walk(data).length;
      const began = performance.now();
      await press(clean, 'set.place.go');
      await answers(GOOD, moved);
      const movedMs = Math.round(performance.now() - began);
      registered(GOOD, program);
      assert.equal(reg(RUN, 'Faber')?.toLowerCase(), `"${path.join(program, 'faber.exe')}" --autostart`.toLowerCase());
      const targets = JSON.parse(powershell(`$s = New-Object -ComObject WScript.Shell; ConvertTo-Json -Compress @(${links.map((link) => `$s.CreateShortcut('${link.replaceAll("'", "''")}').TargetPath`).join(', ')})`));
      assert.deepEqual(targets.map((target) => target.toLowerCase()), links.map(() => path.join(program, 'faber.exe').toLowerCase()));
      assert.equal(placed().old.length, 1);
      const copyNow = record(at, work1).copy.path;
      assert.ok(copyNow.startsWith(path.join(at, 'copies')), copyNow);
      assert.equal(readFileSync(path.join(copyNow, 'unsaved.txt'), 'utf8'), 'not committed');
      assert.match(git(copyNow, 'status', '--porcelain'), /\?\? unsaved\.txt/);
      assert.ok(git(repo, 'worktree', 'list', '--porcelain').toLowerCase().includes(copyNow.replaceAll('\\', '/').toLowerCase()));
      const session = record(data, work1).sessions?.claude;
      await moved.say('After the move', chat);
      await speak(moved, at, 'In the copy, after the move', work1);
      assert.equal(record(at, work1).sessions?.claude, session, 'its own session went on');
      assert.equal(record(data, work1).messages.length, 2, 'the old place stays as it was');
      assert.equal(walk(data).length, before, 'to the last file');
      const work2 = await speak(moved, at, 'A new one, in a new copy');
      assert.ok(record(at, work2).copy.path.startsWith(at));
      await stop();

      // An update over it, by Faber's own updater, with the program and the data where they are now.
      keep({ now: 'the moved Faber updates itself and stays there' });
      offer = { version: NEXT, file: path.join(made, asset(NEXT)) };
      const temporary = () => readdirSync(process.env.TEMP).filter((name) => name.startsWith('faber-update-'));
      const inTemp = temporary();
      requests.length = 0;
      spawn(path.join(program, 'faber.exe'), ['--autostart'], { detached: true, stdio: 'ignore' }).unref();
      await answers(NEXT, moved);
      registered(NEXT, program);
      assert.ok(requests.some((line) => line.endsWith(asset(NEXT))), 'it came from the feed');
      assert.deepEqual(temporary(), inTemp, 'the download was on the other disk');
      await moved.say('After the update', chat);
      await speak(moved, at, 'In the copy, after the update', work1);

      keep({ now: 'the old files are deleted' });
      const now = () => moved.processes().find((row) => !row.line.includes('--type=') && !row.line.includes('main.js')).pid;
      // The update started it in the tray, and what it brought is shown once.
      moved.open();
      await press(moved, 'settings.open');
      await press(moved, 'set.place.oldRemove');
      await press(moved, 'set.place.oldRemove', 'Last');
      await eventually('The old files did not go', () => !existsSync(data) && !existsSync(standard), 120_000);
      await eventually('The row did not go', () => !onScreen(now()).some((line) => line.includes(said2('set.place.oldRemove'))), 60_000);
      assert.deepEqual([standard, data, `${data}-chat-work`, path.join(profile, 'window')].filter((folder) => existsSync(folder)), []);
      const left = readdirSync(APPDATA).filter((name) => /faber/i.test(name)).concat(readdirSync(LOCALAPPDATA).filter((name) => /faber/i.test(name)));
      assert.deepEqual(left, ['Faber-place.json']);
      await moved.say('With the old files gone', chat);
      await stop();
      run('cmd.exe', ['/d', '/s', '/c', `"start "" "${links[0]}""`], { windowsVerbatimArguments: true });
      await answers(NEXT, moved);
      await speak(moved, at, 'Opened by its shortcut', work1);
      assert.equal(existsSync(data), false);
      await stop();
      await uninstall(program);
      git(repo, 'worktree', 'prune');
      rmSync(small);
      run('reg.exe', ['delete', RUN, '/v', 'Faber', '/f']);
      diskpart(`select vdisk file="${disk}"`, 'detach vdisk');
      rmSync(disk);
      rmSync(repo, { recursive: true });
      said('an installed Faber went from C: to another disk with a conversation, a project copy and a tool, went on there, updated itself in place, and lost nothing when the old files were deleted', { movedMs, fits, left });
    }

    const two = path.join(work, asset(TWO.version));
    assert.equal(digest(two), TWO.sha256);

    keep({ now: 'repair, a held update and uninstall, an interruption, rollback and ownership' });
    await exerciseInstall({ setup: path.join(made, asset(NEXT)), version: NEXT, folder: standard, work, product: 'Faber' });
    rmSync(standard, { recursive: true });
    said('repair, file ownership, interrupted rollback, concurrent and held uninstall');

    keep({ now: 'the folder and running sidecar of 1.0' });
    {
      const key = '27536615-8ccf-50e9-9bb7-91b15cd04c36';
      const old = 'HKCU\\Software\\' + key;
      const entry = UNINSTALL.replace(/Faber$/, key);
      const setup = path.join(made, asset(GOOD));
      const other = path.join(work, 'other Faber');
      const sidecar = path.join(standard, 'resources/faber-sidecar.exe');
      const uninstaller = path.join(standard, 'Uninstall faber.exe');
      mkdirSync(path.dirname(sidecar), { recursive: true });
      copyFileSync(process.execPath, sidecar);
      writeFileSync(uninstaller, '1.0');
      for (const [where, name, value] of [[old, 'InstallLocation', standard], [entry, 'UninstallString', `"${uninstaller}" /currentuser`]]) {
        assert.equal(run('reg.exe', ['add', where, '/v', name, '/d', value, '/f']).status, 0);
        assert.equal(reg(where, name), value);
      }
      assert.equal(install(setup, `/S /UPDATE /D=${other}`).code, 81);
      assert.ok(!existsSync(other));
      const legacyApp = path.join(standard, 'faber.exe');
      copyFileSync(process.execPath, legacyApp);
      const desktop = spawn(legacyApp, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true });
      const host = spawn(sidecar, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true });
      try {
        await eventually('1.0 did not start', () => processesOf(legacyApp).some((item) => item.pid === desktop.pid));
        await eventually('sidecar did not start', () => processesOf(sidecar).some((item) => item.pid === host.pid));
        assert.equal(install(setup, `/S /UPDATE /D=${standard}`).code, 81);
        assert.ok(!processesOf(legacyApp).some((item) => item.pid === desktop.pid), '1.0 was closed before checking its sidecar');
        assert.ok(processesOf(sidecar).some((item) => item.pid === host.pid));
        assert.equal(readFileSync(uninstaller, 'utf8'), '1.0');
        assert.equal(reg(old, 'InstallLocation'), standard);
      } finally {
        desktop.kill();
        host.kill();
        await eventually('sidecar did not close', () => host.exitCode !== null || host.signalCode !== null);
      }
      assert.equal(install(setup, '/S /UPDATE').code, 0);
      registered(GOOD, standard);
      assert.ok(!existsSync(sidecar) && !existsSync(uninstaller));
      assert.equal(reg(old, 'InstallLocation'), undefined);
      assert.equal(reg(entry, 'UninstallString'), undefined);
      await uninstall(standard);
      said('1.0 stayed in place until the sidecar closed, then upgraded in its own folder');
    }

    // ==== somebody else has Faber's program open: they are never ended, and what cannot be replaced stays whole
    keep({ now: 'another program has faber.exe open' });
    {
      const program = path.join(standard, 'faber.exe');
      const good = path.join(made, asset(GOOD));
      const reading = () => spawn(process.execPath, ['-e',
        'const fs = require("fs"), fd = fs.openSync(process.argv[1], "r"); process.on("message", () => process.send(fs.fstatSync(fd).size))', program],
      { stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true });
      const holding = () => spawn('powershell.exe', ['-NoProfile', '-Command', `$f = [IO.File]::Open('${program}', 'Open', 'Read', 'Read'); Start-Sleep 600`], { stdio: 'ignore', windowsHide: true });
      const lives = (child) => child.exitCode === null && child.signalCode === null;
      const named = (child) => eventually('Windows does not name who has it open', () => holdersOf(program).some((who) => who.startsWith(`${child.pid} `)), 30_000);
      assert.equal(install(good, '/S').code, 0);
      const others = new Set();
      for (let round = 0; round < 6; round += 1) {
        const reader = reading();
        await named(reader);
        const running = round % 2 === 1 && clean.open();
        if (running) await answers(GOOD, clean);
        for (const who of holdersOf(program)) if (!who.startsWith(`${reader.pid} `)) others.add(who.replace(/^\d+ /, ''));
        assert.equal(install(good, '/S').code, 0, `round ${round}`);
        await pause(500);
        assert.ok(lives(reader), `round ${round}: the reader was ended`);
        let sizeRead;
        reader.once('message', (size) => { sizeRead = size; });
        reader.send('read', (error) => { if (error) sizeRead = 0; });
        await eventually('the reader did not answer', () => sizeRead !== undefined, 10_000);
        assert.ok(sizeRead > 0, 'the reader still has its original file open');
        if (running) await eventually('Faber was not closed', () => processesOf(program).length === 0, 30_000);
        reader.kill();
      }
      const held = holding();
      await named(held);
      const old = digest(program);
      const files = walk(standard);
      const refused = install(path.join(made, asset(NEXT)), `/S /UPDATE /STATE=${work}`);
      assert.notEqual(refused.code, 0);
      await pause(500);
      assert.ok(lives(held));
      assert.deepEqual([digest(program), walk(standard)], [old, files], 'the Faber before is whole');
      registered(GOOD, standard);
      const why = readFileSync(path.join(work, 'update.log'), 'utf8');
      assert.match(why, /install-failed a file could not be replaced: .*faber\.exe; open in: \S/);
      assert.match(why, /install-undone the failed install was undone/);
      assert.equal(install(path.join(standard, 'uninstall.exe'), `/S _?=${standard}`).code, 82);
      await pause(500);
      assert.ok(lives(held));
      assert.deepEqual(walk(standard), files, 'the refused uninstall took nothing');
      held.kill();
      await eventually('It is still held', () => holdersOf(program).length === 0, 30_000);
      // Only told, once: 2.0 is as it is.
      const reader = reading();
      await named(reader);
      assert.equal(run(two, ['/S']).status, 0);
      await pause(500);
      const endedBy2 = !lives(reader);
      reader.kill();
      await uninstall(standard);
      for (const folder of [data, `${data}-chat-work`, profile]) rmSync(folder, { recursive: true, force: true });
      said('installed and uninstalled while another program had faber.exe open: it went on, and a held file left the old Faber whole', { refusedMs: refused.ms, endedBy2, others: [...others] });
    }

    // ==== uninstalled with "Delete the application data" ticked: a link to another folder goes, what it leads to stays
    keep({ now: 'uninstalled with the data, and a link to another folder in it' });
    const elsewhere = path.join(work, 'elsewhere');
    const outside = ['deep/own.txt', 'own.txt'];
    const linked = async (setup, where) => {
      for (const folder of [profile, elsewhere]) rmSync(folder, { recursive: true, force: true });
      mkdirSync(path.join(elsewhere, 'deep'), { recursive: true });
      for (const name of outside) writeFileSync(path.join(elsewhere, name), 'theirs');
      assert.equal(install(setup, '/S').code, 0);
      if (where === 'inside it') {
        mkdirSync(path.join(profile, 'window', 'deep'), { recursive: true });
        writeFileSync(path.join(profile, 'window', 'own.txt'), 'of Faber');
        symlinkSync(elsewhere, path.join(profile, 'window', 'deep', 'link'), 'junction');
      } else symlinkSync(elsewhere, profile, 'junction');
      const ticked = run(path.join(SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
        '-File', path.join(root, 'scripts/release/uninstall-ticked.ps1'), '-Uninstaller', path.join(standard, 'uninstall.exe')]);
      assert.equal(ticked.status, 0, ticked.stderr);
      await eventually('The uninstall did not end', () => !existsSync(standard) && reg(UNINSTALL, 'DisplayName') === undefined, 60_000);
      await pause(1500);
      return walk(elsewhere).sort();
    };
    for (const where of ['inside it', 'in its place']) {
      assert.deepEqual(await linked(path.join(made, asset(GOOD)), where), outside, `a link ${where}`);
      assert.equal(lstatSync(profile, { throwIfNoEntry: false }), undefined, `the window's folder is gone, with a link ${where}`);
    }
    // Only told: 2.0 is as it is.
    const byTwo = {};
    for (const where of ['inside it', 'in its place']) {
      try {
        byTwo[where] = (await linked(two, where)).length;
      } catch (error) {
        byTwo[where] = `it did not get that far: ${String(error.message).slice(0, 600)}`;
        run(path.join(SystemRoot, 'System32/taskkill.exe'), ['/IM', 'Un.exe', '/F']);
        run(path.join(SystemRoot, 'System32/taskkill.exe'), ['/IM', 'uninstall.exe', '/F']);
        await uninstall(standard);
      }
    }
    for (const folder of [profile, elsewhere]) rmSync(folder, { recursive: true, force: true });
    said('uninstalled with the data ticked: a link to another folder goes and what it leads to stays', { of: outside.length, leftBy2: byTwo });

    // ==== a real 2.0 with a person's things in it
    keep({ now: "a real 2.0 with a person's things in it" });
    assert.equal(install(two, `/S /D=${place}`).code, 0);
    registered(TWO.version, place);
    const twoMB = Math.round(walk(place).reduce((sum, file) => sum + statSync(path.join(place, file)).size, 0) / 1e6);
    patchTwo();
    cpSync(place, path.dirname(older.exe), { recursive: true });
    const strays = { 'faber.exe.kept-by-hand': 'mine', 'locales/mine.txt': 'mine too', version: '45.1.0' };
    // Under names the new Faber brings: an Electron Faber from before 2.0 left some on real PCs, and the update stopped there.
    const leftovers = { 'ffmpeg.dll': 'personal', 'locales/en-US.pak': 'old words', 'locales/pt-BR.pak': 'palavras' };
    for (const [name, text] of Object.entries({ ...strays, ...leftovers })) {
      mkdirSync(path.dirname(path.join(place, name)), { recursive: true });
      writeFileSync(path.join(place, name), text);
    }
    const chat = '11111111-1111-4111-8111-111111111111';
    const inProject = '22222222-2222-4222-8222-222222222222';
    const site = path.join(RUNNER_TEMP, 'my site');
    mkdirSync(site);
    writeFileSync(path.join(site, 'index.html'), '<h1>Hello</h1>');
    mkdirSync(path.join(data, 'conversations'), { recursive: true });
    writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ language: 'pt-BR', setup: 'done', tutorialDone: true }));
    writeFileSync(path.join(data, 'projects.json'), JSON.stringify([{ id: 'site', name: 'My site', path: site }]));
    for (const [id, more] of [[chat, { area: 'chat' }], [inProject, { area: 'project', projectId: 'site' }]]) {
      writeFileSync(path.join(data, 'conversations', `${id}.json`), JSON.stringify({
        id, ...more, title: 'Kept', createdAt: 1, updatedAt: 1, queued: [], messages: [{ id: `seed-${more.area}`, role: 'user', text: 'Keep me', at: 1 }],
      }));
    }
    run('reg.exe', ['add', RUN, '/v', 'Faber', '/d', `"${exe}" --autostart`, '/f']);
    open();
    await answers(TWO.version);
    const talk = await here.say('Said in 2.0');
    await page(`(async () => {
      localStorage.setItem('faber.unsent.chat', ${JSON.stringify(TEXT)});
      localStorage.setItem('faber.unsent-attachments.chat', '1');
      localStorage.setItem('faber.layout', '{"open":["a"],"mine":true}');
      const db = await new Promise((resolve, reject) => {
        const opening = indexedDB.open('faber.unsent', 1);
        opening.onupgradeneeded = () => opening.result.createObjectStore('attachments');
        opening.onsuccess = () => resolve(opening.result); opening.onerror = () => reject(opening.error);
      });
      await new Promise((resolve, reject) => {
        const change = db.transaction('attachments', 'readwrite', { durability: 'strict' });
        change.objectStore('attachments').put({ images: [{ name: 'a.png', mediaType: 'image/png', bytes: new Blob([new Uint8Array(200000).fill(7)], { type: 'image/png' }) }],
          files: [{ name: 'n.txt', bytes: new Blob(['hello']) }], inlined: [] }, 'chat');
        change.oncomplete = resolve; change.onerror = () => reject(change.error);
      });
      db.close();
    })()`);
    // Chromium writes the storage out a few seconds later.
    await pause(8000);
    const drafts = await page(DRAFTS);
    report.webview = await page('navigator.userAgent');
    said('2.0.0 installed in a chosen folder, with conversations, a project, drafts, an attachment, autostart and strays', { downloadMB: Math.round(statSync(two).size / 1e6), installedMB: twoMB });
    await stop();
    said('2.0.0 opens', await measured(here));
    open();
    await answers(TWO.version);

    // ==== 2.0 is offered an update whose install fails: the person presses "Update ready, restart"
    keep({ now: '2.0 is offered an update whose install fails' });
    const exeBefore = digest(exe);
    const filesBefore = walk(place);
    offer = { version: BAD, file: path.join(made, asset(BAD)) };
    await pressRestart();
    // The public 2.0.0 says it only in `update.log`; `update-failed` came to 2.0 after that release.
    await eventually('2.0 did not note the failed install', () => /install-failed installer exit code 2\b/.test(updateLog()));
    await answers(TWO.version);
    assert.equal(digest(exe), exeBefore);
    assert.deepEqual(walk(place), filesBefore, 'the old files, and only they');
    registered(TWO.version, place);
    said('a failed install left 2.0 whole and open');
    assert.equal(await page(DRAFTS), drafts, 'the drafts after the failed install');

    // ==== the update itself, by 2.0's own updater: with an unsent draft 2.0 waits for the person to press it
    keep({ now: "the update itself, by 2.0's own updater" });
    const kept = () => {
      assert.equal(JSON.parse(readFileSync(path.join(data, 'settings.json'), 'utf8')).language, 'pt-BR');
      assert.deepEqual([saved(chat), saved(inProject), saved(talk)[0]], [['Keep me'], ['Keep me'], 'Said in 2.0']);
      const [own] = JSON.parse(readFileSync(path.join(data, 'projects.json'), 'utf8'));
      assert.deepEqual([own.id, own.path], ['site', site]);
    };
    const linksBefore = links.map((link) => existsSync(link) && digest(link));
    offer = { version: GOOD, file: path.join(made, asset(GOOD)) };
    const layout = await page(`localStorage.getItem('faber.layout')`);
    // Others call the command line all through the swap: none of them may open 2.0 through the new one.
    const refusals = () => { const log = path.join(data, 'startup.log'); return existsSync(log) ? readFileSync(log, 'utf8').split(' refused ').length : 1; };
    const refusedBefore = refusals();
    const callers = calling(path.join(place, 'bin/faber.exe'), ['--json', '--no-start', '--data', data, 'status'], process.env);
    await pressRestart();
    await answers(GOOD);
    report.callsDuringUpdate = await callers.stop();
    assert.equal(refusals(), refusedBefore, 'the new Faber found no other one');
    const [updated] = here.processes().filter((row) => !row.line.includes('--type='));
    assert.ok(!updated.line.includes('--autostart'), 'it came back with its window');
    await eventually('The window did not show', () => windows(updated.pid).length > 0, 60_000);
    registered(GOOD, place);
    assert.equal(failed(), null);
    report.installedByTwo = /installed in \d+ ms/.exec(updateLog())?.[0];
    assert.ok(report.installedByTwo, '2.0 noted a good install');
    assert.ok(!existsSync(path.join(place, 'bin/faber.exe.old')) && !readdirSync(place).some((name) => name.startsWith('.faber-')));
    for (const [name, text] of Object.entries(leftovers)) {
      assert.notEqual(digest(path.join(place, name)), createHash('sha256').update(text).digest('hex'));
      strays[`set-aside/${name}`] = text;
    }
    for (const [name, text] of Object.entries(strays)) assert.equal(readFileSync(path.join(place, name), 'utf8'), text);
    assert.deepEqual(links.map((link) => existsSync(link) && digest(link)), linksBefore);
    assert.equal(reg(RUN, 'Faber'), `"${exe}" --autostart`);
    kept();
    assert.deepEqual(here.ask('projects').map((item) => item.id), ['site']);
    await here.say('Said in the new Faber', talk);
    assert.equal(saved(talk).length, 4);
    said('UPDATED OVER 2.0 by its own updater: same folder, one app, shortcuts, autostart, strays, project and conversations kept, and one goes on');
    // Closing the window writes the page's storage out.
    here.closeWindow(updated.pid);
    await pause(8000);
    await stop();
    const moved = drafts3();
    assert.equal(moved.local['faber.unsent.chat'], TEXT);
    assert.equal(moved.local['faber.layout'], layout);
    assert.deepEqual(moved.attachments, { images: [{ name: 'a.png', mediaType: 'image/png', type: 'image/png', size: 200000, first: 7 }], files: [{ name: 'n.txt', type: '', size: 5, first: 104 }] });
    said('the drafts, the attachments and the layout came along');

    // The move once more, from a profile no 2.0 is writing to: every file of it stays as it was.
    const profile2 = path.join(profile, 'EBWebView');
    const sums = () => Object.fromEntries(walk(profile2).map((name) => [name, digest(path.join(profile2, name))]));
    const old = sums();
    rmSync(path.join(profile, 'window'), { recursive: true });
    const again3 = here.open();
    await answers(GOOD);
    await eventually('The window did not show', () => windows(again3.pid).length > 0, 60_000);
    await pause(3000);
    here.closeWindow(again3.pid);
    await pause(8000);
    await stop();
    assert.equal(drafts3().local['faber.unsent.chat'], TEXT);
    assert.deepEqual(sums(), old, "2.0's own profile was only read");
    said("2.0's profile is only read", { files: Object.keys(old).length });
    said('the new Faber opens', await measured(here));
    feeding(false);

    // ==== the new Faber open, then 2.0: 2.0 hands over and ends, and writes nothing
    keep({ now: 'the new Faber open, then 2.0' });
    offer = { version: TWO.version, file: path.join(made, asset(GOOD)) };
    const first = here.open();
    await answers(GOOD);
    await eventually('The window did not show', () => windows(first.pid).length > 0, 60_000);
    const both = await here.say('A1 new');
    here.closeWindow(first.pid);
    await eventually('The window did not close to the tray', () => windows(first.pid).length === 0, 30_000);
    await pause(5000);
    const hands = async (it, args = []) => {
      const before = contents();
      const code = await Promise.race([it.open(args).ended, pause(30_000, 'still open')]);
      assert.equal(code, 0, '2.0 ends by itself');
      await pause(1500);
      assert.equal(it.processes().length, 0);
      return changed(before, contents());
    };
    const wrote = { quiet: await hands(older, ['--autostart']) };
    assert.equal(windows(first.pid).length, 0, "2.0's start with the system shows no window");
    wrote.shown = await hands(older);
    const front = await eventually('The new Faber did not come forward', () => { const all = windows(first.pid); return all.length > 0 && all; }, 20_000);
    assert.ok(!Object.values(wrote).flat().some((name) => /^(conversations|projects|settings)/.test(name)), JSON.stringify(wrote));
    await here.say('A2 new', both);
    assert.deepEqual(saved(both).filter((text) => / (new|old)$/.test(text)), ['A1 new', 'A2 new']);
    said('the new Faber open, then 2.0: 2.0 ended and wrote nothing, and the new one came forward', { changedMeanwhile: wrote, windows: front });
    await stop();

    // ==== 2.0 open, then the new Faber: it says so and starts no engine
    keep({ now: '2.0 open, then the new Faber' });
    older.open();
    await answers(TWO.version, older);
    await older.say('B1 old', both);
    await pause(3000);
    const beforeB = contents();
    const refused = here.open();
    let refusedCode;
    void refused.ended.then((code) => { refusedCode = code; });
    const told = await eventually('The new Faber did not say why it does not open', () => {
      const text = textOf(refused.pid);
      return text.includes('outro Faber') && text;
    }, 60_000);
    assert.ok(!here.processes().some((row) => row.line.includes('node.mojom.NodeService')), 'no engine was started');
    assert.deepEqual(changed(beforeB, contents()).filter((name) => /^(conversations|projects|settings)/.test(name)), []);
    here.closeWindow(refused.pid);
    await eventually('The message did not close', () => refusedCode !== undefined, 30_000);
    await older.say('B2 old', both);
    assert.deepEqual(saved(both).filter((text) => / (new|old)$/.test(text)), ['A1 new', 'A2 new', 'B1 old', 'B2 old']);
    said('2.0 open, then the new Faber: it said so, started no engine and changed nothing', { said: told.split(/\r?\n/).filter(Boolean), exit: refusedCode });
    await stop();

    const expected = ['A1 new', 'A2 new', 'B1 old', 'B2 old'];
    // ==== 2.0 quits as a person quits it, and the new Faber is opened at once. 2.0 gives its place back before it saves.
    keep({ now: '2.0 quits as a person quits it, and the new Faber is opened at once' });
    const quit = (args) => new Promise((resolve, reject) => {
      const [main2] = older.processes();
      const child = spawn(path.join(SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
        '-File', path.join(root, 'scripts/release/quit-older.ps1'), '-Process', String(main2.pid), ...args], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      let [out, err, ended] = ['', '', false];
      child.stdout.on('data', (text) => { out += text; });
      child.stderr.on('data', (text) => { err += text; });
      // Both signs the new Faber waits on, against the process itself.
      const wrong = [];
      let looks = 0;
      void (async () => {
        while (!ended) {
          const before2 = lives(main2.pid);
          const [held, named] = [await folderHeld(data), (await programsNamed('faber.exe')).some((file) => file.toLowerCase() === older.exe.toLowerCase())];
          looks += 1;
          if (lives(main2.pid) && before2 && !(held && named)) wrong.push({ held, named });
          await pause(5);
        }
      })();
      child.once('close', (code) => {
        ended = true;
        if (code !== 0) reject(new Error(err || `quit ended with ${code}`));
        else if (wrong.length > 0) reject(new Error(`2.0 was alive without the signs: ${JSON.stringify(wrong)}`));
        else resolve({ ...(out.trim() && JSON.parse(out)), looks, pid: main2.pid });
      });
    });
    const lives = (pid) => { try { return process.kill(pid, 0); } catch { return false; } };
    // The CLI may be one that already runs, kept from the message before.
    const [holdNow, isHeld] = ['hold-now', 'held'].map((name) => path.join(world, 'fake', name));
    const begin = async (it, text) => {
      rmSync(isHeld, { force: true });
      writeFileSync(holdNow, '');
      it.ask('call', 'send', JSON.stringify({ req: { conversationId: both, area: 'chat', projectId: null, text, images: [], files: [], choice: { vendor: 'claude' } }, access: null }));
      await eventually('The reply did not begin', () => existsSync(isHeld), 60_000);
      rmSync(holdNow);
      await pause(500);
      expected.push(text);
    };
    const marked = () => saved(both).filter((text) => / (new|old)$/.test(text));
    const openedAfterQuit = async () => {
      await answers(GOOD);
      assert.equal(older.processes().length, 0, 'only one is open');
      assert.deepEqual(here.ask('projects').map((item) => item.id), ['site']);
      assert.deepEqual(marked(), expected);
    };
    const quits = [];
    for (const wait of [0, 0, 300]) {
      older.open();
      await answers(TWO.version, older);
      const name = `Q${quits.length}`;
      await older.say(`${name} old`, both);
      expected.push(`${name} old`);
      await begin(older, `${name}H old`);
      const took = await quit(['-Asked', '-Wait', String(wait), '-Then', here.exe]);
      await openedAfterQuit();
      await here.say(`${name} new`, both);
      expected.push(`${name} new`);
      quits.push({ wait, ...took });
      await stop();
      assert.deepEqual(marked(), expected);
    }
    said('Quit in 2.0 during a reply, the new Faber opened at once: it waited for the last save and no message was lost', quits);

    // ==== the same, with 2.0 stopped in the middle of closing: the person reads why nothing opens yet
    keep({ now: 'the same, with 2.0 stopped in the middle of closing' });
    let frozen;
    // 2.0 can be through before it is stopped: then once more.
    for (let i = 0; i < 5 && !(frozen?.aliveThen && lives(frozen.pid)); i += 1) {
      older.open();
      await answers(TWO.version, older);
      // A whole message first: right after its start 2.0 may not count the running reply yet, and then it quits without asking.
      await older.say(`F${i} old`, both);
      expected.push(`F${i} old`);
      await begin(older, `F${i}H old`);
      frozen = await quit(['-Asked', '-Freeze']);
    }
    assert.ok(lives(frozen.pid) && frozen.aliveThen, '2.0 is stopped after giving its place back');
    const stoppedAt = contents();
    const waits = here.open();
    const words2 = await eventually('The new Faber did not say that 2.0 is still saving', () => { const text = textOf(waits.pid); return text.includes('gravando') && text; }, 60_000);
    assert.ok(!here.processes().some((row) => row.line.includes('node.mojom.NodeService')), 'no engine was started');
    assert.deepEqual(changed(stoppedAt, contents()), [], 'nothing was written');
    const { status: thawed, stderr: thawError } = run(path.join(SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'scripts/release/quit-older.ps1'), '-Process', String(frozen.pid), '-Resume']);
    assert.equal(thawed, 0, thawError);
    await openedAfterQuit();
    await eventually('The message stayed, or no window came', () => { const text = textOf(waits.pid); return !text.includes('gravando') && windows(waits.pid).length > 0; }, 60_000);
    said('a 2.0 that is slow to close: the new Faber says it is still saving, and opens by itself after it', { said: words2.split(/\r?\n/).filter(Boolean), placeFreeMs: frozen.placeFreeMs });
    await stop();

    // ==== 2.0 quit, opened again at once, quit, and then the new Faber
    keep({ now: '2.0 quit, opened again at once, quit, and then the new Faber' });
    older.open();
    await answers(TWO.version, older);
    await older.say('R0 old', both);
    expected.push('R0 old');
    await begin(older, 'R1 old');
    const twice = [await quit(['-Asked', '-Then', older.exe])];
    // The second 2.0 may still find the first one, hand over to it and end with it: 2.0 against itself, with no new Faber open.
    // Whoever saw no window opens it again.
    await answers(TWO.version, older).catch(() => {
      twice.push('the 2.0 opened at once ended with the one that was closing, and was opened again');
      older.open();
      return answers(TWO.version, older);
    });
    await older.say('R2 old', both);
    expected.push('R2 old');
    twice.push(await quit(['-Then', here.exe]));
    await openedAfterQuit();
    said('2.0 quit and opened again at once, quit, then the new Faber: every message is there', twice);
    await stop();

    // ==== words typed in 2.0 one second before Quit
    keep({ now: 'words typed in 2.0 one second before Quit' });
    rmSync(path.join(profile, 'window'), { recursive: true });
    older.open();
    await answers(TWO.version, older);
    await page(`localStorage.setItem('faber.unsent.last', 'typed last')`);
    await pause(1000);
    await quit(['-Then', here.exe]);
    await openedAfterQuit();
    const [last] = here.processes().filter((row) => !row.line.includes('--type='));
    await eventually('The window did not show', () => windows(last.pid).length > 0, 60_000);
    here.closeWindow(last.pid);
    await pause(8000);
    await stop();
    const lastDrafts = drafts3();
    assert.deepEqual([lastDrafts.local['faber.unsent.last'], lastDrafts.local['faber.unsent.chat']], ['typed last', TEXT]);
    older.open();
    assert.equal(await page(`localStorage.getItem('faber.unsent.last')`), 'typed last', '2.0 still has it');
    await page(`localStorage.removeItem('faber.unsent.last')`);
    await pause(8000);
    await quit([]);
    said('words typed in 2.0 a second before Quit came along, and 2.0 keeps its own');

    // ==== the new Faber's main process ended by force while a reply is coming, and 2.0 opened at once
    keep({ now: "the new Faber's main process ended by force while a reply is coming, and 2.0 opened at once" });
    const kills = [];
    for (let i = 0; i < 3; i += 1) {
      const victim = here.open();
      await answers(GOOD);
      await here.say(`K${i} new`, both);
      expected.push(`K${i} new`);
      await begin(here, `K${i}H new`);
      const [engine3] = here.processes().filter((row) => row.line.includes('node.mojom.NodeService'));
      const at = performance.now();
      process.kill(victim.pid, 'SIGKILL');
      const early = older.open();
      while (lives(engine3.pid) && performance.now() - at < 30_000) await pause(1);
      kills.push({ engineEndedMs: Math.round(performance.now() - at) });
      // A 2.0 quick enough to meet the engine that was still there ended by itself; the next click opens it.
      const first = await Promise.race([early.ended, pause(10_000, 'open')]);
      if (first !== 'open') {
        kills.at(-1).refused = first;
        older.open();
      }
      await answers(TWO.version, older);
      assert.ok(kills.at(-1).engineEndedMs < 1000, JSON.stringify(kills));
      assert.deepEqual(older.ask('projects').map((item) => item.id), ['site'], '2.0 has the ledger');
      assert.deepEqual(marked(), expected);
      await older.say(`K${i} old`, both);
      expected.push(`K${i} old`);
      await quit([]);
      assert.deepEqual(marked(), expected);
    }
    said("the new Faber's main process killed during a reply: its engine ended with it, and 2.0 opened over whole files", kills);

    // ==== the place lost: its window renamed by another program, and the folder named by FABER_DATA_DIR in both, where 2.0
    // looks for nobody. Only the file the engine holds stands between them.
    // looks for nobody. Only the file the engine holds stands between them.
    keep({ now: 'the place lost' });
    const beside = async (what, ours, theirs, args) => {
      const [main3] = ours.processes().filter((row) => !row.line.includes('--type='));
      const before = contents();
      const late = theirs.open(args);
      const end = await Promise.race([late.ended, pause(20_000, 'still open')]);
      const text = end === 'still open' ? textOf(late.pid).split(/\r?\n/).filter(Boolean).slice(0, 12) : [];
      assert.ok(!changed(before, contents()).some((name) => /^(conversations|projects|settings)/.test(name)), what);
      assert.ok(lives(main3.pid) && ours.ask('status').version === GOOD, `${what}: the new Faber goes on`);
      assert.notEqual(end, 'still open', `${what}: 2.0 stayed, saying ${JSON.stringify(text)}`);
      return end;
    };
    const lost = {};
    const renamedMain = here.open();
    await answers(GOOD);
    powershell(`Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class R {
      [DllImport("user32", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindowW(string c, string t);
      [DllImport("user32", CharSet=CharSet.Unicode)] public static extern bool SetWindowTextW(IntPtr w, string t); }';
      $id = 'io.github.startred.faber'; $w = [R]::FindWindowW("$id-sic", "$id-siw"); if ($w -eq 0) { throw 'no window' }
      [void][R]::SetWindowTextW($w, 'other'); if ([R]::FindWindowW("$id-sic", "$id-siw") -ne 0) { throw 'it kept its name' }`);
    lost.renamed = await beside('a renamed window', here, older, []);
    await here.say('W1 new', both);
    expected.push('W1 new');
    assert.ok(lives(renamedMain.pid));
    assert.deepEqual(marked(), expected);
    await stop();
    const named = { ...process.env, FABER_DATA_DIR: data };
    const [ours, theirs] = [faber({ folder: place, env: named, data }), faber({ folder: path.dirname(older.exe), env: named, data })];
    ours.open();
    await answers(GOOD, ours);
    lost.sameFolder = await beside('one folder by name', ours, theirs, []);
    await stop();
    assert.deepEqual(marked(), expected);
    older.open();
    await answers(TWO.version, older);
    await older.say('W2 old', both);
    expected.push('W2 old');
    await quit([]);
    assert.deepEqual(marked(), expected);
    said('without the place between them, 2.0 opened beside the new Faber ends and writes nothing', lost);

    // ==== 2.0 opened while the new Faber is closing, a turn cut short included: it hands over, or opens after the last save
    keep({ now: '2.0 opened while the new Faber is closing, a turn cut short included' });
    const quiet = faber({ folder: place, env: { ...process.env, FABER_HIDDEN: '1' }, data });
    const closing = [];
    for (const wait of [0, 60, 150, 300, 600, 1200, 2500]) {
      const run1 = quiet.open();
      await answers(GOOD, quiet);
      await quiet.say(`C${wait} new`, both);
      expected.push(`C${wait} new`);
      await begin(quiet, `H${wait} new`);
      // One program closes the one and opens the other, so nothing else stands between them.
      const { stillClosing, asked } = JSON.parse(powershell(`${closeWindow(run1.pid)}; Start-Sleep -Milliseconds ${wait};
        $gone = $window.HasExited; Start-Process -FilePath '${older.exe}'; ConvertTo-Json -Compress @{ stillClosing = -not $gone; asked = $asked }`));
      keep({ closing: { wait, stillClosing, asked, pid: run1.pid } });
      let still = 0;
      const outcome = await eventually('Neither Faber came to rest', () => {
        const [olds, news] = [older.processes(), here.processes()];
        const answered = (it) => { try { return it.ask('status').version; } catch { return null; } };
        if (olds.length > 0) return news.length === 0 && answered(older) === TWO.version && 'opened 2.0';
        if (news.length > 0) still = 0;
        else if ((still += 1) > 4) return 'handed over just before the new one closed';
        return news.length > 0 && !news.some((row) => row.pid === run1.pid) && answered(quiet) === GOOD && 'handed over, and the new one opened again';
      }, 90_000);
      if (outcome === 'opened 2.0') {
        assert.equal(here.processes().length, 0, 'only one is open');
        // With the ledger still taken 2.0 closes Projects.
        assert.deepEqual(older.ask('projects').map((item) => item.id), ['site']);
        await older.say(`T${wait} old`, both);
        expected.push(`T${wait} old`);
      }
      closing.push({ wait, stillClosing, asked, outcome });
      await stop();
      assert.deepEqual(saved(both).filter((text) => / (new|old)$/.test(text)), expected, `after ${wait} ms`);
    }
    said('2.0 opened while the new Faber was closing: never both, and no message lost', closing);

    // ==== the entry 2.0 left to start with Windows, as Windows runs it
    keep({ now: 'the entry 2.0 left to start with Windows, as Windows runs it' });
    const entry = async () => run('cmd.exe', ['/d', '/s', '/c', `"start "" ${reg(RUN, 'Faber')}"`], { windowsVerbatimArguments: true });
    await entry();
    await answers(GOOD);
    const [tray] = here.processes().filter((row) => !row.line.includes('--type='));
    assert.ok(tray.line.includes('--autostart'));
    assert.equal(windows(tray.pid).length, 0, 'in the tray');
    // An entry of a 2.0 that was in another folder is still there after the new one came: 2.0 finds the new one open.
    run('reg.exe', ['add', RUN, '/v', 'Faber', '/d', `"${older.exe}" --autostart`, '/f']);
    const beforeEntry = contents();
    await entry();
    await pause(10_000);
    assert.equal(older.processes().length, 0, '2.0 ended');
    assert.equal(windows(tray.pid).length, 0, 'and no window came');
    const byEntry = changed(beforeEntry, contents());
    assert.ok(!byEntry.some((name) => /^(conversations|projects|settings)/.test(name)), byEntry.join());
    await stop();
    run('reg.exe', ['add', RUN, '/v', 'Faber', '/d', `"${exe}" --autostart`, '/f']);
    said("2.0's own start with Windows opens the new Faber in the tray; one that still names another 2.0 ends beside it", { changedMeanwhile: byEntry });

    // ==== this Faber's own updater: a failed install, then a good one with a tool server still running
    keep({ now: "this Faber's own updater" });
    feeding(true);
    offer = { version: '2.1.1', file: path.join(made, asset(BAD)) };
    const own = walk(place);
    open(['--autostart']);
    await eventually('The new Faber did not try the update', () => failed(), 240_000);
    await answers(GOOD);
    assert.equal(failed().reason, 'blocked');
    assert.deepEqual(walk(place), own);
    registered(GOOD, place);
    said('its own failed install is undone and Faber opens again', failed());
    await stop();

    // ==== an installer ended half way, as by a power cut: Windows runs it again at the next sign-in
    keep({ now: 'an installer ended half way, as by a power cut' });
    const ONCE = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce';
    const beforeCut = walk(place).map((name) => [name, digest(path.join(place, name))]);
    const commandWas = digest(path.join(place, 'bin/faber.exe'));
    writeFileSync(path.join(place, 'die-once'), '');
    assert.equal(install(path.join(made, asset(NEXT)), `/S /UPDATE /D=${place}`).code, 9);
    const interrupted = path.join(place, '.faber-transaction');
    assert.ok(existsSync(path.join(interrupted, 'Faber.publishing')) && existsSync(path.join(interrupted, 'old/faber.exe')), 'it was half way');
    // No command line beside files of two versions; and the next install that fails gives the old one back.
    const commandLine = path.join(place, 'bin/faber.exe');
    assert.ok(!existsSync(commandLine), 'half way there is no command line');
    const command = reg(ONCE, '!Faber-install');
    assert.equal(command, `"${path.join(made, asset(NEXT))}" /S /UPDATE /D=${place}`);
    assert.equal(reg(ONCE, '!Faber-install-2'), undefined);
    assert.notEqual(install(path.join(made, asset(BAD)), `/S /UPDATE /D=${place}`).code, 0);
    assert.equal(digest(commandLine), commandWas, 'the command line is back after the undo');
    assert.deepEqual(walk(place).map((name) => [name, digest(path.join(place, name))]), beforeCut);
    registered(GOOD, place);
    assert.equal(reg(ONCE, '!Faber-install'), undefined, 'a complete rollback retired the interrupted installer');
    assert.equal(reg(ONCE, '!Faber-install-2'), undefined);
    writeFileSync(path.join(place, 'die-once'), '');
    assert.equal(install(path.join(made, asset(NEXT)), `/S /UPDATE /D=${place}`).code, 9);
    const retry = reg(ONCE, '!Faber-install');
    assert.equal(retry, command, 'a new interruption registered its own recovery');
    assert.equal(install(path.join(made, asset(NEXT)), retry.slice(retry.indexOf('/S'))).code, 0);
    assert.equal(reg(ONCE, '!Faber-install'), undefined);
    assert.equal(reg(ONCE, '!Faber-install-2'), undefined);
    assert.ok(!readdirSync(place).some((name) => name.startsWith('.faber-')));
    registered(NEXT, place);
    open(['--autostart']);
    await answers(NEXT);
    await stop();
    assert.equal(install(path.join(made, asset(GOOD)), `/S /UPDATE /D=${place}`).code, 0);
    said('an installer ended half way is run again by Windows, and Faber opens');

    // ==== the person presses "Update ready, restart" in the window, with a conversation open and answering
    keep({ now: 'the person restarts to update, with a conversation open and answering' });
    offer = { version: NEXT, file: path.join(made, asset(NEXT)) };
    here.open();
    await answers(GOOD);
    const main5 = () => here.processes().find((row) => !row.line.includes('--type=') && !row.line.includes('main.js')).pid;
    // A name of its own: the AI may give several the same one.
    const title = 'The one kept open';
    here.ask('call', 'rename', JSON.stringify({ id: both, title }));
    // What this version brought is shown once, over everything, until the person goes on.
    const words = (key) => new RegExp(`'${key.replace('.', '\\.')}': '([^']+)'`).exec(readFileSync(path.join(root, 'ui/locales/pt-BR.ts'), 'utf8'))[1];
    if (await eventually('The window shows nothing', () => { const lines = onScreen(main5()); return lines?.length > 20 && lines; }, 60_000)
      .then((lines) => lines.some((line) => line.includes(words('notes.title'))))) await eventually('What is new did not close', () => onScreen(main5(), words('notes.continue')), 60_000);
    await eventually(`"${title}" is not in the window`, () => {
      const pressed = onScreen(main5(), title);
      if (!pressed) throw new Error(`it shows: ${onScreen(main5()).filter((line) => !/^(Pane|Group)/.test(line)).join('; ')}`);
      return pressed;
    }, 120_000);
    await here.say('U1 new', both);
    expected.push('U1 new');
    await begin(here, 'U2 new');
    // In the language this person chose.
    const ready = words('update.ready');
    const both2 = (lines) => ['U1 new', 'U2 new'].every((words) => lines.some((line) => line.startsWith('Text:') && line.includes(words)));
    await eventually('The conversation is not open', () => both2(onScreen(main5())), 60_000);
    await eventually('The window did not offer the restart', () => onScreen(main5(), ready), 240_000);
    await answers(NEXT);
    registered(NEXT, place);
    assert.equal(failed(), null);
    const after5 = await eventually('The same conversation did not come back', () => { const lines = onScreen(main5()); return both2(lines) && lines; }, 120_000);
    assert.ok(after5.some((line) => line.endsWith(`v${NEXT}`)), `the version shown: ${after5.filter((line) => / v\d/.test(line)).join()}`);
    // What was cut goes on by itself.
    await eventually('The cut answer did not go on', () => here.read(both).at(-1).status === 'done', 120_000);
    assert.deepEqual(saved(both).filter((text) => / (new|old)$/.test(text)), expected);
    kept();
    await stop();
    assert.equal(install(path.join(made, asset(GOOD)), `/S /UPDATE /D=${place}`).code, 0);
    said('the person pressed "Update ready, restart" with an answer coming: the new version came back with the same conversation open, and the answer went on');

    // The version that goes on by itself is not tried twice in a day; the step before took it already.
    rmSync(path.join(data, 'update-tried'), { force: true });
    // An AI's tool server: it starts while Faber is open, and stays when Faber closes.
    keep({ now: 'an update with a tool server open' });
    offer = { version: GOOD, file: path.join(made, asset(GOOD)) };
    // A hidden Faber ends with its window; the person's would stay in the tray.
    quiet.open();
    await answers(GOOD, quiet);
    const line = spawn(path.join(place, 'bin/faber.exe'), ['mcp'], { stdio: ['pipe', 'pipe', 'ignore'] });
    let lineEnded = false;
    line.once('exit', () => { lineEnded = true; });
    let heard = '';
    line.stdout.on('data', (chunk) => { heard += chunk; });
    line.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })}\n`);
    await eventually('The tool server did not answer', () => heard.includes('"serverInfo"'), 30_000);
    const apps = () => here.processes().filter((row) => !row.line.includes('main.js'));
    here.closeWindow(apps().find((row) => !row.line.includes('--type=')).pid);
    await eventually('Faber did not end', () => apps().length === 0, 30_000);
    await pause(1000);
    assert.ok(!lineEnded, 'the tool server runs');
    offer = { version: NEXT, file: path.join(made, asset(NEXT)) };
    const callers2 = calling(path.join(place, 'bin/faber.exe'), ['--json', '--no-start', '--data', data, 'status'], process.env, 2);
    open(['--autostart']);
    await answers(NEXT);
    said('the new Faber updated itself with a tool server open and others calling its command line', { serverStillRuns: !lineEnded, calls: await callers2.stop() });
    line.kill();
    registered(NEXT, place);
    assert.equal(failed(), null);
    kept();
    assert.deepEqual(saved(both).filter((text) => / (new|old)$/.test(text)), expected);
    await stop();
    assert.equal(drafts3().local['faber.unsent.chat'], TEXT);

    // ==== going back to 2.0, over the new one and after an uninstall
    keep({ now: 'going back to 2.0, over the new one and after an uninstall' });
    const again = async (how) => {
      registered(TWO.version, place);
      offer = { version: TWO.version, file: path.join(made, asset(GOOD)) };
      open();
      await answers(TWO.version);
      assert.equal(await page(DRAFTS), drafts, "2.0's drafts");
      for (const id of [chat, inProject, talk, both]) assert.deepEqual(here.ask('call', 'conversation', JSON.stringify({ id })).messages.map(({ text }) => text), saved(id));
      assert.deepEqual(here.ask('projects').map((item) => item.id), ['site']);
      await here.say(`Back ${how}`, talk);
      await stop();
      kept();
      said(`went back to 2.0 ${how}: it opens, with its drafts, the project and every conversation, and one goes on`);
    };
    assert.equal(install(two, `/S /D=${place}`).code, 0);
    await again('over the new Faber');
    assert.equal(install(path.join(made, asset(NEXT)), '/S').code, 0, 'no folder given: it finds the one in use');
    registered(NEXT, place);
    await uninstall(place);
    assert.deepEqual(walk(place), Object.keys(strays).sort(), "only the person's own files stay");
    assert.equal(reg(RUN, 'Faber'), undefined);
    assert.ok(links.every((link) => !existsSync(link)));
    kept();
    said('the uninstall removed its files, keys, shortcuts and autostart, and nothing else');
    assert.equal(install(two, `/S /D=${place}`).code, 0);
    await again('after the uninstall');

    // ==== words typed in the 2.0 the person went back to, and then the update again
    keep({ now: 'words typed in the 2.0 the person went back to, and then the update again' });
    open();
    await answers(TWO.version);
    await page(`localStorage.setItem('faber.unsent.back', 'typed after going back')`);
    await pause(8000);
    await stop();
    assert.equal(install(path.join(made, asset(NEXT)), `/S /UPDATE /D=${place}`).code, 0);
    const third = here.open();
    await answers(NEXT);
    await eventually('The window did not show', () => windows(third.pid).length > 0, 60_000);
    here.closeWindow(third.pid);
    await pause(8000);
    await stop();
    const backDrafts = drafts3();
    assert.deepEqual([backDrafts.local['faber.unsent.back'], backDrafts.local['faber.unsent.chat']], ['typed after going back', TEXT]);
    assert.equal(install(two, `/S /D=${place}`).code, 0);
    said('words typed in 2.0 after going back to it came along at the second update, beside the earlier ones');

    // ==== with no draft and its window closed, 2.0 updates with nobody asking
    keep({ now: 'with no draft and its window closed, 2.0 updates with nobody asking' });
    patchTwo();
    open();
    await page(`Object.keys(localStorage).filter((key) => key.startsWith('faber.unsent')).forEach((key) => localStorage.removeItem(key))`);
    await pause(8000);
    await stop();
    // A version tried in the last day is not installed unattended, and this one was.
    rmSync(path.join(data, 'update-tried'), { force: true });
    offer = { version: NEXT, file: path.join(made, asset(NEXT)) };
    open(['--autostart']);
    await answers(NEXT);
    const [alone] = here.processes().filter((row) => !row.line.includes('--type='));
    assert.ok(alone.line.includes('--autostart') && windows(alone.pid).length === 0, 'it came back in the tray');
    registered(NEXT, place);
    kept();
    said('2.0 in the tray updated by itself and came back in the tray');

    // ==== a message to Antigravity, whose tool server is the packed command line: no console window may show up
    keep({ now: 'a message to Antigravity' });
    feeding(false);
    await stop();
    // Consoles in the old host, whose window is there at once: the look of run 13 did not see one
    // that this machine opened in Windows Terminal.
    for (const name of ['DelegationConsole', 'DelegationTerminal']) {
      assert.equal(run('reg.exe', ['add', 'HKCU\\Console\\%%Startup', '/v', name, '/d', '{B23D10C0-E52E-411E-9D5B-C09FDF709C7D}', '/f']).status, 0);
    }
    let look = await consoles();
    run('cmd.exe', ['/d', '/s', '/c', '"start "" cmd.exe /d /c ping -n 4 127.0.0.1"'], { windowsVerbatimArguments: true });
    await look.one();
    await look.seen();
    await pause(5000);
    here.open();
    await answers(NEXT);
    look = await consoles();
    const { tools: given, said: toolSaid } = await here.tool('site');
    await here.say('A console must not show for this either');
    assert.ok(given.includes('faber') && /rename/.test(toolSaid), toolSaid);
    const servers = readFileSync(path.join(world, 'servers.txt'), 'utf8').trim().split('\n').map(Number);
    assert.ok(processesOf(path.join(place, 'bin/faber.exe')).some((row) => servers.includes(row.pid)), 'the tool server is the packed command line');
    const main4 = here.processes().find((row) => !row.line.includes('--type=') && !row.line.includes('main.js'));
    const serverEndedMs = { afterItsCli: await here.serverEnds('site', world, (cli) => process.kill(cli)) };
    serverEndedMs.afterFaberKilled = await here.serverEnds('site', world, () => process.kill(main4.pid, 'SIGKILL'));
    await pause(1000);
    assert.deepEqual(await look.seen(), []);
    await stop();
    said('Antigravity answered with one of the tools of the installed Faber, whose tool server ended with its owner though nobody read it, and no console window showed', { tools: given, serverEndedMs });
    report.pass = true;
  } catch (error) {
    report.error = error.stack ?? String(error);
    process.exitCode = 1;
    try {
      report.processes = processes();
      report.browser = powershell(`(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Select-Object -First 1).CommandLine`);
      report.files = existsSync(place) ? walk(place) : [];
      report.data = existsSync(data) ? readdirSync(data) : [];
      for (const name of ['startup.log', 'crashes.jsonl']) {
        const file = path.join(data, name);
        if (existsSync(file)) report[name] = readFileSync(file, 'utf8').split('\n').slice(-30);
      }
      report.said = powershell(`Get-Process | Where-Object { $_.MainWindowTitle } | ForEach-Object { "$($_.Id) $($_.ProcessName): $($_.MainWindowTitle)" }`).split(/\r?\n/);
    } catch { /* The first error is the one to read. */ }
  } finally {
    const log = path.join(data, 'update.log');
    if (existsSync(log)) report.log = readFileSync(log, 'utf8').split('\n');
    report.requests = requests;
    feeding(false);
    feed.closeAllConnections();
    feed.close();
    endFabers();
    if (/^[0-9A-F]{40}$/i.test(thumbprint)) powershell(`Remove-Item 'Cert:\\LocalMachine\\Root\\${thumbprint}','Cert:\\LocalMachine\\My\\${thumbprint}' -ErrorAction SilentlyContinue`);
    keep({ done: true });
    if (!report.pass) console.log(JSON.stringify(report, null, 2));
  }
}

/** Waits up to `minutes` for a proof that runs by itself; answers its report. Notes the machine's health meanwhile, and ends
 * the proof before it takes the machine with it. */
async function follow(minutes) {
  const read = () => { try { return JSON.parse(readFileSync(reportFile, 'utf8')); } catch { return {}; } };
  const health = path.join(path.dirname(reportFile), 'health.log');
  for (const end = Date.now() + minutes * 60_000; Date.now() < end && !read().done;) {
    const listed = run('tasklist.exe', ['/fo', 'csv', '/nh'], { timeout: 20_000 }).stdout ?? '';
    const [all, fabers] = [listed.split('\n').length, listed.split('"faber.exe"').length - 1];
    const freeMB = Math.round(freemem() / 1e6);
    const { now, pid } = read();
    appendFileSync(health, `${new Date().toISOString()} free=${freeMB}MB processes=${all} faber=${fabers} ${now ?? ''}\n`);
    if (pid && (freeMB < 700 || fabers > 60)) {
      writeFileSync(reportFile, JSON.stringify({ ...read(), done: true, error: `ended from outside: ${freeMB} MB free, ${fabers} processes of Faber` }, null, 2));
      process.kill(pid);
      const hosts = path.join(process.env.SystemRoot, 'System32/drivers/etc/hosts');
      writeFileSync(hosts, readFileSync(hosts, 'latin1').replace('127.0.0.1 github.com\r\n', ''), 'latin1');
      endFabers();
      appendFileSync(health, listed);
    }
    await pause(5000);
  }
  const { steps = [], now, minutes: at, done, pass, error } = read();
  console.log(JSON.stringify({ passed: steps.length, now, at, done, pass, error }, null, 2));
  return pass;
}

if (process.argv.includes('--build')) await build();
else if (process.argv.includes('--start')) {
  const log = openSync(path.join(path.dirname(reportFile), 'proof.log'), 'w');
  spawn(process.execPath, [import.meta.filename], { detached: true, stdio: ['ignore', log, log] }).unref();
} else if (process.argv.includes('--follow')) await follow(2);
else if (process.argv.includes('--end')) process.exitCode = (await follow(0)) ? 0 : 1;
else await prove();
