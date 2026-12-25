// Throwaway: how long the public 2.0.0 and the new app take to put back the files one turn changed, and to redo it.
//   node scripts/measure/undo.mjs --out <file> [--runs 3]        hosted: both windows, alternating
//   node scripts/measure/undo.mjs --engines <world> --files 20   here: both engines without a window, only to see it works
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { History, gitNames } from '../../src/projects/rewind.ts';
import { environment, openEngine, openPage, ROOT, sleep, starts } from './lib.mjs';

const { values: options } = parseArgs({ options: { out: { type: 'string' }, runs: { type: 'string', default: '3' }, engines: { type: 'string' }, files: { type: 'string', default: '100,300' } } });
const ID = '5f2e0000-0000-4000-8000-000000000001';
const SAVED = { sessions: {}, tentative: {}, choice: null, plan: null, context: null, summary: null };
const names = (count) => Array.from({ length: count }, (_, i) => `src/part-${i % 20}/file-${i}.ts`);
const text = (i, turn) => `export const value${i} = ${turn};\n// ${turn} of file ${i}\n`.repeat(20);
const fill = (site, count, turn) => names(count).forEach((name, i) => {
  mkdirSync(path.dirname(path.join(site, name)), { recursive: true });
  writeFileSync(path.join(site, name), text(i, turn));
});
const wrong = (site, count, turn) => names(count).filter((name, i) => readFileSync(path.join(site, name), 'utf8') !== text(i, turn)).length;

/** One project of `count` files, all of them changed by one turn, with its history as Faber writes it. */
async function seed(world, count) {
  const site = path.join(world, `site-${count}`);
  const data = path.join(world, `seeded-${count}`);
  for (const folder of [site, data]) rmSync(folder, { recursive: true, force: true });
  mkdirSync(path.join(data, 'conversations'), { recursive: true });
  fill(site, count, 'before');
  const git = (...args) => spawnSync('git', ['-c', 'user.name=feel', '-c', 'user.email=feel@localhost', '-c', 'core.autocrlf=false', ...args], { cwd: site, windowsHide: true });
  git('init', '-q');
  git('add', '-A');
  if (git('commit', '-qm', 'start').status !== 0) throw new Error('git');
  const root = realpathSync.native(site);
  const run = { async executeWindow({ args }) { const { status, stdout } = spawnSync('git', args, { cwd: site, windowsHide: true, maxBuffer: 1 << 28 }); return { success: status === 0, stdout }; } };
  const at = Date.now() - 60_000;
  const history = await History.open(data, at, gitNames(run));
  let point = await history.capture({ root, conversation: ID, saved: SAVED, message: 'question', turn: 'turn-1', at, unknownAuthor: false });
  fill(site, count, 'after');
  await history.seal(await history.scanSeal(root), at + 1000);
  point = history.list(ID)[0];
  history.close();
  if (!point.sealed || point.coverage.saved !== count) throw new Error(`the seed is not whole: ${JSON.stringify(point)}`);
  const messages = [
    { id: 'question', role: 'user', text: 'Change every file', at, rewind: point },
    { id: 'answer', role: 'assistant', text: 'Done.', at: at + 1000, vendor: 'claude', model: 'claude-haiku-5-5', status: 'done', durationMs: 1000 },
  ];
  writeFileSync(path.join(data, 'conversations', `${ID}.json`), JSON.stringify({ id: ID, title: 'Undo', area: 'project', projectId: 'undo', sessions: {}, createdAt: at, updatedAt: at + 1000, messages }));
  writeFileSync(path.join(data, 'projects.json'), JSON.stringify([{ id: 'undo', name: 'Undo', path: site }]));
  writeFileSync(path.join(data, 'notes-seen'), '4294967295');
  writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ language: 'en', setup: 'done', tutorialDone: true }));
  return { site, seeded: data };
}

/** Undo, then redo, of all files; `call` answers `{ ms, value }`. */
async function measure(call, site, count) {
  const request = { conversationId: ID, messageId: 'question', mode: 'files', savedVersions: [] };
  const seen = {};
  const ask = async (name, command, given) => {
    const { ms, value } = await call(command, given);
    seen[name] = Math.round(ms);
    return value;
  };
  await ask('look', 'rewind_preview', { request });
  const undone = await ask('undo', 'rewind_restore', { request });
  if (undone.restored.length !== count || undone.partial || wrong(site, count, 'before')) throw new Error(`undo: ${JSON.stringify(undone).slice(0, 600)}`);
  const redone = await ask('redo', 'rewind_redo', { request: { conversationId: ID, id: undone.id, savedVersions: [] } });
  if (redone.restored.length !== count || redone.partial || wrong(site, count, 'after')) throw new Error(`redo: ${JSON.stringify(redone).slice(0, 600)}`);
  return seen;
}

