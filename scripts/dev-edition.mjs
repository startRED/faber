// Faber Dev: the owner's own copy of Faber for trying what landed, next to the installed Faber and never touching it.
//
//   node scripts/dev-edition.mjs install          first time: builds Faber Dev, the hub page and the desktop shortcuts
//   node scripts/dev-edition.mjs start [--keep]   opens Faber Dev as a new person (--keep: reopens the last session)
//   node scripts/dev-edition.mjs live             opens it on the person's own data, in place of the installed Faber
//   node scripts/dev-edition.mjs show [folder]    shows in it the screen of a checkout, again at each change, until --base
//   node scripts/dev-edition.mjs update [--force] builds the newest green `dev` and refreshes the hub page
//   node scripts/dev-edition.mjs hub              refreshes and opens the hub page (changes by day and every screen)
//   node scripts/dev-edition.mjs package          builds one installer of this checkout, as it is, under the name FaberTest
//
// `package` is for trying a whole new Faber as it would ship, before it lands: an app with a name, a folder and data of its own
// that refuses to open the installed Faber's (src/edition.ts, docs/dev/dev-edition.md). It uses nothing of what follows.
//
// Everything else lives in one folder (FABER_DEV_HOME, default F:\Apps\FaberDev): its own clone of the repository (never the
// working checkout other sessions change), its own data and the hub page. It builds only commits
// that landed on `dev`, which CI lets in only when every system is green, and a failed build keeps the last
// working version. It runs from that clone with its own Electron. But for `live`, Faber Dev runs with FABER_DATA_DIR, so the app keeps its own data and, as in tests, never updates
// itself, never registers to start with Windows and never holds the single-instance lock. The AIs are the real CLIs with
// their own sign-in; nothing here reads or copies it.
//
// No shell anywhere: every program starts with an argument list. Builds run at idle priority so a game keeps the processor.
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, watch, writeFileSync } from 'node:fs';
import { constants, setPriority } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

