// Faber Dev: the owner's own copy of Faber for trying what landed, next to the installed Faber and never touching it.
//
//   node scripts/dev-edition.mjs install          first time: builds Faber Dev, the hub page and the desktop shortcuts
//   node scripts/dev-edition.mjs start [--keep]   opens Faber Dev as a new person (--keep: reopens the last session)
//   node scripts/dev-edition.mjs live             opens the everyday one, on the person's own data, in place of the installed Faber
//   node scripts/dev-edition.mjs merge [folder]   puts the branch checked out there (default: here) in that one, before GitHub
//   node scripts/dev-edition.mjs drop <branch>    takes it out again (--all: every branch that waits)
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
import { copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { constants, setPriority } from 'node:os';
import { basename, delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

const HOME = resolve(process.env.FABER_DEV_HOME ?? 'F:\\Apps\\FaberDev');
const SRC = join(HOME, 'src');
const DATA = join(HOME, 'data');
const ELECTRON = join(SRC, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const HUB = join(HOME, 'hub');
const LIVE = join(HOME, 'live');
const VERSIONS = join(HOME, 'v');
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

function clone() {
  mkdirSync(HOME, { recursive: true });
  if (!existsSync(join(SRC, '.git'))) {
    say('first copy of the code (one time)...');
    const local = resolve(HERE, '..');
    const reference = existsSync(join(local, '.git')) ? ['--reference-if-able', local, '--dissociate'] : [];
    run('git', ['clone', '--branch', BRANCH, ...reference, `https://github.com/${REPO}.git`, SRC], { stdio: 'inherit' });
  }
}

/** Brings the private clone to the newest `dev`; returns its commit. */
function syncSource() {
  clone();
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
  // The shortcuts run a copy of Node that stands alone, so npm is also looked for where the PATH has Node.
  const folders = [dirname(process.execPath), ...(process.env.PATH ?? '').split(delimiter).filter((folder) => existsSync(join(folder, process.platform === 'win32' ? 'node.exe' : 'node')))];
  const found = folders.map((folder) => join(folder, 'node_modules', 'npm', 'bin', 'npm-cli.js')).find(existsSync);
  if (!found) throw new Error('npm not found next to node');
  return found;
}

function update({ force = false, quiet = false } = {}) {
  mkdirSync(HOME, { recursive: true });
  if (running(LOCK)) {
    say('another update is running');
    return false;
  }
  rmSync(LOCK, { force: true });
  writeFileSync(LOCK, String(process.pid), { flag: 'wx' });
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
//
// A small GitHub of this PC: `merge` puts a finished branch on top of what landed, together with the others that wait, and the
// person's own Faber takes the result in (src/desktop/live.ts). Each version has a folder of its own and never changes, so the
// open app keeps its files whole. A piece leaves by itself once it is on `dev`.

const read = (name) => (existsSync(join(LIVE, name)) ? readFileSync(join(LIVE, name), 'utf8').trim() : '');
const note = (name, text) => writeFileSync(join(LIVE, name), text);
const pieces = () => readState().pieces ?? [];

/** The process whose id `file` holds, or 0 when it is over. */
function running(file) {
  try {
    const pid = Number(readFileSync(file, 'utf8'));
    return pid > 0 && process.kill(pid, 0) ? pid : 0;
  } catch {
    return 0;
  }
}

/** Whether the app `live` started is open: it writes its process id there and takes it away. */
function liveOpen() {
  const pid = running(join(LIVE, 'app.pid'));
  // After a crash the number may be another program's by now.
  return pid > 0 && /electron/i.test(run('tasklist.exe', ['/FI', `PID eq ${pid}`, '/NH']).stdout);
}

/** The shortcut's own window is minimized and closes: what the person must know comes in a message. */
const tell = (text) => run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Add-Type -AssemblyName System.Windows.Forms;[void][Windows.Forms.MessageBox]::Show('${text.replaceAll("'", "''")}','Faber ao vivo')`]);

async function until(done, late) {
  for (const end = Date.now() + 10 * 60_000; !done(); await sleep(1000)) if (Date.now() > end) throw new Error(late);
}

/** One at a time changes the clone and the versions. */
async function alone(work) {
  mkdirSync(LIVE, { recursive: true });
  await until(() => {
    if (existsSync(LOCK) && !running(LOCK)) rmSync(LOCK, { force: true });
    try {
      writeFileSync(LOCK, String(process.pid), { flag: 'wx' });
      return true;
    } catch {
      return false;
    }
  }, 'another update did not end');
  try {
    return await work();
  } finally {
    rmSync(LOCK, { force: true });
  }
}

/** Runs one step beside others; its output is told only when it fails. */
function step(name, folder, args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(FABER_|ELECTRON_)/i.test(key)));
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, args, { cwd: folder, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 5 * 60_000 });
    let out = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (text) => (out = (out + text).slice(-3000)));
    child.once('error', fail);
    child.once('exit', (code) => (code === 0 ? done() : fail(new Error(`${name} failed:\n${out}`))));
  });
}

