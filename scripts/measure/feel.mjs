// How fast Faber feels: the public 2.0.0 and the Electron one, driven the same way over the browser's own protocol on the
// same data (feel-seed.mjs), while an AI that is a recording streams quickly.
//
//   node scripts/measure/feel.mjs --build                 on hosted Windows: the app to measure, packed as a release is
//   node scripts/measure/feel.mjs --out <folder> [--runs 5] [--rounds 40]     both apps, their turns alternating
//   node scripts/measure/feel.mjs --profile --out <folder>                    where the new one's time goes, no numbers
//   node scripts/measure/feel.mjs --try <checkout> --out <folder>             one short run of a checkout in folders of its
//                         own, hidden, to see that this script works; its numbers mean nothing
//   ... --try <checkout> --out <folder> --full            the same with every count of a real run: on a hosted Windows, two
//                         checkouts one after the other, again and again, say what a change did
//   ... --stages clicks,tools,scroll,type,stream,text,hour    only these parts, and the starts
//
// Only a thrown-away hosted Windows gives numbers: both Fabers use the person's own folders there. `--build` changes two
// things in that machine's copy of the sources, never in a release: the packed app takes a debugging port, and its two Node
// processes open an inspector, through which their main loops are watched. Neither costs anything until asked.
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { HUGE, LONG, recording, seed, SHORT, STREAM, TEXT, USED, WORK, ALL } from './feel-seed.mjs';
import { environment, openPage, ROOT, sleep } from './lib.mjs';

const { values: options } = parseArgs({
  options: {
    build: { type: 'boolean' }, profile: { type: 'boolean' }, try: { type: 'string' }, full: { type: 'boolean' }, out: { type: 'string' },
    runs: { type: 'string', default: '5' }, rounds: { type: 'string', default: '40' }, only: { type: 'string' }, stages: { type: 'string' },
  },
});
const PAGE = 9333;
const INSPECT = { window: 9334, engine: 9335 };
const hosted = process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted';
if (!options.try && !hosted) throw new Error('Only a fresh GitHub-hosted Windows measures; use --try to see the script work');
const quick = !!options.try;
/** Few of each, only to see that it works. */
const short = quick && !options.full;
/** Whether this part of a run is asked for; every part is when `--stages` names none. The starts always are. */
const wants = (stage) => !options.stages || options.stages.split(',').includes(stage);

// ---- the app under measure -----------------------------------------------------------------------------------------------

async function build() {
  const patch = (file, ...changes) => {
    const full = path.join(ROOT, file);
    let text = readFileSync(full, 'utf8');
    for (const [from, to, maybe] of changes) {
      if (!from.test(text) && !maybe) throw new Error(`${file} is not as this script knows it: ${from}`);
      text = text.replace(from, to);
    }
    writeFileSync(full, text);
  };
  const inspector = "import { open as openInspector } from 'node:inspector';\n";
  patch('src/desktop/main.ts', [/^/, inspector], [/^if \(app\.isPackaged && \['remote-debugging-port'.*$/m, `openInspector(${INSPECT.window});`],
    // A main process that starts itself again leaves out the words it does not know, the port among them.
    [/^const kept = keptArgs\(args\);$/m, 'const kept = args;', true]);
  patch('src/host/main.ts', [/$/, `\n${inspector}openInspector(${INSPECT.engine});\n`]);
  const { dist } = await import(pathToFileURL(path.join(ROOT, 'scripts/dist.mjs')).href);
  const { app } = await dist({ version: '2.1.0', installer: false });
  // The packager of before the installer's lane leaves files out, and its app opens no window.
  if (!app) throw new Error('scripts/dist.mjs is not the one that gives an app that runs: join the installer lane first');
  console.log(app);
}

const work = quick ? path.resolve(options.out, 'world') : path.join(process.env.RUNNER_TEMP ?? '', 'feel');
const env = quick ? { ...environment(work), FABER_CDP_PORT: String(PAGE) } : process.env;
// In a trial the stand-in is named outright; on the hosted machine Faber finds it as it finds a person's own CLI.
const npm = path.join(env.APPDATA ?? '', 'npm');
if (quick) {
  delete env.FABER_CLI_CLAUDE;
  env.PATH = `${path.dirname(process.execPath)}${path.delimiter}${env.PATH}`;
}
const data = quick ? env.FABER_DATA_DIR : path.join(env.APPDATA ?? '', 'Faber');
const site = path.join(work, 'site');
const seeded = path.join(work, 'seeded');
const profile = path.join(env.LOCALAPPDATA ?? '', 'io.github.startred.faber');
const fake = path.join(work, 'fake-world');
const APPS = {
  before: { label: '2.0.0', start: [path.join(work, 'two', 'faber.exe'), []] },
  after: quick
    ? { label: 'checkout', start: [path.join(options.try, 'node_modules/electron/dist/electron.exe'), [path.join(options.try, 'src/desktop/main.ts')]] }
    : { label: 'new', start: [path.join(ROOT, 'dist-installer/work/app/faber.exe'), [`--remote-debugging-port=${PAGE}`]] },
};

const say = (what) => writeFileSync(path.join(fake, 'fake/use.json'), JSON.stringify({ claude: { file: path.join(work, `${what}.jsonl`), any: true } }));

// Not for a build, which it would keep from ending.
const probe = options.build ? null : (() => {
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, 'scripts/measure/probe.ps1')], { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] });
  child.unref();
  const waiting = [];
  createInterface({ input: child.stdout }).on('line', (line) => waiting.shift()?.(JSON.parse(line)));
  const ask = (line) => new Promise((done) => { waiting.push(done); child.stdin.write(`${line}\n`); });
  return { tree: (pid) => ask(`tree ${pid}`), stop: () => child.stdin.end() };
})();

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

