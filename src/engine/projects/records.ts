// The list of projects on the disk, read and changed with the project's own words for each refusal.
import { isDeepStrictEqual } from 'node:util';
import type { Services } from '../../contract/ports.ts';
import { withoutFolderNow } from '../../core/model.ts';
import { Fail } from '../../shared/failure.ts';
import type { Project } from '../../shared/model.ts';
import type { KeptFile } from '../../store/kept.ts';

/** contract-request: `Services.store` as the whole store of src/store/store.ts, whose files also say when they cannot be read. */
export const projectsFile = ({ store }: Pick<Services, 'store'>): KeptFile<readonly Project[]> => store.projects as KeptFile<readonly Project[]>;

/** The list as last read, or null while the file cannot be read: grants and pauses are in it, so nobody may take it for an empty one. */
export function readable(s: Pick<Services, 'store'>): readonly Project[] | null {
  const file = projectsFile(s);
  // `now` also looks whether another program wrote the file.
  const list = file.now();
  try {
    file.inside.value();
    return list;
  } catch {
    return null;
  }
}

export const notFound = (): Fail => new Fail('error.project.notFound');
const found = (list: readonly Project[], id: string): Project => {
  const project = list.find((p) => p.id === id);
  if (!project) throw notFound();
  return project;
};
/** The record with the file read again if it changed. Throws the fault of a list that cannot be read. */
export const projectChecked = async (s: Pick<Services, 'store'>, id: string): Promise<Project> => found(await projectsFile(s).checked(), id);

/** Answers the record after the change, and whether it differs. The change runs with the file held, and may refuse. */
export async function changeProject(s: Pick<Services, 'store'>, id: string, change: (project: Project, all: readonly Project[]) => Project | Promise<Project>): Promise<{ project: Project; changed: boolean }> {
  let changed = false;
  const list = await projectsFile(s).change(async (all) => {
    const before = found(all, id);
    const after = withoutFolderNow(await change(before, all));
    changed = !isDeepStrictEqual(after, before);
    return changed ? all.map((p) => (p === before ? after : p)) : all;
  });
  return { project: found(list, id), changed };
}
