import { Worker } from 'node:worker_threads';
import { Fail } from '../shared/failure.ts';
import type { Jobs } from '../worker/jobs.ts';

type Job = (...args: never) => unknown;
export interface WorkersOf<J extends Record<keyof J, Job>> {
  run<N extends keyof J & string>(name: N, ...args: Parameters<J[N]>): Promise<Awaited<ReturnType<J[N]>>>;
  close(): Promise<void>;
}
export type Workers = WorkersOf<Jobs>;

const IDLE_MS = 30_000;

type Broken = { message: string; code?: string; key?: string; detail?: string };
const rebuilt = ({ message, code, key, detail }: Broken): Error => (key ? new Fail(key, detail) : Object.assign(new Error(message), code ? { code } : {}));

/**
 * One worker thread for the heavy jobs of src/worker/jobs.ts, or of `entry`. It starts with the first job and ends after half
 * a minute with none, so an idle Faber holds no thread. A worker that dies fails only what it was doing; the next job starts
 * another.
 */
export const workers = <J extends Record<keyof J, Job> = Jobs>(entry: URL = new URL('../worker/entry.ts', import.meta.url), idleMs: number = IDLE_MS): WorkersOf<J> => {
  let worker: Worker | undefined;
  let next = 0;
  let idle: NodeJS.Timeout | undefined;
  const waiting = new Map<number, { done: (value: never) => void; fail: (error: unknown) => void }>();

  const lost = (gone: Worker, error: unknown): void => {
    if (worker !== gone) return;
    worker = undefined;
    const all = [...waiting.values()];
    waiting.clear();
    for (const { fail } of all) fail(error);
  };
  const start = (): Worker => {
    const started = new Worker(entry);
    started.unref();
    started.on('message', (m: { id: number; ok?: unknown; error?: Broken }) => {
      const job = waiting.get(m.id);
      waiting.delete(m.id);
      if (m.error) job?.fail(rebuilt(m.error));
      else job?.done(m.ok as never);
      if (waiting.size) return;
      started.unref();
      idle = setTimeout(() => {
        if (worker !== started || waiting.size) return;
        worker = undefined;
        void started.terminate();
      }, idleMs);
      idle.unref();
    });
    started.on('error', (e) => lost(started, e));
    started.on('exit', (code) => lost(started, new Error(`the worker ended (${code})`)));
    return started;
  };
  return {
    run(name, ...args) {
      clearTimeout(idle);
      worker ??= start();
      const id = next++;
      return new Promise((done, fail) => {
        waiting.set(id, { done, fail });
        try {
          worker!.postMessage({ id, name, args });
          // Held only while it works, so a job under way is never cut by the process ending.
          worker!.ref();
        } catch (e) {
          waiting.delete(id);
          fail(e);
        }
      });
    },
    async close() {
      clearTimeout(idle);
      const old = worker;
      if (!old) return;
      lost(old, new Error('the engine is closing'));
      await old.terminate();
    },
  };
};
