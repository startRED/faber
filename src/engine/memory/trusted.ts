// What the memory asks of the store beyond the contract as it stands.
import type { Services } from '../../contract/ports.ts';
import { Fail } from '../../shared/failure.ts';
import type { Project } from '../../shared/model.ts';
import { isFault } from '../../store/fault.ts';
import type { Store } from '../../store/store.ts';

/** The store with the person's approvals. */
// contract-request: `Services.store` as the whole store of src/store/store.ts, whose approvals the short form leaves out.
export const trusted = ({ store }: Pick<Services, 'store'>): Store => store as Store;

export function projectOf({ projects }: Pick<Services, 'projects'>, id: string): Project {
  const project = projects.get(id);
  if (!project) throw new Fail('error.project.notFound');
  return project;
}

/**
 * Work over the decisions the person kept. When their record is damaged it is set aside first, the person hears of it, and the work
 * is done once more, over none.
 */
export async function overDecisions<T>(s: Pick<Services, 'store' | 'tell' | 'log'>, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    if (!isFault(e, 'corrupt')) throw e;
    if (await trusted(s).setDecisionsAside()) {
      s.log('the record of kept decisions was damaged and is set aside');
      s.tell({ type: 'saveFailed', key: 'error.memory.approvalsDamaged' });
    }
    return work();
  }
}

/** One line for the log about work nobody waits for: the error's key, never its words. */
export const reasonOf = (e: unknown): string => (e instanceof Fail ? e.key : 'unexpected');
