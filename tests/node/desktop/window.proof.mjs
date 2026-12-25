// Opens the real desktop app off-screen on data of its own, clicks through it over DevTools and closes it, printing how long
// it took to open and the private memory of each process. Run by hand: `node tests/node/desktop/window.proof.mjs`.
// It never reads a person's data, takes the focus or leaves a process behind. FABER_PROOF_DIR moves its folder.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const place = process.env.FABER_PROOF_DIR ?? 'F:/wt/ts-tmp/desktop';

export const freePort = () => new Promise((resolve) => {
  const server = createServer().listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  });
});

const temp = path.resolve(place, 'temp');
const { SystemRoot = 'C:\\Windows', NUMBER_OF_PROCESSORS = '4', PROCESSOR_ARCHITECTURE = 'AMD64' } = process.env;
/** All a program started here gets of this PC's variables: none of the person's own. */
export const small = {
  SystemRoot, windir: SystemRoot, SystemDrive: SystemRoot.slice(0, 2), ComSpec: `${SystemRoot}\\System32\\cmd.exe`, NUMBER_OF_PROCESSORS, PROCESSOR_ARCHITECTURE, TEMP: temp, TMP: temp,
  PATH: `${SystemRoot}\\System32;${SystemRoot};${SystemRoot}\\System32\\WindowsPowerShell\\v1.0`,
  APPDATA: path.join(temp, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(temp, 'AppData', 'Local'), USERPROFILE: temp, HOME: temp,
};

/** Starts the app on a data folder of its own and answers the page, once it has painted. */
export async function open({ name = 'app', env = {}, args = [], keep = false } = {}) {
  const data = path.resolve(place, 'data', name);
  if (!keep) rmSync(data, { recursive: true, force: true });
  mkdirSync(path.join(place, 'temp'), { recursive: true });
  mkdirSync(data, { recursive: true });
  const port = await freePort();
  const started = performance.now();
  for (const folder of [small.APPDATA, small.LOCALAPPDATA]) mkdirSync(folder, { recursive: true });
  const child = spawn(path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe'), [root, ...args], {
    env: { ...small, FABER_HIDDEN: '1', FABER_DATA_DIR: data, FABER_CDP_PORT: String(port), FABER_ENGINE_ENTRY: path.join(root, 'tests/node/desktop/stub-engine.ts'), ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', (text) => { out += text; });
  child.stderr.on('data', (text) => { out += text; });
  const ended = new Promise((resolve) => child.once('exit', (code) => resolve(code)));
  let over = false;
  void ended.then(() => { over = true; });
  const app = { child, data, port, started, ended, output: () => out, running: () => !over };
  return app;
}

/** A DevTools connection to the page whose address starts with `address`. */
export async function page(app, address = 'faber://app/', withinMs = 60_000) {
  const until = performance.now() + withinMs;
  let target;
  while (!target) {
    if (!app.running() || performance.now() > until) throw new Error(`no page ${address}\n${app.output()}`);
    const list = await fetch(`http://127.0.0.1:${app.port}/json/list`).then((r) => r.json(), () => []);
    target = list.find((t) => t.url.startsWith(address) && t.webSocketDebuggerUrl);
    if (!target) await wait(25);
  }
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  const waiting = new Map();
  let next = 1;
  socket.onmessage = ({ data }) => {
    const { id, result, error } = JSON.parse(data);
    waiting.get(id)?.(error ? { exceptionDetails: { text: error.message } } : result);
    waiting.delete(id);
  };
  // A page that went answers nothing more: whoever waits for it hears that, and not silence.
  let gone = false;
  const lost = { exceptionDetails: { text: 'the page went' } };
  socket.onclose = () => {
    gone = true;
    for (const answer of waiting.values()) answer(lost);
    waiting.clear();
  };
  const send = (method, params = {}) => new Promise((resolve) => {
    if (gone) return resolve(lost);
    const id = next++;
    waiting.set(id, resolve);
    socket.send(JSON.stringify({ id, method, params }));
  });
  return {
    send,
    async run(expression) {
      const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      return result.value;
    },
    close: () => socket.close(),
  };
}

/** Every process of the app with its private memory in MB. */
export function memory(app) {
  const script = `$all = Get-CimInstance Win32_Process -Filter "ProcessId=${app.child.pid} or ParentProcessId=${app.child.pid}"; $all | ForEach-Object { $p = Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue; if ($p) { $kind = if ($_.CommandLine -match '--utility-sub-type=([\\w.]+)') { $Matches[1] } elseif ($_.CommandLine -match '--type=([\\w-]+)') { $Matches[1] } else { 'main' }; "$kind $([math]::Round($p.PrivateMemorySize64/1MB,1)) $([math]::Round($p.WorkingSet64/1MB,1))" } }`;
  const lines = execFileSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).trim().split(/\r?\n/);
  const rows = lines.map((line) => { const [kind, own, set] = line.split(' '); return { kind, private: Number(own), workingSet: Number(set) }; });
  return { rows, total: Math.round(rows.reduce((sum, row) => sum + row.private, 0)) };
}

/** Tells the app's windows that the Windows session ends (end-session.ps1). Answers how long they held Windows. */
export const endSession = (app, ...how) => new Promise((done) => {
  let said = '';
  const sender = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(import.meta.dirname, 'end-session.ps1'), '-Process', String(app.child.pid), ...how],
    { stdio: ['ignore', 'pipe', 'inherit'], env: small });
  sender.stdout.on('data', (text) => { said += text; });
  sender.once('exit', () => done(said.trim()));
});

