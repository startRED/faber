// What the memory's commands share.
import type { Services } from '../../contract/ports.ts';
import { Fail } from '../../shared/failure.ts';
import type { Project } from '../../shared/model.ts';
import { isFault } from '../../store/fault.ts';

export function projectOf({ projects }: Pick<Services, 'projects'>, id: string): Project {
  const project = projects.get(id);
  if (!project) throw new Fail('error.project.notFound');
  return project;
}

/**
 * Work over the decisions the person kept. When their record is damaged it is set aside first, the person hears of it, and the work
 * is done once more, over none.
 */
export async function overDecisions<T>(s: Pick<Services, 'store' | 'tell' | 'log'>, work: () => Promise<T>, active?: () => boolean): Promise<T> {
  try {
    return await work();
  } catch (e) {
    if (!isFault(e, 'corrupt') || active?.() === false) throw e;
    if (await s.store.setDecisionsAside(active)) {
      s.log('the record of kept decisions was damaged and is set aside');
      s.tell({ type: 'saveFailed', key: 'error.memory.approvalsDamaged' });
    }
    if (active?.() === false) throw e;
    return work();
  }
}

/** One line for the log about work nobody waits for: the error's key, never its words. */
export const reasonOf = (e: unknown): string => (e instanceof Fail ? e.key : 'unexpected');
