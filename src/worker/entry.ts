import { parentPort } from 'node:worker_threads';
import { JOBS } from './jobs.ts';

type Asked = { id: number; name: string; args: unknown[] };
parentPort?.on('message', async ({ id, name, args }: Asked) => {
  try {
    const job = (JOBS as unknown as Record<string, (...args: unknown[]) => unknown>)[name];
    if (!job) throw new Error(`no job named ${name}`);
    parentPort?.postMessage({ id, ok: await job(...args) });
  } catch (error) {
    // A copied error loses its own fields, so what callers read of it crosses by itself.
    const { message, code, key, detail } = error as Error & { code?: string; key?: string; detail?: string };
    parentPort?.postMessage({ id, error: { message, code, key, detail } });
  }
});
