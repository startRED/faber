// The hosted Windows runner is disposable. This uses the original release assets and the original updater signature.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { get } from 'node:http';
import { createServer as serveHttps } from 'node:https';
import { createServer } from 'node:net';
import { basename, dirname, join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';

assert.equal(process.platform, 'win32');
assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted', 'Only a fresh hosted Windows runner may install these packages');
const { BASELINE: baseline, CUTOVER_TAG: tag, CUTOVER_DIGEST: digest, RUNNER_TEMP: temp, APPDATA: config } = process.env;
assert.match(tag, /^v\d+\.\d+\.\d+(-preview\.\d+)?$/);
assert.match(baseline, /^1\.0\.[23]$/);
assert.match(digest, /^sha256:[a-f0-9]{64}$/);
const version = tag.slice(1);
const assets = join(temp, 'faber-cutover');
const install = join(temp, 'faber-cutover-install');
const data = join(config, 'Faber');
const program = join(install, 'faber.exe');
const cli = join(install, 'bin', 'faber.exe');
const legacy = join(install, 'resources', 'app.asar');
const windowsAsset = `Faber_${version}_x64-setup.exe`;
const installer = join(assets, windowsAsset);
const settings = { language: 'pt-BR', setup: 'done', previews: true, tutorialDone: true };
const id = '11111111-1111-4111-8111-111111111111';
const message = 'Keep this conversation through the signed Windows update';
const conversation = join(data, 'conversations', `${id}.json`);
const fixture = JSON.parse(readFileSync(new URL('../tests/fixtures/desktop-electron-draft.json', import.meta.url)));
const report = { baseline, version, digest, observations: [] };
const started = [];
let feed;
let socket;

function run(file, args, options = {}) {
  return spawnSync(file, args, { windowsHide: true, encoding: 'utf8', timeout: 120_000, ...options });
}

function launch(file, args = [], options = {}) {
  const child = spawn(file, args, { windowsHide: true, stdio: 'ignore', ...options });
  child.on('error', (error) => report.observations.push(error.message));
  started.push(child);
  return child;
}

function powershell(source) {
  const prelude = "$ProgressPreference = 'SilentlyContinue'; Import-Module Microsoft.PowerShell.Security -ErrorAction Stop; ";
  const encoded = Buffer.from(prelude + source, 'utf16le').toString('base64');
  const home = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0');
  const result = run(join(home, 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
    env: { ...process.env, PSModulePath: join(home, 'Modules') },
  });
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  return result.stdout;
}

function installPackage(file) {
  const result = run(file, ['/S', `/D=${install}`], { windowsVerbatimArguments: true });
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
}

async function installConcurrently() {
  const attempt = () => new Promise((resolve, reject) => {
    const child = launch(installer, ['/S', `/D=${install}`], { windowsVerbatimArguments: true });
    const timeout = setTimeout(() => {
      child.kill();
      reject(new Error('A concurrent manual installer did not exit'));
    }, 120_000);
    child.once('close', (code) => {
      clearTimeout(timeout);
      resolve(code);
    });
  });
  const exitCodes = await Promise.all([attempt(), attempt()]);
  assert.ok(exitCodes.includes(0), 'One manual installer must finish');
  assert.ok(exitCodes.every((code) => [0, 1, 81].includes(code)), 'Both installers must exit normally');
  report.observations.push({ concurrentManualInstallerExitCodes: exitCodes });
}

async function eventually(label, check, ms = 90_000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await pause(350);
  }
  throw new Error(label);
}

function seed() {
  assert.ok(!existsSync(data) && !existsSync(install), 'Expected a runner without Faber data or installation');
  installPackage(join(assets, `Faber_${baseline}_x64-setup.exe`));
  assert.ok(existsSync(legacy), 'The published baseline must install Electron');
  for (const [name, encoded] of Object.entries(fixture)) {
    const file = join(data, 'webview', name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, Buffer.from(encoded, 'base64'));
  }
  mkdirSync(dirname(conversation), { recursive: true });
  writeFileSync(conversation, JSON.stringify({
    id, area: 'chat', title: 'Signed cutover conversation', createdAt: 1, updatedAt: 1, queued: [],
    messages: [{ id: 'seed', role: 'user', text: message, at: 1 }],
  }));
  writeFileSync(join(data, 'settings.json'), JSON.stringify(settings));
  report.observations.push('Installed the original Electron asset and seeded its draft, conversation and settings');
}

function installedVersion(file) {
  const result = run(file, ['--version'], { timeout: 5_000 });
  return result.status === 0 && result.stdout.trim().endsWith(version);
}

