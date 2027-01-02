// One engine as a child process, spoken to in lines: what it answers, says and asks, kept in order.
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { absent } from './differ.mjs';
import { eachLine } from './lines.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FAKE = path.join(ROOT, 'scripts/compare/fake-cli.mjs');
const VENDORS = ['claude', 'codex', 'gemini'];

/** How the engine starts. `FABER_TS_HOST` names another `src/host/main.ts`. */
export function program() {
  return [process.execPath, [process.env.FABER_TS_HOST ?? path.join(ROOT, 'src/host/main.ts')]];
}

/** Everything a child may write to is inside `world`; nothing of the person's is reachable from its environment. `more` is the case's own. */
export function environment(world, clis, site, more = {}) {
  const home = path.join(world, 'home');
  const windows = process.env.SystemRoot ?? 'C:\\Windows';
  const git = (process.env.PATH ?? '').split(path.delimiter).find((dir) => /git/i.test(dir) && /cmd$|bin$/i.test(dir)) ?? 'C:\\Program Files\\Git\\cmd';
  // Git for Windows' launcher starts a second process for every command.
  const gitBin = path.resolve(git, '../mingw64/bin');
  const directGit = process.platform === 'win32' && gitBin !== git && existsSync(path.join(gitBin, 'git.exe')) ? [gitBin] : [];
  const programs = path.join(world, 'fake', 'bin');
  const own = existsSync(programs) ? [programs] : [];
  const env = {
    SystemRoot: windows, SystemDrive: process.env.SystemDrive, windir: windows, ComSpec: path.join(windows, 'System32/cmd.exe'), PATHEXT: '.COM;.EXE;.BAT;.CMD',
    PATH: process.platform === 'win32' ? [...own, ...directGit, git, path.dirname(process.execPath), path.join(windows, 'System32')].join(';') : process.env.PATH,
    HOME: home, USERPROFILE: home, CODEX_HOME: path.join(home, '.codex'),
    APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
    TEMP: path.join(world, 'tmp'), TMP: path.join(world, 'tmp'), TMPDIR: path.join(world, 'tmp'),
    FABER_DATA_DIR: path.join(world, 'data'), FABER_HIDDEN: '1',
    // Node's compiled files, when the caller keeps them (scripts/test-changed.mjs).
    ...(process.env.NODE_COMPILE_CACHE && { NODE_COMPILE_CACHE: process.env.NODE_COMPILE_CACHE }),
    // The case's own site, or a loopback address nothing listens on: a download that slips through goes nowhere.
    FABER_SETUP_SOURCE: site ?? 'http://127.0.0.1:1', NO_PROXY: '127.0.0.1', HTTP_PROXY: 'http://127.0.0.1:1', HTTPS_PROXY: 'http://127.0.0.1:1', ALL_PROXY: 'http://127.0.0.1:1',
    GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', GIT_AUTHOR_DATE: '2026-01-02T03:04:05Z', GIT_COMMITTER_DATE: '2026-01-02T03:04:05Z',
    PROCESSOR_ARCHITECTURE: process.env.PROCESSOR_ARCHITECTURE, NUMBER_OF_PROCESSORS: '8', ...more,
  };
  for (const vendor of VENDORS) {
    env[`FABER_CLI_${vendor.toUpperCase()}`] = clis.includes(vendor) ? JSON.stringify({ command: process.execPath, prefix: [FAKE, world, vendor] }) : '';
  }
  return env;
}

const matches = (value, part) => (part !== null && typeof part === 'object'
  ? value !== null && typeof value === 'object' && Object.entries(part).every(([name, inner]) => matches(value[name], inner))
  : value === part);

