// What reads or parses a project's notes, for the worker: a repository brings its own notes, of any size and shape, and none
// may hold the engine. A job that writes runs inside `writing` of the engine's side, which orders it with the other writers.
import type { KeptDecision } from '../../shared/kept.ts';
import type { AtlasNote } from '../../shared/engine.ts';
import type { MemoryList } from '../../shared/store.ts';
import { type LearningRecords, keptForCard, markLearning, protectedRules, tasteForCard } from './card.ts';
import { apply, markNote, removes } from './edit.ts';
import { foldState } from './fold.ts';
import { markKept, upgradeKept } from './kept.ts';
import { notesState } from './notes_map.ts';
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

/** The notes with their words, for the map of the project, and where its own documentation opens. */
const atlasNotes = async (path: string): Promise<{ notes: AtlasNote[]; own?: string }> => {
  const { files } = await listFaber(path);
  const state = await notesState(path, files);
  const words = new Map(files.map((file) => [file.path, file.entries.map((entry) => entry.text).join('\n\n')]));
  return { ...state, notes: state.notes.map((note) => ({ ...note, text: words.get(note.path) ?? '' })) };
};

export const NOTE_JOBS = { projectNotes, atlasNotes, foldState, notesState, staleNotes, markNote, applyEdit: apply, removedReview: removes, keptForCard, protectedRules, tasteForCard };
