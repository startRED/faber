// What the memory's commands share.
import type { Services } from '../../contract/ports.ts';
import { Fail } from '../../shared/failure.ts';
import type { Project } from '../../shared/model.ts';

export function projectOf({ projects }: Pick<Services, 'projects'>, id: string): Project {
  const project = projects.get(id);
  if (!project) throw new Fail('error.project.notFound');
  return project;
}

/** One line for the log about work nobody waits for: the error's key, never its words. */
export const reasonOf = (e: unknown): string => (e instanceof Fail ? e.key : 'unexpected');
