import { parentPort } from 'node:worker_threads';
import { LOCAL_JOBS } from '../engine/local/look.ts';
import { roomsOf } from '../engine/rooms.ts';
import { orStop } from '../host/pane/wait.ts';
import { searchNotes } from '../projects/memory_search.ts';
import { STORE_JOBS } from '../store/jobs.ts';
import { NOTE_JOBS } from '../store/project_memory/jobs.ts';

const ready = { ...STORE_JOBS, ...LOCAL_JOBS, ...NOTE_JOBS, searchNotes, rooms: roomsOf };

type Asked = { id: number; name: string; args: unknown[] };
parentPort?.on('message', async ({ id, name, args }: Asked) => {
  try {
    const jobs = Object.hasOwn(ready, name) ? ready : (await orStop(import('./jobs.ts'), AbortSignal.timeout(30_000))).JOBS;
    const job = (jobs as unknown as Record<string, (...args: unknown[]) => unknown>)[name];
    if (!job) throw new Error(`no job named ${name}`);
    parentPort?.postMessage({ id, ok: await job(...args) });
  } catch (error) {
    // A copied error loses its own fields, so what callers read of it crosses by itself.
    const { message, code, key, detail } = error as Error & { code?: string; key?: string; detail?: string };
    parentPort?.postMessage({ id, error: { message, code, key, detail } });
  }
});
