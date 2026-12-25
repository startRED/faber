import { createServer } from 'node:http';
import { rmSync, mkdirSync } from 'node:fs';
const root = process.env.LEAVE_ROOT; const place = process.env.LEAVE_PLACE;
rmSync(place, { recursive: true, force: true }); mkdirSync(place, { recursive: true });
const { app, BrowserWindow, webContents } = await import('electron');
const { createLot } = await import(`${root}/src/desktop/pane/lot.ts`);
const { createViews } = await import(`${root}/src/desktop/pane/views.ts`);
app.setPath('userData', `${place}/profile`); app.on('window-all-closed', () => {});
const wait = (ms) => new Promise((d) => setTimeout(d, ms));
app.whenReady().then(async () => {
const server = createServer((q, r) => { log(`served ${q.url}`); r.writeHead(200, { 'Content-Type': 'text/html' }).end(`<title>${q.url}</title><body>page ${q.url}`); });
await new Promise((d) => server.listen(0, '127.0.0.1', d));
const at = `http://127.0.0.1:${server.address().port}`;
let lines = [], begun = 0; const log = (s) => lines.push(`${Math.round(performance.now() - begun)} ${s}`);
const window = new BrowserWindow({ show: false, x: -32000, y: -32000, width: 900, height: 700, skipTaskbar: true }); window.showInactive();
await window.loadURL('data:text/html,the screen');
let goes = true; const news = []; let asked = 0;
const views = createViews({ lot: createLot(), window: () => window, dataDir: place, frame: () => '#08080a', language: () => 'en', news: (s) => { news.push(s.what); log(`news ${s.what.kind} ${s.what.url ?? ''}`); }, appControl: () => {}, testing: true, menu: () => {}, attended: () => true, leave: () => { asked++; log(`asked, goes ${goes}`); return goes; } });
await views.handlers.paneBlockedHosts({ hosts: [] });
const h = views.handlers;
let bad = 0; const times = [];
const until = async (look, ms) => { const over = performance.now() + ms; while (!look()) { if (performance.now() > over) return false; await wait(10); } return true; };
await h.paneOpen({ view: 'main', opening: 1, profile: { kind: 'private', name: 'one' } });
await h.panePlace({ view: 'main', place: { x: 0, y: 0, width: 600, height: 500 } });
const page = webContents.getAllWebContents().find((w) => w !== window.webContents);
for (const e of ['did-start-navigation', 'did-stop-loading', 'did-start-loading', 'did-fail-load', 'did-fail-provisional-load', 'did-navigate', 'will-prevent-unload', 'did-finish-load']) page.on(e, (...a) => log(`${e} ${a[0]?.url ?? a[1] ?? ''} loading=${page.isLoading()}`));
const pace = [200, 0, 5, 20, 50, 500];
for (let i = 0; i < Number(process.env.LEAVE_TURNS); i++) {
  begun = performance.now(); lines = [];
  const load = async (url) => { news.length = 0; const b = performance.now(); await h.paneLoad({ view: 'main', url }); const ok = await until(() => news.some((w) => w.kind === 'finished'), 12_000); times.push(Math.round(performance.now() - b)); return ok; };
  goes = true; asked = 0;
  let ok = await load(`${at}/form`); if (!ok) log('FORM never');
  await page.debugger.sendCommand('Runtime.evaluate', { expression: 'addEventListener("beforeunload", (e) => e.preventDefault())', userGesture: true });
  goes = false; log('refused load'); await h.paneLoad({ view: 'main', url: `${at}/next` });
  ok = await until(() => asked === 1, 12_000) && ok;
  await wait(pace[i % pace.length]); goes = true; log('second load');
  ok = await load(`${at}/next`) && ok;
  if (i % 10 === 9) console.log(`${i + 1} turns, ${bad} bad, slowest ${Math.max(...times)} ms`);
  if (!ok) { bad++; console.log(`TURN ${i} pace ${pace[i % pace.length]} asked ${asked}\n  ${lines.join('\n  ')}`); if (bad > 3) break; }
}
console.log(`leaving: ${bad} bad, slowest ${Math.max(...times)} ms`); server.closeAllConnections(); 
const how = process.env.LEAVE_END;
if (how === 'close') h.paneClose({ view: 'main' });
if (how === 'gone') views.windowClosed();
if (how === 'gone-wait') { views.windowClosed(); await wait(300); }
if (how === 'later') { setTimeout(() => app.exit(0), 500); return; }
if (how === 'wired') window.on('closed', () => views.windowClosed());
if (how === 'detach') page.debugger.detach();
if (how === 'destroy') window.destroy();
if (how === 'gone-destroy') { views.windowClosed(); window.destroy(); }
app.exit(0);
}).catch((e) => { console.log(e); app.exit(1); });
