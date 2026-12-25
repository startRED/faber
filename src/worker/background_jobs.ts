// The work nobody waits for, or that may take its time: src/worker/background.ts does it at the system's background priority.
// As in jobs.ts, each takes and answers plain values. Each loads its own modules when it is first asked: a thread of
// `lib/background.ts` does one kind of work, and all of them together weigh twice what one needs.
import { removeTreeNow } from '../native/index.ts';
import type { PlannedMove } from '../projects/tools/moving.ts';
import type { Words } from '../store/jobs.ts';
import type { StorageUsage } from '../shared/store.ts';

export const BACKGROUND_JOBS = {
  /** The words of one saved conversation, for the search index. */
  wordsOf: async (directory: string, id: string): Promise<Words | undefined> => (await import('../store/jobs.ts')).STORE_JOBS.wordsOf(directory, id),
  /** `projects`: the project of each conversation in memory; the others say it in their file. */
  measureStorage: async (dataDir: string, projects: ReadonlyMap<string, string>): Promise<StorageUsage> =>
    (await import('../store/storage.ts')).measure(dataDir, (id) => projects.get(id)),
  plannedMove: async (data: string, target?: string): Promise<PlannedMove[]> => (await import('../projects/tools/moving.ts')).plan(data, target),
  oldToolBytes: async (data: string): Promise<number | undefined> => (await import('../projects/tools/moving.ts')).oldBytes(data),
  heldToolBytes: async (data: string): Promise<number | undefined> => (await import('../projects/tools/moving.ts')).heldBytes(data),
  removeOldTools: async (data: string): Promise<void> => (await import('../projects/tools/moving.ts')).removeOld(data),
  /** Deletes a folder without going through a link in it, as `removeTree` of the addon does. */
  removeTree: (path: string): void => removeTreeNow(path),
};
export type BackgroundJobs = typeof BACKGROUND_JOBS;