/** The packages of one lock file, shared by the versions that have it. */
function modules(folder) {
  const home = join(HOME, 'modules', hashOf(join(folder, 'package-lock.json')).slice(0, 16));
  if (!existsSync(home)) {
    say('installing the packages...');
    const part = `${home}.part`;
    rmSync(part, { recursive: true, force: true });
    mkdirSync(part, { recursive: true });
    for (const name of ['package.json', 'package-lock.json']) copyFileSync(join(folder, name), join(part, name));
    run(process.execPath, [npmCli(), 'ci', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: part });
    run(process.execPath, [join(part, 'node_modules', 'electron', 'install.js')], { cwd: part });
    renameSync(part, home);
  }
  return join(home, 'node_modules');
}

/** Takes a version away. Its link to the packages goes first, so nothing follows it. */
function removeVersion(folder) {
  try {
    if (existsSync(join(folder, 'node_modules'))) unlinkSync(join(folder, 'node_modules'));
    run('git', ['-C', SRC, 'worktree', 'remove', '--force', folder], { allowFail: true });
    rmSync(folder, { recursive: true, force: true });
  } catch {
    // Somebody has it open: the next version tries again.
  }
}

/** Keeps the last versions and whatever the app may have open, and the packages they use. */
function tidy() {
  const names = ['next', 'good', 'tried', 'shown'].map((name) => basename(read(name)));
  const old = readdirSync(VERSIONS).map((name) => ({ name, at: statSync(join(VERSIONS, name)).mtimeMs })).sort((a, b) => b.at - a.at).slice(8);
  for (const { name } of old) if (!names.includes(name)) removeVersion(join(VERSIONS, name));
  const used = readdirSync(VERSIONS).map((name) => join(VERSIONS, name, 'package-lock.json')).filter(existsSync).map((file) => hashOf(file).slice(0, 16));
  for (const name of readdirSync(join(HOME, 'modules'))) if (!used.includes(name)) rmSync(join(HOME, 'modules', name), { recursive: true, force: true });
}

const patchId = (diff) => run('git', ['-C', SRC, 'patch-id', '--stable'], { input: diff }).stdout;

/** Whether the piece landed as one commit, though the lines changed again since. */
function landed(sha) {
  const from = git('merge-base', sha, `origin/${BRANCH}`);
  const [mine] = patchId(git('diff', from, sha) + '\n').split(' ');
  if (!mine) return false;
  // Only its own files: the whole history once held 667 MB of other apps, more than a call may bring back.
  const files = git('-c', 'core.quotepath=false', 'diff', '--name-only', '--no-renames', from, sha);
  const since = run('git', ['-C', SRC, 'log', '-p', '--no-merges', '--stdin'], { input: `${from}..origin/${BRANCH}\n--\n${files}\n` }).stdout;
  return patchId(since).includes(mine);
}

/** What landed with every piece on top, in a new folder. Answers it with the pieces that still wait and those that did not fit. */
function compose(wanted) {
  const folder = join(VERSIONS, `new-${process.pid}`);
  mkdirSync(VERSIONS, { recursive: true });
  git('worktree', 'prune');
  git('worktree', 'add', '--quiet', '--force', '--detach', folder, `origin/${BRANCH}`);
  const at = (...args) => run('git', ['-C', folder, '-c', 'user.name=Faber Dev', '-c', 'user.email=dev@localhost', '-c', 'core.hooksPath=', ...args], { allowFail: true });
  const waiting = [];
  const unfit = [];
  for (const piece of wanted) {
    const merged = at('merge', '--squash', piece.sha);
    if (merged.status !== 0) {
      const files = at('diff', '--name-only', '--diff-filter=U').stdout.trim().split('\n').join(', ');
      at('reset', '--hard', '--quiet');
      if (landed(piece.sha)) continue;
      waiting.push(piece);
      unfit.push({ ...piece, files });
    } else if (at('diff', '--cached', '--quiet').status !== 0) {
      if (at('commit', '--quiet', '-m', piece.branch).status !== 0) throw new Error(`could not commit ${piece.branch}`);
      waiting.push(piece);
    }
  }
  return { folder, waiting, unfit };
}

/** Opens the version hidden, on made-up data with stand-in AIs, and waits for its screen. */
const TRY = "const { launch } = await import('./scripts/app.mjs'); const app = await launch({ seed: 'work' }); await app.stop(); process.exit(0);";

