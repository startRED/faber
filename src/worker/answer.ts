import { parentPort } from 'node:worker_threads';

type Asked = { id: number; name: string; args: unknown[] };
/** Does the jobs `lib/workers.ts` asks this worker for. */
export const answerJobs = (jobs: object): void =>
  void parentPort?.on('message', async ({ id, name, args }: Asked) => {
    try {
      const job = (jobs as Record<string, (...args: unknown[]) => unknown>)[name];
      if (!job) throw new Error(`no job named ${name}`);
      parentPort?.postMessage({ id, ok: await job(...args) });
    } catch (error) {
      // A copied error loses its own fields, so what callers read of it crosses by itself.
      const { message, code, key, detail } = error as Error & { code?: string; key?: string; detail?: string };
      parentPort?.postMessage({ id, error: { message, code, key, detail } });
    }
  });
