// The installed Faber 2.0.0, on data of its own, under real keys and mouse: does its message box underline a misspelt word, and
// what does its right-click menu say? Pictures of the whole screen tell; DevTools only when the browser lets it.
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
const exe = ['Faber/faber.exe', 'Programs/Faber/faber.exe'].map((p) => path.join(process.env.LOCALAPPDATA, p)).find(existsSync);
const data = path.join(process.env.RUNNER_TEMP, 'data20'); mkdirSync(data, { recursive: true });
writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ language: 'en', setup: 'done', tutorialDone: true, appearance: { base: 'sala' } }));
try { execFileSync('reg', ['add', 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments', '/v', 'faber.exe', '/t', 'REG_SZ', '/d', '--remote-debugging-port=9333', '/f']); } catch (e) { console.log(String(e)); }
const child = spawn(exe, [], { env: { ...process.env, FABER_DATA_DIR: data }, stdio: 'ignore' });
child.on('exit', (code) => console.log('ended', code));
writeFileSync('hand.ps1', `param([int]$Id, [string]$Do, [string]$Shot, [int]$DX, [int]$DY)
Add-Type -AssemblyName System.Drawing,System.Windows.Forms
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class H { [StructLayout(LayoutKind.Sequential)] public struct R { public int L,T,Ri,B; }
[DllImport("user32")] public static extern bool GetWindowRect(IntPtr w, out R r); [DllImport("user32")] public static extern bool SetCursorPos(int x,int y); [DllImport("user32")] public static extern bool SetForegroundWindow(IntPtr w);
[DllImport("user32")] public static extern void mouse_event(uint f,uint x,uint y,uint d,UIntPtr e); }
'@
$w = (Get-Process -Id $Id).MainWindowHandle; $r = New-Object H+R; [void][H]::GetWindowRect($w, [ref]$r)
"window $w $($r.L) $($r.T) $($r.Ri) $($r.B)"
if ($Do -ne 'look') { [void][H]::SetForegroundWindow($w); Start-Sleep -Milliseconds 300
  [void][H]::SetCursorPos($(if ($DX -lt 0) { $r.Ri + $DX } else { $r.L + $DX }), $(if ($DY -lt 0) { $r.B + $DY } else { $r.T + $DY })); Start-Sleep -Milliseconds 200
  if ($Do -eq 'right') { [H]::mouse_event(8,0,0,0,[UIntPtr]::Zero); [H]::mouse_event(16,0,0,0,[UIntPtr]::Zero) } else { [H]::mouse_event(2,0,0,0,[UIntPtr]::Zero); [H]::mouse_event(4,0,0,0,[UIntPtr]::Zero) }
  Start-Sleep -Milliseconds 700
  if ($Do -eq 'type') { foreach ($c in 'this sentense is wrogn today '.ToCharArray()) { [System.Windows.Forms.SendKeys]::SendWait($c); Start-Sleep -Milliseconds 40 }; Start-Sleep 3 } }
$b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; [System.Drawing.Graphics]::FromImage($i).CopyFromScreen(0,0,0,0,$b.Size); $i.Save("$PWD\\$Shot.png")
`);
const hand = (Do, shot, x = 0, y = 0) => console.log(shot, execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'hand.ps1', '-Id', String(child.pid), '-Do', Do, '-Shot', shot, '-DX', String(x), '-DY', String(y)], { encoding: 'utf8' }).trim());
await wait(15000);
hand('look', '20-open');
const t = (await fetch('http://127.0.0.1:9333/json/list').then((r) => r.json(), () => [])).find((x) => x.type === 'page');
console.log('page', t?.url);
let at;
if (t) {
  const s = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => { s.onopen = r; });
  let n = 0; const w = new Map(); s.onmessage = ({ data }) => { const m = JSON.parse(data); w.get(m.id)?.(m.result ?? m.error); };
  const run = (e) => new Promise((r) => { w.set(++n, r); s.send(JSON.stringify({ id: n, method: 'Runtime.evaluate', params: { expression: e, returnByValue: true } })); }).then((x) => x.result?.value);
  console.log(await run('navigator.userAgent + " " + navigator.languages + " tauri " + !!window.__TAURI_INTERNALS__'));
  console.log(await run(`(() => { const t = document.createElement('textarea'); t.id = 'probe'; t.style.cssText = 'position:fixed;left:300px;top:300px;width:600px;height:80px;z-index:2147483647;font:24px Arial;color:#000;background:#fff;padding:4px'; const own = document.querySelector('.composer textarea'); (document.querySelector('dialog[open]') ?? document.body).append(t); return JSON.stringify([!!own, own?.spellcheck, own?.getAttribute('spellcheck'), document.documentElement.getAttribute('spellcheck'), document.querySelector('dialog[open]')?.className]); })()`));
  hand('type', '20-typed', 600, 350);
  console.log('typed', await run('JSON.stringify([document.activeElement?.id, document.querySelector("#probe")?.value, document.hasFocus()])'));
  at = [400, 318];
  hand('right', '20-menu', ...at);
  await wait(300);
  console.log('menu', await run('JSON.stringify([...document.querySelectorAll(".cmenu [role=menuitem]")].map((b) => b.textContent))'));
  s.close();
}
child.kill(); await wait(1500);
for (const file of [path.join(data, 'EBWebView/Default/Preferences'), path.join(process.env.LOCALAPPDATA, 'io.github.startred.faber/EBWebView/Default/Preferences')])
  try { console.log('dictionaries', file, JSON.parse(readFileSync(file, 'utf8')).spellcheck); } catch (e) { console.log(String(e)); }
process.exit(0);
