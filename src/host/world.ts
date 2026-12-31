// What the engine takes from this computer: the installed CLIs, the programs it runs and the folders it works in.
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import type { Launcher, Programs } from '../contract/ports.ts';
import { driverProcess, type Lower } from '../drivers/native_process.ts';
import { systemClock } from '../lib/clock.ts';
import { lower } from '../lib/priority.ts';
import { processProgram, spawn, type NativeChild } from '../native/index.ts';
import { onBudget } from '../projects/verify/budget.ts';
import { Fail } from '../shared/failure.ts';
import type { Vendor } from '../shared/model.ts';
import { findCliSoon } from '../store/cli.ts';
import { putBackCut } from '../store/install/place.ts';
import type { Cli } from '../shared/store.ts';
import { within } from './pane/wait.ts';

const agentSpawn = onBudget(spawn);

/** The Chat's folders stand beside the data folder, never in it: an agent works in one, and the data is closed to agents. */
export const chatDirOf = (dataDir: string): string => join(dirname(dataDir), `${basename(dataDir)}-chat-work`);

/** npm's Codex is a script that starts the real one: that child is the AI, not something it runs. */
const REAL = /[\\/]codex(\.exe)?$/i;
const givesWay = (child: NativeChild, { prefix }: Cli): Lower => {
  if (!/[\\/]codex\.js$/i.test(prefix[0] ?? '')) return ({ pid }) => lower(pid);
  let turn = Promise.resolve();
  return (one) => {
    turn = turn.then(async () => {
      const program = await processProgram(one).catch(() => null);
      if (program && !(program.parent === child.tree.root.pid && REAL.test(program.path))) lower(one.pid);
    });
  };
};

const COMMANDS: Readonly<Record<Vendor, string>> = { claude: 'claude', codex: 'codex', gemini: 'agy', local: 'claude' };
/** A test run names its stand-ins itself: `{"command","prefix"}`, or empty for a CLI that is not installed. */
const named = (vendor: Vendor): Cli | null | undefined => {
  const given = process.env[`FABER_CLI_${(vendor === 'local' ? 'claude' : vendor).toUpperCase()}`];
  return given === undefined ? undefined : given === '' ? null : (JSON.parse(given) as Cli);
};

