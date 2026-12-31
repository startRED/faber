// One scenario's world: its sandbox, the apps it launched, and the audit when it ends (testkit/src/app.rs).
//
// Which app it drives is the run's choice: an Electron main file (`src/desktop/main.ts`) or a program (the Rust test build, the
// reference while both exist).
import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Cdp } from './cdp.ts';
import { css, Page } from './page.ts';
import { type Proc, processes, same, tree, withRoles } from './processes.ts';
import { type Launch, Sandbox } from './sandbox.ts';

export const root = path.resolve(import.meta.dirname, '..', '..', '..');
export const fixtures = path.join(root, 'tests', 'fixtures');
/** How long the hidden app gets to open its window. */
const STARTUP = 90_000;
/** How long what a page keeps gets to reach the disk before the app is ended by force, in milliseconds. */
const SETTLED = 2000;

export type Target = { kind: 'electron'; main: string } | { kind: 'program'; file: string };
export type Opened = { page: Page; pid: number; port: number; output: () => string };
type Child = Pick<ChildProcess, 'pid' | 'exitCode' | 'signalCode' | 'kill'> & { once(event: 'exit', done: (code: number | null) => void): unknown };
type Live = { child: Child; seen: Proc[]; output: string; page?: Page };

const parts = (now: Proc[]): string => now.map((p) => `${p.role === 'main' ? p.name : p.role} ${p.privateMb.toFixed(1)}${p.role === 'stand-in' ? ' (not counted)' : ''}`).join(', ');

const freePort = () => new Promise<number>((resolve, reject) => {
  const server = createServer().on('error', reject).listen(0, '127.0.0.1', () => {
    const { port } = server.address() as { port: number };
    server.close(() => resolve(port));
  });
});

/** The part of the tree that the app's own runtime ends in its own time (WebView2 or Chromium's helpers). */
const runtime = (p: Proc) => /^(msedgewebview2|electron|crashpad)/i.test(p.name);

export class Ctx {
  readonly sandbox = new Sandbox();
  readonly notes: string[] = [];
  /** The port of the newest launch, known before its window opens. */
  lastPort = 0;
  readonly #live: Live[] = [];
  /** The largest memory reading so far, process by process, for a failure to show where it sat. */
  #peak = { mb: 0, parts: '' };
  readonly target: Target;
  readonly shots: string;

  constructor(target: Target, shots: string) {
    this.target = target;
    this.shots = shots;
  }

  /** `settings.json` in the data folder, unless the scenario already put one there. */
  writeSettings(settings: object): void {
    const file = path.join(this.sandbox.data, 'settings.json');
    if (!existsSync(file)) writeFileSync(file, JSON.stringify(settings));
  }

