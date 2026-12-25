// What the seeder and the measuring run share: how each engine and app starts, the isolated environment, the line protocol
// of an engine without a window and a small DevTools client. No dependency beyond Node.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const REFBIN = process.env.FABER_REFBIN ?? path.resolve(ROOT, '../ts-refbin');
export const WORK = path.resolve(ROOT, '../ts-tmp/numbers');
export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** The only thing that differs between the two apps: what is started. `root` is the checkout that holds the new one. */
export function starts(app, root = ROOT) {
  if (app === 'rust') {
    return {
      window: [path.join(REFBIN, 'target/faber-test/debug/faber.exe'), []],
      engine: [path.join(REFBIN, 'reference.exe'), []],
      build: 'Rust + Tauri, debug profile (unoptimized Rust), test-hooks, screen built by Vite in test mode',
    };
  }
  if (app === 'electron') {
    const dist = path.join(root, 'dist-test');
    return {
      window: [path.join(root, 'node_modules/electron/dist/electron.exe'), [path.join(root, 'src/desktop/main.ts')]],
      engine: [process.execPath, [path.join(root, 'src/host/main.ts')]],
      env: existsSync(dist) ? { FABER_TEST_DIST: dist } : {},
      build: `TypeScript + Electron, unpackaged, screen from ${existsSync(dist) ? 'dist-test' : 'dist'}`,
    };
  }
  throw new Error('--app is rust or electron');
}

const REMOVED = ['FABER_', 'CLAUDE', 'CODEX', 'OPENAI', 'ANTHROPIC', 'GEMINI', 'GOOGLE_API', 'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'WEBVIEW2_', 'ELECTRON_', 'NODE_OPTIONS'];

/** A world of its own: data, profile and temp inside `world`, no real CLI, no network. `recording` answers the fake Claude. */
export function environment(world, recording) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => {
    const upper = name.toUpperCase();
    return upper !== 'PATH' && !REMOVED.some((prefix) => upper.startsWith(prefix));
  }));
  const home = path.join(world, 'home');
  const own = {
    HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'AppData/Roaming'), LOCALAPPDATA: path.join(home, 'AppData/Local'),
    CODEX_HOME: path.join(home, '.codex'), TEMP: path.join(world, 'tmp'), TMP: path.join(world, 'tmp'), FABER_DATA_DIR: path.join(world, 'data'),
  };
  for (const folder of Object.values(own)) mkdirSync(folder, { recursive: true });
  const windows = process.env.SystemRoot ?? 'C:\\Windows';
  const git = (process.env.PATH ?? process.env.Path ?? '').split(path.delimiter).find((dir) => /git[\\/]cmd$/i.test(dir));
  const fake = recording ? JSON.stringify({ command: path.join(REFBIN, 'fake-cli.exe'), prefix: ['--faber-recording', recording] }) : '';
  return {
    ...env,
    ...own,
    PATH: [git, path.join(windows, 'System32')].filter(Boolean).join(path.delimiter),
    FABER_HIDDEN: '1', GITHUB_ACTIONS: 'true', FABER_FAKE_STATE_DIR: path.join(world, 'fake-state'),
    FABER_CLI_CLAUDE: fake, FABER_CLI_CODEX: '', FABER_CLI_GEMINI: '', FABER_SETUP_SOURCE: 'http://127.0.0.1:1',
    HTTP_PROXY: 'http://127.0.0.1:1', HTTPS_PROXY: 'http://127.0.0.1:1', ALL_PROXY: 'http://127.0.0.1:1', NO_PROXY: '127.0.0.1,localhost',
  };
}

/** An engine without a window, one JSON command per line. `readyMs` is the time from process start to `ready`. */
export async function openEngine([command, args], env) {
  const begun = performance.now();
  const child = spawn(command, args, { env, cwd: env.FABER_DATA_DIR, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (text) => { stderr = (stderr + text).slice(-4000); });
  const waiting = new Map();
  let ready;
  const started = new Promise((done, fail) => {
    ready = done;
    child.once('error', fail);
    child.once('close', (code) => {
      const error = new Error(`the engine ended (${code}): ${stderr}`);
      fail(error);
      for (const one of waiting.values()) one.fail(error);
    });
  });
  createInterface({ input: child.stdout }).on('line', (line) => {
    const said = JSON.parse(line);
    if (said.ready) return ready();
    const one = waiting.get(said.id);
    if (!one) return;
    waiting.delete(said.id);
    if ('error' in said) one.fail(new Error(JSON.stringify(said.error)));
    else one.done(said.ok);
  });
  await started;
  const readyMs = performance.now() - begun;
  let next = 1;
  return {
    pid: child.pid,
    readyMs,
    call(name, given = {}) {
      const id = next++;
      return new Promise((done, fail) => {
        const timer = setTimeout(() => { waiting.delete(id); fail(new Error(`${name} did not answer`)); }, 60_000);
        waiting.set(id, { done: (value) => { clearTimeout(timer); done(value); }, fail: (error) => { clearTimeout(timer); fail(error); } });
        child.stdin.write(`${JSON.stringify({ id, command: name, args: given })}\n`);
      });
    },
    async stop() {
      if (child.exitCode !== null) return;
      const closed = new Promise((done) => child.once('close', done));
      child.stdin.end();
      const timer = setTimeout(() => child.kill(), 20_000);
      await closed;
      clearTimeout(timer);
    },
  };
}

/** The page of the app, once its DevTools port lists one. */
export async function openPage(port, deadline = Date.now() + 90_000, gone = () => false) {
  for (;;) {
    if (gone()) throw new Error('the app ended before its window opened');
    if (Date.now() > deadline) throw new Error(`no page on port ${port}`);
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(500) })).json();
      const target = list.find((one) => one.type === 'page' && !/^(about:|devtools:|data:)/.test(one.url));
      if (target) return await connect(target.webSocketDebuggerUrl);
    } catch {
      // Not listening yet.
    }
    await sleep(10);
  }
}

async function connect(url) {
  const socket = new WebSocket(url);
  await new Promise((done, fail) => { socket.onopen = done; socket.onerror = () => fail(new Error('DevTools refused')); });
  const waiting = new Map();
  let next = 1;
  socket.onmessage = ({ data }) => {
    const said = JSON.parse(data);
    const one = waiting.get(said.id);
    if (!one) return;
    waiting.delete(said.id);
    if (said.error) one.fail(new Error(said.error.message));
    else one.done(said.result);
  };
  socket.onclose = () => { for (const one of waiting.values()) one.fail(new Error('the page closed')); };
  const call = (method, params = {}) => new Promise((done, fail) => {
    const id = next++;
    const timer = setTimeout(() => { waiting.delete(id); fail(new Error(`${method} did not answer`)); }, 60_000);
    waiting.set(id, { done: (value) => { clearTimeout(timer); done(value); }, fail: (error) => { clearTimeout(timer); fail(error); } });
    socket.send(JSON.stringify({ id, method, params }));
  });
  const run = async (expression) => {
    const answer = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (answer.exceptionDetails) throw new Error(answer.exceptionDetails.exception?.description ?? answer.exceptionDetails.text);
    return answer.result.value;
  };
  return { call, run, close: () => socket.close() };
}
