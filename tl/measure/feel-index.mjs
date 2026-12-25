// What the person feels right after a start, while the search index reads a large history: typing, opening a chat and the
// engine's answers, first with the index under way and again once it is done. Two checkouts take turns on the same data,
// hidden and in folders of their own.
//
//   node scripts/measure/feel-index.mjs --before <checkout> --after <checkout> --out <folder> [--runs 3] [--chats 2000] [--busy 0]
//
// Each checkout needs node_modules and a built screen (dist). `--busy` keeps that many processors at work meanwhile, as a
// build of the person's would.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { Worker } from 'node:worker_threads';
import { recording, reply, seed, SHORT } from './feel-seed.mjs';
import { environment, openPage, ROOT, sleep } from './lib.mjs';

const { values: options } = parseArgs({
  options: { before: { type: 'string' }, after: { type: 'string' }, out: { type: 'string' }, runs: { type: 'string', default: '3' }, chats: { type: 'string', default: '2000' }, busy: { type: 'string', default: '0' } },
});
const PAGE = 9343;
const out = path.resolve(options.out);
const world = path.join(out, 'world');
const env = { ...environment(world), FABER_CDP_PORT: String(PAGE) };
const data = env.FABER_DATA_DIR;
// An AI is there, as in the screen's own tests: without one there is no message box. Nothing is sent to it.
const said = path.join(world, 'said.jsonl');
env.FABER_CLI_CLAUDE = JSON.stringify({ command: process.execPath, prefix: [path.join(ROOT, 'tests/screen/driver/fake-cli.ts'), '--faber-recording', said] });

/** Old chats as an AI leaves them: about a megabyte each, most of it what its tools answered. */
function history(count) {
  const at = Date.now() - 90 * 86_400_000;
  const output = `${reply(3)}\n`.repeat(24);
  for (let n = 0; n < count; n += 1) {
    const id = `5f2e0000-0000-4000-8000-${String(100_000 + n).padStart(12, '0')}`;
    const messages = Array.from({ length: 30 }, (_, i) => (i % 2
      ? { id: `m-${n}-${i}`, role: 'assistant', text: reply(n * 31 + i), at: at + i, vendor: 'claude', model: 'claude-haiku-5-5', status: 'done', tools: [0, 1, 2].map((t) => ({ id: `t-${i}-${t}`, name: 'Bash', ok: true, input: { command: `run ${t}` }, output })) }
      : { id: `m-${n}-${i}`, role: 'user', text: `Request ${n} ${i} about part${n * i}`, at: at + i }));
    writeFileSync(path.join(data, 'conversations', `${id}.json`), JSON.stringify({ id, title: `Old chat ${n}`, area: 'chat', sessions: {}, createdAt: at, updatedAt: at + n, messages }));
  }
}

const probe = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(import.meta.dirname, 'probe.ps1')], { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] });
const told = [];
createInterface({ input: probe.stdout }).on('line', (line) => told.shift()?.(JSON.parse(line)));
const tree = (pid) => new Promise((done) => { told.push(done); probe.stdin.write(`tree ${pid}\n`); });
const engineMB = async (pid) => (await tree(pid)).filter((row) => row.kind === 'node.mojom.NodeService').reduce((sum, row) => sum + row.bytes / 1048576, 0);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** Asks the engine from the page, and answers what it said: on the newest port, since feel-page.js asks for one of its own. */
const ASK = `new Promise((ready) => {
  const waiting = new Map(); let next = 0; let port;
  addEventListener('message', ({ data, ports }) => {
    if (data !== 'faber:port' || !ports[0]) return;
    port = ports[0];
    port.addEventListener('message', ({ data: said }) => { waiting.get(said.id)?.(said); waiting.delete(said.id); });
    ready(true);
  });
  window.__ask = (command, args) => new Promise((done) => { const id = 'index-' + next++; waiting.set(id, done); port.postMessage({ id, command, args }); });
  window.faberShell.connect();
})`;

