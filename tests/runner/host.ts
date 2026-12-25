// A stand-in Electron app that runs the screen's checks before the real shell and engine exist: a hidden, off-screen
// window that serves the test build and answers the start as `scripts/ui-check.mjs` does. It reads the variables the real
// shell reads (src/desktop/testmode.ts), so `scripts/ui-suite.mjs --app <main>` swaps one for the other.
//   FABER_CHECKS_OUT, FABER_CHECKS_FILTER, FABER_TEST_DIST, FABER_DATA_DIR
// Nothing here is part of Faber: a check that needs a real command fails and says so.

import { app, BrowserWindow, protocol, session } from 'electron';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { shell, standInLook } from '../../scripts/ui-check.mjs';

const root = path.resolve(import.meta.dirname, '..', '..');
const need = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};
const out = need('FABER_CHECKS_OUT');
const dist = path.resolve(need('FABER_TEST_DIST'));
const filter = process.env.FABER_CHECKS_FILTER;
const profile = path.join(need('FABER_DATA_DIR'), 'profile');
const ORIGIN = 'faber://app';
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.wasm': 'application/wasm',
};

app.setPath('userData', profile);
app.setPath('sessionData', profile);
// A window no monitor shows may be counted as hidden, and Chromium then slows or stops frames and timers.
for (const flag of ['disable-renderer-backgrounding', 'disable-backgrounding-occluded-windows', 'disable-background-timer-throttling']) {
  app.commandLine.appendSwitch(flag);
}
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion,SpareRendererForSitePerProcess,MediaRouter,Translate');
protocol.registerSchemesAsPrivileged([{ scheme: 'faber', privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } }]);

/** The policy the Rust app sends (src-tauri/tauri.conf.json), so a check meets the same page rules. */
function policy(): string {
  const config = JSON.parse(readFileSync(path.join(root, 'src-tauri', 'tauri.conf.json'), 'utf8')) as { app: { security: { csp: string } } };
  return config.app.security.csp;
}

function serve(): void {
  const headers = { 'Content-Security-Policy': policy(), 'Permissions-Policy': 'microphone=(self), camera=()' };
  session.defaultSession.protocol.handle('faber', async (request) => {
    const file = path.join(dist, decodeURIComponent(new URL(request.url).pathname));
    if (!file.startsWith(dist + path.sep)) return new Response(null, { status: 404 });
    try {
      const type = TYPES[path.extname(file)] ?? 'application/octet-stream';
      return new Response(new Uint8Array(await readFile(file)), { headers: { ...headers, 'Content-Type': type } });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
}

function write(file: string, text: string): void {
  writeFileSync(`${file}.part`, text);
  renameSync(`${file}.part`, file);
}

async function run(): Promise<void> {
  serve();
  const window = new BrowserWindow({
    x: -32000, y: -32000, width: 1280, height: 800, useContentSize: true, frame: false, show: false, skipTaskbar: true,
    focusable: false, webPreferences: { sandbox: true, backgroundThrottling: false },
  });
  const contents = window.webContents;
  contents.on('render-process-gone', (_event, details) => {
    console.error(`the page process ended: ${details.reason}`);
    app.exit(1);
  });
  await contents.loadURL('about:blank');
  contents.debugger.attach('1.3');
  const send = (method: string, params: object = {}) => contents.debugger.sendCommand(method, params);
  await send('Page.enable');
  // The page behaves as a focused one while the window never takes the person's focus.
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  const look = standInLook();
  const source = [
    `if (location.origin === ${JSON.stringify(ORIGIN)} && window === top) (${shell})(${JSON.stringify(look)});`,
    readFileSync(path.join(root, 'tests', 'ui', 'system-motion.js'), 'utf8'),
    filter === undefined ? '' : `window.__faberChecksFilter = ${JSON.stringify(filter)};`,
  ].join('\n');
  await send('Page.addScriptToEvaluateOnNewDocument', { source });
  window.showInactive();
  await contents.loadURL(`${ORIGIN}/index.html?checks`);
  let note = '';
  const timer = setInterval(async () => {
    // A page busy in a loop does not answer; the runner's quiet limit ends that.
    const state = await contents.executeJavaScript('window.__uiCheck && ({ note: window.__uiCheck.note, report: window.__uiCheck.report })').catch(() => null) as
      { note: string; report?: string } | null;
    if (!state) return;
    if (state.note !== note) write(out.replace(/\.[^./\\]*$/, '.progress'), (note = state.note));
    if (state.report === undefined) return;
    clearInterval(timer);
    write(out, state.report);
    app.quit();
  }, 200);
}

void app.whenReady().then(run).catch((error) => {
  console.error(error);
  app.exit(1);
});