export async function end(app) {
  const asked = performance.now();
  // On a busy PC Chromium's own ending takes seconds after Faber has saved and quit, so the time is told and only a stuck end fails.
  const stopped = await Promise.race([app.ended, wait(30_000, 'late')]);
  console.log(`closed in ${Math.round(performance.now() - asked)} ms`);
  if (stopped === 'late') app.child.kill();
  return stopped;
}

async function main() {
  const app = await open();
  try {
    const screen = await page(app);
    while (!(await screen.run('performance.getEntriesByName("first-contentful-paint").length > 0'))) await wait(10);
    const painted = Math.round(performance.now() - app.started);
    const own = await screen.run('Math.round(performance.getEntriesByName("first-contentful-paint")[0].startTime)');

    // The window and its page.
    assert.equal(await screen.run('typeof process + typeof require + typeof faberShell'), 'undefinedundefinedobject', 'no Node in the page');
    assert.equal(await screen.run('document.visibilityState'), 'visible');
    assert.deepEqual(await screen.run('[innerWidth, innerHeight]'), await screen.run('[Math.min(1280, screen.availWidth), Math.min(800, screen.availHeight)]'));
    assert.equal(await screen.run('localStorage.setItem("faber.proof", "1"); localStorage.getItem("faber.proof")'), '1');
    assert.match(await screen.run('fetch("https://example.com/").then(() => "reached", String)'), /TypeError/, 'the policy keeps the page off the network');
    assert.equal(await screen.run('window.open("https://example.com/")'), null);
    await screen.run('location.href = "https://example.com/"; new Promise((done) => setTimeout(done, 300))');
    assert.equal(await screen.run('location.href'), 'faber://app/index.html', 'the window never leaves its page');
    assert.equal(await screen.run('navigator.permissions.query({ name: "camera" }).then((p) => p.state)'), 'denied');
    assert.equal(await screen.run('fetch("faber://app/../../package.json").then((r) => r.status)'), 404);

    // The engine, over a port of its own.
    const shell = `new Promise((done) => { addEventListener('message', (e) => { if (e.data !== 'faber:port') return; const port = e.ports[0]; let n = 0; const wait = new Map(); const heard = [];
      port.onmessage = ({ data }) => { if (data.event) heard.push(data); else wait.get(data.id)?.(data); };
      globalThis.ask = (command, args = {}) => new Promise((ok) => { wait.set(++n, ok); port.postMessage({ id: n, command, args }); }); globalThis.heard = heard; done(true); }); faberShell.connect(); })`;
    assert.equal(await screen.run(shell), true);
    assert.deepEqual(await screen.run('ask("echo", { a: 1 })'), { id: 1, ok: { a: 1 } });
    assert.deepEqual(await screen.run('ask("refuse")'), { id: 2, err: { key: 'error.test', detail: 'no' } });
    assert.deepEqual(await screen.run('ask("say", { payload: { type: "x" } }).then(() => heard)'), [{ event: 'faber:event', payload: { type: 'x' } }]);
    const trip = await screen.run('(async () => { const from = performance.now(); for (let i = 0; i < 500; i++) await ask("echo", { i }); return (performance.now() - from) / 500; })()');
    assert.deepEqual((await screen.run('ask("shell", { name: "updateStatus", args: null })')).ok, { phase: 'none' }, 'the engine asks the shell');
    assert.equal((await screen.run('ask("shell", { name: "openLink", args: { url: "file:///C:/x" } })')).err, 'error.link.web');
    assert.equal(await screen.run('faberShell.invoke("echo").then(() => "ran", String)'), 'error.host.badRequest', 'the main process answers window commands only');

    // A drawn page: served once, guarded, without network or window of its own.
    const drawn = await screen.run(`(async () => {
      const id = await faberShell.invoke('visual_open');
      const { url, live } = await faberShell.invoke('visual_page', { id, revision: 1, document: '<p>drawn</p>' });
      const frame = document.createElement('iframe'); frame.sandbox = 'allow-scripts';
      const said = new Promise((done) => addEventListener('message', (e) => { if (e.source === frame.contentWindow) done(e.data); }));
      frame.src = url; document.body.append(frame);
      const guard = await Promise.race([said, new Promise((done) => setTimeout(() => done(null), 3000))]);
      const again = await fetch(url).then((r) => r.status, () => 'refused');
      frame.remove();
      return { live, guard: guard?.type, page: guard?.page === url, again };
    })()`);
    assert.deepEqual(drawn, { live: false, guard: 'faber-visual-guard', page: true, again: 'refused' });
    assert.equal(await screen.run('new Promise((done) => { const img = new Image(); img.onerror = () => done("asked"); img.onload = () => done("drawn"); img.src = "faber-media://localhost/" + "a".repeat(32); })'), 'asked');

    await wait(1500);
    const used = memory(app);
    screen.close();
    const closer = await page(app);
    await closer.run('faberShell.window.close()').catch(() => {});
    const code = await end(app);
    assert.equal(code, 0, `closing the window of a test run ends it\n${app.output()}`);
    console.log(JSON.stringify({ paintedMs: painted, pagePaintMs: own, engineRoundTripMs: Number(trip.toFixed(3)), privateMb: used.total, processes: used.rows }, null, 1));
    if (app.output().trim()) console.log(app.output().trim());
  } finally {
    if (app.running()) app.child.kill();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
