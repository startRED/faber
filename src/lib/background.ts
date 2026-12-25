// Threads at the system's background priority, as the first engine had: one for each kind of work, so a large removal never
// holds a measure the person asked for. Each starts with its first job and ends after a few quiet seconds, so an idle Faber
// has none.
import type { BackgroundJobs } from '../worker/background_jobs.ts';
import { workers, type WorkersOf } from './workers.ts';

export type BackgroundWork = 'index' | 'storage' | 'sweep';
/** Long enough for the next job of the same work, short enough to give the memory back at once. */
const QUIET_MS = 5_000;

const threads = new Map<BackgroundWork, WorkersOf<BackgroundJobs>>();
export const background = (work: BackgroundWork): WorkersOf<BackgroundJobs> => {
  let thread = threads.get(work);
  if (!thread) threads.set(work, (thread = workers<BackgroundJobs>(new URL('../worker/background.ts', import.meta.url), QUIET_MS)));
  return thread;
};
/** Cuts what runs. */
export const closeBackground = async (): Promise<void> => void (await Promise.all([...threads.values()].map((thread) => thread.close())));
