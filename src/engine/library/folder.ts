// Where a conversation works, without making anything: what `@` lists and where its delivered files are looked for.
import { join } from 'node:path';
import type { Services } from '../../contract/ports.ts';
import type { Read } from '../../contract/state.ts';

/** A missing project gives undefined, a refused copy gives null. */
export const folderOf = async (s: Services, c: Pick<Read, 'id' | 'area' | 'projectId' | 'copy' | 'workingFolder'>): Promise<string | null | undefined> => {
  if (c.area === 'chat') return c.workingFolder ?? join(s.chatDir, c.id);
  const project = s.store.projects.now().find((p) => p.id === c.projectId);
  return project && (c.copy ? s.copies.folder(c.id, c.copy) : project.path);
};

/** Checked like a launch checks it: a link put there since may lead somewhere that is not allowed. */
export async function checked(s: Services, folder: string | null | undefined, file?: string): Promise<string | undefined> {
  if (folder == null) return undefined;
  const late = Promise.withResolvers<undefined>();
  const cancel = s.clock.after(10_000, () => late.resolve(undefined));
  try {
    const check = file === undefined ? s.workers.run('checkedFolder', folder) : s.workers.run('insideFolder', folder, file);
    return (await Promise.race([check, late.promise])) ?? undefined;
  } finally {
    cancel();
  }
}
