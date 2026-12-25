// The screen's own checks (tests/ui) in an installed Chromium browser, in seconds and with no Rust build:
//
//   npm run ui:check -- "<part of a check's name>"
//
// It is for the loop of writing a change and its check. The page is the one the test app opens (`?checks`), served from
// the sources, with a stand-in for the shell that answers the start and nothing else; a check that asks the real app for
// more fails here and says so. The proof stays `cargo t --suite ui`, which CI runs on every landed commit.

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
// A check may take a minute (`CHECK_LIMIT`); one that says nothing for longer has stopped its page.
const QUIET = 90_000;

/** The installed browsers this can drive, the first one that exists; `FABER_BROWSER` names another. */
export function browser(env = process.env, exists = existsSync) {
  const homes = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter(Boolean);
  const names = ['Google/Chrome/Application/chrome.exe', 'Microsoft/Edge/Application/msedge.exe', 'Chromium/Application/chrome.exe'];
  const list = [env.FABER_BROWSER, ...homes.flatMap((home) => names.map((name) => join(home, name))),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].filter(Boolean);
  return list.find((file) => exists(file));
}

/** Runs in the page before its own scripts: what Tauri's bridge gives the screen, answering only the start. */
export function shell(look) {
  const answers = {
    state: () => ({ vendors: [], models: [], quotas: [], projects: [], conversations: [], settings: {}, version: '0.0.0', running: { revision: 0, items: [] }, look }),
    report_checks: ({ json }) => { window.__uiCheck.report = json; },
    checks_progress: ({ note }) => { window.__uiCheck.note = note; },
  };
  window.__uiCheck = { note: '' };
  let id = 0;
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { windowLabel: 'main', label: 'main' } },
    transformCallback: () => ++id,
    unregisterCallback: () => {},
    convertFileSrc: (file) => file,
    invoke: async (command, args = {}) => {
      if (answers[command]) return answers[command](args);
      if (command.startsWith('plugin:') || ['set_clock', 'screen_ready', 'site_park', 'quota_attention'].includes(command)) return null;
      throw new Error(`${command} needs the real app: cargo t --suite ui`);
    },
  };
  // A call nobody waits for is no failure of the check: only one that awaits the answer fails.
  window.addEventListener('unhandledrejection', (event) => {
    if (String(event.reason?.message).includes('needs the real app')) event.stopImmediatePropagation();
  });
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
}

/** The default look the stand-in answers with at the start. */
export function standInLook() {
  const themes = JSON.parse(readFileSync(join(root, 'assets/themes.json'), 'utf8'));
  const effects = { ambient: false, texture: false, glow: false };
  const appearance = { base: 'sala', ground: 'sala', accent: '#f3f0e8', textFont: 'archivo', headingFont: 'narrow', textSize: 14, density: 1, corners: 1, motion: 'full', effects };
  return { vars: themes.css.base, scheme: 'dark', motion: 'full', effects, checks: [], notices: [], appearance };
}

export function summary(results) {
  const failed = results.filter((r) => !r.ok);
  const lines = failed.map((r) => `FAIL  ui      ${r.name} (${Math.round(r.ms)} ms)\n          ${r.message}`);
  return { code: results.length && !failed.length ? 0 : 1, text: [...lines, results.length ? `${results.length - failed.length} passed, ${failed.length} failed` : 'No check has this in its name. Nothing ran.'].join('\n') };
}

/** One DevTools connection to a page: `send(method, params)` resolves with the result. */
async function connect(url) {
  const socket = new WebSocket(url);
  await new Promise((done, fail) => { socket.onopen = done; socket.onerror = () => fail(new Error('The browser refused the connection')); });
  const waiting = new Map();
  let next = 0;
  socket.onmessage = ({ data }) => {
    const { id, result, error } = JSON.parse(data);
    const call = waiting.get(id);
    if (!call) return;
    waiting.delete(id);
    if (error) call.fail(new Error(error.message)); else call.done(result);
  };
  socket.onclose = () => { for (const { fail } of waiting.values()) fail(new Error('The browser closed')); };
  return (method, params = {}) => new Promise((done, fail) => {
    waiting.set(++next, { done, fail });
    socket.send(JSON.stringify({ id: next, method, params }));
  });
}

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

