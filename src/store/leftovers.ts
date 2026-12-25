// What an engine that was cut leaves in the data folder: files that were to replace others, and the parts of conversations
// whose deletion did not end. Only for who claimed the folder: another engine's work under way looks the same.
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { isTemporary } from '../lib/files.ts';
import { sweep } from './records.ts';

/** The names of the folders in `folder`, links left out, once its own leftovers are gone. */
const cleaned = async (folder: string): Promise<string[]> => {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) if (entry.isFile() && isTemporary(entry.name)) await rm(join(folder, entry.name), { force: true }).catch(() => {});
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
};

export const removeLeftovers = async (dataDir: string, conversations: string): Promise<void> => {
  for (const name of await cleaned(dataDir)) if (name !== conversations) await cleaned(join(dataDir, name));
  const directory = join(dataDir, conversations);
  for (const name of await cleaned(directory)) {
    if (!name.endsWith('.parts')) continue;
    await sweep(directory, name.slice(0, -'.parts'.length));
    await cleaned(join(directory, name));
  }
};
