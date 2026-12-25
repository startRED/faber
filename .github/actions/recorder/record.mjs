import { execFile, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { cpus, freemem, uptime } from 'node:os';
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
let machine = '';
const read = (name) => { try { return readFileSync(name, 'utf8'); } catch { return ''; } };
const send = (what) => new Promise((done) => {
  sent += 1;
  const out = path.join(folder, `${what}-${sent % 5}.log`);
  // The end of each: what came last is what counts.
  writeFileSync(out, `${machine}\n${read(file).slice(-60_000)}\n=== tries\n${read(path.join(RUNNER_TEMP, 'tries.log')).slice(-5000)}\n=== holders\n${read(path.join(RUNNER_TEMP, 'holders.log')).slice(-8000)}\n=== update.log\n${read(path.join(APPDATA, 'Faber/update.log'))}\n=== startup.log\n${read(path.join(APPDATA, 'Faber/startup.log'))}`);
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
// Which hardware this is, and which numbers of ended parents Windows' own programs still name: one of ours that gets such a
// number looks like the parent of csrss or winlogon to whoever ends a tree by its numbers.
const ps1 = (source) => (spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', source], { encoding: 'utf8', timeout: 60_000 }).stdout ?? '').trim();
machine = `machine: ${cpus().length} x ${cpus()[0].model} | ${ps1("$b = Get-CimInstance Win32_BIOS; $c = Get-CimInstance Win32_ComputerSystem; $o = Get-CimInstance Win32_OperatingSystem; \"$($c.Manufacturer) $($c.Model) bios $($b.SMBIOSBIOSVersion) $($b.ReleaseDate.ToString('yyyy-MM-dd')) os $($o.Version) hypervisor $($c.HypervisorPresent) vbs $((Get-CimInstance -Namespace root/Microsoft/Windows/DeviceGuard Win32_DeviceGuard).VirtualizationBasedSecurityStatus)\"")} | image ${process.env.ImageOS} ${process.env.ImageVersion}`;
note(machine);
const list = await processes();
const stale = new Map(list.filter((p) => /^(csrss|wininit|winlogon|services|explorer)\.exe$/i.test(p.name) && !list.some((q) => q.pid === p.parent && q.created <= p.created)).map((p) => [p.parent, p.name]));
note(`ended parents still named: ${[...stale].map(([pid, name]) => `${pid} by ${name}`).join(', ')}`);
let before = new Map();
let last = Date.now();
let sending = 0;
for (let i = 0; ; i += 1) {
  const began = performance.now();
  try {
    const seen = await processes();
    for (const p of seen) if (stale.has(p.pid) && !before.has(`${p.pid} ${p.name}`)) note(`NUMBER USED AGAIN: ${p.pid} ${p.name}, still named by ${stale.get(p.pid)}`);
    const now = new Map(seen.map((p) => [`${p.pid} ${p.name}`, p]));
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