const startupLog = () => { try { return readFileSync(path.join(data, 'startup.log'), 'utf8').slice(-800); } catch { return ''; } };

/** Starts the app and says when its window first painted and when its message box took a letter, from the process's start. */
async function start(which) {
  const [command, args] = APPS[which].start;
  const begun = Date.now();
  const child = spawn(command, args, { env, cwd: work, stdio: ['ignore', 'ignore', 'pipe'] });
  let words = '';
  child.stderr.on('data', (text) => { words = (words + text).slice(-3000); });
  const page = await openPage(PAGE, begun + 90_000, () => child.exitCode !== null).catch((error) => { throw new Error(`${error.message}: ${words}\n${startupLog()}`); });
  const app = { which, child, page, begun, words: () => words };
  // A run in the cloud has no system wish for less motion, and no window of another program takes the focus away.
  await page.call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
  await page.call('Emulation.setFocusEmulationEnabled', { enabled: true });
  // The page may still be on its way in when the port first lists it.
  const ready = () => page.run(`new Promise((done) => { const look = () => { const box = document.querySelector('.app .composer textarea');
    if (box && !box.disabled) requestAnimationFrame(() => setTimeout(() => done(Date.now()))); else setTimeout(look, 5); }; look(); })`);
  let usable;
  for (const late = begun + 90_000; usable === undefined;) {
    usable = await ready().catch((error) => { if (Date.now() > late) throw error; });
  }
  const paint = await page.run(`(() => { const p = performance.getEntriesByName('first-contentful-paint')[0]; return p ? performance.timeOrigin + p.startTime : null; })()`);
  app.usableMs = usable - begun;
  app.paintMs = paint === null ? null : Math.round(paint - begun);
  return app;
}

async function stop(app) {
  const tree = await probe.tree(app.child.pid);
  app.page.close();
  spawnSync('taskkill.exe', ['/PID', String(app.child.pid), '/T', '/F'], { windowsHide: true });
  for (let i = 0; i < 60 && tree.some((row) => alive(row.pid)); i += 1) await sleep(250);
  // It was ended on purpose: the next start has no crash to tell about.
  rmSync(path.join(data, 'running.marker'), { force: true });
  await sleep(1000);
}

