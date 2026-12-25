// What reads or parses a project's notes, for the worker: a repository brings its own notes, of any size and shape, and none
// may hold the engine. A job that writes runs inside `writing` of the engine's side, which orders it with the other writers.
import type { KeptDecision } from '../../shared/kept.ts';
import type { MemoryList } from '../../shared/store.ts';
import { type LearningRecords, keptForCard, markLearning, protectedRules, tasteForCard } from './card.ts';
import { apply, markNote, removes } from './edit.ts';
import { foldState } from './fold.ts';
import { markKept, upgradeKept } from './kept.ts';
import { list, listFaber } from './scan.ts';
import { staleNotes } from './stale.ts';

/** The project's notes with what the person approved of each, and the records of an older Faber in their whole form. */
const projectNotes = async (path: string, kept: readonly KeptDecision[], learned: LearningRecords): Promise<{ found: MemoryList; upgraded: KeptDecision[] }> => {
  const found = await list(path);
  const upgraded = upgradeKept(found, kept);
  markKept(found, kept);
  markLearning(found, learned);
  return { found, upgraded };
};
/** Faber's own notes alone, with what the person approved of each. */
export const faberNotes = async (path: string, kept: readonly KeptDecision[], learned: LearningRecords): Promise<MemoryList> => {
  const found = await listFaber(path);
  markKept(found, kept);
  markLearning(found, learned);
  return found;
};

export const NOTE_JOBS = { projectNotes, foldState, staleNotes, markNote, applyEdit: apply, removedReview: removes, keptForCard, protectedRules, tasteForCard };
