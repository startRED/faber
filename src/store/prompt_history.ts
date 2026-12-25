// The person's own prompts of the past, read when they press Up: only as many conversations as it takes.
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { byteLength } from '../lib/text.ts';
import type { Area } from '../shared/model.ts';
import { fault, plainId } from './fault.ts';
import { PROMPTS, PROMPT_BYTES, type StoreJobs } from './jobs.ts';

/** How much is read for one answer, however many conversations have nothing to give. */
const READ_LIMIT = 64 << 20;

/** The conversations by the time of their files, the newest first, after the open one. */
export const recentFiles = async (directory: string, open?: string): Promise<string[]> => {
  const names = await readdir(directory).catch(() => {
    throw fault('read');
  });
  const files: { id: string; at: number }[] = [];
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    const found = await stat(join(directory, name)).catch(() => undefined);
    if (found?.isFile()) files.push({ id: name.slice(0, -5), at: found.mtimeMs });
  }
  return files.sort((a, b) => Number(b.id === open) - Number(a.id === open) || b.at - a.at || (a.id < b.id ? -1 : 1)).map((f) => f.id);
};

export const promptHistoryOf = async (directory: string, jobs: Pick<StoreJobs, 'promptsOf'>, ids: Iterable<string>, area: Area, projectId?: string, signal?: AbortSignal): Promise<string[]> => {
  const history = new Set<string>();
  let bytes = 0;
  let budget = READ_LIMIT;
  for (const id of ids) {
    if (signal?.aborted || history.size === PROMPTS || budget <= 0 || bytes === PROMPT_BYTES) break;
    if (!plainId(id)) continue;
    const { read, prompts } = await jobs.promptsOf(directory, id, { area, ...(projectId === undefined ? {} : { projectId }), budget });
    budget -= read;
    for (const text of prompts) {
      const length = byteLength(text);
      if (history.size === PROMPTS) break;
      if (history.has(text) || bytes + length > PROMPT_BYTES) continue;
      bytes += length;
      history.add(text);
    }
  }
  return signal?.aborted ? [] : [...history];
};