const PAGE = `window.__undo = async (command, given) => {
  window.__ask ??= window.__TAURI_INTERNALS__ ? (c, a) => window.__TAURI_INTERNALS__.invoke(c, a) : await new Promise((ready) => {
    const waiting = new Map(); let next = 0;
    addEventListener('message', ({ data, ports }) => {
      if (data !== 'faber:port' || !ports[0]) return;
      ports[0].addEventListener('message', ({ data: said }) => { waiting.get(said.id)?.(said); waiting.delete(said.id); });
      ready((command, args) => new Promise((done, fail) => { const id = 'undo-' + next++; waiting.set(id, (said) => 'err' in said ? fail(new Error(JSON.stringify(said.err))) : done(said.ok)); ports[0].postMessage({ id, command, args }); }));
    });
    ASK_PORT
  });
  const from = performance.now();
  window.__said = undefined;
  window.__ask(command, given).then((value) => { window.__said = { ms: performance.now() - from, value }; }, (error) => { window.__said = { error: String(error?.message ?? error) }; });
}; true`;
const askPort = () => {
  const source = readFileSync(path.join(import.meta.dirname, 'feel-page.js'), 'utf8').split('\n');
  const line = source.slice(source.findIndex((one) => one.includes('ports[0].postMessage'))).find((one) => one.includes('faberShell.connect'));
  if (!line || !line.includes('faberShell.connect')) throw new Error('feel-page.js asks for its port another way');
  return line;
};

if (options.engines) {
  const count = Number(options.files);
  const { site, seeded } = await seed(options.engines, count);
  for (const app of ['rust', 'electron']) {
    const world = path.join(options.engines, app);
    rmSync(world, { recursive: true, force: true });
    const env = environment(world);
    rmSync(env.FABER_DATA_DIR, { recursive: true, force: true });
    cpSync(seeded, env.FABER_DATA_DIR, { recursive: true });
    const { engine } = starts(app);
    const it = await openEngine(engine, env);
    try {
      console.log(app, await measure(async (command, given) => { const from = performance.now(); const value = await it.call(command, given); return { ms: performance.now() - from, value }; }, site, count));
    } finally {
      await it.stop();
    }
  }
} else {
  if (process.env.GITHUB_ACTIONS !== 'true' || process.env.RUNNER_ENVIRONMENT !== 'github-hosted') throw new Error('only a fresh hosted Windows: both apps use the person\'s own folders');
  const world = path.join(process.env.RUNNER_TEMP, 'feel');
  const data = path.join(process.env.APPDATA, 'Faber');
  const APPS = {
    'public 2.0.0': [path.join(world, 'two', 'faber.exe'), []],
    new: [path.join(ROOT, 'dist-installer/work/app/faber.exe'), ['--remote-debugging-port=9333']],
  };
  const rows = [];
  for (const count of options.files.split(',').map(Number)) {
    const { site, seeded } = await seed(world, count);
    for (let run = 0; run < Number(options.runs); run += 1) {
      for (const app of run % 2 ? Object.keys(APPS).reverse() : Object.keys(APPS)) {
        for (const folder of [data, `${data}-chat-work`]) rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
        cpSync(seeded, data, { recursive: true });
        // An elevated account's new folders belong to the group, and the history opens only one of the person's own.
        if (spawnSync('icacls.exe', [data, '/setowner', process.env.USERNAME, '/T', '/Q'], { windowsHide: true }).status !== 0) throw new Error('the copy has no owner');
        const child = spawn(APPS[app][0], APPS[app][1], { cwd: world, stdio: 'ignore' });
        try {
          // The first page the port lists may still be replaced by the app's own.
          let page;
          for (const late = Date.now() + 90_000; ;) {
            page = await openPage(9333, late, () => child.exitCode !== null);
            // The window's own frame is enough: the commands need no message box.
            const ready = await page.run(`new Promise((done) => { const end = Date.now() + 20000; const look = () => document.querySelector('.app') ? done(true) : Date.now() > end ? done(false) : setTimeout(look, 50); look(); })`).catch(() => false);
            if (ready) break;
            if (Date.now() > late) throw new Error(`no window: ${await page.run('location.href + " " + document.body.innerHTML.slice(0, 1500)').catch(String)}`);
            page.close();
            await sleep(500);
          }
          await sleep(10_000);
          await page.call('Page.captureScreenshot', { format: 'png' }).then(({ data: png }) => writeFileSync(`${options.out}-${app.replaceAll(' ', '-')}.png`, Buffer.from(png, 'base64'))).catch((error) => console.log(`no picture: ${error.message}`));
          await page.run(PAGE.replace('ASK_PORT', () => askPort()));
          const seen = await measure(async (command, given) => {
            await page.run(`window.__undo(${JSON.stringify(command)}, ${JSON.stringify(given)})`);
            for (;;) {
              const said = await page.run('window.__said ?? null');
              if (said?.error) throw new Error(`${command}: ${said.error}`);
              if (said) return said;
              await sleep(200);
            }
          }, site, count);
          rows.push({ app, count, run, ...seen });
          console.log(JSON.stringify(rows.at(-1)));
          page.close();
        } catch (error) {
          console.log(`FAILED ${app} ${count} ${run}: ${error.message}`);
          process.exitCode = 1;
          fill(site, count, 'after');
          if (rows.length === 0 && run === 0 && app === 'new') throw error;
        } finally {
          spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
          await sleep(3000);
        }
      }
    }
  }
  writeFileSync(options.out, JSON.stringify(rows, null, 1));
}
