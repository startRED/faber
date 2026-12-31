// The real module of the models on this PC over a folder of its own and an engine that is only pipes: no program, no home
// folder, no card and no network outside this PC.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import type { EngineEvent } from '../../../../src/contract/driver.ts';
import type { EngineNews } from '../../../../src/contract/news.ts';
import type { Services } from '../../../../src/contract/ports.ts';
import { type LocalParts, localWith } from '../../../../src/engine/local.ts';
import { eventBus } from '../../../../src/lib/bus.ts';
import { testClock } from '../../../../src/lib/clock.ts';
import type { SpawnOptions } from '../../../../src/native/types.ts';
import type { AppEvent } from '../../../../src/shared/screen.ts';
import type { LocalModel, LocalModels } from '../../../../src/shared/store.ts';
import { JOBS } from '../../../../src/worker/jobs.ts';
import { Fail } from '../../../../src/shared/failure.ts';
import { SERVER } from '../../../../src/store/local_models/pc.ts';
import { modelOf } from '../../../../src/store/local_models.ts';

/** Beside the code, so the tests fill no other disk. */
const TEMPORARY = fileURLToPath(new URL('../../../../node_modules/.tmp/desks/', import.meta.url));
/** Folders not removed yet. A test that hangs or is ended for its time never reaches its own end, but its process does. */
const left = new Set<string>();
const remove = (dir: string): void => {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  left.delete(dir);
};
process.once('exit', () => {
  for (const dir of left) try { remove(dir); } catch (e) { console.error(`${dir} stays: ${String(e)}`); }
});

const u32 = (n: number): Buffer => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
};
const u64 = (n: number): Buffer => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
};
const words = (s: string): Buffer => Buffer.concat([u64(Buffer.byteLength(s)), Buffer.from(s)]);
/** A model file that only has its header. */
export const gguf = (fields: Readonly<Record<string, string | number>> = {}): Buffer => {
  const all = Object.entries({ 'general.architecture': 'big', ...fields });
  return Buffer.concat([Buffer.from('GGUF'), u32(3), u64(0), u64(all.length), ...all.flatMap(([key, v]) => [words(key), ...(typeof v === 'number' ? [u32(4), u32(v)] : [u32(8), words(v)])])]);
};

/** The process of the engine. */
export const PID = 4242;
export interface Start {
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string | null>>;
  readonly belowNormal: boolean;
  readonly log: (line: string) => void;
  /** The program ends by itself. */
  readonly dies: () => void;
  ended: boolean;
}

export const until = async (what: string, done: () => boolean): Promise<void> => {
  for (let i = 0; i < 1000; i += 1) {
    if (done()) return;
    await sleep(5);
  }
  throw new Error(what);
};
export const keyOf = async (work: Promise<unknown>): Promise<string> => work.then(() => 'nothing was refused', (e: unknown) => (e instanceof Fail ? e.key : String(e)));

