// The store with the one thing it calls that another file owns, and its long reads on the worker thread.
import { sanitizeLedger } from '../store/ledger.ts';
import { STORE_JOBS, type StoreJobs } from '../store/jobs.ts';
import { openStore, type Store, type StoreParts } from '../store/store.ts';
import type { Workers } from '../lib/workers.ts';

export type HostStore = Store;

const parts: StoreParts = { sanitizeLedger };

/** Every read of a whole conversation for search leaves the loop free. */
const onWorker = (pool: Workers): StoreJobs =>
  Object.fromEntries((Object.keys(STORE_JOBS) as (keyof StoreJobs)[]).map((name) => [name, (...args: never) => pool.run(name, ...(args as Parameters<StoreJobs[typeof name]>))])) as unknown as StoreJobs;

export const hostStore = (dataDir: string, pool: Workers): Promise<HostStore> => openStore(dataDir, { parts, jobs: onWorker(pool) });