  async launch(launch: Launch = {}): Promise<Opened> {
    const port = this.lastPort = await freePort();
    const env = this.sandbox.env(launch, port);
    let program: string;
    let args = launch.args ?? [];
    if (this.target.kind === 'program') program = this.target.file;
    else {
      program = createRequire(import.meta.url)('electron') as string;
      args = [path.resolve(root, launch.place ? 'src/desktop/start.ts' : this.target.main), ...args];
      env.FABER_TEST_DIST = path.join(root, 'dist-test');
    }
    const child = spawn(program, args, { cwd: this.sandbox.dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
    const live: Live = { child, seen: [], output: '' };
    this.#live.push(live);
    const keep = (data: Buffer) => { live.output = (live.output + data).slice(-8000); };
    child.stdout?.on('data', keep);
    child.stderr?.on('data', keep);
    child.on('error', (error) => keep(Buffer.from(error.message)));
    if (launch.place) return this.follow(port, () => live.output);
    const deadline = Date.now() + STARTUP;
    for (;;) {
      if (child.exitCode !== null || child.pid === undefined) throw new Error(`the app exited before its window opened (${child.exitCode}). ${live.output}`);
      try {
        live.page = new Page(await Cdp.connect(port));
        break;
      } catch (error) {
        if (Date.now() >= deadline) throw new Error(`${(error as Error).message}. ${live.output}`);
        await sleep(100);
      }
    }
    await live.page.cdp.loaded(deadline);
    await live.page.waitReady(deadline);
    await this.#record(live);
    return { page: live.page, pid: child.pid, port, output: () => live.output };
  }

  /** The app on `port`, whichever process it is by now: one that moves closes and opens again by itself.
   * `wait`: how long the app may take, after a move too, which ends only when the disk has it all. */
  async follow(port: number, output: () => string = () => '', wait = STARTUP): Promise<Opened> {
    const deadline = Date.now() + wait;
    for (;;) {
      try {
        const page = new Page(await Cdp.connect(port));
        const pid = await Cdp.owner(port);
        const alive = (): boolean => { try { return process.kill(pid, 0); } catch { return false; } };
        const child: Child = {
          pid, signalCode: null, kill: () => process.kill(pid),
          get exitCode() { return alive() ? null : 0; },
          once: (_event: 'exit', done: (code: number | null) => void) => { const look = setInterval(() => { if (!alive()) { clearInterval(look); done(0); } }, 50); return look; },
        };
        const live: Live = { child, seen: [], output: '', page };
        await page.cdp.loaded(deadline);
        await page.waitReady(deadline);
        this.#live.push(live);
        await this.#record(live);
        return { page, pid, port, output };
      } catch (error) {
        if (Date.now() >= deadline) throw new Error(`${(error as Error).message}. ${output()}`);
        await sleep(100);
      }
    }
  }

  async #record(live: Live): Promise<Proc[]> {
    if (live.child.exitCode !== null || live.child.pid === undefined) return [];
    const now = tree(await processes(), live.child.pid);
    live.seen.push(...now.filter((p) => !live.seen.some((old) => same(old, p))));
    return now;
  }

  #of(app: Opened): Live {
    const live = this.#live.find((one) => one.child.pid === app.pid);
    if (!live) throw new Error('that app is not one of this scenario');
    return live;
  }

  /** The private working set of the app and its whole tree, in MiB, as Task Manager counts it. */
  async memoryMb(app: Opened): Promise<number> {
    return this.#sum(await this.processTree(app));
  }

  /** The stand-in CLI is left out: it is Node here and weighs tens of MB, where the Rust one of the budgets weighed a few. */
  #sum(now: Proc[]): number {
    const sum = now.filter((p) => p.role !== 'stand-in').reduce((all, p) => all + p.privateMb, 0);
    if (sum > this.#peak.mb) this.#peak = { mb: sum, parts: parts(now) };
    return sum;
  }

  /** The same, for a budget that is only proven when the screen's own renderer is in the sample. */
  async screenMemoryMb(app: Opened): Promise<number> {
    const now = await this.processTree(app);
    if (!now.some((p) => p.renderer)) throw new Error('the memory sample has no renderer process');
    return this.#sum(now);
  }

  /** Each process of the app with its private memory, the app's first: where the memory sits when a check fails. */
  async memoryParts(app: Opened): Promise<string> {
    const now = await this.processTree(app);
    return parts(now.sort((a, b) => Number(a.pid !== app.pid) - Number(b.pid !== app.pid)));
  }