async function selfUpdate(manifest, url) {
  const passphrase = 'faber-disposable-test';
  const pfx = join(assets, 'local-feed.pfx');
  const thumbprintFile = join(assets, 'local-feed-thumbprint.txt');
  const hosts = join(process.env.SystemRoot, 'System32', 'drivers', 'etc', 'hosts');
  const originalHosts = readFileSync(hosts);
  const requests = [];
  try {
    powershell(`
      $ErrorActionPreference = 'Stop'
      $folder = Join-Path $env:RUNNER_TEMP 'faber-cutover'
      $cert = New-SelfSignedCertificate -DnsName 'github.com' -Type SSLServerAuthentication -CertStoreLocation 'Cert:\\LocalMachine\\My'
      Set-Content (Join-Path $folder 'local-feed-thumbprint.txt') $cert.Thumbprint
      $password = ConvertTo-SecureString '${passphrase}' -Force -AsPlainText
      Export-PfxCertificate -Cert $cert -FilePath (Join-Path $folder 'local-feed.pfx') -Password $password | Out-Null
      Export-Certificate -Cert $cert -FilePath (Join-Path $folder 'local-feed.cer') | Out-Null
      Import-Certificate -FilePath (Join-Path $folder 'local-feed.cer') -CertStoreLocation 'Cert:\\LocalMachine\\Root' | Out-Null
      Add-Content -LiteralPath (Join-Path $env:SystemRoot 'System32\\drivers\\etc\\hosts') -Value ([Environment]::NewLine + '127.0.0.1 github.com') -Encoding ascii
      Clear-DnsClientCache
    `);
    feed = serveHttps({ pfx: readFileSync(pfx), passphrase }, (req, res) => {
      const file = req.url ?? '';
      requests.push(file);
      if (file.endsWith('/latest.json') && file.startsWith('/startRED/faber/releases/')) {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': manifest.length }).end(manifest);
      } else if (file === url.pathname) {
        res.writeHead(200, { 'Content-Length': statSync(installer).size, 'Content-Type': 'application/octet-stream' });
        createReadStream(installer).pipe(res);
      } else res.writeHead(404).end();
    });
    await new Promise((resolve, reject) => {
      feed.once('error', reject);
      feed.listen(443, '127.0.0.1', resolve);
    });
    const old = launch(program, ['--autostart']);
    await eventually('The original Faber did not download and finish installing the signed update', () =>
      !existsSync(legacy) && installedVersion(program), 250_000);
    assert.ok(requests.includes(url.pathname), 'The old app itself downloaded the exact signed asset');
    const processes = await eventually('The installed Faber did not relaunch itself', () => {
      const rows = JSON.parse(powershell(`
        $rows = @(Get-CimInstance Win32_Process -Filter "Name='faber.exe'" | Select-Object ProcessId,ExecutablePath,CommandLine)
        ConvertTo-Json -Compress -InputObject $rows
      `));
      return rows.find((row) => row.ProcessId !== old.pid && row.ExecutablePath?.toLowerCase() === program.toLowerCase()
        && row.CommandLine?.includes('--autostart'));
    }, 60_000);
    report.observations.push('The original updater fetched the signed asset and reopened the new app');
    // The runner owns this exact process. Start it with a local debugging port to read the migrated renderer.
    process.kill(processes.ProcessId);
    await eventually('The relaunched app did not release its instance before the screen test', () => {
      try {
        process.kill(processes.ProcessId, 0);
        return false;
      } catch (error) {
        if (error.code !== 'ESRCH') throw error;
        return true;
      }
    }, 15_000);
  } finally {
    report.requests = requests;
    const log = join(data, 'update.log');
    if (existsSync(log)) report.updateLog = readFileSync(log, 'utf8');
    feed?.closeAllConnections();
    feed?.close();
    feed = undefined;
    writeFileSync(hosts, originalHosts);
    if (existsSync(thumbprintFile)) {
      const thumbprint = readFileSync(thumbprintFile, 'utf8').trim();
      assert.match(thumbprint, /^[0-9A-Fa-f]{40}$/);
      powershell(`
        Remove-Item -LiteralPath 'Cert:\\LocalMachine\\Root\\${thumbprint}' -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath 'Cert:\\LocalMachine\\My\\${thumbprint}' -ErrorAction SilentlyContinue
      `);
    }
  }
}

function debuggerPages(port) {
  return new Promise((resolve, reject) => {
    const request = get({ host: '127.0.0.1', port, path: '/json/list', agent: false, timeout: 1_000 }, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { body += chunk; });
      response.once('error', reject);
      response.once('end', () => {
        try {
          assert.equal(response.statusCode, 200);
          resolve(JSON.parse(body));
        } catch (error) { reject(error); }
      });
    });
    request.once('timeout', () => request.destroy(new Error('The native debugger did not answer')));
    request.once('error', reject);
  });
}