export class Engine {
  /** `env` is another whole environment, for a run by hand with the person's own CLIs (scripts/bench/faber.mjs). */
  constructor(kind, world, clis, site, more, env = environment(world, clis, site, more)) {
    this.kind = kind;
    this.world = world;
    this.said = [];
    this.stderr = '';
    this.next = 1;
    this.waiting = new Map();
    this.watchers = new Set();
    this.running = [];
    this.last = Date.now();
    /** The CLIs of the engine before this one ended with it. */
    const folder = path.join(world, 'fake', 'calls');
    this.before = new Set(existsSync(folder) ? readdirSync(folder) : []);
    const [command, args] = program();
    this.child = spawn(command, args, { env, cwd: world, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    this.child.stderr.on('data', (text) => { this.stderr = (this.stderr + text).slice(-20_000); });
    this.child.stdin.on('error', () => {});
    this.exited = new Promise((done) => {
      this.child.once('error', (error) => { this.stderr += error.message; done(-1); });
      this.child.once('close', (code) => done(code));
    });
    this.exited.then((code) => {
      this.ended = code;
      for (const { reject } of this.waiting.values()) reject(new Error(`the ${kind} engine ended (${code}): ${this.stderr.slice(-600)}`));
      for (const watcher of this.watchers) watcher();
    });
    eachLine(this.child.stdout, (line) => this.hear(line));
  }

  hear(line) {
    let said;
    try {
      said = JSON.parse(line);
    } catch {
      said = { event: { type: 'notJson', line: line.slice(0, 300) } };
    }
    if ('id' in said) {
      const waiting = this.waiting.get(said.id);
      this.waiting.delete(said.id);
      // What a case waits for may never come once a command it called is still to be written.
      this.lacking ||= absent(said);
      waiting?.resolve('error' in said ? { error: said.error } : { ok: said.ok });
      return;
    }
    if (said.ready) this.ready = true;
    else {
      this.said.push(said);
      this.last = Date.now();
      if (said.event?.type === 'running') this.running = said.event.items;
    }
    for (const watcher of this.watchers) watcher();
  }

  /** `{ok}` or `{error}`, as the engine said it. */
  call(command, args = {}, by = undefined, timeout = 30_000) {
    const id = this.next++;
    return new Promise((resolve, reject) => {
      if (this.ended !== undefined) return reject(new Error(`the ${this.kind} engine ended before ${command}: ${this.stderr.slice(-600)}`));
      const timer = setTimeout(() => { this.waiting.delete(id); resolve({ error: 'compare.noAnswer' }); }, timeout);
      this.waiting.set(id, { resolve: (value) => { clearTimeout(timer); resolve(value); }, reject: (error) => { clearTimeout(timer); reject(error); } });
      this.child.stdin.write(`${JSON.stringify({ id, command, args, ...(by ? { by } : {}) })}\n`);
    });
  }

  /**
   * Waits until `done()` holds, looked at with every line heard. With a command still to be written it may never hold, but the
   * engine's own waits still end by themselves: the longest one, a helper told to stop, is given 10 s.
   */
  when(done, what, timeout = this.lacking ? 15_000 : 60_000) {
    return new Promise((resolve, reject) => {
      const look = () => {
        const found = done();
        if (!found && this.ended === undefined) return;
        finish();
        if (found) resolve(found);
        else reject(new Error(`the ${this.kind} engine ended while waiting for ${what}: ${this.stderr.slice(-600)}`));
      };
      const poll = setInterval(look, 40);
      const timer = setTimeout(() => { finish(); reject(new Error(`waited ${timeout} ms for ${typeof what === 'function' ? what() : what}`)); }, timeout);
      const finish = () => { clearInterval(poll); clearTimeout(timer); this.watchers.delete(look); };
      this.watchers.add(look);
      look();
    });
  }

  started() {
    return this.when(() => this.ready, 'its start', 60_000);
  }

  /** The first thing said since `from` that holds `part` (`{event:{type:'queue'}}`). */
  heard(part, from) {
    return this.when(() => this.said.slice(from).find((said) => matches(said, part)), JSON.stringify(part));
  }

  /** No turn at work, though one may wait for the person, and nothing said for a moment: what follows a turn is over. */
  async idle(quiet = 250) {
    await this.when(() => Date.now() - this.last >= quiet && !this.running.some((item) => item.state === 'working') && resting(this.world, quiet, this.before),
      () => `no turn at work: ${JSON.stringify(this.running.map(({ conversationId, state, vendor }) => ({ conversationId, state, vendor })))}, last said ${JSON.stringify(this.said.at(-1))?.slice(0, 200)}, ${busy(this.world, this.before)}`);
  }

  async stop() {
    this.child.stdin.end();
    const timer = setTimeout(() => this.child.kill(), 15_000);
    const code = await this.exited;
    clearTimeout(timer);
    return code;
  }
}

/** The last line of each CLI that has not come to rest, for a wait that failed. */
function busy(world, before) {
  const folder = path.join(world, 'fake', 'calls');
  const last = (name) => readFileSync(path.join(folder, name), 'utf8').trimEnd().split('\n').at(-1);
  return existsSync(folder) ? readdirSync(folder).filter((name) => !before.has(name)).map(last).filter((line) => line !== '{"rests":true}').map((line) => line.slice(0, 300)).join(' | ') || 'every CLI rests' : 'no CLI ran';
}

/**
 * No fake CLI is at work, a small job after a turn included; one that just started may still be spoken to. One the engine
 * ended leaves no last note, so a long silence counts as rest too: a turn at work shows in the running list.
 */
function resting(world, quiet, before) {
  const folder = path.join(world, 'fake', 'calls');
  let names = [];
  try { names = readdirSync(folder); } catch { return true; }
  return names.filter((name) => !before.has(name)).every((name) => {
    const file = path.join(folder, name);
    const age = Date.now() - statSync(file).mtimeMs;
    const lines = readFileSync(file, 'utf8').trimEnd().split('\n');
    return age >= quiet && (lines.at(-1) === '{"rests":true}' || age > 1500);
  });
}

/** A Claude process that talks in lines for a conversation: not the reading of the plan's limits, nor the one that names it. */
export const talks = ({ vendor, args }) => vendor === 'claude' && args.includes('stream-json') && !args.includes('--max-budget-usd') && !args.join(' ').includes('Name the conversation');

/** Every start of a fake CLI, with what it was sent. */
export function calls(world) {
  const folder = path.join(world, 'fake', 'calls');
  let names = [];
  try { names = readdirSync(folder); } catch { return []; }
  return names.sort().map((name) => {
    const [start, ...rest] = readFileSync(path.join(folder, name), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
    return { ...start, sent: rest.filter((line) => 'in' in line), mismatches: rest.filter((line) => line.mismatch) };
  });
}
