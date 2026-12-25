// The work that runs off the engine's loop, by name. A job takes and answers plain values, holds no state between calls,
// and answers less than it reads: a value that crosses back is copied, which costs about as much as parsing it did.
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { roomsOf } from '../engine/rooms.ts';
import { exportJob } from '../store/export.ts';
import { STORE_JOBS } from '../store/jobs.ts';
import { judgeRequest } from '../store/permissions/request.ts';
import { savedUsage } from '../store/usage_history.ts';

export const JOBS = {
  /** SHA-256 of a file, in hexadecimal. */
  hashFile: async (path: string): Promise<string> => createHash('sha256').update(await readFile(path)).digest('hex'),
  /** The text of a large JSON value; for a small one the copy across costs more than it saves. Never one
   *  a codec wrote: its exact numbers do not survive the way across. */
  stringify: (value: unknown): string => JSON.stringify(value) ?? 'null',
  /** The usage counters of one saved conversation. */
  savedUsage,
  /** The words, matches and prompts of one saved conversation. */
  ...STORE_JOBS,
  /** One saved conversation as Markdown. In a thread of its own: `exportConversation`. */
  exportJob,
  /** Whether a long request of an AI must be refused. In a thread of its own: `store/permissions/request.ts`. */
  judgeRequest,
  /** The rooms of a project's folder, whose every source file is read and taken apart. */
  rooms: roomsOf,
};
export type Jobs = typeof JOBS;
export type JobName = keyof Jobs;
