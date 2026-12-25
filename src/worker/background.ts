// The worker of src/lib/background.ts: its thread is behind everything else for the processor and the disk, so work nobody
// waits for never slows what the person does.
import { backgroundThread } from '../native/index.ts';
import { answerJobs } from './answer.ts';
import { onThisThread } from './on_thread.ts';
import { BACKGROUND_JOBS } from './background_jobs.ts';

onThisThread();
try {
  backgroundThread();
} catch {
  // Where the system has no such mode the work is done all the same.
}
answerJobs(BACKGROUND_JOBS);
