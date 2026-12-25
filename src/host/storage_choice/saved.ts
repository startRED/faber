// Reading the small JSON files Faber saved, for the storage choice. Also what its worker job runs.
import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { validId } from '../../lib/ids.ts';
import { pathWithin, sameFolder } from '../../projects/project/git.ts';
import { realPath } from '../../projects/project/lease.ts';
import { externalRootName } from '../../store/storage.ts';

const accepted = (path: string): Promise<boolean> => realPath(path).then(() => true, () => false);

export const entries = async (folder: string): Promise<string[]> => {
  if (!(await accepted(folder))) return [];
  const found = await readdir(folder, { withFileTypes: true }).catch(() => []);
  return found.filter((entry) => entry.isFile() && entry.name.endsWith('.json')).map((entry) => join(folder, entry.name));
};
export const jsonOf = async (path: string, limit: number): Promise<unknown> => {
  if (!(await accepted(path)) || (await stat(path)).size > limit) return undefined;
  return JSON.parse(await readFile(path, 'utf8')) as unknown;
};

/** And the places of existing copies, from the paths their conversations saved. */
export async function copyRoots(data: string): Promise<string[]> {
  const found: string[] = [];
  for (const path of await entries(join(data, 'conversations'))) {
    const record = (await jsonOf(path, 512 * 1024 * 1024).catch(() => undefined)) as { id?: unknown; copy?: { path?: unknown } | null } | undefined;
    const id = record?.id;
    const copy = record?.copy?.path;
    if (typeof id !== 'string' || typeof copy !== 'string' || basename(path, '.json') !== id || !validId(id)) continue;
    const root = dirname(dirname(copy));
    if (externalRootName(root) && !pathWithin(root, data) && sameFolder(join(root, 'copies', id), copy)) found.push(root);
  }
  return found;
}
