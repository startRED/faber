// Where a conversation works, without making anything: what `@` lists and where its delivered files are looked for.
import { join } from 'node:path';
import type { Services } from '../../contract/ports.ts';
import type { Read } from '../../contract/state.ts';
import { checkedFolder } from '../../store/permissions.ts';

/** A missing project gives undefined, a refused copy gives null. */
export const folderOf = (s: Services, c: Pick<Read, 'id' | 'area' | 'projectId' | 'copy' | 'workingFolder'>): string | null | undefined => {
  if (c.area === 'chat') return c.workingFolder ?? join(s.chatDir, c.id);
  const project = s.store.projects.now().find((p) => p.id === c.projectId);
  return project && (c.copy ? s.copies.folder(c.id, c.copy) : project.path);
};

/** Checked like a launch checks it: a link put there since may lead somewhere that is not allowed. */
export const checked = async (folder: string | null | undefined): Promise<string | undefined> => (folder == null ? undefined : ((await checkedFolder(folder)) ?? undefined));
