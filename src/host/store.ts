// The store with the one thing it calls that another file owns, and its long reads on the worker thread.
import type { FileHandle } from 'node:fs/promises';
import { sanitizeLedger } from '../store/ledger.ts';
import { STORE_JOBS, type StoreJobs } from '../store/jobs.ts';
import { openStore, type Store, type StoreParts } from '../store/store.ts';
import { type Workers, workers } from '../lib/workers.ts';

export type HostStore = Store;

const parts: StoreParts = { sanitizeLedger };

/** Every read of a whole conversation for search leaves the loop free. The index too is made at normal priority, unlike in the
 * first engine: behind everything else it did not end while a build kept every processor busy, and search found only part. */
const onWorker = (pool: Workers): StoreJobs =>
  Object.fromEntries((Object.keys(STORE_JOBS) as (keyof StoreJobs)[]).map((name) => [name, (...args: never) => pool.run(name, ...(args as Parameters<StoreJobs[typeof name]>))])) as unknown as StoreJobs;

/** `claim`: the folder is this engine's alone until it closes, and a second one is refused before it reads anything.
 * `claimed`: that claim, made already. */
export const hostStore = async (dataDir: string, pool: Workers, { claim = false, claimed }: { claim?: boolean; claimed?: FileHandle } = {}): Promise<HostStore> => {
  const jobs = onWorker(pool);
  // A crash or timeout ends every job on that thread. Give each simultaneous read its own.
  const extra = workers();
  const readers = [extra, pool];
  jobs.rowOf = async (directory, id, signal) => {
    const thread = readers.pop()!;
    const stop = (): void => {
      void thread.close();
      readers.push(thread);
    };
    signal?.addEventListener('abort', stop);
    try {
      return await thread.run('rowOf', directory, id);
    } finally {
      signal?.removeEventListener('abort', stop);
      if (!signal?.aborted) readers.push(thread);
    }
  };
  try {
    return await openStore(dataDir, { parts, claim, jobs, ...(claimed ? { claimed } : {}) });
  } finally {
    // After start the host's worker also serves other callers.
    jobs.rowOf = (directory, id) => pool.run('rowOf', directory, id);
    void extra.close();
  }
};
