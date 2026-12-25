// Proves the Windows installer (docs/dev/windows-installer.md): from nothing, over a real Faber 2.0 through 2.0's own
// updater, a failed install, this Faber's own updates, going back to 2.0, and the uninstall.
//
//   node scripts/prove-install.mjs --build   builds the installers the proof uses, with a key made for this run
//   node scripts/prove-install.mjs           runs it: only on a fresh GitHub-hosted Windows, since both Fabers share the
//                                            person's own folders and registry keys
//
// 2.0 trusts only the owner's key, which this never looks for. The proof changes the public key inside its installed copy
// of the public 2.0.0 for its own, byte for byte of the same length; nothing else of 2.0 is touched.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, createPrivateKey, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { dist } from './dist.mjs';

assert.equal(process.platform, 'win32');
const root = path.resolve(import.meta.dirname, '..');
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
  const extra = path.join(made, 'proof-extra');
  mkdirSync(extra, { recursive: true });
  writeFileSync(path.join(extra, 'smoke.json'), JSON.stringify({ key: pub }));
  for (const [version, define] of [[GOOD, ['FAST']], [NEXT, ['FAST']], [BAD, ['FAST', 'FAIL_AFTER_SWAP']]]) {
    const { installer, megabytes } = await dist({ smoke: true, version, define, extra });
    console.log(`${path.basename(installer)} ${megabytes.toFixed(1)} MB`);
  }
  writeFileSync(keyFile, JSON.stringify({ pub, id: id.toString('hex'), pem: privateKey.export({ format: 'pem', type: 'pkcs8' }) }));
}

const report = { steps: [] };
const said = (step, detail) => {
  report.steps.push(detail === undefined ? step : { [step]: detail });
  console.log(`ok  ${step}${detail === undefined ? '' : `  ${JSON.stringify(detail)}`}`);
};

