import { execFile, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { freemem, uptime } from 'node:os';
import path from 'node:path';
const kept = process.argv[2];
if (kept) Object.assign(process.env, JSON.parse(readFileSync(kept, 'utf8')));
const { RUNNER_TEMP, GITHUB_WORKSPACE, MACHINE, APPDATA } = process.env;
const folder = path.join(RUNNER_TEMP, 'record');
mkdirSync(folder, { recursive: true });
const file = path.join(folder, 'record.log');
const note = (text) => appendFileSync(file, `${new Date().toISOString()} ${text}\n`);
const action = path.resolve(GITHUB_WORKSPACE, '../../_actions/actions/upload-artifact');
const upload = path.join(action, readdirSync(action).find((name) => !name.endsWith('.completed')), 'dist/upload/index.js');
let sent = 0;
const read = (name) => { try { return readFileSync(name, 'utf8'); } catch { return ''; } };
const send = (what) => new Promise((done) => {
  sent += 1;
  const out = path.join(folder, `${what}-${sent % 5}.log`);
  // The end of each: what came last is what counts.
  writeFileSync(out, `${read(file).slice(-60_000)}\n=== tries\n${read(path.join(RUNNER_TEMP, 'tries.log')).slice(-5000)}\n=== update.log\n${read(path.join(APPDATA, 'Faber/update.log'))}\n=== startup.log\n${read(path.join(APPDATA, 'Faber/startup.log'))}`);
  execFile(process.execPath, [upload], { windowsHide: true, timeout: 40_000, env: { ...process.env, INPUT_NAME: `m${MACHINE}-${what}-${String(sent).padStart(3, '0')}`, INPUT_PATH: out, 'INPUT_IF-NO-FILES-FOUND': 'warn', INPUT_OVERWRITE: 'false', 'INPUT_COMPRESSION-LEVEL': '6', 'INPUT_RETENTION-DAYS': '1', 'INPUT_INCLUDE-HIDDEN-FILES': 'false', INPUT_ARCHIVE: 'true' } },
    (error, stdout) => { note(`sent ${sent}: ${error ? `FAILED ${error.message.slice(0, 200)} ${stdout.slice(-300)}` : 'ok'}`); done(!error); });
});
if (kept) {
  note(`THE MACHINE WAS STARTED AGAIN; up ${Math.round(uptime())} s`);
  const ps = (source) => spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', source], { encoding: 'utf8', timeout: 60_000 }).stdout;
  note(ps("Get-WinEvent -FilterHashtable @{LogName='System'; StartTime=(Get-Date).AddMinutes(-15)} | Select-Object -First 80 | ForEach-Object { \"$($_.TimeCreated.ToString('HH:mm:ss')) $($_.ProviderName) $($_.Id): $($_.Message)\" }"));
  note(ps("Get-ChildItem C:\\Windows\\Minidump, C:\\Windows\\MEMORY.DMP -ErrorAction SilentlyContinue | ForEach-Object { \"$($_.FullName) $($_.Length) $($_.LastWriteTime)\" }"));
  for (let i = 0; i < 20 && !(await send('again')); i += 1) await new Promise((done) => setTimeout(done, 5000));
  process.exit();
}
const { processes } = await import('../../../src/native/index.ts');
let before = new Map();
let last = Date.now();
let sending = 0;
for (let i = 0; ; i += 1) {
  const began = performance.now();
  try {
    const now = new Map((await processes()).map((p) => [`${p.pid} ${p.name}`, p]));
    // The callers' own two programs a call would fill the record.
    const told = (key, map) => !/ (node|tee|sleep|conhost)(\.exe)?$/i.test(key) && !(/faber\.exe$/i.test(key) && map.get(key).privateBytes < 60e6);
    const gone = [...before.keys()].filter((key) => !now.has(key) && told(key, before));
    const come = [...now.keys()].filter((key) => !before.has(key) && !/ (node|tee|sleep|conhost|faber)(\.exe)?$/i.test(key));
    if (i > 0 && (gone.length || come.length)) note(`gone: ${gone.join(', ')} | come: ${come.join(', ')}`);
    if (i % 5 === 0) {
      const mine = [...now.values()].filter((p) => /^faber\.exe$/i.test(p.name));
      note(`free=${Math.round(freemem() / 1e6)}MB all=${now.size} faber=${mine.length} of ${Math.round(mine.reduce((sum, p) => sum + p.privateBytes, 0) / 1e6)}MB up=${Math.round(uptime())} took=${Math.round(performance.now() - began)}ms`);
    }
    before = now;
  } catch (error) { note(`look failed: ${error}`); }
  if (sending < 3 && sent < 480 && Date.now() - last > 1100) {
    last = Date.now();
    sending += 1;
    void send('live').finally(() => { sending -= 1; });
  }
  await new Promise((done) => setTimeout(done, Math.max(20, 250 - (performance.now() - began))));
}