async function run(checkout, note) {
  for (const name of ['startup.log', 'running.marker', 'chat-workspace.json', 'channel']) rmSync(path.join(data, name), { recursive: true, force: true });
  // Windows lets a folder go a moment after the processes that worked in it.
  rmSync(`${data}-chat-work`, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  const begun = Date.now();
  const child = spawn(path.join(checkout, 'node_modules/electron/dist/electron.exe'), [path.join(checkout, 'src/desktop/main.ts')], { env, cwd: world, windowsHide: true, stdio: 'ignore' });
  try {
    const page = await openPage(PAGE, begun + 90_000, () => child.exitCode !== null);
    await page.call('Emulation.setFocusEmulationEnabled', { enabled: true });
    const usable = `new Promise((done) => { const look = () => document.querySelector('.app .composer textarea:not([disabled])') && document.querySelector('.crow button.item') ? done(true) : setTimeout(look, 5); look(); })`;
    for (const late = begun + 90_000; !(await Promise.race([page.run(usable).catch(() => false), sleep(late - Date.now()).then(() => null)]));) {
      if (Date.now() >= late) throw new Error('no message box');
      await sleep(20);
    }
    note('start: message box ready (ms)', Date.now() - begun);
    await page.run(readFileSync(path.join(import.meta.dirname, 'feel-page.js'), 'utf8'));
    await page.run(ASK);
    const ready = () => page.run(`window.__ask('search_messages', { query: 'zzzz', area: 'chat' }).then((said) => { if (!said.ok) throw new Error(JSON.stringify(said)); return said.ok.ready; })`);

    const act = async (when) => {
      await page.run(`window.__feel.pings().then((end) => { window.__feelPings = end; return true; })`);
      await page.run('window.__feel.begin()');
      const box = `document.querySelector('.composer textarea')`;
      await page.run(`${box}.focus(); window.__feelKeys = window.__feel.keys(${box}); true`);
      for (let i = 0; i < 30; i += 1) {
        const letter = 'abcdefgh'[i % 8];
        const key = { key: letter, code: `Key${letter.toUpperCase()}`, windowsVirtualKeyCode: letter.toUpperCase().charCodeAt(0) };
        await page.call('Input.dispatchKeyEvent', { type: 'keyDown', text: letter, ...key });
        await page.call('Input.dispatchKeyEvent', { type: 'keyUp', ...key });
        await sleep(60);
      }
      await sleep(150);
      for (const ms of await page.run('window.__feelKeys()')) note(`${when}: type a letter (ms)`, ms);
      await page.run(`${box}.select()`);
      await page.call('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
      await page.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
      for (const chat of SHORT.slice(when === 'index under way' ? 0 : 8, when === 'index under way' ? 8 : 16)) {
        const at = await page.run(`(() => { const it = [...document.querySelectorAll('.crow button.item')].find((b) => b.querySelector('.conversation-title')?.textContent.trim() === ${JSON.stringify(chat.title)}); it.scrollIntoView({ block: 'nearest' }); const r = it.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
        await page.call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at });
        await sleep(60);
        await page.run(`window.__feel.watch('pointerdown', () => document.querySelector('.thread')?.textContent.includes(${JSON.stringify(chat.marker)}))`);
        for (const type of ['mousePressed', 'mouseReleased']) await page.call('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
        const said = await page.run('window.__feelResult');
        if (said.failed) throw new Error(said.failed);
        note(`${when}: open a chat, first change (ms)`, said.first);
        note(`${when}: open a chat, shown whole (ms)`, said.done);
        await sleep(150);
      }
      const seen = await page.run('window.__feel.end()');
      note(`${when}: worst wait between frames (ms)`, seen.worstFrame);
      note(`${when}: worst task over 50 ms (ms)`, seen.worstTask);
      for (const ms of await page.run('window.__feelPings()')) note(`${when}: the engine answers (ms)`, ms);
    };

    if (await ready()) throw new Error('the index was done before the measure began: ask for more --chats');
    await act('index under way');
    note('index still under way when the measure ended (1 is yes)', (await ready()) ? 0 : 1);
    note('engine, private memory with the index under way (MB)', await engineMB(child.pid));
    // Behind everything else, on a machine with no idle processor, it may take very long: ten minutes are waited.
    const late = Date.now() + 600_000;
    let finished = await ready();
    for (; !finished && Date.now() < late; finished = await ready()) await sleep(250);
    note('index ready within ten minutes (1 is yes)', finished ? 1 : 0);
    if (!finished) return;
    note('index ready, from the start (s)', (Date.now() - begun) / 1000);
    await act('index done');
    await sleep(45_000);
    note('engine, private memory at rest (MB)', await engineMB(child.pid));
    page.close();
  } finally {
    const all = await tree(child.pid);
    // By the number this script started, its own children with it.
    spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
    for (let i = 0; i < 60 && all.some((row) => alive(row.pid)); i += 1) await sleep(250);
  }
}

mkdirSync(out, { recursive: true });
if (!existsSync(path.join(out, 'seeded'))) {
  recording(said, 2, 'END-SAID-END');
  seed(data, path.join(world, 'site'));
  history(Number(options.chats));
  writeFileSync(path.join(out, 'seeded'), '');
}
const busy = Array.from({ length: Number(options.busy) }, () => new Worker('for (;;) {}', { eval: true }));
const sides = { before: path.resolve(options.before), after: path.resolve(options.after) };
const all = [];
for (let n = 0; n < Number(options.runs); n += 1) {
  for (const which of n % 2 ? ['after', 'before'] : ['before', 'after']) {
    const metrics = {};
    await run(sides[which], (name, value) => (metrics[name] ??= []).push(value));
    all.push({ which, metrics });
    writeFileSync(path.join(out, 'feel-index.json'), JSON.stringify(all, null, 1));
    console.log(`${which}, run ${n + 1}`);
  }
}
const round = (n) => Math.round(n * 10) / 10;
const middle = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];
const cell = (which, name) => {
  const runs = all.filter((one) => one.which === which && one.metrics[name]).map((one) => one.metrics[name]);
  if (!runs.length) return '- | -';
  return `${round(middle(runs.map(middle)))} | ${round(Math.max(...runs.flat()))}`;
};
const table = ['| What | before, median | before, worst | after, median | after, worst |', '| --- | ---: | ---: | ---: | ---: |',
  ...[...new Set(all.flatMap(({ metrics }) => Object.keys(metrics)))].map((name) => `| ${name} | ${cell('before', name)} | ${cell('after', name)} |`)].join('\n');
writeFileSync(path.join(out, 'feel-index.md'), `${table}\n`);
console.log(table);
await Promise.all(busy.map((one) => one.terminate()));
probe.stdin.end();
