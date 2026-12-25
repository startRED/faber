// The store with the rules of the ledger it reads, and its long reads on the worker thread.
import { STORE_JOBS, type StoreJobs } from '../store/jobs.ts';
import { ledgerRules } from '../store/ledger.ts';
import { openStore, type Store, type StoreParts } from '../store/store.ts';
import type { Workers } from '../lib/workers.ts';

export type HostStore = Store;

const parts: StoreParts = {
  // The check comes first: a day that is no whole number means the file is damaged, and it must not be cleaned away.
  sanitizeLedger(ledger) {
    ledgerRules.checkBudgets(ledger);
    return ledgerRules.sanitizeLedger(ledger);
  },
};

/** Every read of a whole conversation for search leaves the loop free. */
const onWorker = (pool: Workers): StoreJobs =>
  Object.fromEntries((Object.keys(STORE_JOBS) as (keyof StoreJobs)[]).map((name) => [name, (...args: never) => pool.run(name, ...(args as Parameters<StoreJobs[typeof name]>))])) as unknown as StoreJobs;

export const hostStore = (dataDir: string, pool: Workers): Promise<HostStore> => openStore(dataDir, { parts, jobs: onWorker(pool) });
