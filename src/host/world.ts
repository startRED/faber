// What the engine takes from this computer: the installed CLIs, the programs it runs and the folders it works in.
import { basename, dirname, join } from 'node:path';
import type { Launcher, Programs } from '../contract/ports.ts';
import { driverProcess } from '../drivers/native_process.ts';
import { processes, spawn, type NativeChild } from '../native/index.ts';
import { Fail } from '../shared/failure.ts';
import type { Vendor } from '../shared/model.ts';
import { findCli } from '../store/cli.ts';
import type { Cli } from '../shared/store.ts';

/** The Chat's folders stand beside the data folder, never in it: an agent works in one, and the data is closed to agents. */
export const chatDirOf = (dataDir: string): string => join(dirname(dataDir), `${basename(dataDir)}-chat-work`);

const COMMANDS: Readonly<Record<Vendor, string>> = { claude: 'claude', codex: 'codex', gemini: 'agy', local: 'claude' };
/** A test run names its stand-ins itself: `{"command","prefix"}`, or empty for a CLI that is not installed. */
const named = (vendor: Vendor): Cli | null | undefined => {
  const given = process.env[`FABER_CLI_${(vendor === 'local' ? 'claude' : vendor).toUpperCase()}`];
  return given === undefined ? undefined : given === '' ? null : (JSON.parse(given) as Cli);
};

export interface LauncherOptions {
  /** `FABER_CLI_*` is read only when Faber runs without its window: nothing the person's PC sets changes what the app starts. */
  readonly standIns: boolean;
  readonly changed: (vendors: readonly Vendor[]) => void;
}
export const launcher = ({ standIns, changed }: LauncherOptions): Launcher => {
  const vendors = Object.keys(COMMANDS) as Vendor[];
  const look = (vendor: Vendor): Cli | undefined => (standIns ? named(vendor) : undefined) ?? (standIns && named(vendor) === null ? undefined : (findCli(COMMANDS[vendor]) ?? undefined));
  let found = new Map(vendors.map((vendor) => [vendor, look(vendor)]));
  return {
    cli: (vendor) => found.get(vendor),
    async refresh() {
      const now = new Map(vendors.map((vendor) => [vendor, look(vendor)]));
      const moved = vendors.filter((vendor) => JSON.stringify(now.get(vendor)) !== JSON.stringify(found.get(vendor)));
      found = now;
      if (moved.length > 0) changed(moved);
    },
    async open({ cli, args, cwd, env }) {
      let child: NativeChild;
      try {
        child = await spawn({ file: cli.command, args: [...cli.prefix, ...args], cwd, env });
      } catch (e) {
        if ((e as { code?: string }).code === 'NotFound') throw new Fail('error.notConnected');
        throw e;
      }
      return { process: driverProcess(child, processes), tree: child.tree };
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
    const cli = /[\\/]/.test(file) ? { command: file, prefix: [] } : findCli(file);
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
