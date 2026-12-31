// The projects module on the real store and the real conversations, in folders of the test's own.
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after } from 'node:test';
import type { AllHandlers } from '../../../../src/contract/handlers.ts';
import type { EngineNews } from '../../../../src/contract/news.ts';
import type { ModuleFactory, PortName, Projects, Services } from '../../../../src/contract/ports.ts';
import { buildModules, type Engine } from '../../../../src/engine/build.ts';
import { conversations } from '../../../../src/engine/conversations.ts';
import { projects } from '../../../../src/engine/projects.ts';
import { eventBus } from '../../../../src/lib/bus.ts';
import { type TestClock, testClock } from '../../../../src/lib/clock.ts';
import type { Disk } from '../../../../src/lib/files.ts';
import { newId } from '../../../../src/lib/ids.ts';
import * as native from '../../../../src/native/index.ts';
import { Fail } from '../../../../src/shared/failure.ts';
import type { AppEvent } from '../../../../src/shared/screen.ts';
import { JOBS } from '../../../../src/worker/jobs.ts';
import { openStore, type Store } from '../../../../src/store/store.ts';
import { temporaryFolder } from '../../temp.ts';
import { quietChanges, quietSessions } from './quiet.ts';

export interface ProjectsBench {
  readonly base: string;
  readonly data: string;
  readonly store: Store;
  readonly clock: TestClock;
  readonly engine: Engine;
  readonly s: Services;
  readonly projects: Projects;
  readonly told: AppEvent[];
  /** What was asked of the modules around, in order. */
  readonly asked: string[];
  readonly logged: string[];
  /** The conversations at work, by id. */
  readonly working: Set<string>;
  readonly picks: (string | null)[];
  /** A folder with these files, by relative path. */
  folder(name: string, files?: Readonly<Record<string, string>>): string;
  ask<N extends keyof AllHandlers>(name: N, args: Parameters<NonNullable<AllHandlers[N]>>[0]): Promise<Awaited<ReturnType<NonNullable<AllHandlers[N]>>>>;
}

const fixed = (port: object) => (() => ({ port })) as unknown as ModuleFactory<never>;

/** `seed` writes the data folder before the store reads it; `more` are other modules, real or standing in, and `leaves` those without a port. */
export async function projectsBench({ seed, more = {}, leaves = [], around = {}, test = true, disk }: { seed?: (data: string, base: string) => void; more?: { readonly [N in PortName]?: ModuleFactory<N> }; leaves?: Parameters<typeof buildModules>[2]; around?: Partial<Services>; test?: boolean; disk?: Disk } = {}): Promise<ProjectsBench> {
  // Before the folder's own, which removes it: nothing may still write there.
  let close = async (): Promise<void> => {};
  after(() => close());
  const base = realpathSync(temporaryFolder('projects'));
  const data = join(base, 'data');
  mkdirSync(data);
  seed?.(data, base);
  const store = await openStore(data, { parts: { sanitizeLedger: (ledger) => ledger }, ...(disk && { disk }) });
  close = () => store.close();
  const logged: string[] = [];
  const [told, asked, picks] = [[] as AppEvent[], [] as string[], [] as (string | null)[]];
  const working = new Set<string>();
  const clock = testClock();
  const row = (id: string) => ({ conversationId: id, projectId: engine.services.conversations.get(id)?.projectId });
  const engine: Engine = buildModules(
    {
      dataDir: data, chatDir: `${data}-chat`, installedDataDir: null, test, version: '1', clock, newId, native, store,
      news: eventBus<EngineNews>((name, error) => { throw new Error(`the news ${name}`, { cause: error }); }),
      tell: (event) => void told.push(event),
      log: (line) => void logged.push(line),
      workers: { run: async (name: keyof typeof JOBS, ...args: never[]) => (JOBS[name] as (...args: never[]) => unknown)(...args), close: async () => {} } as unknown as Services['workers'],
      switches: { automatic: () => true, off: () => false },
      shell: (async (name: string) => {
        asked.push(name);
        if (picks.length === 0) throw new Fail('error.host.noWindow');
        return { path: picks.shift() ?? null };
      }) as unknown as Services['shell'],
      ...around,
    },
    {
      conversations,
      projects,
      approvals: fixed({ mode: (id: string) => engine.services.conversations.get(id)?.access?.level ?? 'dontAsk' }),
      turns: fixed({
        busy: (id: string) => working.has(id),
        current: (id: string) => (working.has(id) ? { conversation: id, reply: 'r', sid: 1 } : undefined),
        running: () => ({ items: [...working].map(row), revision: 0 }),
        interrupt: (id: string) => void (asked.push(`interrupt ${id}`), working.delete(id)),
        show: () => {},
      }),
      sessions: fixed({ ...quietSessions, retire: (id: string, now: boolean) => void asked.push(`retire ${id} ${now}`), live: () => undefined }),
      helpers: fixed({ running: () => [], stop: (id: string) => void asked.push(`helpers ${id}`), leave: () => {}, asking: () => false, workers: () => 0 }),
      changes: fixed({ ...quietChanges, mayRemove: async () => {}, blocked: () => false }),
      ...more,
    },
    leaves,
  );
  close = () => engine.stop().finally(() => store.close());
  return {
    base, data, store, clock, engine, s: engine.services, projects: engine.services.projects, told, asked, logged, working, picks,
    folder(name, files = {}) {
      const at = join(base, name);
      mkdirSync(at, { recursive: true });
      for (const [path, text] of Object.entries(files)) {
        mkdirSync(dirname(join(at, path)), { recursive: true });
        writeFileSync(join(at, path), text);
      }
      return at;
    },
    ask: async (name, args) => (engine.handlers[name] as (args: unknown, call: unknown) => never)(args, { outside: false, checkRevoked: () => {} }),
  };
}
/** The key of a refusal, or what was answered instead. */
export const refusal = async (work: Promise<unknown> | (() => unknown)): Promise<unknown> => {
  try {
    return await (typeof work === 'function' ? work() : work);
  } catch (e) {
    if (e instanceof Fail) return e.key;
    throw e;
  }
};
