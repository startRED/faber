// Which of the project's own notes are over their size, and what is still there of the decisions the person kept, for the
// worker: it answers the few facts a fold needs, never the notes.
import type { KeptDecision } from '../../shared/kept.ts';
import { presentKept } from './kept.ts';
import { type NotesState, notesState } from './notes_map.ts';
import { listFaber } from './scan.ts';

export interface OverNote {
  readonly path: string;
  readonly size: number;
  readonly target: number;
}
export interface FoldState {
  readonly over: readonly OverNote[];
  /** What the person approved and the notes still say; undefined when they were read only in part. */
  readonly kept?: readonly KeptDecision[] | undefined;
  /** The same for what each earlier fold had to keep. */
  readonly present: readonly (readonly KeptDecision[] | undefined)[];
  /** How the notes connect; undefined when they were read only in part. */
  readonly notes?: NotesState | undefined;
}

/** The loose notes of `.faber/notes/` have no size to keep: nobody reads them all at once. */
export const foldState = async (folder: string, kept: readonly KeptDecision[], folded: readonly (readonly KeptDecision[])[]): Promise<FoldState> => {
  const list = await listFaber(folder);
  const over = list.files.flatMap(({ path, overLimit }) => {
    if (!overLimit || path.startsWith('.faber/notes/')) return [];
    const [size, target] = overLimit;
    return [{ path, size, target }];
  });
  const notes = list.incomplete ? undefined : await notesState(folder, list.files);
  return { over, kept: presentKept(list, kept), present: folded.map((before) => presentKept(list, before)), notes };
};
