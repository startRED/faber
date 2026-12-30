// The folder where Node keeps the compiled scripts of this process (src/desktop/start.ts). It comes in a variable every Node
// program obeys, so it is taken out before any other program inherits it, and given again only to this process's own threads.
import type { WorkerOptions } from 'node:worker_threads';

let folder: string | undefined;

/** Before anything starts a program. */
export const takeCompiled = (env: NodeJS.ProcessEnv = process.env): void => {
  folder = env.NODE_COMPILE_CACHE;
  delete env.NODE_COMPILE_CACHE;
};

/** What a new thread is started with: it takes no part in the process's own cache unless told the folder. */
export const threadOptions = (): Pick<WorkerOptions, 'env'> => (folder ? { env: { ...process.env, NODE_COMPILE_CACHE: folder } } : {});