async function verifyDraft() {
  const reservation = createServer();
  await new Promise((resolve) => reservation.listen(0, '127.0.0.1', resolve));
  const { port } = reservation.address();
  await new Promise((resolve) => reservation.close(resolve));
  const app = launch(program, [], {
    stdio: ['ignore', 'ignore', 'pipe'],
    env: {
      ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^WEBVIEW2_/i.test(key))),
      FABER_DATA_DIR: data,
      FABER_HIDDEN: '1',
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--disable-component-update --remote-debugging-port=${port}`,
    },
  });
  let stderr = '';
  app.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-8000); });
  let page;
  try {
    page = await eventually('The installed Faber renderer did not launch', async () => {
      if (app.exitCode !== null) throw new Error(`The installed app exited with code ${app.exitCode}`);
      try {
        const pages = await debuggerPages(port);
        report.debugger = pages.map(({ type, url }) => ({ type, url }));
        return pages.find((entry) => entry.type === 'page'
          && ['http://tauri.localhost/', 'tauri://localhost/'].some((origin) => entry.url.startsWith(origin)));
      } catch (error) {
        report.debugger = error.message;
        return undefined;
      }
    });
  } finally {
    report.appStderr = stderr;
  }
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: {
    awaitPromise: true,
    returnByValue: true,
    expression: `(async () => {
      for (let i = 0; i < 300 && localStorage.getItem('faber.legacy-drafts-imported') !== '1'; i++)
        await new Promise(resolve => setTimeout(resolve, 200));
      if (localStorage.getItem('faber.legacy-drafts-imported') !== '1') throw new Error('draft import did not complete');
      const opening = indexedDB.open('faber.unsent');
      const db = await new Promise((resolve, reject) => {
        opening.onsuccess = () => resolve(opening.result);
        opening.onerror = () => reject(opening.error);
      });
      const read = db.transaction('attachments').objectStore('attachments').get('project:fixture');
      const file = (await new Promise((resolve, reject) => {
        read.onsuccess = () => resolve(read.result);
        read.onerror = () => reject(read.error);
      })).files[0];
      db.close();
      return {
        text: localStorage.getItem('faber.unsent.project:fixture'),
        consumed: localStorage.getItem('faber.unsent-attachments.chat:consumed'),
        name: file.name,
        bytes: Array.from(new Uint8Array(await file.bytes.arrayBuffer())),
      };
    })()`,
  }}));
  const reply = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('The installed app did not return draft data')), 70_000);
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.id !== 1) return;
      clearTimeout(timeout);
      if (message.error || message.result.exceptionDetails) reject(new Error(JSON.stringify(message.error ?? message.result.exceptionDetails)));
      else resolve(message.result.result.value);
    });
  });
  assert.deepEqual(reply, { text: 'Rascunho sintético 🧪', consumed: null, name: 'fixture.txt', bytes: [0, 1, 7, 255] });
  report.observations.push('Opened the installed app and read the exact migrated text and attachment');
}

try {
  assert.equal(`sha256:${createHash('sha256').update(readFileSync(installer)).digest('hex')}`, digest);
  const signature = readFileSync(installer + '.sig', 'utf8').trim();
  assert.match(signature, /^[a-zA-Z0-9+/=]+$/);
  const url = new URL(`https://github.com/startRED/faber/releases/download/${tag}/${windowsAsset}`);
  assert.equal(basename(url.pathname), windowsAsset);
  const windows = { signature, url: url.href };
  report.windows = { url: windows.url, signatureSha256: createHash('sha256').update(signature).digest('hex') };
  const manifestFile = join(assets, 'latest.json');
  // Other platforms may still be building. The old updater receives the real Windows asset and detached signature.
  const manifest = existsSync(manifestFile) ? readFileSync(manifestFile) : Buffer.from(JSON.stringify({
    version, notes: '', pub_date: new Date().toISOString(), platforms: { 'windows-x86_64': windows },
  }));
  const release = JSON.parse(manifest);
  assert.equal(release.version, version);
  assert.deepEqual(release.platforms['windows-x86_64'], windows);
  seed();
  if (baseline === '1.0.2') await selfUpdate(manifest, url);
  else await installConcurrently();
  assert.ok(installedVersion(program), 'The app must report the tested version');
  assert.equal(existsSync(legacy), false);
  assert.equal(existsSync(join(install, 'resources', 'faber-sidecar.exe')), false);
  const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\';
  assert.equal(run('reg.exe', ['query', key + 'Faber']).status, 0);
  assert.equal(run('reg.exe', ['query', key + '27536615-8ccf-50e9-9bb7-91b15cd04c36']).status, 1);
  assert.ok(existsSync(join(data, 'webview')), 'The old profile must still exist');
  if (baseline === '1.0.3') {
    for (const [name, encoded] of Object.entries(fixture)) {
      assert.equal(readFileSync(join(data, 'webview', name)).toString('base64'), encoded);
    }
  }
  await verifyDraft();
  const call = (name, args = {}) => {
    const result = run(cli, ['--json', '--no-start', '--data', data, 'call', name, JSON.stringify(args)]);
    assert.equal(result.status, 0, result.error?.message ?? result.stderr);
    return JSON.parse(result.stdout);
  };
  assert.equal(call('settings').language, settings.language);
  assert.equal(call('conversation', { id }).messages[0].text, message);
  report.observations.push('The installed command line read the original conversation and settings from Faber');
  report.pass = true;
} catch (error) {
  report.error = error.stack ?? String(error);
  process.exitCode = 1;
} finally {
  socket?.close();
  feed?.closeAllConnections();
  feed?.close();
  for (const child of started) child.kill();
  writeFileSync(join(assets, 'result.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
