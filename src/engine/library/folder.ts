// Where a conversation works, without making anything: what `@` lists and where its delivered files are looked for.
import { join } from 'node:path';
import { workers, type Workers } from '../../lib/workers.ts';
import type { Services } from '../../contract/ports.ts';
import type { Read } from '../../contract/state.ts';

/** A missing project gives undefined, a refused copy gives null. */
export const folderOf = async (s: Services, c: Pick<Read, 'id' | 'area' | 'projectId' | 'copy' | 'workingFolder'>): Promise<string | null | undefined> => {
  if (c.area === 'chat') return c.workingFolder ?? join(s.chatDir, c.id);
  const project = s.store.projects.now().find((p) => p.id === c.projectId);
  return project && (c.copy ? s.copies.folder(c.id, c.copy) : project.path);
};

// A disconnected drive must not hold up the worker that saves conversations.
export async function folderJob<T>(s: Services, check: (pool: Workers) => Promise<T>): Promise<T | undefined> {
  if (s.folderWorker === null) return undefined;
  const pool = (s.folderWorker ??= workers());
  const late = Promise.withResolvers<undefined>();
  const cancel = s.clock.after(10_000, () => {
    late.resolve(undefined);
    if (s.folderWorker !== pool) return;
    delete s.folderWorker;
    void pool.close().catch(() => {});
  });
  try {
    const result = await Promise.race([check(pool), late.promise]);
    return s.folderWorker === pool ? result : undefined;
  } catch (error) {
    if (s.folderWorker === pool) throw error;
    return undefined;
  } finally {
    cancel();
  }
}

/** Checked like a launch checks it: a link put there since may lead somewhere that is not allowed. */
export async function checked(s: Services, folder: string | null | undefined, file?: string): Promise<string | undefined> {
  if (folder == null) return undefined;
  if (file !== undefined) return folderJob(s, (pool) => pool.run('insideFolder', folder, file));
  return (await folderJob(s, (pool) => pool.run('checkedFolder', folder))) ?? undefined;
}
