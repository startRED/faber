// The app, hidden and alone in a sandbox, for the tools that drive it (mirror, first-user, shots): a data folder of its
// own, stand-in CLIs instead of every AI, a dead proxy and Electron's DevTools port, which a packaged Faber never opens.
// It only ever starts this checkout's Electron on this checkout's sources: it takes no program or data folder to open.

import { execFileSync, spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { join, relative, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Cdp } from '../tests/screen/driver/cdp.ts';
import { seedConversation, seedProject, startSettings } from '../tests/screen/driver/helpers.ts';
import { processes, same, tree } from '../tests/screen/driver/processes.ts';
import { Sandbox } from '../tests/screen/driver/sandbox.ts';

export const ROOT = resolve(import.meta.dirname, '..');
/** `work` has a project and saved conversations, `ready` is past the first run, `empty` is a new person. */
export const SEEDS = ['work', 'ready', 'empty'];
const STARTUP_MS = 90_000;

/** The screen as `npm run dev` builds it. */
export function build() {
  execFileSync(process.execPath, [join(ROOT, 'node_modules/vite/bin/vite.js'), 'build', '--logLevel', 'warn'], { cwd: ROOT, stdio: 'inherit', windowsHide: true });
}

function fill(sandbox, seed, lang) {
  const write = (settings) => writeFileSync(join(sandbox.data, 'settings.json'), JSON.stringify(settings));
  const ctx = { sandbox, writeSettings: write };
  if (seed === 'empty') return write({ language: lang });
  startSettings(ctx, lang);
  if (seed !== 'work') return;
  seedProject(ctx, 'Demo');
  const at = Date.now() - 3_600_000;
  seedConversation(ctx, 'chat-one', 'Ideias para o fim de semana', undefined, at);
  seedConversation(ctx, 'project-one', 'Login com Google', 'demo', at + 1000);
}

const freePort = () => new Promise((done, fail) => {
  const server = createServer().on('error', fail).listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    server.close(() => done(port));
  });
});

/** Ends the app and every process it started: the tree of the one process id this run opened, and what outlived it. */
async function end(child, seen) {
  const running = child.exitCode === null && child.signalCode === null;
  if (running) seen.push(...tree(await processes(), child.pid));
  if (running) {
    const gone = new Promise((done) => child.once('exit', done));
    child.kill();
    await Promise.race([gone, sleep(10_000)]);
  }
  const left = (await processes()).filter((p) => seen.some((old) => same(old, p)));
  for (const p of left) {
    try {
      process.kill(p.pid);
    } catch { /* it ended meanwhile */ }
  }
}

/** Starts the app and waits for its screen. `ai: false` connects none. */
export async function launch({ seed = 'work', lang = 'pt-BR', recording = 'claude/chat.jsonl', ai = true, size } = {}) {
  if (!SEEDS.includes(seed)) throw new Error(`the seed is one of ${SEEDS.join(', ')}`);
  const sandbox = new Sandbox();
  fill(sandbox, seed, lang);
  const port = await freePort();
  const env = sandbox.env({ claude: ai ? 'fake' : 'off', claudeRecording: join(ROOT, 'tests/fixtures', recording), recording: join(ROOT, 'tests/fixtures', recording) }, port);
  if (relative(sandbox.root, env.FABER_DATA_DIR).startsWith('..')) throw new Error('the data folder must be inside the sandbox');
  const electron = createRequire(import.meta.url)('electron');
  const child = spawn(electron, [join(ROOT, 'src/desktop/main.ts')], { cwd: sandbox.dir, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (text) => (output = (output + text).slice(-8000)));
  let cdp;
  const seen = [];
  const stop = async () => {
    cdp?.close();
    await end(child, seen);
    const problems = sandbox.audit();
    // Windows lets go of an ended app's files a moment late.
    for (let tries = 0; ; tries++) {
      try {
        sandbox.dispose();
        return problems;
      } catch (error) {
        if (tries === 50) return [...problems, `the sandbox could not be removed: ${error.message}`];
        await sleep(200);
      }
    }
  };
  try {
    for (const deadline = Date.now() + STARTUP_MS; !cdp; await sleep(100)) {
      if (child.exitCode !== null) throw new Error(`the app exited before its window opened. ${output}`);
      cdp = await Cdp.connect(port).catch((error) => {
        if (Date.now() >= deadline) throw new Error(`${error.message}. ${output}`);
        return undefined;
      });
    }
    await cdp.loaded(Date.now() + STARTUP_MS);
    await cdp.waitFor('the screen', "!!document.querySelector('.app')", STARTUP_MS);
    if (size) await resize(cdp, size);
    // Read while the app is up: a helper whose parent ends first is no longer in the tree.
    seen.push(...tree(await processes(), child.pid));
  } catch (error) {
    await stop();
    throw error;
  }
  return { cdp, pid: child.pid, child, output: () => output, stop };
}

export const resize = (cdp, { w, h }) => cdp.call('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
