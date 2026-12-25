// The notes a project keeps, as the Memory screen shows and edits them, with what the person approved of each.
import { isDeepStrictEqual } from 'node:util';
import type { Services } from '../../contract/ports.ts';
import { Fail } from '../../shared/failure.ts';
import type { MemoryEdit, MemoryList } from '../../shared/store.ts';
import { type RemovedReview, apply, keptMatches, list, markKept, markLearning, refreshStale, removes, upgradeKept } from '../../store/project_memory.ts';
import { projectOf, reasonOf, trusted } from './trusted.ts';

export async function projectMemory(s: Services, id: string): Promise<MemoryList> {
  const store = trusted(s);
  const found = await list(projectOf(s, id).path);
  const kept = await store.decisions.read(id);
  const upgraded = upgradeKept(found, kept);
  if (!isDeepStrictEqual(upgraded, kept)) await store.migrateKeptDecisions(id, kept, upgraded);
  markKept(found, kept);
  markLearning(found, await store.approvedLearning(id));
  return found;
}

/** Takes away the review of words an edit removes. Nothing is written when no record is about them. */
async function forget(s: Services, id: string, gone: RemovedReview): Promise<void> {
  const store = trusted(s);
  if ('kind' in gone) return store.revokeLearning(id, gone.kind, gone.hash);
  const kept = await store.decisions.checked(id);
  const left = kept.filter((record) => !keptMatches(record, gone.decision));
  if (left.length !== kept.length && !(await store.migrateKeptDecisions(id, kept, left))) throw new Fail('error.memory.write');
}

/**
 * Keeping writes nothing to the project: the person's review is stored with Faber, out of an agent's reach (R16). Words an
 * edit takes away lose their review first: a failed revocation keeps the text, and one whose write then fails only leaves the
 * words "not reviewed".
 */
export async function editProjectMemory(s: Services, id: string, edit: MemoryEdit): Promise<void> {
  const store = trusted(s);
  const { path } = projectOf(s, id);
  const gone = await removes(path, edit);
  if (gone) await forget(s, id, gone);
  const record = await apply(path, edit);
  if (record) await store.keepDecision(id, record, (await store.projects.checked()).map((project) => project.id));
}

/** Marks the notes about files that are gone, after a conclusion. The person's own words are never rewritten. */
export async function refreshNotes(s: Services, conversation: string): Promise<void> {
  const c = s.conversations.get(conversation);
  const project = c?.area === 'project' && c.projectId !== undefined ? s.projects.get(c.projectId) : undefined;
  if (!project) return;
  const store = trusted(s);
  try {
    // A damaged approval file must never make the person's recorded words look like an agent's proposal.
    const kept = await store.decisions.checked(project.id);
    const updated = structuredClone([...kept]);
    await refreshStale(project.path, updated);
    if (!isDeepStrictEqual(updated, kept)) await store.migrateKeptDecisions(project.id, kept, updated);
  } catch (e) {
    s.log(`the notes were not looked at again: ${reasonOf(e)}`);
  }
}
