// The work that runs off the engine's loop, by name. A job takes and answers plain values, holds no state between calls,
// and answers less than it reads: a value that crosses back is copied, which costs about as much as parsing it did.
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

export const JOBS = {
  /** SHA-256 of a file, in hexadecimal. */
  hashFile: async (path: string): Promise<string> => createHash('sha256').update(await readFile(path)).digest('hex'),
  /** The text of a large JSON value; for a small one the copy across costs more than it saves. */
  stringify: (value: unknown): string => JSON.stringify(value) ?? 'null',
};
export type Jobs = typeof JOBS;
export type JobName = keyof Jobs;
