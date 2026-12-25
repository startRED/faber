// The store with the one thing it calls that another file owns, and its long reads on the worker thread.
import type { FileHandle } from 'node:fs/promises';
import { sanitizeLedger } from '../store/ledger.ts';
import { STORE_JOBS, type StoreJobs } from '../store/jobs.ts';
import { openStore, type Store, type StoreParts } from '../store/store.ts';
import type { Workers } from '../lib/workers.ts';

export type HostStore = Store;

const parts: StoreParts = { sanitizeLedger };

/** Every read of a whole conversation for search leaves the loop free. The index too is made at normal priority, unlike in the
 * first engine: behind everything else it did not end while a build kept every processor busy, and search found only part. */
const onWorker = (pool: Workers): StoreJobs =>
  Object.fromEntries((Object.keys(STORE_JOBS) as (keyof StoreJobs)[]).map((name) => [name, (...args: never) => pool.run(name, ...(args as Parameters<StoreJobs[typeof name]>))])) as unknown as StoreJobs;

/** `claim`: the folder is this engine's alone until it closes, and a second one is refused before it reads anything.
 * `claimed`: that claim, made already. */
export const hostStore = (dataDir: string, pool: Workers, { claim = false, claimed }: { claim?: boolean; claimed?: FileHandle } = {}): Promise<HostStore> =>
  openStore(dataDir, { parts, claim, jobs: onWorker(pool), ...(claimed ? { claimed } : {}) });
