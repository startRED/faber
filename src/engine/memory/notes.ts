// The notes a project keeps, as the Memory screen shows and edits them, with what the person approved of each.
import { isDeepStrictEqual } from 'node:util';
import type { Services } from '../../contract/ports.ts';
import { Fail } from '../../shared/failure.ts';
import type { MemoryEdit, MemoryList } from '../../shared/store.ts';
import { type RemovedReview, type StaleWork, keptMatches, moveKept, refreshStale, writing } from '../../store/project_memory.ts';
import type { WithTakenBack } from '../sessions.ts';
import { overDecisions, projectOf, reasonOf, trusted } from './trusted.ts';

// The notes come with the repository, so all their reading is the worker's; the writes are ordered here with the others.

export async function projectMemory(s: Services, id: string): Promise<MemoryList> {
  const store = trusted(s);
  const kept = await store.decisions.read(id);
  const { found, upgraded } = await s.workers.run('projectNotes', projectOf(s, id).path, kept, await store.approvedLearning(id));
  if (!isDeepStrictEqual(upgraded, kept)) await store.migrateKeptDecisions(id, kept, upgraded);
  return found;
}

/**
 * Takes away the review of words an edit removes, and answers how to give it back. Nothing is written when no record is about
 * them.
 */
async function forget(s: Services, id: string, gone: RemovedReview): Promise<() => Promise<unknown>> {
  const store = trusted(s);
  if ('kind' in gone) {
    const { kind, hash } = gone;
    const approved = (await store.approvedLearning(id))[kind]?.includes(hash);
    await store.revokeLearning(id, kind, hash);
    return async () => approved && store.keepLearning(id, kind, hash);
  }
  const kept = await overDecisions(s, () => store.decisions.checked(id));
  const left = kept.filter((record) => !keptMatches(record, gone.decision));
  if (left.length === kept.length) return async () => {};
  if (!(await store.migrateKeptDecisions(id, kept, left))) throw new Fail('error.memory.write');
  const taken = kept.filter((record) => !left.includes(record));
  return () => store.decisions.change(id, (now) => (isDeepStrictEqual(now, left) ? kept : [...now, ...taken]));
}

/**
 * Keeping writes nothing to the project: the person's review is stored with Faber, out of an agent's reach (R16). Words an
 * edit takes away lose their review first: a failed revocation keeps the text. One whose write then fails gives the review
 * back, since the words it is about still stand.
 */
export async function editProjectMemory(s: Services, id: string, edit: MemoryEdit): Promise<void> {
  // An edit may add what nobody may touch, or take it away.
  const { neverTouch } = s.sessions as Partial<WithTakenBack>;
  await (neverTouch ? neverTouch(id, () => applied(s, id, edit)) : applied(s, id, edit));
}
async function applied(s: Services, id: string, edit: MemoryEdit): Promise<void> {
  const store = trusted(s);
  const { path } = projectOf(s, id);
  const gone = await s.workers.run('removedReview', path, edit);
  const giveBack = gone && (await forget(s, id, gone));
  /** The words stand and their review does not: a rule in them protects nothing until the person keeps them again. */
  const unkept = (why: unknown): never => {
    s.log(`the review of a note was not saved: ${reasonOf(why)}`);
    throw new Fail('error.memory.keepAgain');
  };
  const record = await writing(() => s.workers.run('applyEdit', path, edit)).catch(async (e: unknown) => {
    await giveBack?.().catch(unkept);
    throw e;
  });
  if (!record) return;
  const keep = async (): Promise<void> => store.keepDecision(id, record, (await store.projects.checked()).map((project) => project.id));
  await overDecisions(s, keep).catch(unkept);
}

/** Marks the notes about files that are gone, after a conclusion. The person's own words are never rewritten. */
export async function refreshNotes(s: Services, conversation: string, stop: AbortSignal): Promise<void> {
  const c = s.conversations.get(conversation);
  const project = c?.area === 'project' && c.projectId !== undefined ? s.projects.get(c.projectId) : undefined;
  if (!project) return;
  const { decisions, decisionsLost } = trusted(s);
  try {
    // A damaged approval file must never make the person's recorded words look like an agent's proposal.
    const kept = await decisions.checked(project.id);
    if (await decisionsLost()) return;
    const work: StaleWork = {
      find: () => s.workers.run('staleNotes', project.path, kept),
      mark: (note) => writing(() => s.workers.run('markNote', project.path, note)),
      // What the person kept or took back meanwhile stands: only the records of marked words follow them.
      move: (moved) => decisions.change(project.id, (now) => moveKept(now, moved)),
    };
    await refreshStale(work, stop);
  } catch (e) {
    s.log(`the notes were not looked at again: ${reasonOf(e)}`);
  }
}
