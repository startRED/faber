// A supervisor outside Faber brings a saved wait back over two processes of the real desktop app: `faber wake` starts it
// hidden, the app is ended before the wait's time, and the same command after it starts another one that finds the same wait.
// No AI is there to be asked, so the wait ends in the account's refusal. Run by hand on Windows, on an awake computer:
// `node tests/node/desktop/wake.proof.mjs`. FABER_PROOF_DIR moves its folder, which stays on the disk of `node_modules`.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { linkSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { environment } from '../../../scripts/compare/engine.mjs';
import { naming, processes, withRoles } from '../../screen/driver/processes.ts';
import { root } from './window.proof.mjs';

const AHEAD = 75_000;
const world = path.resolve(process.env.FABER_PROOF_DIR ?? 'F:/wt/ts-tmp/desktop', `wake-${process.pid}`);
const data = path.join(world, 'data');
const program = path.join(world, 'app', 'electron.exe');
const json = (file, value) => writeFileSync(path.join(data, file), JSON.stringify(value));

/** Electron under a path of its own, which opens this checkout by itself: the command starts Faber as one program. Links, not copies. */
function install() {
  const dist = realpathSync(path.join(root, 'node_modules/electron/dist'));
  for (const entry of readdirSync(dist, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const to = path.join(world, 'app', path.relative(dist, entry.parentPath), entry.name);
    mkdirSync(path.dirname(to), { recursive: true });
    linkSync(path.join(entry.parentPath, entry.name), to);
  }
  const start = path.join(world, 'app/resources/app');
  mkdirSync(start);
  writeFileSync(path.join(start, 'package.json'), '{ "name": "faber-wake-proof", "type": "module", "main": "start.mjs" }');
  const main = path.join(root, 'src/desktop/main.ts');
  // What Electron does with `electron <main> --autostart`.
  writeFileSync(path.join(start, 'start.mjs'), `process.argv.splice(1, 0, ${JSON.stringify(main)});\nawait import(${JSON.stringify(pathToFileURL(main).href)});\n`);
}

/** The process ids of the app itself, without the ones it starts. */
async function apps() {
  const [ours, all] = await Promise.all([naming([program]), processes()]);
  return (await withRoles(all.filter((p) => ours.some(({ pid }) => pid === p.pid)))).filter((p) => p.role === 'main').map((p) => p.pid);
}
async function onlyApp() {
  const running = await apps();
  assert.equal(running.length, 1, `one app, found ${running.length}`);
  const window = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(Get-Process -Id ${running[0]}).MainWindowHandle`], { encoding: 'utf8', windowsHide: true });
  assert.equal(window.trim(), '0', 'no window to see');
  return running[0];
}
/** Ends what runs from this proof's own program file, and nothing else. */
async function endApps() {
  for (const end = Date.now() + 30_000; ; await sleep(200)) {
    const left = await naming([program]);
    if (left.length === 0) return;
    if (Date.now() > end) throw new Error(`still running: ${left.map((p) => p.pid).join(', ')}`);
    for (const { pid } of left) {
      try {
        process.kill(pid);
      } catch { /* it ended meanwhile */ }
    }
  }
}

/** The command in a process of its own. Its two streams must end with it, though the app it started lives on. */
async function faber(code, ...words) {
  const child = spawn(process.execPath, [path.join(root, 'src/cli/main.ts'), '--data', data, '--json', ...words], {
    cwd: world, env: environment(world, [], undefined, { FABER_APP: program, FABER_TEST_DIST: path.join(root, 'tests/node/desktop/fixture-screen') }), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  let [out, err] = ['', ''];
  child.stdout.on('data', (text) => { out += text; });
  child.stderr.on('data', (text) => { err += text; });
  const ended = await Promise.race([new Promise((done) => child.once('close', done)), sleep(30_000, 'late', { ref: false })]);
  if (ended === 'late') child.kill();
  assert.equal(ended, code, `${words.join(' ')}: ${out}${err}`);
  return JSON.parse(out);
}

for (const folder of ['home/AppData/Roaming', 'home/AppData/Local', 'tmp', 'project', 'data/conversations']) mkdirSync(path.join(world, folder), { recursive: true });
try {
  install();
  const id = 'external-wait';
  const since = Date.now() - 1000;
  const until = since + AHEAD;
  json('projects.json', [{ id: 'test-project', name: 'Supervisor proof', path: path.join(world, 'project') }]);
  json(`conversations/${id}.json`, {
    id, title: 'Synthetic supervisor wait', area: 'project', projectId: 'test-project', createdAt: since, updatedAt: since, sessions: {}, queued: [],
    waitingOn: { note: 'Wait recorded before the app closed', since, until },
    messages: [{ id: 'question', role: 'user', text: 'Record the wait.', at: since }, { id: 'reply', role: 'assistant', text: 'Waiting for the result.', at: since, vendor: 'claude', status: 'done' }],
  });
  const wake = (end = until) => ['wake', id, '--since', String(since), '--until', String(end)];

  assert.equal((await faber(3, '--no-start', ...wake())).error, 'cli.error.noFaber');
  assert.deepEqual(await apps(), [], 'nothing was started');

  const early = await faber(0, ...wake());
  assert.deepEqual([early.state, early.until], ['tooSoon', until]);
  const first = await onlyApp();
  await endApps();
  const left = until - Date.now();
  assert.ok(left > 0, 'the first app ended too late to prove anything: run it again on a quieter computer');
  // The saved time itself passes: neither a clock nor the data is touched between the two.
  await sleep(left + 100);

  const overdue = await faber(0, ...wake());
  assert.deepEqual([overdue.state, overdue.reason], ['blocked', 'error.noSubscription']);
  const second = await onlyApp();
  assert.notEqual(second, first);
  assert.equal((await faber(0, '--no-start', ...wake(until + 1000))).state, 'obsolete');

  const saved = JSON.parse(readFileSync(path.join(data, 'conversations', `${id}.json`), 'utf8'));
  assert.deepEqual([saved.waitingOn.until, saved.waitingOn.problem, saved.messages.length], [until, 'error.noSubscription', 2]);
  console.log(`wake: ok, processes ${first} and ${second}, the first ended ${Math.round(left / 1000)} s before the wait's time`);
} finally {
  await endApps();
  await rm(world, { recursive: true, force: true, maxRetries: 40, retryDelay: 250 });
}
