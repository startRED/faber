// What the seeder and the measuring run share: the isolated environment and a small DevTools client. No dependency beyond
// Node.
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const WORK = path.resolve(ROOT, '../ts-tmp/numbers');
export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const REMOVED = ['FABER_', 'CLAUDE', 'CODEX', 'OPENAI', 'ANTHROPIC', 'GEMINI', 'GOOGLE_API', 'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'WEBVIEW2_', 'ELECTRON_', 'NODE_OPTIONS'];

/** A world of its own: data, profile and temp inside `world`, no real CLI, no network. No AI is connected. */
export function environment(world) {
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
  return {
    ...env,
    ...own,
    PATH: [git, path.join(windows, 'System32')].filter(Boolean).join(path.delimiter),
    FABER_HIDDEN: '1', GITHUB_ACTIONS: 'true', FABER_FAKE_STATE_DIR: path.join(world, 'fake-state'),
    FABER_CLI_CLAUDE: '', FABER_CLI_CODEX: '', FABER_CLI_GEMINI: '', FABER_SETUP_SOURCE: 'http://127.0.0.1:1',
    HTTP_PROXY: 'http://127.0.0.1:1', HTTPS_PROXY: 'http://127.0.0.1:1', ALL_PROXY: 'http://127.0.0.1:1', NO_PROXY: '127.0.0.1,localhost',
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
