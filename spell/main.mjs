import { app, BrowserWindow, session } from 'electron';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { writeFileSync, rmSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
const ways = (process.env.WAYS ?? 'off-cdp,on-cdp,on-keys').split(',');
const text = process.env.WORDS ?? 'this sentense is wrogn today ';
const dir = import.meta.dirname + '/profile' + Date.now(); 
app.setPath('userData', dir);
if (process.env.LANG_SWITCH) app.commandLine.appendSwitch('lang', process.env.LANG_SWITCH);
const asked = [];
const server = createServer((q, r) => { asked.push(q.url); r.writeHead(404).end(); }); await new Promise((r) => server.listen(0, '127.0.0.1', r));
const red = (image) => { const b = image.toBitmap(); let n = 0; for (let i = 0; i < b.length; i += 4) if (b[i + 2] > 180 && b[i + 1] < 90 && b[i] < 90) n++; return n; };
void app.whenReady().then(async () => {
  const s = session.defaultSession;
  s.setSpellCheckerDictionaryDownloadURL(`http://127.0.0.1:${server.address().port}/dict/`);
  for (const e of ['spellcheck-dictionary-initialized', 'spellcheck-dictionary-download-begin', 'spellcheck-dictionary-download-success', 'spellcheck-dictionary-download-failure']) s.on(e, (_x, l) => console.log(e, l));
  console.log('languages', s.getSpellCheckerLanguages(), 'preferred', app.getPreferredSystemLanguages(), 'locale', app.getLocale());
  if (process.env.LANGS) s.setSpellCheckerLanguages(process.env.LANGS.split(','));
  for (const way of ways) {
    const off = way.startsWith('off');
    const w = new BrowserWindow({ show: false, x: off ? -32000 : 40, y: off ? -32000 : 40, width: 800, height: 300, webPreferences: { spellcheck: true, preload: import.meta.dirname + '/pre.cjs', sandbox: true } });
    if (way.endsWith('keys')) { w.show(); w.focus(); } else w.showInactive();
    w.webContents.on('context-menu', (_e, p) => console.log(' menu', p.misspelledWord, p.dictionarySuggestions));
    await w.loadURL('data:text/html,<textarea id=t autofocus style="width:760px;height:120px;font:24px Arial"></textarea>');
    await wait(1500);
    if (way.endsWith('keys')) {
      execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms; foreach ($c in '${text}'.ToCharArray()) { [System.Windows.Forms.SendKeys]::SendWait($c); Start-Sleep -Milliseconds 20 }`]);
    } else {
      w.webContents.debugger.attach('1.3');
      await w.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
      await w.webContents.executeJavaScript('t.focus()');
      for (const c of text) { await w.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'char', text: c }); await wait(20); }
    }
    await wait(3000);
    const image = await w.webContents.capturePage(); writeFileSync(`shot-${way}.png`, image.toPNG());
    console.log(way, 'red', red(image), await w.webContents.executeJavaScript('JSON.stringify([t.value, document.hasFocus(), document.visibilityState, sp.bad("sentense"), sp.more("sentense"), sp.bad("this")])'));
    for (const x of [70, 110]) { w.webContents.sendInputEvent({ type: 'mouseDown', button: 'right', x, y: 25, clickCount: 1 }); w.webContents.sendInputEvent({ type: 'mouseUp', button: 'right', x, y: 25, clickCount: 1 }); await wait(600); }
    w.destroy();
  }
  console.log('asked', asked, app.getAppMetrics().map((m) => m.type + ' ' + Math.round(m.memory.privateBytes / 1024)).join(', '));
  app.exit(0);
}).catch((e) => { console.log(e); app.exit(1); });
app.on('window-all-closed', () => {});
