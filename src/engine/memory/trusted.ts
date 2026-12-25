// What the memory asks of the store and of the project's own skills beyond the contract as it stands.
import type { Services } from '../../contract/ports.ts';
import { Fail } from '../../shared/failure.ts';
import type { Project } from '../../shared/model.ts';
import type { ProjectSkillList } from '../../shared/projects.ts';
import type { Store } from '../../store/store.ts';
import type { SkillRecords } from '../../store/trust.ts';

/** The store with the person's approvals. */
// contract-request: `Services.store` as the whole store of src/store/store.ts, whose approvals the short form leaves out.
export const trusted = ({ store }: Pick<Services, 'store'>): Store => store as Store;

/** Reads and writes the folders of a project's own skills. */
// contract-request: src/projects/project_skills.ts of the lane tools, with these names; `memory.ts` hands it over once it exists.
export interface ProjectSkillFiles {
  list(folder: string, kept: SkillRecords): Promise<ProjectSkillList>;
  /** The hash `write` answers for these three, with nothing written. */
  writtenHash(name: string, description: string, text: string): string;
  write(folder: string, name: string, description: string, text: string): Promise<string>;
  remove(folder: string, name: string): Promise<void>;
}

export function projectOf({ projects }: Pick<Services, 'projects'>, id: string): Project {
  const project = projects.get(id);
  if (!project) throw new Fail('error.project.notFound');
  return project;
}

/** One line for the log about work nobody waits for: the error's key, never its words. */
export const reasonOf = (e: unknown): string => (e instanceof Fail ? e.key : 'unexpected');