const HOME = resolve(process.env.FABER_DEV_HOME ?? 'F:\\Apps\\FaberDev');
const SRC = join(HOME, 'src');
const DATA = join(HOME, 'data');
const ELECTRON = join(SRC, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const HUB = join(HOME, 'hub');
const LIVE = join(HOME, 'live');
const STATE = join(HOME, 'state.json');
const LOCK = join(HOME, 'update.lock');
const LOG = join(HOME, 'update.log');
const SELF = join(HOME, 'dev-edition.mjs');
const REPO = 'startRED/faber';
const BRANCH = 'dev';
const DAYS = 21;
const HERE = dirname(fileURLToPath(import.meta.url));
const say = (line) => console.log(`[faber-dev] ${line}`);
const readState = () => (existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : {});
const writeState = (patch) => writeFileSync(STATE, JSON.stringify({ ...readState(), ...patch }, null, 2));

function run(program, args, options = {}) {
  const result = spawnSync(program, args, { encoding: 'utf8', windowsHide: true, maxBuffer: 256 * 1024 * 1024, ...options });
  if (result.error) throw result.error;
  if (result.status !== 0 && !options.allowFail) {
    throw new Error(`${basename(program)} ${args.slice(0, 3).join(' ')} failed (${result.status}): ${(result.stderr ?? '').slice(-2000)}`);
  }
  return result;
}
const git = (...args) => run('git', ['-C', SRC, ...args]).stdout.trim();

/** Brings the private clone to the newest `dev`; returns its commit. */
function syncSource() {
  mkdirSync(HOME, { recursive: true });
  if (!existsSync(join(SRC, '.git'))) {
    say('first copy of the code (one time)...');
    const local = resolve(HERE, '..');
    const reference = existsSync(join(local, '.git')) ? ['--reference-if-able', local, '--dissociate'] : [];
    run('git', ['clone', '--branch', BRANCH, ...reference, `https://github.com/${REPO}.git`, SRC], { stdio: 'inherit' });
  }
  git('fetch', '--quiet', 'origin', BRANCH);
  const sha = git('rev-parse', 'FETCH_HEAD');
  git('checkout', '--quiet', '--force', '--detach', sha);
  git('clean', '-fdq', '-e', 'node_modules', '-e', 'dist');
  return sha;
}

const hashOf = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

function build(sha) {
  const lock = hashOf(join(SRC, 'package-lock.json'));
  if (readState().lock !== lock || !existsSync(ELECTRON)) {
    say('installing the packages...');
    run(process.execPath, [npmCli(), 'ci', '--no-audit', '--no-fund'], { cwd: SRC, stdio: 'inherit' });
    run(process.execPath, [join(SRC, 'node_modules', 'electron', 'install.js')], { cwd: SRC, stdio: 'inherit' });
    writeState({ lock });
  }
  say(`building Faber Dev at ${sha.slice(0, 8)}...`);
  // Beside the screen in use, which stays until this one is whole.
  run(process.execPath, [join(SRC, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--outDir', '../dist.next'], { cwd: SRC, stdio: 'inherit' });
  rmSync(join(SRC, 'dist'), { recursive: true, force: true });
  renameSync(join(SRC, 'dist.next'), join(SRC, 'dist'));
  writeState({ current: sha, builtAt: new Date().toISOString(), lastFailure: null });
}

function npmCli() {
  const candidates = [join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'), 'E:\\Apps\\nodejs\\node_modules\\npm\\bin\\npm-cli.js'];
  const found = candidates.find(existsSync);
  if (!found) throw new Error('npm not found next to node');
  return found;
}

function update({ force = false, quiet = false } = {}) {
  mkdirSync(HOME, { recursive: true });
  if (liveOpen()) {
    say('Faber Dev live is open and runs from these files: the update waits until it closes');
    return false;
  }
  if (existsSync(LOCK) && Date.now() - statSync(LOCK).mtimeMs < 60 * 60 * 1000) {
    say('another update is running');
    return false;
  }
  writeFileSync(LOCK, String(process.pid));
  try {
    try {
      setPriority(constants.priority.PRIORITY_LOW);
    } catch {}
    const sha = syncSource();
    const state = readState();
    const have = state.current;
    if (force || have !== sha || !existsSync(join(SRC, 'dist', 'index.html'))) {
      try {
        build(sha);
      } catch (error) {
        writeState({ lastFailure: { sha, at: new Date().toISOString(), message: String(error.message).slice(-1500) } });
        // The sources go back to the version that works.
        if (have) git('checkout', '--quiet', '--force', '--detach', have);
        say(`build failed, the last working Faber Dev stays: ${error.message.split('\n')[0]}`);
      }
    } else if (!quiet) say('already on the newest green version');
    const script = join(SRC, 'scripts', 'dev-edition.mjs');
    if (existsSync(script) && resolve(script) !== resolve(SELF)) copyFileSync(script, SELF);
    hub({ open: false });
    return true;
  } finally {
    rmSync(LOCK, { force: true });
  }
}

/**
 * Deletes a session folder unless it is still open. A project's working copy is a git worktree of the person's own
 * repository, so each repository a conversation named is told to forget the copies that are gone (`git worktree prune`).
 */
function removeSession(folder) {
  const roots = new Set();
  for (const conversations of [join(folder, 'faber', 'conversations'), join(folder, 'conversations')]) {
    if (!existsSync(conversations)) continue;
    for (const name of readdirSync(conversations)) {
      try {
        const root = JSON.parse(readFileSync(join(conversations, name), 'utf8')).copy?.root;
        if (root) roots.add(root);
      } catch {}
    }
  }
  try {
    rmSync(folder, { recursive: true });
  } catch {
    return;
  }
  for (const root of roots) run('git', ['-C', root, 'worktree', 'prune'], { allowFail: true });
}

/**
 * Every start is a new person by default: a new, empty session folder holding both Faber's data and the page's own
 * browser profile, which live in it, so nothing carries
 * over: not conversations, not projects, not what the screen keeps in local storage. `keep` reopens the newest session.
 * Older sessions are deleted, except one still open (Windows refuses to delete files in use).
 */
function start({ keep = false } = {}) {
  if (!existsSync(join(SRC, 'dist', 'index.html'))) update();
  if (!existsSync(join(SRC, 'dist', 'index.html')) || !existsSync(ELECTRON)) throw new Error(`no Faber Dev build yet, see ${LOG}`);
  mkdirSync(DATA, { recursive: true });
  const newest = readdirSync(DATA).filter((n) => /^\d{4}-\d\d-\d\dT[\d-]+Z$/.test(n)).sort().at(-1);
  const session = keep && newest ? newest : new Date().toISOString().replace(/[:.]/g, '-');
  for (const old of readdirSync(DATA)) if (old !== session) removeSession(join(DATA, old));
  // Faber puts a few folders next to its data folder, so the data sits one level down and the session holds them all.
  const folder = join(DATA, session);
  mkdirSync(folder, { recursive: true });
  say(keep && newest ? `continuing session ${session}` : 'starting as a new person, from the first screen');
  const env = { ...process.env, FABER_DATA_DIR: join(folder, 'faber') };
  delete env.FABER_CHANNEL;
  spawn(ELECTRON, [join(SRC, 'src', 'desktop', 'main.ts')], { cwd: SRC, env, detached: true, stdio: 'ignore' }).unref();
  // Look for a newer green build in the background; it is used from the next start.
  writeFileSync(LOG, `--- ${new Date().toISOString()}\n`);
  const out = openSync(LOG, 'a');
  const script = existsSync(SELF) ? SELF : fileURLToPath(import.meta.url);
  spawn(process.execPath, [script, 'update', '--quiet'], { detached: true, windowsHide: true, stdio: ['ignore', out, out] }).unref();
}

// --------------------------------------------------------------------------------------------------------------- live

/** Whether the app `live` started is open: it writes its process id there and takes it away (src/desktop/live.ts). */
function liveOpen() {
  const pid = running(join(LIVE, 'app.pid'));
  // After a crash the number may be another program's by now.
  return pid > 0 && /electron/i.test(run('tasklist.exe', ['/FI', `PID eq ${pid}`, '/NH']).stdout);
}

/** The process whose id `file` holds, or 0 when it is over. */
function running(file) {
  try {
    const pid = Number(readFileSync(file, 'utf8'));
    return pid > 0 && process.kill(pid, 0) ? pid : 0;
  } catch {
    return 0;
  }
}

/** The shortcut's own window is minimized and closes: what the person must know comes in a message. */
const tell = (text) => run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Add-Type -AssemblyName System.Windows.Forms;[void][Windows.Forms.MessageBox]::Show('${text.replaceAll("'", "''")}','Faber ao vivo')`]);

async function until(done, late) {
  for (const end = Date.now() + 10 * 60_000; !done(); await sleep(1000)) if (Date.now() > end) throw new Error(late);
}

/** The screen that landed, again. A `show` still running sees that its turn ended. */
function base() {
  for (const name of ['builder', 'screen']) rmSync(join(LIVE, name), { force: true });
}

const installedOpen = () => /faber\.exe/i.test(run('tasklist.exe', ['/FI', 'IMAGENAME eq faber.exe', '/NH']).stdout);

/**
 * The real thing: the newest landed Faber on the person's own conversations, projects and settings. Two cannot have that data
 * open, so it waits until the person closes the installed one. Opened again while open, it goes back to the landed screen,
 * which is the way out of a broken one.
 */
async function live() {
  base();
  if (!liveOpen()) {
    // A process of its own: it lowers its priority, and the app would inherit that. With no network the last build opens.
    run(process.execPath, [fileURLToPath(import.meta.url), 'update', '--quiet'], { stdio: 'inherit', allowFail: true });
    if (installedOpen()) {
      tell('O Faber ao vivo usa as suas conversas de verdade, e só um Faber pode abrir elas por vez. Feche o Faber normal pela bandeja (Sair). O ao vivo abre sozinho em seguida.');
      await until(() => !installedOpen(), 'O Faber normal continuou aberto por 10 minutos. Feche ele pela bandeja (Sair) e abra o Faber ao vivo de novo.');
    }
    // One that `start` began goes on in these same files.
    await until(() => !running(LOCK), 'A atualização do Faber Dev não terminou. Tente de novo daqui a pouco.');
    if (!existsSync(join(SRC, 'dist', 'index.html')) || !existsSync(ELECTRON)) throw new Error('O Faber ao vivo ainda não foi montado: a primeira montagem precisa de internet e falhou.');
    // What a `show` that was ended left behind.
    if (existsSync(LIVE)) for (const name of readdirSync(LIVE)) if (/^(tree|slot)-/.test(name)) rmSync(join(LIVE, name), { recursive: true, force: true });
  }
  // Nothing of a Faber or an AI this was started from: the app would take it for its own.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(FABER_|ELECTRON_)/i.test(name)));
  // The folder, not the file: Electron then reads the version from its package.json.
  spawn(ELECTRON, [SRC], { cwd: SRC, env: { ...env, FABER_LIVE: LIVE, FABER_COMMIT: readState().current ?? '' }, detached: true, stdio: 'ignore' }).unref();
}

/** What a build of the screen reads. */
const SCREEN_PARTS = ['ui', 'assets', 'src', join('tests', 'ui'), 'scripts', 'package.json', 'tsconfig.json', 'vite.config.ts'];

/**
 * Builds the screen of a checkout and shows it in the open live app, again after each change, until `--base`, another `show`
 * or the app's end. The files are copied beside the clone's packages, so the checkout needs none of its own and gets nothing
 * written. The two slots take turns: the one on screen stays whole, and a build that fails changes nothing.
 */
async function show(folder) {
  if (!existsSync(join(folder, 'ui', 'index.html'))) throw new Error(`${folder} is no checkout of Faber`);
  if (!liveOpen()) throw new Error('Faber Dev live is not open: the person opens it with the "Faber ao vivo" shortcut');
  const me = String(process.pid);
  const builder = join(LIVE, 'builder');
  const mine = () => running(join(LIVE, 'app.pid')) > 0 && existsSync(join(folder, 'ui')) && existsSync(builder) && readFileSync(builder, 'utf8') === me;
  writeFileSync(builder, me);
  const tree = join(LIVE, `tree-${me}`);
  mkdirSync(join(tree, 'tests'), { recursive: true });
  if (!existsSync(join(LIVE, 'node_modules'))) symlinkSync(join(SRC, 'node_modules'), join(LIVE, 'node_modules'), 'junction');
  const changed = new Set(SCREEN_PARTS);
  let [dirty, last] = [true, 0];
  // A checkout removed under the watch ends it at the next look, in `mine`.
  const watchers = SCREEN_PARTS.map((part) =>
    watch(join(folder, part), { recursive: true }, (_event, name) => {
      [dirty, last] = [true, Date.now()];
      changed.add(statSync(join(folder, part), { throwIfNoEntry: false })?.isDirectory() && name ? join(part, name) : part);
    }).on('error', () => {}));
  try {
    let shown = false;
    for (; mine(); await sleep(200)) {
      if (!dirty || Date.now() - last < 300) continue;
      dirty = false;
      const parts = [...changed];
      try {
        for (const part of parts) {
          rmSync(join(tree, part), { recursive: true, force: true });
          if (existsSync(join(folder, part))) cpSync(join(folder, part), join(tree, part), { recursive: true });
        }
        // A copy that failed halfway is made again with the next change.
        for (const part of parts) changed.delete(part);
        const now = existsSync(join(LIVE, 'screen')) ? readFileSync(join(LIVE, 'screen'), 'utf8') : '';
        const slot = join(LIVE, `slot-${me}-${now.endsWith('-a') ? 'b' : 'a'}`);
        run(process.execPath, [join(SRC, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--logLevel', 'error', '--outDir', slot], { cwd: tree });
        // Another `show` may have taken the turn while this one built.
        if (!mine()) break;
        writeFileSync(join(LIVE, 'screen'), slot);
        shown = true;
        say(`showing the screen of ${folder}`);
      } catch (error) {
        say(`this state does not build, the last screen stays: ${error.message}`);
        if (!shown) {
          rmSync(builder, { force: true });
          process.exitCode = 1;
        }
      }
    }
    say('no longer showing it');
  } finally {
    for (const watcher of watchers) watcher.close();
    rmSync(tree, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------------------------------------------- hub

const KIND = { new: 'Novo', better: 'Melhor', fixed: 'Corrigido' };
const TYPE = { feat: 'Novo', fix: 'Correção', perf: 'Mais leve' };

/** Commits of the last DAYS days on the clone's branch, newest first. */
function commits() {
  const out = git('log', `--since=${DAYS}.days`, '--date=format-local:%Y-%m-%d %H:%M', '--format=%x1e%H%x1f%ad%x1f%s', 'HEAD');
  return out
    .split('\x1e')
    .filter(Boolean)
    .map((chunk) => {
      const [hash, when, subject] = chunk.trim().split('\x1f');
      const type = /^(\w+)/.exec(subject)?.[1] ?? 'other';
      return { hash, day: when.slice(0, 10), time: when.slice(11), subject, type, notes: [] };
    });
}

/** The pt-BR "what's new" lines each commit added, numbered (locale file) or waiting for a number (docs/next). */
function attachNotes(list) {
  const byHash = new Map(list.map((c) => [c.hash, c]));
  const numbered = git('log', `--since=${DAYS}.days`, '--format=%x1e%H', '-p', '-U0', 'HEAD', '--', 'ui/locales/pt-BR.ts');
  for (const chunk of numbered.split('\x1e').filter(Boolean)) {
    const [hash, ...lines] = chunk.trim().split('\n');
    for (const line of lines) {
      const m = /^\+\s*'notes\.(\d+)\.(new|better|fixed)':\s*(['"`])(.*)\3,?\s*$/.exec(line);
      if (m && byHash.has(hash)) byHash.get(hash).notes.push({ kind: m[2], text: m[4].replace(/\\'/g, "'") });
    }
  }
  const waiting = git('log', `--since=${DAYS}.days`, '--diff-filter=A', '--format=%x1e%H', '--name-only', 'HEAD', '--', 'docs/next/');
  for (const chunk of waiting.split('\x1e').filter(Boolean)) {
    const [hash, ...files] = chunk.trim().split('\n').filter(Boolean);
    for (const file of files) {
      try {
        const notes = JSON.parse(git('show', `${hash}:${file}`)).notes ?? {};
        for (const [kind, langs] of Object.entries(notes)) if (langs['pt-BR'] && byHash.has(hash)) byHash.get(hash).notes.push({ kind, text: langs['pt-BR'] });
      } catch {}
    }
  }
}

/** The screenshots of the newest green CI run of the branch, downloaded once per run. */
/** The main screens of the built version, photographed now (scripts/shots.mjs), hidden and sandboxed. */
function screens() {
  const folder = join(HUB, 'shots');
  try {
    run(process.execPath, [join(SRC, 'scripts', 'shots.mjs'), 'dev', '--every-screen'], { cwd: SRC });
    const made = join(SRC, '.faber', 'verify', 'critique', 'dev');
    rmSync(folder, { recursive: true, force: true });
    mkdirSync(folder, { recursive: true });
    const files = readdirSync(made).filter((f) => f.endsWith('.png')).sort();
    for (const file of files) copyFileSync(join(made, file), join(folder, file));
    return { id: '', headSha: readState().current ?? '', createdAt: new Date().toISOString(), files };
  } catch (error) {
    say(`screens not refreshed: ${String(error.message).split('\n')[0]}`);
    return null;
  }
}

// From the first screen a newcomer sees to the deepest ones; a photo goes to the first group whose words its name has.
const GROUPS = [
  ['Primeira vez e configuração', /setup|first|welcome|tutorial|tour|onboard|sign|account|install|whats-new|notes|update/],
  ['Chat', /chat|conversation|thread|composer|answer|ask|message|recents|home/],
  ['Projetos', /project|agent|subagent|helper|running|step|mission|browser|preview|context|worklog/],
  ['Ajustes e aparência', /setting|appearance|theme|look|quota|limit|preference|workbench|manage/],
  ['Outras', /./],
];

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const DAY_NAME = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });

function hub({ open = true } = {}) {
  if (!existsSync(join(SRC, '.git'))) syncSource();
  mkdirSync(HUB, { recursive: true });
  const list = commits();
  attachNotes(list);
  const shots = screens();
  const state = readState();
  const days = [...new Set(list.map((c) => c.day))];

  const dayHtml = days
    .map((day) => {
      const items = list.filter((c) => c.day === day);
      const notes = items.flatMap((c) => c.notes);
      const visible = items.filter((c) => TYPE[c.type]);
      const behind = items.filter((c) => !TYPE[c.type]);
      const date = DAY_NAME.format(new Date(`${day}T12:00:00`));
      return `<section class="day"><h2>${esc(date)} <small>${items.length} mudanças</small></h2>
${notes.length ? `<h3>O que você vê de diferente</h3><ul class="notes">${notes.map((n) => `<li><b class="k-${n.kind}">${KIND[n.kind] ?? n.kind}</b> ${esc(n.text)}</li>`).join('')}</ul>` : ''}
${visible.length ? `<h3>Mudanças no app</h3><ul class="commits">${visible.map((c) => `<li><b class="t-${c.type}">${TYPE[c.type]}</b> ${esc(c.subject.replace(/^\w+(\([^)]*\))?!?:\s*/, '').replace(/\s*\(R-?\w+(, R-?\w+)*\)$/, ''))} <a href="https://github.com/${REPO}/commit/${c.hash}">${c.time}</a></li>`).join('')}</ul>` : ''}
${behind.length ? `<details><summary>Bastidores (${behind.length})</summary><ul class="commits">${behind.map((c) => `<li>${esc(c.subject)} <a href="https://github.com/${REPO}/commit/${c.hash}">${c.time}</a></li>`).join('')}</ul></details>` : ''}
</section>`;
    })
    .join('\n');

  let screenHtml = '<p>Sem fotos agora (o GitHub CLI não respondeu). Tente "Atualizar" de novo.</p>';
  if (shots) {
    const placed = new Map(GROUPS.map(([name]) => [name, []]));
    for (const file of shots.files) placed.get(GROUPS.find(([, re]) => re.test(file))[0]).push(file);
    screenHtml =
      `<p class="meta">${shots.files.length} fotos da versão construída (${esc(shots.headSha.slice(0, 8))}, ${esc(new Date(shots.createdAt).toLocaleString('pt-BR'))}). Clique para ampliar.</p>` +
      [...placed]
        .filter(([, files]) => files.length)
        .map(
          ([name, files]) =>
            `<h2>${esc(name)} <small>${files.length}</small></h2><div class="grid">${files.map((f) => `<figure><img loading="lazy" src="shots/${esc(f)}" alt="${esc(f)}" onclick="zoom(this)"><figcaption>${esc(f.replace(/\.png$/, '').replaceAll('-', ' '))}</figcaption></figure>`).join('')}</div>`,
        )
        .join('');
  }

  const failure = state.lastFailure && state.lastFailure.sha !== state.current && state.lastFailure.sha !== state.pending;
  const html = `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Faber Dev</title>
<style>
:root{color-scheme:dark;--bg:#111214;--fg:#e8e6e1;--mute:#8d8b86;--line:#26272b;--acc:#e0a96d}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.55 system-ui,Segoe UI,sans-serif}
header{position:sticky;top:0;background:var(--bg);border-bottom:1px solid var(--line);padding:18px 32px;display:flex;gap:24px;align-items:baseline;z-index:2}
header h1{margin:0;font-size:20px}header nav a{color:var(--mute);margin-right:16px;text-decoration:none;cursor:pointer}header nav a.on{color:var(--fg)}
main{max-width:1240px;margin:0 auto;padding:24px 32px 80px}.meta,small{color:var(--mute);font-weight:400}
.day{border-bottom:1px solid var(--line);padding:8px 0 20px}h2{font-size:18px;text-transform:capitalize}h3{font-size:13px;color:var(--mute);text-transform:uppercase;letter-spacing:.06em;margin:16px 0 6px}
ul{margin:0;padding-left:0;list-style:none}li{padding:4px 0}li b{display:inline-block;min-width:84px;font-size:12px;font-weight:600}
.k-new,.t-feat{color:#8fd19e}.k-better,.t-perf{color:#8ab4f8}.k-fixed,.t-fix{color:var(--acc)}a{color:var(--mute)}
details summary{cursor:pointer;color:var(--mute);margin-top:10px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:16px}figure{margin:0}
img{width:100%;border-radius:8px;border:1px solid var(--line);cursor:zoom-in;display:block}figcaption{color:var(--mute);font-size:13px;padding-top:4px}
#big{position:fixed;inset:0;background:#000d;display:none;align-items:center;justify-content:center;z-index:9;cursor:zoom-out}#big img{max-width:96vw;max-height:94vh;width:auto;cursor:zoom-out}
.card{border:1px solid var(--line);border-radius:10px;padding:16px 20px;margin:12px 0}.warn{border-color:var(--acc)}code{background:#1c1d20;padding:1px 6px;border-radius:4px}
[hidden]{display:none!important}
</style>
<header><h1>Faber Dev</h1><nav><a data-tab="days" class="on">Mudanças por dia</a><a data-tab="screens">Todas as telas</a><a data-tab="how">Como testar</a></nav>
<span class="meta">Versão aberta: ${esc(String(state.current ?? '—').slice(0, 8))}${state.pending ? ` · nova esperando: ${esc(state.pending.slice(0, 8))} (feche e abra o Faber Dev)` : ''} · página de ${esc(new Date().toLocaleString('pt-BR'))}</span></header>
<main>
<div id="days">${failure ? `<div class="card warn">A versão ${esc(state.lastFailure.sha.slice(0, 8))} não montou no seu PC; o Faber Dev continua na anterior. Detalhes em <code>${esc(LOG)}</code>.</div>` : ''}${dayHtml || '<p>Nenhuma mudança nos últimos dias.</p>'}</div>
<div id="screens" hidden>${screenHtml}</div>
<div id="how" hidden>
<div class="card"><b>Faber Dev</b> (atalho na área de trabalho): abre o app como um usuário novo, sempre pela primeira tela de configuração, sem nenhuma conversa, projeto ou preferência de antes. Ao abrir, ele procura sozinho a versão mais nova aprovada nos testes e a monta em segundo plano; ela entra na próxima vez que você abrir.</div>
<div class="card"><b>Faber Dev continuar</b>: reabre a última sessão de teste, para seguir de onde parou.</div>
<div class="card"><b>Faber Dev novidades</b>: atualiza e abre esta página.</div>
<div class="card">O Faber Dev é separado do seu Faber normal: dados próprios em <code>${esc(DATA)}</code> (apagados na próxima vez que abrir), não se atualiza sozinho, não abre com o Windows e pode ficar aberto junto com o Faber normal. As IAs são as de verdade, com o seu login de sempre.</div>
<div class="card">Só entram versões que passaram em todos os testes. Se uma não montar no seu PC, o Faber Dev continua na anterior.</div>
</div></main>
<div id="big" onclick="this.style.display='none'"><img></div>
<script>
function zoom(img){const b=document.getElementById('big');b.querySelector('img').src=img.src;b.style.display='flex'}
document.querySelectorAll('nav a').forEach(a=>a.onclick=()=>{document.querySelectorAll('nav a').forEach(x=>x.classList.toggle('on',x===a));['days','screens','how'].forEach(id=>document.getElementById(id).hidden=id!==a.dataset.tab)});
document.addEventListener('keydown',e=>{if(e.key==='Escape')document.getElementById('big').style.display='none'});
</script></html>`;
  const page = join(HUB, 'index.html');
  writeFileSync(page, html);
  if (open) spawn('explorer.exe', [page], { detached: true, stdio: 'ignore' }).unref();
  return page;
}

// ------------------------------------------------------------------------------------------------------------ package

const EDITION = 'FaberTest';

async function pack() {
  const root = resolve(HERE, '..');
  if (!existsSync(join(root, 'installer', 'node_modules'))) run(process.execPath, [npmCli(), 'ci', '--prefix', join(root, 'installer'), '--no-audit', '--no-fund'], { cwd: root, stdio: 'inherit' });
  run(process.execPath, [join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'build'], { cwd: root, stdio: 'inherit' });
  const { dist } = await import('./dist.mjs');
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const out = join(root, 'dist-installer');
  const { installer, megabytes } = await dist({ version, product: EDITION, edition: true, out });
  rmSync(join(out, 'work'), { recursive: true, force: true });
  say(`${EDITION} ${version}, ${Math.round(megabytes)} MB, sha256 ${hashOf(installer)}\n${installer}`);
}

// ------------------------------------------------------------------------------------------------------------ install

function shortcuts() {
  const icon = join(HOME, 'faber-dev.ico');
  const source = join(SRC, 'installer', 'icons', 'icon.ico');
  if (existsSync(source)) copyFileSync(source, icon);
  const items = [
    ['Faber ao vivo', 'live'],
    ['Faber Dev', 'start'],
    ['Faber Dev continuar', 'start --keep'],
    ['Faber Dev novidades', 'hub'],
  ];
  const lines = items.map(
    ([name, args]) =>
      `$s=$w.CreateShortcut((Join-Path $d '${name}.lnk'));$s.TargetPath='${process.execPath}';$s.Arguments='"${SELF}" ${args}';$s.WorkingDirectory='${HOME}';$s.IconLocation='${icon}';$s.WindowStyle=7;$s.Save()`,
  );
  const script = `$w=New-Object -ComObject WScript.Shell;$d=[Environment]::GetFolderPath('Desktop');${lines.join(';')}`;
  run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]);
  say('shortcuts on the desktop: Faber ao vivo, Faber Dev, Faber Dev continuar, Faber Dev novidades');
}

function install() {
  mkdirSync(HOME, { recursive: true });
  copyFileSync(fileURLToPath(import.meta.url), SELF);
  update();
  shortcuts();
  hub();
}

const [command = 'start', ...flags] = process.argv.slice(2);
try {
  if (command === 'install') install();
  else if (command === 'start') start({ keep: flags.includes('--keep') });
  else if (command === 'live') {
    await live().catch((error) => {
      tell(error.message);
      throw error;
    });
  }
  else if (command === 'show') {
    if (flags.includes('--base')) base();
    else await show(resolve(flags[0] ?? join(HERE, '..')));
  } else if (command === 'update') update({ force: flags.includes('--force'), quiet: flags.includes('--quiet') });
  else if (command === 'hub') hub();
  else if (command === 'package') await pack();
  else if (command === 'shortcuts') shortcuts();
  else throw new Error(`unknown command ${command}`);
} catch (error) {
  say(error.message);
  process.exitCode = 1;
}