const run = (file, args, options = {}) => spawnSync(file, args, { windowsHide: true, encoding: 'utf8', timeout: 180_000, ...options });
function powershell(source) {
  const home = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0');
  const encoded = Buffer.from(`$ProgressPreference='SilentlyContinue'; $ErrorActionPreference='Stop'; ${source}`, 'utf16le').toString('base64');
  const result = run(path.join(home, 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { env: { ...process.env, PSModulePath: path.join(home, 'Modules') } });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}
async function eventually(label, check, ms = 120_000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) { last = error; }
    await pause(500);
  }
  throw new Error(`${label}${last ? ` (${last.message})` : ''}`);
}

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
  const { pub, id, pem } = JSON.parse(readFileSync(keyFile, 'utf8'));
  const secret = createPrivateKey(pem);
  mkdirSync(work, { recursive: true });

  const reg = (key, name) => {
    const result = run('reg.exe', ['query', key, ...(name === '' ? ['/ve'] : ['/v', name])]);
    return result.status === 0 ? /REG_\w+\s+(.*?)\r?\n/.exec(result.stdout)?.[1] : undefined;
  };
  const processes = () => JSON.parse(powershell(`ConvertTo-Json -Compress -InputObject @(Get-CimInstance Win32_Process | Where-Object { $_.Name -like 'faber*.exe' -or $_.Name -like 'Faber-setup*' } | Select-Object ProcessId,ExecutablePath,CommandLine)`) || '[]');
  const stop = async () => {
    run('taskkill.exe', ['/F', '/T', '/IM', 'faber.exe']);
    await eventually('Faber did not end', () => processes().length === 0, 30_000);
  };
  const install = (file, line) => {
    const began = performance.now();
    const result = run(file, [line], { windowsVerbatimArguments: true });
    return { code: result.status, ms: Math.round(performance.now() - began) };
  };
  const open = (args = []) => spawn(exe, args, { detached: true, stdio: 'ignore' }).unref();
  const walk = (at, under = '') => readdirSync(path.join(at, under), { withFileTypes: true })
    .flatMap((entry) => (entry.isDirectory() ? walk(at, `${under}${entry.name}/`) : [`${under}${entry.name}`])).sort();
  const digest = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
  const smoke = (version) => path.join(data, `smoke-${version}.json`);
  const smokeOf = (version) => { const value = JSON.parse(readFileSync(smoke(version), 'utf8')); return value.ready ? value : undefined; };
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
  const pfx = path.join(work, 'feed.pfx');
  const thumbprint = powershell(`
    $cert = New-SelfSignedCertificate -DnsName 'github.com' -Type SSLServerAuthentication -CertStoreLocation 'Cert:\\LocalMachine\\My'
    Export-PfxCertificate -Cert $cert -FilePath '${pfx}' -Password (ConvertTo-SecureString 'proof' -Force -AsPlainText) | Out-Null
    Export-Certificate -Cert $cert -FilePath '${pfx}.cer' | Out-Null
    Import-Certificate -FilePath '${pfx}.cer' -CertStoreLocation 'Cert:\\LocalMachine\\Root' | Out-Null
    $cert.Thumbprint`);
  const feed = createServer({ pfx: readFileSync(pfx), passphrase: 'proof' }, (req, res) => {
    requests.push(`${req.headers['user-agent']} ${req.url}`);
    if (req.url === '/startRED/faber/releases/latest/download/latest.json') res.end(manifest());
    else if (req.url === `/startRED/faber/releases/download/v${offer.version}/${asset(offer.version)}`) {
      res.writeHead(200, { 'Content-Length': statSync(offer.file).size });
      createReadStream(offer.file).pipe(res);
    } else res.writeHead(404).end();
  });

  // ---- 2.0's own page, through WebView2's debugging port
  const page = async (script) => {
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
    writeFileSync(hosts, Buffer.concat([hostsBefore, Buffer.from('\r\n127.0.0.1 github.com\r\n')]));
    powershell('Clear-DnsClientCache');

    // ==== from nothing
    assert.ok(!existsSync(data) && reg(UNINSTALL, 'DisplayName') === undefined, 'a runner without Faber');
    mkdirSync(data);
    const standard = path.join(LOCALAPPDATA, 'Faber');
    const zero = install(path.join(made, asset(GOOD)), '/S');
    assert.equal(zero.code, 0);
    registered(GOOD, standard);
    assert.ok(links.every((link) => existsSync(link)), 'the Start menu and desktop shortcuts');
    spawn(path.join(standard, 'faber.exe'), [], { detached: true, stdio: 'ignore' }).unref();
    assert.equal((await eventually('The app did not open', () => smokeOf(GOOD))).moved, 'none');
    assert.deepEqual(JSON.parse(run(path.join(standard, 'bin/faber.exe'), ['a b', 'c"d']).stdout), { version: GOOD, args: ['a b', 'c"d'] });
    await stop();
    await uninstall(standard);
    assert.ok(!existsSync(standard) && links.every((link) => !existsSync(link)));
    assert.ok(existsSync(smoke(GOOD)), 'the data folder stays');
    rmSync(data, { recursive: true });
    rmSync(profile, { recursive: true, force: true });
    said('installed from nothing, opened, ran the command line, uninstalled with nothing left', { installMs: zero.ms });

    // ==== a real 2.0 with a person's things in it
    const two = path.join(work, asset(TWO.version));
    assert.equal(digest(two), TWO.sha256);
    assert.equal(install(two, `/S /D=${place}`).code, 0);
    registered(TWO.version, place);
    patchTwo();
    const strays = { 'faber.exe.kept-by-hand': 'mine', 'locales/mine.txt': 'mine too' };
    for (const [name, text] of Object.entries(strays)) {
      mkdirSync(path.dirname(path.join(place, name)), { recursive: true });
      writeFileSync(path.join(place, name), text);
    }
    const chat = '11111111-1111-4111-8111-111111111111';
    mkdirSync(path.join(data, 'conversations'), { recursive: true });
    writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ language: 'pt-BR', setup: 'done', tutorialDone: true }));
    writeFileSync(path.join(data, 'conversations', `${chat}.json`), JSON.stringify({
      id: chat, area: 'chat', title: 'Kept', createdAt: 1, updatedAt: 1, queued: [], messages: [{ id: 'seed', role: 'user', text: 'Keep me', at: 1 }],
    }));
    run('reg.exe', ['add', RUN, '/v', 'Faber', '/d', `"${exe}" --autostart`, '/f']);
    open();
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
    said('2.0.0 installed in a chosen folder, with drafts, an attachment, a conversation, autostart and strays');

    // ==== 2.0 is offered an update whose install fails: the person presses "Update ready, restart"
    const exeBefore = digest(exe);
    const filesBefore = walk(place);
    offer = { version: BAD, file: path.join(made, asset(BAD)) };
    await pressRestart();
    // The public 2.0.0 says it only in `update.log`; `update-failed` came to 2.0 after that release.
    await eventually('2.0 did not note the failed install', () => /install-failed installer exit code 2\b/.test(updateLog()));
    await eventually('2.0 did not open again', () => processes().some((row) => row.ExecutablePath?.toLowerCase() === exe.toLowerCase()));
    assert.equal(digest(exe), exeBefore);
    assert.deepEqual(walk(place), filesBefore, 'the old files, and only they');
    registered(TWO.version, place);
    said('a failed install left 2.0 whole and open');
    assert.equal(await page(DRAFTS), drafts, 'the drafts after the failed install');

    // ==== the update itself, by 2.0's own updater: with an unsent draft 2.0 waits for the person to press it
    const kept = () => {
      assert.equal(JSON.parse(readFileSync(path.join(data, 'settings.json'), 'utf8')).language, 'pt-BR');
      assert.equal(JSON.parse(readFileSync(path.join(data, 'conversations', `${chat}.json`), 'utf8')).messages[0].text, 'Keep me');
    };
    const linksBefore = links.map((link) => existsSync(link) && digest(link));
    offer = { version: GOOD, file: path.join(made, asset(GOOD)) };
    const layout = await page(`localStorage.getItem('faber.layout')`);
    await pressRestart();
    const updated = await eventually('2.0 did not become the new Faber', () => smokeOf(GOOD), 300_000);
    report.updated = updated;
    assert.equal(updated.exe.toLowerCase(), exe.toLowerCase());
    assert.ok(!updated.args.includes('--autostart'), 'it came back with its window');
    registered(GOOD, place);
    assert.equal(failed(), null);
    report.installedByTwo = /installed in \d+ ms/.exec(updateLog())?.[0];
    assert.ok(report.installedByTwo, '2.0 noted a good install');
    assert.ok(!existsSync(path.join(place, 'bin/faber.exe.old')) && !readdirSync(place).some((name) => name.startsWith('.faber-')));
    for (const [name, text] of Object.entries(strays)) assert.equal(readFileSync(path.join(place, name), 'utf8'), text);
    assert.deepEqual(links.map((link) => existsSync(link) && digest(link)), linksBefore);
    assert.equal(reg(RUN, 'Faber'), `"${exe}" --autostart`);
    kept();
    said('UPDATED OVER 2.0 by its own updater: same folder, one app, shortcuts, autostart, strays and data kept');
    assert.equal(updated.screen.local['faber.unsent.chat'], TEXT);
    assert.equal(updated.screen.local['faber.layout'], layout);
    assert.deepEqual(updated.screen.attachments.images.map((item) => [item.name, item.mediaType, item.bytes.type, item.bytes.size]), [['a.png', 'image/png', 'image/png', 200000]]);
    assert.deepEqual(updated.screen.attachments.files.map((item) => [item.name, item.bytes.size]), [['n.txt', 5]]);
    said('the drafts, the attachments and the layout came along', { moved: updated.moved, ms: updated.moveMs });

    // The move once more, from a profile no 2.0 is writing to: every file of it stays as it was.
    await stop();
    const profile2 = path.join(profile, 'EBWebView');
    const sums = () => Object.fromEntries(walk(profile2).map((name) => [name, digest(path.join(profile2, name))]));
    const old = sums();
    rmSync(path.join(profile, 'window'), { recursive: true });
    rmSync(smoke(GOOD));
    open();
    assert.equal((await eventually('The new Faber did not move the drafts again', () => smokeOf(GOOD))).screen.local['faber.unsent.chat'], TEXT);
    assert.deepEqual(sums(), old, "2.0's own profile was only read");
    said("2.0's profile is only read", { files: Object.keys(old).length });

    // ==== this Faber's own updater: a failed install, then a good one with a command line still running
    await stop();
    offer = { version: '2.1.1', file: path.join(made, asset(BAD)) };
    rmSync(smoke(GOOD));
    open();
    await eventually('The new Faber did not keep the update', () => smokeOf(GOOD)?.update.phase === 'ready');
    const own = walk(place);
    const pressed = smokeOf(GOOD).pid;
    writeFileSync(path.join(data, 'smoke-restart'), '');
    await eventually('The new Faber did not come back from a failed install', () => smokeOf(GOOD)?.pid !== pressed && smokeOf(GOOD)?.pid);
    assert.equal(failed()?.reason, 'blocked');
    assert.deepEqual(walk(place), own);
    said('its own failed install is undone and Faber opens again', failed());
    await stop();
    const line = spawn(path.join(place, 'bin/faber.exe'), ['wait'], { stdio: ['pipe', 'pipe', 'ignore'] });
    await new Promise((resolve) => line.stdout.once('data', resolve));
    offer = { version: NEXT, file: path.join(made, asset(NEXT)) };
    open(['--autostart']);
    const cliHeld = await Promise.race([eventually('The new Faber did not update itself', () => smokeOf(NEXT), 240_000).then(() => 'updated'), new Promise((resolve) => line.once('exit', () => resolve('command line ended')))]);
    said('with a command line running', cliHeld);
    if (cliHeld !== 'updated') await eventually('The new Faber did not update itself', () => smokeOf(NEXT), 240_000);
    line.kill();
    registered(NEXT, place);
    assert.equal(failed(), null);
    assert.equal(smokeOf(NEXT).moved, 'done', 'the drafts move once');
    assert.equal(smokeOf(NEXT).screen.local['faber.unsent.chat'], TEXT);
    said('the new Faber updated itself');
    await stop();

    // ==== going back to 2.0, over the new one and after an uninstall
    const again = async (how) => {
      registered(TWO.version, place);
      offer = { version: TWO.version, file: path.join(made, asset(GOOD)) };
      open();
      assert.equal(await page(DRAFTS), drafts, "2.0's drafts");
      const told = JSON.parse(run(path.join(place, 'bin/faber.exe'), ['--json', '--no-start', 'call', 'conversation', JSON.stringify({ id: chat })]).stdout);
      assert.equal(told.messages[0].text, 'Keep me');
      await stop();
      said(`went back to 2.0 ${how}: it opens, with its drafts and the conversation`);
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

    // ==== with no draft and its window closed, 2.0 updates with nobody asking
    patchTwo();
    open();
    await page(`Object.keys(localStorage).filter((key) => key.startsWith('faber.unsent')).forEach((key) => localStorage.removeItem(key))`);
    await pause(8000);
    await stop();
    // A version tried in the last day is not installed unattended, and this one was.
    rmSync(path.join(data, 'update-tried'), { force: true });
    rmSync(smoke(NEXT));
    offer = { version: NEXT, file: path.join(made, asset(NEXT)) };
    open(['--autostart']);
    const alone = await eventually('2.0 did not update by itself', () => smokeOf(NEXT), 300_000);
    assert.ok(alone.args.includes('--autostart'), 'it came back in the tray');
    registered(NEXT, place);
    kept();
    said('2.0 in the tray updated by itself and came back in the tray');
    report.pass = true;
  } catch (error) {
    report.error = error.stack ?? String(error);
    process.exitCode = 1;
    try {
      report.processes = processes();
      report.browser = powershell(`(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Select-Object -First 1).CommandLine`);
      report.files = existsSync(place) ? walk(place) : [];
      report.data = existsSync(data) ? readdirSync(data) : [];
      const oops = path.join(data, 'smoke-error.txt');
      if (existsSync(oops)) report.smokeError = readFileSync(oops, 'utf8');
    } catch { /* The first error is the one to read. */ }
  } finally {
    const log = path.join(data, 'update.log');
    if (existsSync(log)) report.log = readFileSync(log, 'utf8').split('\n');
    report.requests = requests;
    writeFileSync(hosts, hostsBefore);
    feed.closeAllConnections();
    feed.close();
    run('taskkill.exe', ['/F', '/T', '/IM', 'faber.exe']);
    if (/^[0-9A-F]{40}$/i.test(thumbprint)) powershell(`Remove-Item 'Cert:\\LocalMachine\\Root\\${thumbprint}','Cert:\\LocalMachine\\My\\${thumbprint}' -ErrorAction SilentlyContinue`);
    writeFileSync(path.join(work, 'report.json'), JSON.stringify(report, null, 2));
    if (!report.pass) console.log(JSON.stringify(report, null, 2));
  }
}

await (process.argv.includes('--build') ? build() : prove());
