// The installed Faber 2.0.0, on data of its own, under real keys: does it underline a misspelt word, and what does its menu say?
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
const exe = ['Faber/faber.exe', 'Programs/Faber/faber.exe'].map((p) => path.join(process.env.LOCALAPPDATA, p)).find(existsSync);
const data = path.join(process.env.RUNNER_TEMP, 'data20'); mkdirSync(data, { recursive: true });
writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ language: 'en', setup: 'done', tutorialDone: true }));
const child = spawn(exe, [], { env: { ...process.env, FABER_DATA_DIR: data, WEBVIEW2_USER_DATA_FOLDER: path.join(data, 'wv'), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=9333' }, stdio: 'ignore' });
let t; for (let i = 0; i < 150 && !t; i++) { await wait(400); t = (await fetch('http://127.0.0.1:9333/json/list').then((r) => r.json(), () => [])).find((x) => x.type === 'page'); }
console.log('page', t?.url);
const s = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => { s.onopen = r; });
let n = 0; const w = new Map(); s.onmessage = ({ data }) => { const m = JSON.parse(data); w.get(m.id)?.(m.result ?? m.error); };
const send = (method, params = {}) => new Promise((r) => { w.set(++n, r); s.send(JSON.stringify({ id: n, method, params })); });
const run = async (e) => (await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })).result?.value;
await wait(4000);
console.log(await run('navigator.userAgent + " " + navigator.languages + " tauri " + !!window.__TAURI_INTERNALS__'));
await run(`(() => { const t = document.createElement('textarea'); t.id = 'probe'; t.style.cssText = 'position:fixed;left:40px;top:300px;width:700px;height:80px;z-index:2147483647;font:24px Arial;color:#000;background:#fff'; document.body.append(t); t.focus(); })()`);
execFileSync('powershell', ['-NoProfile', '-Command', `$sh = New-Object -ComObject WScript.Shell; [void]$sh.AppActivate(${child.pid}); Start-Sleep 1; Add-Type -AssemblyName System.Windows.Forms; foreach ($c in 'this sentense is wrogn today '.ToCharArray()) { [System.Windows.Forms.SendKeys]::SendWait($c); Start-Sleep -Milliseconds 30 }`], { stdio: 'inherit' });
await wait(3000);
console.log('typed', await run('document.querySelector("#probe").value + " focus " + document.hasFocus()'));
const { data: png } = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 260, width: 800, height: 160, scale: 1 } });
writeFileSync('shot-20.png', Buffer.from(png, 'base64'));
for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: 130, y: 316, button: 'right', buttons: type === 'mousePressed' ? 2 : 0, clickCount: 1 });
await wait(800);
console.log('menu', await run('JSON.stringify([...document.querySelectorAll(".cmenu [role=menuitem]")].map((b) => b.textContent))'));
execFileSync('powershell', ['-NoProfile', '-Command', "Add-Type -AssemblyName System.Drawing,System.Windows.Forms; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; [System.Drawing.Graphics]::FromImage($i).CopyFromScreen(0,0,0,0,$b.Size); $i.Save('shot-20-screen.png')"]);
const prefs = path.join(data, 'wv/EBWebView/Default/Preferences');
s.close(); child.kill(); await wait(1500);
try { console.log('dictionaries', JSON.parse(readFileSync(prefs, 'utf8')).spellcheck); } catch (e) { console.log(String(e)); }
process.exit(0);
