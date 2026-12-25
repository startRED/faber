// When a conversation closes: the notes that name a file which is gone say so, and those whose file came back stop saying it.
import type { KeptDecision } from '../../shared/kept.ts';
import type { MemoryEntry, MemoryFile } from '../../shared/store.ts';
import { Fail } from '../../shared/failure.ts';
import { type NoteMarks, namesIn } from './edit.ts';
import { STALE } from './entries.ts';
import { Project, holdsFile, isReference } from './folder.ts';
import { type MovedKept, keptMatches, keptOf } from './kept.ts';
import { listFaber } from './scan.ts';

/** How many names one closing checks. */
const MAX_PROBES = 200;
const wordsOf = (entry: MemoryEntry): string => entry.body ?? entry.text;

/** What the files of one note say. */
export interface StaleNote extends NoteMarks {
  /** The records that need no new words in the note: those of the person's own, which are never rewritten. */
  told: MovedKept[];
  /** The records that follow each of `marks`. */
  moved: MovedKept[][];
}

/** Checks the files the notes name. Nothing is written: `refreshStale` does it, a note at a time. */
export const staleNotes = async (path: string, records: readonly KeptDecision[]): Promise<StaleNote[]> => {
  using project = await Project.open(path);
  const identity = await project.identity();
  const { files } = await listFaber(path);
  const kept = [...records];
  // The same words twice, once the person's and once the AI's, must not move the person's record.
  const own = files
    .flatMap((file) => file.entries)
    .filter((entry) => entry.author === 'person' && entry.body !== undefined)
    .map((entry) => keptOf(entry.body!))
    .filter((item) => kept.some((record) => keptMatches(record, item)));
  let left = MAX_PROBES;

  /** What each entry's files say, while there are checks left. */
  const probe = async (file: MemoryFile): Promise<[MemoryEntry, boolean][]> => {
    const found: [MemoryEntry, boolean][] = [];
    for (const entry of file.entries) {
      const names = namesIn(wordsOf(entry)).filter(isReference);
      if (names.length > left) break;
      left -= names.length;
      if (!names.length) continue;
      let gone = false;
      for (const name of names) gone ||= !(await holdsFile(project, name));
      found.push([entry, gone]);
    }
    return found;
  };
  const settle = (note: StaleNote, entry: MemoryEntry, gone: boolean): void => {
    const body = wordsOf(entry);
    const old = keptOf(body);
    const plain = body.endsWith(STALE) ? body.slice(0, -STALE.length) : body;
    const next = own.some((item) => keptMatches(item, old)) ? body : gone ? plain + STALE : plain;
    const moved: MovedKept[] = [];
    for (const [i, record] of kept.entries()) {
      if (!keptMatches(record, old)) continue;
      const held = typeof record === 'string' ? undefined : record.files;
      kept[i] = { ...keptOf(next), ...(held?.length ? { files: held } : {}), ...(gone ? { stale: true } : {}) };
      moved.push([record, kept[i]]);
    }
    if (next === body) return void note.told.push(...moved);
    note.marks.push({ start: entry.start, end: entry.end, text: next + entry.text.slice(body.length) });
    note.moved.push(moved);
  };

  const notes: StaleNote[] = [];
  for (const file of files) {
    if (file.path === '.faber/rules.md' || file.path.startsWith('.faber/tasks/') || !file.revision.startsWith(`${identity}:`)) continue;
    const note: StaleNote = { path: file.path, revision: file.revision, marks: [], told: [], moved: [] };
    // From the end, so the places of the entries above stay true.
    for (const [entry, gone] of (await probe(file)).reverse()) settle(note, entry, gone);
    if (note.marks.length || note.told.length) notes.push(note);
    if (left === 0) break;
  }
  return notes;
};

/** Where the notes are read and written: the engine does both off its own loop. */
export interface StaleWork {
  find(): Promise<StaleNote[]>;
  /** `markNote`: how many of the note's marks were written. */
  mark(note: NoteMarks): Promise<number>;
  /** The records that follow what a note says now. */
  move(moved: readonly MovedKept[]): Promise<unknown>;
}
/**
 * Marks what changed, one write a note, and tells the records right after each. It stops between two notes when `stop` says
 * so; the next closing goes on.
 */
export const refreshStale = async ({ find, mark, move }: StaleWork, stop?: AbortSignal): Promise<void> => {
  for (const { path, revision, marks, told, moved } of (await unlessStopped(find(), stop)) ?? []) {
    if (stop?.aborted) return;
    let done = 0;
    try {
      if (marks.length) done = await mark({ path, revision, marks });
    } catch (e) {
      // Someone else changed it: their words win.
      if (!(e instanceof Fail)) throw e;
    }
    const all = [...told, ...moved.slice(0, done).flat()];
    if (all.length) await move(all);
  }
};
/** The answer, or undefined once `stop` says so: looking writes nothing, so nobody waits for its end. */
const unlessStopped = async <T>(work: Promise<T>, stop?: AbortSignal): Promise<T | undefined> => {
  const stopped = Promise.withResolvers<undefined>();
  const end = (): void => stopped.resolve(undefined);
  stop?.addEventListener('abort', end);
  if (stop?.aborted) end();
  try {
    return await Promise.race([work, stopped.promise]);
  } finally {
    stop?.removeEventListener('abort', end);
  }
};
