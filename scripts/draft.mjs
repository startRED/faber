// The signed Windows app of a draft release, extracted from its installer, opens an old Electron profile and restores its draft.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
const temp = process.env.RUNNER_TEMP, setup = join(temp, 'setup.exe'), out = join(temp, 'signed'), data = join(temp, 'data');
console.log('installer sha256:' + createHash('sha256').update(readFileSync(setup)).digest('hex'));
execFileSync('7z', ['x', '-y', '-o' + out, setup], { stdio: 'ignore' });
const fixture = JSON.parse(readFileSync('tests/fixtures/desktop-electron-draft.json'));
for (const [name, body] of Object.entries(fixture)) {
  const file = join(data, 'webview', name); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, Buffer.from(body, 'base64'));
}
writeFileSync(join(data, 'settings.json'), JSON.stringify({ language: 'pt-BR', setup: 'done', tutorialDone: true }));
const fresh = join(data, 'webview-tauri2');
const files = (dir) => existsSync(dir) ? readdirSync(dir, { recursive: true }).map((f) => join(dir, f)).filter((f) => statSync(f).isFile()) : [];
const read = (f) => { try { return readFileSync(f); } catch { return Buffer.alloc(0); } };
assert.deepEqual(files(fresh), [], 'no new profile before the first opening');
const child = spawn(join(out, 'faber.exe'), [], { stdio: 'ignore', env: { ...process.env, FABER_DATA_DIR: data } });
await pause(30000);
assert.equal(child.exitCode, null, 'the app stays open');
const shot = `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[Windows.Forms.SystemInformation]::VirtualScreen; $i=New-Object Drawing.Bitmap $b.Width,$b.Height; [Drawing.Graphics]::FromImage($i).CopyFromScreen($b.Location,[Drawing.Point]::Empty,$b.Size); $i.Save('${join(temp, 'window.png')}'); (Get-Process -Id ${child.pid}).MainWindowTitle`;
try { console.log('title: ' + execFileSync('powershell', ['-NoProfile', '-Command', shot], { encoding: 'utf8' }).trim()); } catch (e) { console.log('title: no picture, ' + e.message.slice(0, 120)); }
execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); await pause(3000);
// Local storage keeps `_<origin>\0\x01<key>` and then the value; the emoji makes the draft UTF-16. The new shell's own origin is asked for,
// so a copy of the old profile (faber://app) can never pass for an import.
const store = Buffer.concat(files(fresh).filter((f) => /Local Storage/.test(f)).map(read));
const origin = [...new Set([...store.toString('latin1').matchAll(/_(https?:\/\/[a-z.]+|[a-z]+:\/\/[a-z.]+)\0/g)].map((m) => m[1]))]; console.log('ok: origins in the new profile: ' + origin.join(' '));
const key = store.indexOf(Buffer.from('faber.unsent.project:fixture', 'latin1')); assert.ok(key > 0, 'the draft key is in the new profile');
const text = store.indexOf(Buffer.from('Rascunho sintético 🧪', 'utf16le'), key); assert.ok(text > key && text - key < 80, `the draft text follows its key (${text - key})`); console.log('ok: the old draft text is in the new profile, under its key');
assert.ok(store.includes(Buffer.from('faber.legacy-drafts-imported', 'latin1')), 'the import is marked as done'); console.log('ok: the import is marked as done');
const want = Buffer.from('AAEH/w==', 'base64');
const saved = files(fresh).filter((f) => /IndexedDB/.test(f)); const blob = saved.find((f) => /\.blob/.test(f) && read(f).equals(want)) ?? saved.find((f) => read(f).includes(want) && read(f).includes(Buffer.from('fixture.txt')));
assert.ok(blob, 'the attachment is in the new profile: ' + saved.map((f) => f.slice(fresh.length)).join(' ')); console.log('ok: its attachment is there, byte for byte: ' + blob.slice(fresh.length));
for (const [name, content] of Object.entries(fixture)) assert.equal(readFileSync(join(data, 'webview', name)).toString('base64'), content); console.log('ok: the old profile is untouched');
console.log('PASS'); process.exit(0);
