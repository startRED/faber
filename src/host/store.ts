// The store with everything it calls and other files own, and its long reads on the worker thread.
import { sanitized } from '../store/auto_learned.ts';
import { STORE_JOBS, type StoreJobs } from '../store/jobs.ts';
import { trim } from '../store/lessons.ts';
import { forget } from '../store/method_log.ts';
import { load } from '../store/project_budget.ts';
import { type AdoptedTasks, readAdoptedSource, readAdoptedTasks } from '../store/project_memory/adopted.ts';
import { refreshCached } from '../store/project_rules.ts';
import { openStore, type Store, type StoreParts } from '../store/store.ts';
import type { Workers } from '../lib/workers.ts';

type Facts = Awaited<ReturnType<typeof refreshCached>>['facts'];
export type HostStore = Store<Facts, AdoptedTasks>;

const parts: StoreParts<Facts, AdoptedTasks> = {
  checkBudgets: (ledger) => void load(ledger),
  // contract-request: `sanitize` of src/store/ledger.ts, still on ts/permissions. Nothing here reads or changes the ledger
  // before the routing module, which must not be connected without it.
  sanitizeLedger: (ledger) => ledger,
  sanitizedLearned: sanitized,
  forgetMethods: forget,
  trimLessons(lessons) {
    const kept = [...lessons];
    trim(kept);
    return kept;
  },
  refreshRules: refreshCached,
  readAdoptedSource,
  readAdoptedTasks,
};

/** Every read of a whole conversation for search leaves the loop free. */
const onWorker = (pool: Workers): StoreJobs =>
  Object.fromEntries((Object.keys(STORE_JOBS) as (keyof StoreJobs)[]).map((name) => [name, (...args: never) => pool.run(name, ...(args as Parameters<StoreJobs[typeof name]>))])) as unknown as StoreJobs;

export const hostStore = (dataDir: string, pool: Workers): Promise<HostStore> => openStore(dataDir, { parts, jobs: onWorker(pool) });