const KIND = { main: 'main', 'gpu-process': 'gpu', renderer: 'screen', 'node.mojom.NodeService': 'engine' };
async function memory(app) {
  const parts = {};
  for (const row of await probe.tree(app.child.pid)) {
    if (/^(node|conhost|git|cmd)\.exe$/i.test(row.name) || row.bytes < 0) continue;
    const kind = `${/webview/i.test(row.name) && row.kind === 'main' ? 'browser' : (KIND[row.kind] ?? 'other')}`;
    parts[kind] = (parts[kind] ?? 0) + row.bytes / 1048576;
  }
  return Object.fromEntries([['total', Object.values(parts).reduce((a, b) => a + b, 0)], ...Object.entries(parts)].map(([k, v]) => [k, Math.round(v)]));
}

// ---- hands ---------------------------------------------------------------------------------------------------------------

const ROW = (title) => `[...document.querySelectorAll('.crow button.item')].find((b) => b.querySelector('.conversation-title')?.textContent.trim() === ${JSON.stringify(title)})`;
const SHOWS = (marker) => `document.querySelector('.thread')?.textContent.includes(${JSON.stringify(marker)})`;
const BOX = `document.querySelector('.composer textarea')`;

function hands(page) {
  const place = async (target) => {
    const where = () => page.run(`(() => { const it = ${target}; if (!it) return null; it.scrollIntoView({ block: 'nearest' }); const r = it.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    let at = await where();
    // The hover is drawn before the press, as with a hand. A list that still moved in that time would take the press on another row.
    for (let tries = 0; tries < 20; tries += 1) {
      if (!at) throw new Error(`not on the screen: ${target}`);
      await page.call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at });
      await sleep(60);
      const now = await where();
      if (now && Math.abs(now.x - at.x) < 2 && Math.abs(now.y - at.y) < 2) return at;
      at = now;
    }
    throw new Error(`never stood still: ${target}`);
  };
  const press = async (at, button = 'left') => {
    for (const type of ['mousePressed', 'mouseReleased']) await page.call('Input.dispatchMouseEvent', { type, ...at, button, clickCount: 1 });
  };
  const key = async (name, code, { modifiers = 0, text, physical = name } = {}) => {
    const event = { key: name, code: physical, windowsVirtualKeyCode: code, modifiers };
    await page.call('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', text, ...event });
    await page.call('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
  };
  /** Clicks and says when the page first changed and when `done` held. */
  const click = async (target, done, button) => {
    const at = await place(target);
    await page.run(`window.__feel.watch('pointerdown', ${done ? `() => ${done}` : 'null'})`);
    await press(at, button);
    const said = await page.run('window.__feelResult');
    if (said.failed) throw new Error(said.failed);
    return said;
  };
  return { place, press, key, click };
}

// ---- the engine's own loop, in the new app only ---------------------------------------------------------------------------

async function inspector(port) {
  try {
    const [target] = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2000) })).json();
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((done, fail) => { socket.onopen = done; socket.onerror = fail; });
    const waiting = new Map();
    let next = 1;
    socket.onmessage = ({ data: text }) => { const said = JSON.parse(text); waiting.get(said.id)?.(said.result); waiting.delete(said.id); };
    const call = (method, params = {}) => new Promise((done) => { waiting.set(next, done); socket.send(JSON.stringify({ id: next++, method, params })); });
    const run = async (expression) => (await call('Runtime.evaluate', { expression, returnByValue: true })).result.value;
    await run(`globalThis.__loop = { late: [], gc: [] }; new (process.getBuiltinModule('node:perf_hooks').PerformanceObserver)((l) => { for (const e of l.getEntries()) __loop.gc.push(e.duration); }).observe({ entryTypes: ['gc'] }); { let last = performance.now(); setInterval(() => { const now = performance.now(); if (now - last > 40) __loop.late.push(Math.round(now - last - 15)); last = now; }, 10).unref(); } 0`);
    return { call, begin: () => run('__loop.late = []; __loop.gc = []; 0'), end: () => run('__loop'), close: () => socket.close() };
  } catch {
    return null;
  }
}

// ---- one run ---------------------------------------------------------------------------------------------------------------

let running = null;

async function measure(which, note, { rounds, trace }) {
  const add = (name, value) => { if (value !== null && value !== undefined) note(name, value); };
  // The chats' own folder is beside the data and belongs to the data it was made with.
  for (const folder of [data, `${data}-chat-work`, ...(quick ? [] : [profile])]) rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  cpSync(seeded, data, { recursive: true });
  say('long');

  let app;
  const starts = short ? 2 : 4;
  for (let i = 0; i < starts; i += 1) {
    app = await start(which);
    const kind = i ? 'start' : 'first start on this data';
    add(`${kind}: first paint (ms)`, app.paintMs);
    add(`${kind}: message box ready (ms)`, app.usableMs);
    if (i < starts - 1) { await sleep(4000); await stop(app); }
  }
  running = app;
  const { page } = app;
  const { place, press, key, click } = hands(page);
  const shot = async (name) => {
    const { data: png } = await page.call('Page.captureScreenshot', { format: 'png' });
    writeFileSync(path.join(options.out, `${which}-${name}.png`), Buffer.from(png, 'base64'));
  };
  await page.run(readFileSync(path.join(import.meta.dirname, 'feel-page.js'), 'utf8'));
  const loops = which === 'after' ? { window: await inspector(INSPECT.window), engine: await inspector(INSPECT.engine) } : {};
  const settle = (ms = 500) => sleep(short ? Math.min(ms, 300) : ms);
  /** Runs `act` and keeps what the browser and the engine's loop say of that time. */
  const during = async (name, act) => {
    if (trace) await trace.begin(page, loops);
    await loops.engine?.begin();
    await page.run('window.__feel.begin()');
    await act();
    const seen = await page.run('window.__feel.end()');
    add(`${name}: screen, frames dropped per minute`, Math.round((seen.dropped * 60_000) / seen.ms));
    add(`${name}: screen, worst wait between frames (ms)`, seen.worstFrame);
    add(`${name}: screen, tasks over 50 ms per minute`, Math.round((seen.longTasks * 60_000) / seen.ms));
    add(`${name}: screen, worst task over 50 ms (ms)`, seen.worstTask);
    const { late, gc } = (await loops.engine?.end()) ?? {};
    if (late) {
      add(`${name}: engine, waits over 50 ms`, late.filter((ms) => ms > 50).length);
      add(`${name}: engine, worst wait (ms)`, Math.max(0, ...late));
      add(`${name}: engine, worst pause to collect memory (ms)`, round(Math.max(0, ...gc)));
    }
    if (trace) await trace.end(name, page, loops, seen);
    slow.push({ which, name, slow: seen.slow });
  };

  await settle(20_000);
  await shot('start');
  add('memory at rest (MB)', (await memory(app)).total);
  if (which === 'before' || !trace) parts.push({ which, at: 'rest', ...(await memory(app)) });

  const ask = async (loop, words) => (await loop.call('Runtime.evaluate', { expression: words, returnByValue: true, awaitPromise: true })).result?.value;
  const tree = async (when) => { const rows = (await probe.tree(app.child.pid)).filter((row) => row.bytes >= 0 && !/^(node|conhost|git|cmd)\.exe$/i.test(row.name)); console.log('@@', which, when, rows.map((row) => `${KIND[row.kind] ?? row.kind ?? row.name} ${(row.bytes / 1048576).toFixed(1)}`).join(', ')); };
  const parts1 = "(() => { const v8 = process.getBuiltinModule('node:v8'), mb = (n) => Math.round(n / 104857.6) / 10; const m = process.memoryUsage(), h = v8.getHeapStatistics(); return JSON.stringify({ rss: mb(m.rss), heapTotal: mb(m.heapTotal), heapUsed: mb(m.heapUsed), external: mb(m.external), arrayBuffers: mb(m.arrayBuffers), mallocedByV8: mb(h.malloced_memory), code: v8.getHeapCodeStatistics && Object.fromEntries(Object.entries(v8.getHeapCodeStatistics()).map(([k, n]) => [k, mb(n)])), spaces: Object.fromEntries(v8.getHeapSpaceStatistics().filter((s) => s.space_size > 5e5).map((s) => [s.space_name, [mb(s.space_size), mb(s.space_used_size)]])), threads: process.getBuiltinModule('node:worker_threads').threadId, uptime: Math.round(process.uptime()) }); })()";
  await tree('at rest');
  for (const [name, loop] of Object.entries(loops)) if (loop) console.log('@@', name, await ask(loop, parts1));
  for (const [, loop] of Object.entries(loops)) if (loop) { await loop.call('HeapProfiler.enable'); await loop.call('HeapProfiler.collectGarbage'); await loop.call('HeapProfiler.collectGarbage'); }
  await page.call('HeapProfiler.collectGarbage'); await sleep(3000);
  await tree('after collecting everything');
  for (const [name, loop] of Object.entries(loops)) if (loop) console.log('@@', name, await ask(loop, parts1));
  console.log('@@ screen', JSON.stringify(await page.call('Runtime.getHeapUsage')), JSON.stringify(await page.call('Memory.getDOMCounters').catch(() => null)));
  await sleep(35_000); await tree('35 s later');
  await during('at rest', () => sleep(short ? 2000 : 10_000));

  const clicks = async (name, targets) => {
    for (const [target, done, button, after] of targets) {
      const { first, done: whole } = await click(target, done, button);
      add(`${name}: first change (ms)`, first);
      if (done) add(`${name}: shown whole (ms)`, whole);
      await settle(400);
      if (after) { await after(); await settle(300); }
    }
  };
  const some = short ? 2 : 8;
  const opens = (list) => list.map((one) => [ROW(one.title), SHOWS(one.marker)]);
  const area = (name) => (name === 'projects' ? `document.querySelector('.area[data-tour=projects]')` : `document.querySelector('.area:not([data-tour])')`);
  const PRESSED = (name) => `${area(name)}.getAttribute('aria-pressed') === 'true'`;
  const escape = () => key('Escape', 27);
  const gone = (selector) => page.run(`new Promise((done) => { const look = () => document.querySelector(${JSON.stringify(selector)}) ? setTimeout(look, 20) : done(true); look(); })`);
  if (wants('clicks')) await during('clicking', async () => {
    await clicks('open a chat', opens(SHORT.slice(0, some)));
    await clicks('open a chat of 1,000 messages', opens(LONG.slice(0, short ? 1 : 4)));
    await clicks('open the 28 MB chat', opens([HUGE]));
    await clicks('switch between chats seen before', opens(Array.from({ length: some }, (_, i) => [SHORT[0], LONG[0], SHORT[1], HUGE][i % 4])));
    const row = ROW(SHORT[0].title);
    await clicks('open a row\'s menu', Array.from({ length: some }, () => [row, `document.querySelector('.cmenu')`, 'right', escape]));
    await clicks('open the model menu', Array.from({ length: some }, () => [`document.querySelector('.composer .model-chip')`, `document.querySelector('.model-menu:popover-open')`, 'left', escape]));
    await clicks('open Settings', Array.from({ length: some }, () => [`document.querySelector('[data-restore=settings]')`, `document.querySelector('.settings')`, 'left', async () => { await escape(); await gone('.settings'); }]));
    await clicks('open the Catalog', Array.from({ length: some }, () => [`document.querySelector('.side-place[data-catalog-tab]')`, `document.querySelector('.side-place[data-catalog-tab]').getAttribute('aria-pressed') === 'true'`, 'left', () => click(ROW(SHORT[0].title), SHOWS(SHORT[0].marker))]));
    await clicks('go to Projects', [[area('projects'), PRESSED('projects')]]);
    await clicks('open a project chat', opens(WORK.slice(0, some)));
    await clicks('go to Chat', [[area('chat'), PRESSED('chat')]]);
  });
  await shot('clicked');
  for (let i = 0; i < some && wants('tools'); i += 1) {
    add('the engine gives the list of tools (ms)', await page.run(`window.__feel.ask('tools_list')`));
    await sleep(300);
  }

  const scroll = async (one, name) => {
    await click(ROW(one.title), SHOWS(one.marker));
    await settle(1500);
    const at = await place(`document.querySelector('.thread .col')?.parentElement`);
    await during(name, async () => {
      const wheels = short ? 40 : 160;
      for (let i = 0; i < wheels; i += 1) {
        void page.call('Input.dispatchMouseEvent', { type: 'mouseWheel', ...at, deltaX: 0, deltaY: i < wheels * 0.7 ? -240 : 240 }).catch(() => {});
        await sleep(33);
      }
      await sleep(500);
    });
    // Both apps open a chat again where it was left: back at its end, the hour below finds the words it waits for.
    await page.run(`new Promise((done, fail) => { const until = Date.now() + 20000; const look = () => { if (${SHOWS(one.marker)}) return done(true); if (Date.now() > until) return fail(new Error('the end was not reached')); const box = document.querySelector('.thread .col').parentElement; box.scrollTop = box.scrollHeight; setTimeout(look, 100); }; look(); })`);
    await settle(1000);
  };
  if (wants('scroll')) {
    await scroll(LONG[0], 'scroll 1,000 messages');
    await scroll(HUGE, 'scroll the 28 MB chat');
  }

  const type = async (name, letters) => {
    await page.run(`${BOX}.focus()`);
    await page.run(`window.__feelKeys = window.__feel.keys(${BOX}); true`);
    for (let i = 0; i < letters; i += 1) {
      const letter = 'abcdefgh '[i % 9];
      await key(letter, letter === ' ' ? 32 : letter.toUpperCase().charCodeAt(0), { text: letter, physical: letter === ' ' ? 'Space' : `Key${letter.toUpperCase()}` });
      await sleep(70);
    }
    await sleep(200);
    for (const ms of await page.run('window.__feelKeys()')) add(name, ms);
    await page.run(`${BOX}.select()`);
    await key('Backspace', 8);
    await sleep(100);
  };
  const letters = short ? 10 : 60;
  if (wants('type')) await during('typing', () => type('type a letter (ms)', letters));

  const send = async (words, first) => {
    await page.run(`${BOX}.focus()`);
    await page.call('Input.insertText', { text: words });
    await sleep(100);
    await page.run(`window.__feel.watch('keydown', () => ${SHOWS(words)})`);
    await key('Enter', 13, { text: '\r' });
    const said = await page.run('window.__feelResult');
    if (said.failed) throw new Error(said.failed);
    if (first) await page.run(`new Promise((done, fail) => { const until = Date.now() + 40000; const look = () => ${SHOWS(first)} ? done(true) : Date.now() > until ? fail(new Error('no reply: ' + document.querySelector('.thread')?.textContent.slice(-300))) : setTimeout(look, 30); look(); })`);
    return said;
  };
  if (wants('stream')) {
    await click(ROW(STREAM.title), SHOWS(STREAM.marker));
    await settle(3000);
    add('send a message: on the screen (ms)', (await send('Please go on with the long work', 'export function step0')).done);
    const pings = await page.run(`window.__feel.pings().then((end) => { window.__feelPings = end; return true; })`);
    if (!pings) throw new Error('the engine was not asked');
    await sleep(500);
    await during('while a reply streams', () => sleep(short ? 3000 : 15_000));
    await shot('streaming');
    await during('typing while a reply streams', () => type('type a letter while a reply streams (ms)', letters));
    await during('clicking while a reply streams', async () => {
      const streams = [ROW(STREAM.title), `${ROW(STREAM.title)}?.getAttribute('aria-current') && !${SHOWS(SHORT[1].marker)} && ${SHOWS('export function step0')}`];
      await clicks('switch chats while a reply streams', Array.from({ length: some }, (_, i) => (i % 2 ? streams : opens([SHORT[1]])[0])));
      await clicks('open a row\'s menu while a reply streams', Array.from({ length: some }, () => [ROW(SHORT[0].title), `document.querySelector('.cmenu')`, 'right', escape]));
    });
    for (const ms of await page.run('window.__feelPings()')) add('the engine answers while a reply streams (ms)', ms);
    if (await page.run(SHOWS('END-REPLY-END'))) throw new Error('the reply ended before the measure did');
    await click(ROW(STREAM.title), `document.querySelector('.composer .send.stop')`);
    await click(`document.querySelector('.composer .send.stop')`);
    await settle(3000);
  }

  if (wants('text')) {
    // One long text without steps: the screen reads its last stretch again at every piece.
    say('text');
    await click(ROW(TEXT.title), SHOWS(TEXT.marker));
    await settle(3000);
    await send('Please write it all in one go', 'export function step0');
    await during('while one long text streams', () => sleep(short ? 3000 : 15_000));
    await during('typing while one long text streams', () => type('type a letter while one long text streams (ms)', letters));
    if (await page.run(SHOWS('END-TEXT-END'))) throw new Error('the long text ended before the measure did');
    await click(`document.querySelector('.composer .send.stop')`);
    await settle(3000);
  }

  if (wants('hour')) {
    // An hour with Faber, without its pauses: a message every minute and a half, and around it chats, a menu, Settings, scrolling.
    say('short');
    await click(ROW(USED.title), SHOWS(USED.marker));
    await during('use', async () => {
      for (let i = 0; i < rounds; i += 1) {
        const open = [...SHORT, ...LONG][(i * 7) % 76];
        await click(ROW(open.title), SHOWS(open.marker));
        if (i % 4 === 3) {
          await click(area('projects'), PRESSED('projects'));
          await click(ROW(WORK[i % 20].title), SHOWS(WORK[i % 20].marker));
          await click(area('chat'), PRESSED('chat'));
        }
        await sleep(250);
        await press(await place(ROW(SHORT[0].title)), 'right');
        await sleep(150);
        await escape();
        await click(ROW(USED.title), SHOWS(USED.marker)).catch(() => click(ROW(USED.title)));
        add('send a message: on the screen (ms)', (await send(`Message number ${i} of this hour.`)).done);
        await page.run(`new Promise((done, fail) => { const until = Date.now() + 40000; const look = () => document.querySelector('.composer .send.stop') ? (Date.now() > until ? fail(new Error('the short reply did not end')) : setTimeout(look, 50)) : done(true); setTimeout(look, 700); })`);
        if (i % 5 === 0) {
          await click(`document.querySelector('[data-restore=settings]')`, `document.querySelector('.settings')`);
          await escape();
          await gone('.settings');
        }
        await sleep(150);
      }
    });
    await settle(30_000);
    await shot('used');
    const after = await memory(app);
    add('memory after an hour of use (MB)', after.total);
    parts.push({ which, at: 'after use', ...after });
    await during('typing after an hour of use', () => type('type a letter after an hour of use (ms)', letters));
  }

  for (const loop of Object.values(loops)) loop?.close();
  running = null;
  await stop(app);
}

// ---- the whole ---------------------------------------------------------------------------------------------------------------

const parts = [];
const slow = [];
const median = (list) => { const s = [...list].sort((a, b) => a - b); return s.length % 2 ? s[s.length >> 1] : (s[(s.length >> 1) - 1] + s[s.length >> 1]) / 2; };
const round = (n) => Math.round(n * 10) / 10;

/** The median of the runs' medians, and the worst of every sample. */
function table(all) {
  const names = [...new Set(all.flatMap(({ metrics }) => Object.keys(metrics)))];
  const cell = (which, name) => {
    const runs = all.filter((run) => run.which === which && run.metrics[name]?.length);
    if (!runs.length) return ['', ''];
    return [round(median(runs.map((run) => median(run.metrics[name])))), round(Math.max(...runs.flatMap((run) => run.metrics[name])))];
  };
  return ['| What | 2.0.0 median | 2.0.0 worst | new median | new worst |', '| --- | ---: | ---: | ---: | ---: |',
    ...names.map((name) => `| ${name} | ${[...cell('before', name), ...cell('after', name)].join(' | ')} |`)].join('\n');
}

async function prepare() {
  const { standIn } = await import(pathToFileURL(path.join(quick ? path.resolve(options.try) : ROOT, 'scripts/package-run.mjs')).href);
  if (quick) for (const folder of [data, `${data}-chat-work`]) rmSync(folder, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  standIn(npm, fake);
  recording(path.join(work, 'long.jsonl'), 90, 'END-REPLY-END');
  recording(path.join(work, 'text.jsonl'), 90, 'END-TEXT-END', true);
  recording(path.join(work, 'short.jsonl'), 2, 'END-SHORT-END');
  say('long');
  seed(data, site);
  if (!quick) {
    // 2.0 saves every chat itself, so what is copied for each run is what a person of 2.0 has.
    const app = await start('before');
    await app.page.run(`(async () => { for (const [id, title] of ${JSON.stringify(ALL.map(({ id, title }) => [id, title]))}) {
      await window.__TAURI_INTERNALS__.invoke('rename', { id, title: title + ' x' }); await window.__TAURI_INTERNALS__.invoke('rename', { id, title }); } return true; })()`);
    await sleep(8000);
    await stop(app);
  }
  rmSync(seeded, { recursive: true, force: true });
  cpSync(data, seeded, { recursive: true });
  // What names this very folder or this run: the chats' own folder is made anew beside each copy.
  for (const name of ['startup.log', 'running.marker', 'chat-workspace.json', 'channel']) rmSync(path.join(seeded, name), { recursive: true, force: true });
}

/** The processor's own record of each part, for feel-costs.mjs to read: the screen's and the engine's. */
function tracer(folder) {
  mkdirSync(folder, { recursive: true });
  const sides = (page, loops) => [['screen', page], ['engine', loops.engine], ['window', loops.window]].filter(([, side]) => side);
  return {
    async begin(page, loops) {
      for (const [, side] of sides(page, loops)) {
        await side.call('Profiler.enable');
        await side.call('Profiler.setSamplingInterval', { interval: 500 });
        await side.call('Profiler.start');
      }
    },
    async end(name, page, loops, seen) {
      const file = name.replace(/\W+/g, '-');
      for (const [side, it] of sides(page, loops)) writeFileSync(path.join(folder, `${file}.${side}.cpuprofile`), JSON.stringify((await it.call('Profiler.stop')).profile));
      writeFileSync(path.join(folder, `${file}.frames.json`), JSON.stringify(seen, null, 1));
    },
  };
}

if (options.build) {
  await build();
  process.exit(0);
} else {
  options.out = path.resolve(options.out);
  mkdirSync(options.out, { recursive: true });
  const all = [];
  const failed = [];
  const save = () => {
    const machine = { cpu: os.cpus()[0].model.trim(), processors: os.cpus().length, memoryGB: Math.round(os.totalmem() / 2 ** 30), os: os.release() };
    writeFileSync(path.join(options.out, 'feel.json'), JSON.stringify({ machine, all, parts, slow, failed }, null, 1));
    writeFileSync(path.join(options.out, 'feel.md'), `${table(all)}\n\n${failed.map(({ which, run, why }) => `Failed: ${which}, run ${run}: ${why}`).join('\n')}\n`);
  };
  if (!existsSync(seeded) || quick) await prepare();
  const runs = quick || options.profile ? 1 : Number(options.runs);
  for (let run = 0; run < runs; run += 1) {
    const order = quick || options.profile ? ['after'] : run % 2 ? ['after', 'before'] : ['before', 'after'];
    for (const which of order.filter((one) => !options.only || one === options.only)) {
      const metrics = {};
      const began = Date.now();
      try {
        await measure(which, (name, value) => (metrics[name] ??= []).push(value), { rounds: short ? 2 : Number(options.rounds), trace: options.profile && tracer(path.join(options.out, 'profiles')) });
      } catch (error) {
        failed.push({ which, run, why: error.message });
        console.error(error, running?.words());
        const seen = await running?.page.call('Page.captureScreenshot', { format: 'png' }).catch(() => null);
        if (seen) writeFileSync(path.join(options.out, `failed-${which}-${run}.png`), Buffer.from(seen.data, 'base64'));
        if (running) await stop(running).catch(() => {});
        for (const row of JSON.parse(spawnSync('powershell.exe', ['-NoProfile', '-Command', `ConvertTo-Json -Compress -InputObject @(Get-Process faber -ErrorAction SilentlyContinue | ForEach-Object Id)`], { encoding: 'utf8' }).stdout || '[]')) {
          if (hosted) spawnSync('taskkill.exe', ['/PID', String(row), '/T', '/F']);
        }
        await sleep(3000);
      }
      all.push({ which, run, seconds: Math.round((Date.now() - began) / 1000), metrics });
      console.log(`${APPS[which].label}, run ${run + 1}: ${all.at(-1).seconds} s`);
      save();
    }
  }
  probe.stop();
  const text = readFileSync(path.join(options.out, 'feel.md'), 'utf8');
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  process.exit(failed.length ? 1 : 0);
}
