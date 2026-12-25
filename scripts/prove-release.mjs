// Proves one signed installer as people will get it: the public Faber 2.0.0, waiting in the tray, finds it, checks it, installs
// it by itself and opens it again. Run by .github/workflows/release-build.yml, only on a fresh GitHub-hosted Windows, since
// both Fabers use the person's own folders and registry keys.
//
//   node scripts/prove-release.mjs <folder> <version> <the public 2.0.0 installer> [--trial]
//
// `folder` holds the installer and its `.sig`. 2.0.0 is left exactly as published, so what it accepts is the owner's real
// signature. With `--trial` the installer was signed with a key made in the run (`trial.pub` in the folder), and that key
// takes the place of the owner's inside the installed copy of 2.0.0. installer-proof.yml proves everything else.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, createReadStream, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import path from 'node:path';
import { checkRelease, decodePublicKey, decodeSignature } from '../src/desktop/update/minisign.ts';
import { PREVIEW_FEED, RELEASE_KEY, STABLE_FEED, releaseOf } from '../src/desktop/update/release.ts';
import { parse } from './channel.mjs';
import { manifest } from './latest-json.mjs';
import { calling, eventually, faber, powershell } from './package-run.mjs';

const TWO = { version: '2.0.0', sha256: '5e80e47bdea8e55f14f8cd7f5c8ddea22d6a195d8970f9f406f0639fa1dc8142' };
const REPO = 'startRED/faber';

/** The manifest this release will have, once the updater's own check took the installer for `version` with `key`. */
export function checked(folder, version, key) {
  const assets = readdirSync(folder).map((name) => ({ name, state: 'uploaded', size: statSync(path.join(folder, name)).size }));
  const feed = manifest(REPO, `v${version}`, '', assets, (name) => readFileSync(path.join(folder, name), 'utf8'));
  const release = releaseOf(feed, 'windows-x86_64');
  const file = path.join(folder, path.posix.basename(new URL(release.url).pathname));
  checkRelease(createHash('blake2b512').update(readFileSync(file)).digest(), decodeSignature(release.signature), decodePublicKey(key), release.version);
  return { feed, release, file };
}