  /** The app and everything it started that is alive now, the app first. */
  async processTree(app: Opened): Promise<Proc[]> {
    return withRoles(await this.#record(this.#of(app)));
  }

  /** Every ended app and what it started is gone, and nothing was written outside the sandbox. */
  async gone(within = 15_000): Promise<void> {
    const seen = this.#live.filter((live) => live.child.exitCode !== null || live.child.signalCode !== null).flatMap((live) => live.seen);
    for (const deadline = Date.now() + within; ; await sleep(100)) {
      const left = (await processes()).filter((p) => seen.some((old) => same(old, p)));
      if (!left.length) break;
      if (Date.now() >= deadline) throw new Error(`still running after the app closed: ${left.map((p) => `${p.name}#${p.pid}`).join(', ')}`);
    }
    const problems = this.sandbox.audit();
    if (problems.length) throw new Error(`audit: ${problems.join('; ')}`);
  }

  /** The processor time the app and its tree have used so far; two readings give the cost of what ran between them. */
  async cpuMs(app: Opened): Promise<number> {
    return (await this.#record(this.#of(app))).reduce((sum, p) => sum + p.cpuMs, 0);
  }

  /** What the setup replays noted: one row for each CLI call. */
  records(): Array<{ args: string[] }> {
    const file = path.join(this.sandbox.state, 'commands.jsonl');
    const lines = existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : [];
    return lines.map((line) => JSON.parse(line) as { args?: string[] }).filter((row): row is { args: string[] } => Array.isArray(row.args));
  }

  /** What a failure prints beside its message: the app's last words, the fake CLI's talk and the saved conversations. */
  diagnosis(): string {
    const trace = path.join(this.sandbox.state, 'cli.log');
    const talk = existsSync(trace) ? readFileSync(trace, 'utf8').trim().split('\n').filter((line) => !/ in .{0,3}"type":"keep_alive"/.test(line)).slice(-40).join('\n') : '';
    const folder = path.join(this.sandbox.data, 'conversations');
    const conversations = existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith('.json')).map((name) => readFileSync(path.join(folder, name), 'utf8').slice(-700)) : [];
    return [
      this.#peak.parts && `largest memory reading ${this.#peak.mb.toFixed(1)} MB: ${this.#peak.parts}`,
      ...this.#live.map((live) => live.output.trim().slice(-1500)),
      talk,
      ...conversations,
    ].filter(Boolean).join('\n');
  }

  async shot(app: Omit<Opened, 'port'>, name: string): Promise<void> {
    await app.page.cdp.screenshot(path.join(this.shots, `${name}.png`));
  }

  async failureShot(name: string): Promise<void> {
    for (const live of this.#live) {
      if (await live.page?.cdp.screenshot(path.join(this.shots, `${name}.png`)).then(() => true, () => false)) return;
    }
  }

  /** Ends the app as a crash would, leaving what it started to follow by itself; `finish` audits that. */
  async close(app: Opened): Promise<void> {
    const live = this.#of(app);
    // The browser writes what a page keeps to the disk a moment after the page does; the slow process list used to give it that time.
    await sleep(SETTLED);
    await this.#record(live);
    await this.#stop(live);
  }

  /** Ends the app as the person would, by its own close button: a test run ends with its window, and what was typed is on the disk. */
  async leave(app: Opened): Promise<void> {
    const live = this.#of(app);
    await this.#record(live);
    const gone = new Promise<true>((done) => live.child.once('exit', () => done(true)));
    // The page can go before the click is answered; a click that did not arrive leaves the app running.
    const wrong = await app.page.click(css('.caption .close')).then(() => '', (error: Error) => error.message);
    if (!(await Promise.race([gone, sleep(20_000)]))) throw new Error(`the app is still running after its window closed. ${wrong}`);
    live.page?.cdp.close();
  }

  async #stop(live: Live): Promise<void> {
    live.page?.cdp.close();
    if (live.child.exitCode !== null || live.child.signalCode !== null) return;
    const gone = new Promise((done) => live.child.once('exit', done));
    live.child.kill();
    await Promise.race([gone, sleep(10_000)]);
  }

  /** Ends every app, waits for what it started to go, audits, and removes everything. Returns what was wrong. */
  async finish(): Promise<string[]> {
    const problems: string[] = [];
    for (const live of this.#live) {
      await this.#record(live).catch((error: Error) => problems.push(error.message));
      await this.#stop(live);
    }
    const seen = this.#live.flatMap((live) => live.seen);
    let left: Proc[] = [];
    for (const deadline = Date.now() + 15_000; seen.length;) {
      const now = await processes();
      left = now.filter((p) => seen.some((old) => same(old, p)));
      // Whatever a survivor started after the last reading is a survivor too.
      for (const p of left.slice()) left.push(...tree(now, p.pid).filter((q) => !left.some((old) => same(old, q))));
      if (!left.some((p) => !runtime(p)) || Date.now() >= deadline) break;
      await sleep(200);
    }
    const leaked = left.filter((p) => !runtime(p));
    if (leaked.length) problems.push(`a process of the app or of a CLI is still running: ${leaked.map((p) => `${p.name}#${p.pid}`).join(', ')}`);
    for (const p of left) await new Promise((done) => execFile('taskkill', ['/pid', String(p.pid), '/T', '/F'], done));
    problems.push(...this.sandbox.audit());
    try {
      this.sandbox.dispose();
    } catch (error) {
      problems.push(`the sandbox could not be removed: ${(error as Error).message}`);
    }
    return problems;
  }
}
