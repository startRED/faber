// What an engine that was cut leaves in the data folder: files that were to replace others, and the parts of conversations
// whose deletion did not end. Only for who claimed the folder: another engine's work under way looks the same.
import { readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { isTemporary } from '../lib/files.ts';
import { sweep } from './records.ts';

/** What Faber 2.0 was writing when it was cut: one fixed name beside the file, which only its next save of that file replaces. */
const ofTwo = /\.jsonl?\.tmp$/;
const DAY = 24 * 60 * 60 * 1000;

/** The names of the folders in `folder`, links left out, once its own leftovers are gone. */
const cleaned = async (folder: string, now: number): Promise<string[]> => {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const path = join(folder, entry.name);
    // Never read: it may hold half a conversation, or one that was deleted since. A day, so nothing in use is ever touched.
    const old = async (): Promise<boolean> => ofTwo.test(entry.name) && now - (await stat(path)).mtimeMs > DAY;
    if (isTemporary(entry.name) || (await old().catch(() => false))) await rm(path, { force: true }).catch(() => {});
  }
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
};

export const removeLeftovers = async (dataDir: string, conversations: string, now: number): Promise<void> => {
  for (const name of await cleaned(dataDir, now)) if (name !== conversations) await cleaned(join(dataDir, name), now);
  await cleaned(join(dataDir, 'faber-trust', 'own-mcp'), now);
  const directory = join(dataDir, conversations);
  for (const name of await cleaned(directory, now)) {
    if (!name.endsWith('.parts')) continue;
    await sweep(directory, name.slice(0, -'.parts'.length));
    await cleaned(join(directory, name), now);
  }
};