/** Makes a composed folder a version the app can open: named by its content, with its packages, its screen and its proofs. */
async function finish(fresh) {
  const at = (...args) => run('git', ['-C', fresh, ...args]).stdout.trim();
  const folder = join(VERSIONS, at('rev-parse', 'HEAD^{tree}').slice(0, 12));
  if (existsSync(join(folder, 'proved')) && existsSync(join(folder, 'node_modules'))) {
    removeVersion(fresh);
    return folder;
  }
  try {
    if (existsSync(folder)) removeVersion(folder);
    symlinkSync(modules(fresh), join(fresh, 'node_modules'), 'junction');
    const file = join(fresh, 'package.json');
    const about = JSON.parse(readFileSync(file, 'utf8'));
    const tag = run('git', ['-C', fresh, 'describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*', `origin/${BRANCH}`], { allowFail: true }).stdout.trim();
    // Two versions with one `engine` differ in the page alone, which the app then changes without a restart.
    const engine = createHash('sha256').update(at('rev-parse', 'HEAD:src', 'HEAD:native', 'HEAD:assets', 'HEAD:package-lock.json')).digest('hex');
    writeFileSync(file, `${JSON.stringify({ ...about, version: tag.slice(1) || about.version, commit: at('rev-parse', 'HEAD'), engine }, null, 2)}\n`);
    say('checking the types, building the screen and opening it hidden...');
    const steps = await Promise.allSettled([
      step('the type check', fresh, [npmCli(), 'run', '--silent', 'typecheck']),
      step('the build', fresh, [join('node_modules', 'vite', 'bin', 'vite.js'), 'build', '--logLevel', 'error']).then(() => step('opening it', fresh, ['--input-type=module', '-e', TRY])),
    ]);
    const wrong = steps.filter((one) => one.status === 'rejected');
    if (wrong.length) throw new Error(wrong.map((one) => one.reason.message).join('\n'));
    writeFileSync(join(fresh, 'proved'), '');
    // Git keeps where a worktree is; the link to the packages goes with the folder.
    git('worktree', 'move', '--force', fresh, folder);
    return folder;
  } catch (error) {
    removeVersion(fresh);
    throw error;
  }
}