/** TEMPORARY: names the step, sends time to the recorder, and lets it send before the next one. */
const stage = async (name) => {
  appendFileSync(path.join(process.env.RUNNER_TEMP, 'tries.log'), `${new Date().toISOString()} did: ${name}\n`);
  await new Promise((done) => setTimeout(done, 7000));
};
async function prove(folder, version, two, trial) {
  assert.ok(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted', 'Only on a fresh GitHub-hosted Windows');
  const key = trial ? readFileSync(path.join(folder, 'trial.pub'), 'utf8').trim() : RELEASE_KEY;
  const { feed, release, file } = checked(folder, version, key);
  console.log(`ok  the updater's own check takes ${path.basename(file)} for ${version}, signed with ${trial ? "this run's key" : "the owner's key"}`);

  const { APPDATA, LOCALAPPDATA, RUNNER_TEMP, SystemRoot } = process.env;
  const run = (program, args, options = {}) => spawnSync(program, args, { windowsHide: true, encoding: 'utf8', timeout: 180_000, ...options });
  const data = path.join(APPDATA, 'Faber');
  const here = faber({ folder: path.join(LOCALAPPDATA, 'Faber'), env: process.env, data });
  const installed = () => /DisplayVersion\s+REG_SZ\s+(\S+)/.exec(run('reg.exe', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Faber', '/v', 'DisplayVersion']).stdout)?.[1];

  // ---- 2.0.0 with a person's conversation in it
  assert.equal(createHash('sha256').update(readFileSync(two)).digest('hex'), TWO.sha256, 'the public 2.0.0');
  assert.equal(run(two, ['/S']).status, 0);
  await stage('installed 2.0.0');
  assert.equal(installed(), TWO.version);
  if (trial) {
    const bytes = readFileSync(here.exe);
    const at = bytes.indexOf(RELEASE_KEY);
    assert.ok(at > 0 && bytes.indexOf(RELEASE_KEY, at + 1) < 0 && key.length === RELEASE_KEY.length, "2.0's key is in its program once");
    bytes.write(key, at, 'latin1');
    writeFileSync(here.exe, bytes);
  }
  const previews = parse(`v${version}`).preview !== null;
  const said = [{ id: 'a', role: 'user', text: 'Keep me', at: 1 }, { id: 'b', role: 'assistant', text: 'Kept, to the last word', at: 1, status: 'done' }];
  const chat = path.join(data, 'conversations', '11111111-1111-4111-8111-111111111111.json');
  mkdirSync(path.dirname(chat), { recursive: true });
  writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ language: 'en', setup: 'done', tutorialDone: true, previews }));
  writeFileSync(chat, JSON.stringify({ id: path.basename(chat, '.json'), area: 'chat', title: 'Kept', createdAt: 1, updatedAt: 1, queued: [], messages: said }));

  // ---- github.com on this machine only, with the release's own addresses and a certificate it trusts
  const pfx = path.join(RUNNER_TEMP, 'feed.pfx');
  powershell(`
    $cert = New-SelfSignedCertificate -DnsName 'github.com' -Type SSLServerAuthentication -CertStoreLocation 'Cert:\\LocalMachine\\My'
    Export-PfxCertificate -Cert $cert -FilePath '${pfx}' -Password (ConvertTo-SecureString 'proof' -Force -AsPlainText) | Out-Null
    Export-Certificate -Cert $cert -FilePath '${pfx}.cer' | Out-Null
    Import-Certificate -FilePath '${pfx}.cer' -CertStoreLocation 'Cert:\\LocalMachine\\Root' | Out-Null`);
  await stage('made and trusted the certificate');
  const asked = [];
  const server = createServer({ pfx: readFileSync(pfx), passphrase: 'proof' }, (req, res) => {
    asked.push(req.url);
    const url = `https://github.com${req.url}`;
    if (url === (previews ? PREVIEW_FEED : STABLE_FEED)) res.end(JSON.stringify(feed));
    else if (url === release.url) {
      res.writeHead(200, { 'Content-Length': statSync(file).size });
      createReadStream(file).pipe(res);
    } else res.writeHead(404).end();
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(443, '127.0.0.1', resolve); });
  await stage('listens on 443');
  const hosts = path.join(SystemRoot, 'System32/drivers/etc/hosts');
  const before = readFileSync(hosts);
  appendFileSync(hosts, '\r\n127.0.0.1 github.com\r\n');
  await stage('changed the hosts file');
  run('ipconfig.exe', ['/flushdns']);
  await stage('emptied the name cache');

  // Scripts and other programs call the command line all through the swap: none of them may open 2.0 in the middle of it.
  const callers = calling(path.join(path.dirname(here.exe), 'bin/faber.exe'), ['--json', '--no-start', '--data', data, 'status'], process.env);
  const texts = (messages) => messages.map(({ role, text }) => [role, text]);
  try {
    spawn(here.exe, ['--autostart'], { detached: true, stdio: 'ignore' }).unref();
    await eventually(`2.0.0 did not become ${version}`, () => here.ask('status').version === version, 180_000);
    const { calls, missing } = await callers.stop();
    assert.equal(installed(), version);
    assert.deepEqual(texts(JSON.parse(readFileSync(chat, 'utf8')).messages), texts(said));
    assert.deepEqual(texts(here.ask('call', 'conversation', JSON.stringify({ id: path.basename(chat, '.json') })).messages), texts(said));
    console.log(`ok  the public 2.0.0 updated itself to ${version} from the ${previews ? 'preview' : 'stable'} feed and kept its conversation to the last message; ${calls} calls meanwhile, ${missing} found no command line`);
  } catch (error) {
    const tail = (name) => { try { return readFileSync(path.join(data, name), 'utf8').split('\n').slice(-20); } catch { return null; } };
    const seen = (source) => { try { return powershell(source).split(/\r?\n/); } catch (why) { return String(why); } };
    console.log(JSON.stringify({
      installed: installed(), conversation: tail(path.relative(data, chat)), asked, data: readdirSync(data), update: tail('update.log'), startup: tail('startup.log'), crashes: tail('crashes.jsonl'),
      processes: seen(`Get-CimInstance Win32_Process | Where-Object { $_.Name -like '*faber*' -or $_.Name -eq 'WerFault.exe' } | ForEach-Object { "$($_.ProcessId) of $($_.ParentProcessId), $($_.CreationDate.ToString('HH:mm:ss.fff')) [$($_.ExecutablePath)] $($_.CommandLine)" }`),
      windows: seen("Get-Process | Where-Object { $_.MainWindowTitle } | ForEach-Object { \"$($_.Id) $($_.ProcessName): $($_.MainWindowTitle)\" }"),
      now: new Date().toISOString(),
      events: seen(`Get-WinEvent -FilterHashtable @{ LogName = 'Application'; Level = 1,2; StartTime = (Get-Date).AddMinutes(-15) } -ErrorAction SilentlyContinue | Select-Object -First 5 | ForEach-Object { "$($_.TimeCreated.ToString('HH:mm:ss')) $($_.ProviderName): $($_.Message)" }`),
    }, null, 2));
    throw error;
  } finally {
    await stage('the update is over');
    await callers.stop();
    await stage('stopped the callers');
    writeFileSync(hosts, before);
    await stage('put the hosts file back');
    server.closeAllConnections();
    server.close();
    run('taskkill.exe', ['/F', '/IM', 'faber.exe', '/IM', 'msedgewebview2.exe']);
    await stage('ended every Faber');
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const [folder, version, two, trial] = process.argv.slice(2);
  assert.ok(trial === undefined || trial === '--trial', `What is ${trial}?`);
  await prove(folder, version, two, trial === '--trial');
}
