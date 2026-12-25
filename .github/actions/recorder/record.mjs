import { spawn, execFile } from 'node:child_process';
import { appendFileSync, copyFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { freemem, uptime } from 'node:os';
import path from 'node:path';
import { processes } from '../../../src/native/index.ts';
const { RUNNER_TEMP, GITHUB_WORKSPACE, MACHINE } = process.env;
const folder = path.join(RUNNER_TEMP, 'record');
mkdirSync(folder, { recursive: true });
const file = path.join(folder, 'record.log');
const note = (text) => appendFileSync(file, `${new Date().toISOString()} ${text}\n`);
const action = path.resolve(GITHUB_WORKSPACE, '../../_actions/actions/upload-artifact');
const upload = path.join(action, readdirSync(action).find((name) => !name.endsWith('.completed')), 'dist/upload/index.js');
let before = new Map();
let [sent, last] = [0, Date.now()];
const OURS = /^(faber|msedgewebview2|node|powershell|cmd|conhost|reg|taskkill|ipconfig|bash|sleep|rm|seq|Faber_.*|two|WmiPrvSE|git|tasklist|.*installer.*)(\.exe)?$/i;
note(`recording; upload by ${upload} ${existsSync(upload)}`);
for (let i = 0; ; i += 1) {
  const began = performance.now();
  try {
    const now = new Map((await processes()).map((p) => [`${p.pid} ${p.name}`, p]));
    const gone = [...before.keys()].filter((key) => !now.has(key) && !OURS.test(key.slice(key.indexOf(' ') + 1)));
    const come = i === 0 ? [] : [...now.keys()].filter((key) => !before.has(key) && !OURS.test(key.slice(key.indexOf(' ') + 1)));
    const count = (name) => [...now.keys()].filter((key) => key.toLowerCase().endsWith(` ${name}`)).length;
    const highest = Math.max(...[...now.values()].map((p) => p.pid));
    if (gone.length || come.length) note(`gone: ${gone.join(', ')} | come: ${come.join(', ')}`);
    if (i % 5 === 0) note(`free=${Math.round(freemem() / 1e6)}MB all=${now.size} faber=${count('faber.exe')} webview=${count('msedgewebview2.exe')} node=${count('node.exe')} highestPid=${highest} up=${Math.round(uptime())} runner=${[...now.keys()].filter((key) => /Runner|compute|provjob/i.test(key)).join(',')}`);
    if (i === 0) note([...now.keys()].join(', '));
    before = now;
  } catch (error) { note(`look failed: ${error}`); }
  if (Date.now() - last > 30_000) {
    last = Date.now();
    sent += 1;
    const out = path.join(folder, 'sent.log');
    try { copyFileSync(file, out); if (existsSync(path.join(RUNNER_TEMP, 'tries.log'))) copyFileSync(path.join(RUNNER_TEMP, 'tries.log'), path.join(folder, 'tries.log')); } catch {}
    execFile(process.execPath, [upload], { windowsHide: true, timeout: 60_000, env: { ...process.env, INPUT_NAME: `record-${MACHINE}`, INPUT_PATH: `${out}\n${path.join(folder, 'tries.log')}`, 'INPUT_IF-NO-FILES-FOUND': 'warn', INPUT_OVERWRITE: 'true', 'INPUT_COMPRESSION-LEVEL': '6', 'INPUT_RETENTION-DAYS': '3', 'INPUT_INCLUDE-HIDDEN-FILES': 'false', INPUT_ARCHIVE: 'true' } },
      (error, stdout) => note(`sent ${sent}: ${error ? `failed ${error.message.slice(0, 200)} ${stdout.slice(-300)}` : 'ok'}`));
  }
  await new Promise((done) => setTimeout(done, Math.max(50, 1000 - (performance.now() - began))));
}