/** Builds what landed with `wanted` on top and offers it to the app. `asked` is the branch that must be in it. */
async function deliver(wanted, asked) {
  if (run('git', ['-C', SRC, 'fetch', '--quiet', 'origin', BRANCH], { allowFail: true }).status !== 0) say('GitHub does not answer: using what landed as of the last time');
  const { folder: fresh, waiting, unfit } = compose(wanted);
  const mine = unfit.find((piece) => piece.branch === asked);
  if (mine) {
    removeVersion(fresh);
    throw new Error(`${asked} conflicts in ${mine.files}. Bring it onto the newest origin/${BRANCH}; if the conflict is with another waiting piece (${wanted.map((p) => p.branch).filter((b) => b !== asked).join(', ') || 'none'}), land that one first.`);
  }
  for (const piece of unfit) say(`left out, it conflicts in ${piece.files}: ${piece.branch}`);
  const folder = await finish(fresh).catch((error) => {
    const others = waiting.map((piece) => piece.branch).filter((branch) => branch !== asked);
    throw new Error(`${error.message}${others.length ? `\nAlso waiting here, so it may be one of these: ${others.join(', ')} (\`drop <branch>\` takes one out)` : ''}`);
  });
  if (folder === read('bad')) throw new Error('this very version did not open last time: change it and merge again');
  writeState({ pieces: waiting });
  note('next', folder);
  // The shortcuts run this file: only what landed takes its place.
  writeFileSync(SELF, run('git', ['-C', SRC, 'show', `origin/${BRANCH}:scripts/dev-edition.mjs`]).stdout);
  tidy();
  say(`ready: ${waiting.length ? `what landed with ${waiting.map((piece) => piece.branch).join(', ')}` : 'what landed'}`);
}

/** Puts the last commit of a checkout's branch in the person's own Faber. */
async function merge(folder) {
  const at = (...args) => run('git', ['-C', folder, ...args]).stdout.trim();
  if (at('status', '--porcelain')) throw new Error('commit your work first: only what is saved in the branch goes in');
  const sha = at('rev-parse', 'HEAD');
  const branch = at('branch', '--show-current') || sha.slice(0, 12);
  await alone(async () => {
    clone();
    git('fetch', '--quiet', at('rev-parse', '--show-toplevel'), '+HEAD:refs/faber/new');
    await deliver([...pieces().filter((piece) => piece.branch !== branch), { branch, sha }], branch);
    // Only now: what this branch had here stays reachable while the new state is refused.
    git('update-ref', `refs/faber/pieces/${branch}`, sha);
  });
}

/** Takes a piece out again, or all of them. */
const drop = (branch) => alone(async () => {
  const left = pieces().filter((piece) => branch !== '--all' && piece.branch !== branch);
  if (branch !== '--all' && left.length === pieces().length) throw new Error(`${branch} is not waiting here (${pieces().map((piece) => piece.branch).join(', ') || 'nothing is'})`);
  await deliver(left);
});

const installedOpen = () => /faber\.exe/i.test(run('tasklist.exe', ['/FI', 'IMAGENAME eq faber.exe', '/NH']).stdout);

/**
 * The person's everyday Faber: the newest version on their own conversations, projects and settings. Two cannot have that data
 * open, so it waits until the person closes the installed one. A version that never got its screen up is not tried twice.
 */
async function live() {
  if (!liveOpen()) {
    await alone(async () => {
      clone();
      await deliver(pieces());
    }).catch((error) => {
      say(error.message);
      if (existsSync(join(read('next') || LIVE, 'dist', 'index.html'))) tell(`A versão mais nova não ficou pronta, então abro a última que funcionou. Mande isto para a IA:\n\n${error.message.slice(-900)}`);
    });
    const [next, good] = [read('next'), read('good')];
    if (next && next === read('tried') && good && good !== next && existsSync(good)) {
      note('bad', next);
      note('next', good);
      tell('A última versão não abriu. Voltei para a anterior, que funcionava.');
    }
    if (!existsSync(join(read('next') || LIVE, 'dist', 'index.html'))) throw new Error('O Faber ao vivo ainda não foi montado: a primeira montagem precisa de internet e falhou.');
    if (installedOpen()) {
      tell('O Faber ao vivo usa as suas conversas de verdade, e só um Faber pode abrir elas por vez. Feche o Faber normal pela bandeja (Sair). O ao vivo abre sozinho em seguida.');
      await until(() => !installedOpen(), 'O Faber normal continuou aberto por 10 minutos. Feche ele pela bandeja (Sair) e abra o Faber ao vivo de novo.');
    }
  }
  const folder = read('next');
  // Nothing of a Faber or an AI this was started from: the app would take it for its own.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(FABER_|ELECTRON_)/i.test(name)));
  spawn(join(folder, 'node_modules', 'electron', 'dist', basename(ELECTRON)), [folder], { cwd: folder, env: { ...env, FABER_LIVE: LIVE }, detached: true, stdio: 'ignore' }).unref();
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
/** The main screens of the built version, photographed now (scripts/screens/shots.mjs), hidden and sandboxed. */
function screens() {
  const folder = join(HUB, 'shots');
  try {
    run(process.execPath, [join(SRC, 'scripts', 'screens', 'shots.mjs'), 'dev', '--every-screen'], { cwd: SRC });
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
  // Windows can hold every `node.exe` below normal for the processor and the disk (Image File Execution Options, as a PC set up
  // for games may have), and an app keeps what it was opened with. Under a name of its own it opens Faber at normal.
  const opener = join(HOME, 'faber-opener.exe');
  if (!existsSync(opener) || statSync(opener).size !== statSync(process.execPath).size) copyFileSync(process.execPath, opener);
  const items = [
    ['Faber ao vivo', 'live'],
    ['Faber Dev', 'start'],
    ['Faber Dev continuar', 'start --keep'],
    ['Faber Dev novidades', 'hub'],
  ];
  const lines = items.map(
    ([name, args]) =>
      `$s=$w.CreateShortcut((Join-Path $d '${name}.lnk'));$s.TargetPath='${opener}';$s.Arguments='"${SELF}" ${args}';$s.WorkingDirectory='${HOME}';$s.IconLocation='${icon}';$s.WindowStyle=7;$s.Save()`,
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

const [command = 'nothing (see the top of this file)', ...flags] = process.argv.slice(2);
try {
  if (command === 'install') install();
  else if (command === 'start') start({ keep: flags.includes('--keep') });
  else if (command === 'live') {
    await live().catch((error) => {
      tell(error.message);
      throw error;
    });
  }
  else if (command === 'merge') await merge(resolve(flags[0] ?? '.'));
  else if (command === 'drop') await drop(flags[0] ?? '');
  else if (command === 'update') update({ force: flags.includes('--force'), quiet: flags.includes('--quiet') });
  else if (command === 'hub') hub();
  else if (command === 'package') await pack();
  else if (command === 'shortcuts') shortcuts();
  else throw new Error(`unknown command ${command}`);
} catch (error) {
  say(error.message);
  process.exitCode = 1;
}