export interface LauncherOptions {
  /** A test run, or an installed Faber opened with a data folder of its own. `FABER_CLI_*` never reaches the second one's engine
   * (desktop/testmode.ts), but the `bin` of `FABER_DATA_DIR` comes before the PATH in both, as in 2.0. */
  readonly standIns: boolean;
  readonly changed: (vendors: readonly Vendor[]) => void;
}
export const launcher = async ({ standIns, changed }: LauncherOptions): Promise<Launcher> => {
  const vendors = Object.keys(COMMANDS) as Vendor[];
  // Where an install of a test run puts its program: no PATH names that folder. An installed Faber with FABER_DATA_DIR looks there too.
  const bin = standIns && process.env['FABER_DATA_DIR'] ? join(process.env['FABER_DATA_DIR'], 'bin') : undefined;
  const look = async (vendor: Vendor): Promise<Cli | undefined> => {
    const given = standIns ? named(vendor) : undefined;
    if (given !== undefined) return given ?? undefined;
    return (await findCliSoon(COMMANDS[vendor], bin)) ?? undefined;
  };
  // Where Faber puts Codex and Antigravity (engine/tools/setup.ts). A test run looks at the person's own folders in nothing but its
  // search.
  const person = process.env['USERPROFILE'] || homedir();
  const own = [join(person, '.local', 'bin'), join(process.env['LOCALAPPDATA'] || join(person, 'AppData', 'Local'), 'agy', 'bin')];
  const placed = bin !== undefined ? [bin] : standIns || process.platform !== 'win32' ? [] : own;
  let putting: Promise<unknown> | undefined;
  let found = new Map<Vendor, Cli | undefined>();
  const lookAll = async (): Promise<Map<Vendor, Cli | undefined>> => {
    // One an install was killed over is found again, and its half copies go. Looks at the same time share it: the second would
    // find the folder locked, look before the program is back and answer last.
    putting ??= Promise.all(placed.map(putBackCut)).finally(() => (putting = undefined));
    await putting;
    const now = new Map<Vendor, Cli | undefined>();
    // Leave time for the channel to open. Late answers update only the map that asked for them.
    await Promise.all(vendors.map((vendor) => within(systemClock, 8_000, look(vendor).then((cli) => {
      if (found === now && JSON.stringify(now.get(vendor)) === JSON.stringify(cli)) return;
      now.set(vendor, cli);
      if (found === now) changed([vendor]);
    }))));
    return now;
  };
  found = await lookAll();
  let [asked, shown] = [0, 0];
  return {
    cli: (vendor) => found.get(vendor),
    async refresh() {
      const mine = ++asked;
      const now = await lookAll();
      // One that began later has already answered, and knows more.
      if (mine < shown) return;
      shown = mine;
      // A timeout keeps the latest answer, including one that arrived during this check. A completed miss clears it.
      for (const [vendor, cli] of found) if (!now.has(vendor)) now.set(vendor, cli);
      const moved = vendors.filter((vendor) => JSON.stringify(now.get(vendor)) !== JSON.stringify(found.get(vendor)));
      found = now;
      if (moved.length > 0) changed(moved);
    },
    async open({ cli, args, cwd, env, belowNormal = false }) {
      const script = (cli === found.get('claude') || cli === found.get('local')) && cli.prefix.length === 1 ? cli.prefix[0] : undefined;
      let child: NativeChild;
      try {
        child = await agentSpawn({ file: cli.command, args: [...cli.prefix, ...args], cwd, env, belowNormal });
      } catch (e) {
        if ((e as { code?: string }).code === 'NotFound') throw new Fail('error.notConnected');
        throw e;
      }
      return { process: driverProcess(child, processProgram, undefined, script, givesWay(child, cli)), tree: child.tree };
    },
  };
};

const KEPT = 8 * 1024 * 1024;
/** The start of a stream: what comes after `limit` is read and dropped, so the program never waits for a reader. */
const collect = (stream: NodeJS.ReadableStream, limit: number): { bytes(): Uint8Array; cut(): boolean } => {
  const pieces: Buffer[] = [];
  let kept = 0;
  let cut = false;
  stream.on('data', (piece: Buffer) => {
    const room = limit - kept;
    if (piece.length > room) cut = true;
    if (room <= 0) return;
    pieces.push(piece.subarray(0, room));
    kept += Math.min(piece.length, room);
  });
  stream.on('error', () => {});
  return { bytes: () => Buffer.concat(pieces), cut: () => cut };
};

export const programs: Programs = {
  async run({ file, args, cwd, env, input, withinMs, limit = KEPT, background, stop }) {
    stop?.throwIfAborted();
    const cli = /[\\/]/.test(file) ? { command: file, prefix: [] } : await findCliSoon(file);
    if (!cli) throw new Fail('error.notConnected', file);
    const child = await spawn({ file: cli.command, args: [...cli.prefix, ...args], cwd, ...(env && { env }), ...(background && { belowNormal: true }) });
    let failed: unknown;
    const end = (why: unknown): void => {
      failed ??= why;
      child.tree.terminate();
    };
    const timer = setTimeout(() => end(new Error(`the program took more than ${withinMs} ms`)), withinMs);
    const aborted = (): void => end(stop?.reason);
    stop?.addEventListener('abort', aborted, { once: true });
    if (stop?.aborted) aborted();
    try {
      const out = collect(child.stdout, limit);
      const err = collect(child.stderr, limit);
      const over = Promise.all([child.stdout, child.stderr].map((stream) => new Promise<void>((done) => stream.once('close', done))));
      child.stdin.on('error', () => {});
      child.stdin.end(input);
      const code = await child.exited;
      await over;
      if (failed !== undefined) throw failed;
      return { code, stdout: out.bytes(), stderr: err.bytes(), cut: out.cut() || err.cut() };
    } finally {
      clearTimeout(timer);
      stop?.removeEventListener('abort', aborted);
      child.close();
    }
  },
};