export interface DeskOptions {
  readonly parts?: Partial<LocalParts>;
  /** What happens when the engine starts, after its pipes are there. */
  readonly starts?: (start: Start) => void | Promise<void>;
}
export const localDesk = async (options: DeskOptions = {}) => {
  mkdirSync(TEMPORARY, { recursive: true });
  const dir = mkdtempSync(path.join(TEMPORARY, 'local-desk-'));
  left.add(dir);
  const write = (name: string, content: string | Uint8Array = ''): string => {
    const at = path.join(dir, name);
    mkdirSync(path.dirname(at), { recursive: true });
    writeFileSync(at, content);
    return at;
  };
  const clock = testClock(1_791_620_000_000);
  const told: AppEvent[] = [];
  const said: string[] = [];
  const starts: Start[] = [];
  const heard: { id: string; event: EngineEvent }[] = [];
  const retired: string[] = [];
  const records = new Map<string, { id: string; compacting?: boolean }>();
  const working = new Set<string>();
  /** Conversations with a helper at work. */
  const helped = new Set<string>();
  const sessions = new Map<string, { sid: number; vendor: string }>();
  const dialogs = { file: null as string | null, folder: null as string | null };
  const installed = new Set(['claude']);
  const pc = { game: false };
  const script = { starts: options.starts };
  let kept: LocalModels = { models: [] };
  const news = eventBus<EngineNews>((name, e) => said.push(`${name}: ${String(e)}`));
  news.on('clis', ({ vendors }) => void said.push(`clis ${vendors.join()}`));
  /** What went to the worker, by name. */
  const jobs: string[] = [];
  const services = {
    workers: { run: async (name: keyof typeof JOBS, ...args: never[]) => (jobs.push(name), (JOBS[name] as (...args: never[]) => unknown)(...args)), close: async () => {} } as unknown as Services['workers'],
    dataDir: path.join(dir, 'data'), installedDataDir: null, version: '9.9.9', clock, news,
    newId: () => `id-${Math.random().toString(36).slice(2)}`,
    log: (line: string) => void said.push(line),
    tell: (event: AppEvent) => void told.push(event),
    launcher: { cli: (vendor: string) => (installed.has(vendor) ? { command: `${vendor}.exe`, prefix: [] } : undefined) },
    shell: async (name: string) => name === 'gameInFront' ? pc.game : ({ path: name === 'pickFolder' ? dialogs.folder : dialogs.file }),
    store: {
      localModels: {
        now: () => kept,
        async change(change: (now: LocalModels) => LocalModels) {
          await Promise.resolve();
          return (kept = change(kept));
        },
      },
    },
    conversations: { loaded: () => records.values() },
    turns: {
      current: (id: string) => (working.has(id) ? { conversation: id, reply: 'r', sid: 1 } : undefined),
      heard: (id: string, _sid: number, event: EngineEvent) => void heard.push({ id, event }),
    },
    helpers: { running: (id: string) => (helped.has(id) ? ['Helper'] : []) },
    sessions: {
      live: (id: string) => sessions.get(id),
      retire: (id: string) => void (retired.push(id), sessions.delete(id)),
      died: (id: string, _sid: number, message: string) => {
        retired.push(id);
        sessions.delete(id);
        heard.push({ id, event: { type: 'error', message, fatal: true } });
      },
    },
    native: {
      async spawn({ args = [], env = {}, belowNormal = false }: SpawnOptions) {
        const [stdin, stdout, stderr] = [new PassThrough(), new PassThrough(), new PassThrough()];
        const end = (): void => {
          stdout.end();
          stderr.end();
        };
        const start: Start = {
          args, env, belowNormal, ended: false,
          log: (line) => void stderr.write(`${line}\n`),
          dies: end,
        };
        const tree = {
          members: () => (start.ended ? [] : [{ pid: PID, created: 1n }]),
          terminate: () => {
            start.ended = true;
            end();
          },
          finish: async () => true,
        };
        await script.starts?.(start);
        starts.push(start);
        return { pid: PID, tree, stdin, stdout, stderr, exited: new Promise(() => {}), kill: end, close: () => {} };
      },
    },
  };
  const parts: LocalParts = {
    home: null,
    pc: async () => ({ memory: 0, graphics: 0, cuda: false }),
    ask: async () => Promise.reject(new Error('nobody answers')),
    freePort: async () => 40_000 + starts.length,
    holders: async () => [PID],
    lower: () => {},
    env: () => undefined,
    names: () => [],
    reach: { version: '9.9.9', request: async () => Promise.reject(new Error('no network in this test')) },
    tries: 2,
    wait: async () => {},
    free: async () => null,
    ...options.parts,
  };
  const { port, handlers, start, stop } = localWith(() => parts)(services as unknown as Services);
  const call = { outside: false, checkRevoked: () => {} };
  const run = handlers as Required<NonNullable<typeof handlers>>;
  const program = write(SERVER);
  const desk = {
    dir, write, clock, pc, told, said, starts, heard, retired, records, working, helped, sessions, dialogs, installed, script, port, services, program, jobs,
    saved: () => kept,
    keep: (change: Partial<LocalModels>) => void (kept = { ...kept, ...change }),
    /** The command, as the screen calls it. */
    call: <N extends keyof typeof run>(name: N, args: Parameters<(typeof run)[N]>[0]) => (run[name] as (a: unknown, c: unknown) => ReturnType<(typeof run)[N]>)(args, call),
    /** One more model on the list, with a file of its own. */
    model(name: string, change: Partial<LocalModel> = {}, header: Uint8Array | string = ''): LocalModel {
      const model = { ...modelOf(write(`${name}.gguf`, header), `local-${name}`), ...change };
      kept = { ...kept, models: [...kept.models, model] };
      return model;
    },
    /** A conversation on a model of this PC; `at work` has a reply under way. */
    conversation(id: string, atWork: boolean): void {
      records.set(id, { id });
      sessions.set(id, { sid: 1, vendor: 'local' });
      if (atWork) working.add(id);
    },
    /** The module starts as the engine starts it, and what that began is over. */
    async start(): Promise<void> {
      const late = Promise.withResolvers<never>();
      const timer = setTimeout(() => late.reject(new Error('local model scan timed out')), 5_000);
      await Promise.race([start?.(), late.promise]).finally(() => clearTimeout(timer));
    },
    states: () => told.flatMap((e) => (e.type === 'localModel' ? [e.status.state] : [])),
    async over(): Promise<void> {
      try {
        await stop?.();
      } finally {
        remove(dir);
      }
    },
  };
  desk.keep({ engine: program });
  return desk;
};
export type LocalDesk = Awaited<ReturnType<typeof localDesk>>;
/** Runs one test over a desk, which always ends. */
export const withDesk = (options: DeskOptions, run: (desk: LocalDesk) => Promise<void>) => async (): Promise<void> => {
  const desk = await localDesk(options);
  try {
    await run(desk);
  } finally {
    await desk.over();
  }
};
