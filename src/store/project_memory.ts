// The notes a project keeps for its AIs: `.faber/*.md` and the instruction files of the CLIs, read and edited entry by entry.
// No profile of a CLI, no import and no link inside a project is ever followed. The parts are in project_memory/.
import { withoutLast } from '../lib/text.ts';
import { Project, holdsFile, orNone, plainRelative } from './project_memory/folder.ts';

export { revision } from '../lib/ids.ts';
export { ADOPTED_MAX_BYTES, type AdoptedTasks, faberFileHash, hasNotesIndex, readAdoptedSource, readAdoptedTasks, readSources } from './project_memory/adopted.ts';
export { type LearningRecords, appendApproved, keptForCard, keptProtected, markLearning, tasteForCard } from './project_memory/card.ts';
export { type RemovedReview, apply, edit, learningAt, markNote, removes } from './project_memory/edit.ts';
export { STALE } from './project_memory/entries.ts';
export { MAX_BYTES } from './project_memory/folder.ts';
export { type FollowUp, followUpReady, readyFollowUps, removeFollowUp, taskFile, writeFollowUp } from './project_memory/follow_up.ts';
export { type MovedKept, keptMatches, keptOf, markKept, moveKept, presentKept, upgradeKept } from './project_memory/kept.ts';
export { list, listFaber } from './project_memory/scan.ts';
export { INDEX as NOTES_INDEX, type NotesState, mapOf, notesAbout, notesState, topicOf } from './project_memory/notes_map.ts';
export { type StaleWork, refreshStale, staleNotes } from './project_memory/stale.ts';
export { writeFaberFile, writing } from './project_memory/write.ts';

/**
 * Whether a relative path names a file or folder of the project. A link, a private folder, a credential file or a path that
 * leaves the project is a no: a lesson may cite only what is there.
 */
export const existsInside = async (path: string, relative: string): Promise<boolean> => {
  const name = withoutLast(relative, '/');
  using project = await orNone(Project.open(path));
  if (!project || !plainRelative(name)) return false;
  if (await holdsFile(project, name)) return true;
  using dir = project.private(name) ? undefined : await orNone(project.dir.under(name));
  return dir !== undefined;
};