async function main(filter) {
  const program = browser();
  if (!program) throw new Error('No Chrome or Edge was found; name one in FABER_BROWSER.');
  const { createServer } = await import('vite');
  const folder = resolve(root, '.faber/verify');
  mkdirSync(folder, { recursive: true });
  const profile = mkdtempSync(join(folder, 'ui-check-'));
  let server, chrome, send;
  try {
    server = await createServer({ configFile: join(root, 'vite.config.ts'), mode: 'test', logLevel: 'error', server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false, watch: null } });
    await server.listen();
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    chrome = spawn(program, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--window-size=1280,860', '--no-first-run',
      '--no-default-browser-check', '--disable-extensions', '--disable-component-update', '--disable-background-networking', 'about:blank'], { stdio: 'ignore', windowsHide: true });
    const failed = new Promise((_, fail) => { chrome.on('error', fail); chrome.on('exit', (code) => fail(new Error(`The browser ended (${code})`))); });
    failed.catch(() => {});
    const run = async () => {
      const port = join(profile, 'DevToolsActivePort');
      for (let tries = 0; !existsSync(port) || !readFileSync(port, 'utf8').includes('\n'); tries++) {
        if (tries > 300) throw new Error('The browser did not open its DevTools port in 30 s');
        await pause(100);
      }
      const debug = `http://127.0.0.1:${readFileSync(port, 'utf8').split('\n')[0]}/json/list`;
      const page = (await (await fetch(debug)).json()).find((target) => target.type === 'page');
      send = await connect(page.webSocketDebuggerUrl);
      const themes = JSON.parse(readFileSync(join(root, 'assets/themes.json'), 'utf8'));
      const effects = { ambient: false, texture: false, glow: false };
      const appearance = { base: 'sala', ground: 'sala', accent: '#f3f0e8', textFont: 'archivo', headingFont: 'narrow', textSize: 14, density: 1, corners: 1, motion: 'full', effects };
      const look = { vars: themes.css.base, scheme: 'dark', motion: 'full', effects, checks: [], notices: [], appearance };
      await send('Page.enable');
      await send('Page.addScriptToEvaluateOnNewDocument', { source: `if (location.origin === ${JSON.stringify(origin)} && window === top) (${shell})(${JSON.stringify(look)});` });
      await send('Page.navigate', { url: `${origin}/?checks${filter ? `&filter=${encodeURIComponent(filter)}` : ''}` });
      let note = '';
      for (let moved = Date.now(); Date.now() - moved < QUIET; await pause(200)) {
        // A page busy in a loop never answers, so the wait itself is bounded.
        const { result } = await Promise.race([send('Runtime.evaluate', { expression: 'window.__uiCheck', returnByValue: true }), pause(5000).then(() => ({ result: {} }))]);
        if (result.value?.report) return JSON.parse(result.value.report);
        // The heartbeat of a check that stands still is no progress.
        const now = (result.value?.note ?? note).split(' · page alive')[0];
        if (now !== note) moved = Date.now();
        note = now;
      }
      throw new Error(`Nothing moved for ${QUIET / 1000} s${note ? `; the last check was ${note}` : ''}`);
    };
    const { code, text } = summary(await Promise.race([run(), failed]));
    console.log(text);
    return code;
  } catch (error) {
    console.error(error.message);
    return 1;
  } finally {
    if (chrome?.exitCode === null) {
      const ended = new Promise((done) => chrome.once('exit', () => done(true)));
      // Asked to close, the browser ends its helpers too, which on Windows outlive a killed parent and hold the profile.
      send?.('Browser.close').catch(() => {});
      if (!send || await Promise.race([ended, pause(5000)]) === undefined) chrome.kill();
    }
    // A browser that ended badly can leave its connections open, and Vite waits for every one.
    await Promise.race([server?.close(), pause(5000)]);
    // The browser's own helpers may hold its profile for a moment after it ends.
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (error) { console.error(`The browser profile was left at ${profile}: ${error.message}`); }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  main(process.argv.slice(2).join(' ')).then((code) => process.exit(code), (error) => { console.error(error.message); process.exit(1); });
}
