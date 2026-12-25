// What the person changes in a note, and the review a change gives or takes away.
import type { KeptDecision } from '../../shared/kept.ts';
import type { LearningKind, MemoryEdit, MemoryEntry } from '../../shared/store.ts';
import { byteOrder } from '../../shared/codec/codec.ts';
import { revision } from '../../lib/ids.ts';
import { byteLength, isBlank, trim, trimEnd, withoutLineEnd } from '../../lib/text.ts';
import type { HeldFile } from '../../native/index.ts';
import { Fail } from '../../shared/failure.ts';
import { MAX_ENTRIES, STALE, entries, isDecisions, mark, source, unmarked } from './entries.ts';
import { CHANGED, MAX_BYTES, Project, READ, READ_ONLY, holdsFile, isReference, opened, orFail, privateRoots, readUpTo, refused, textOf } from './folder.ts';
import { keptOf } from './kept.ts';
import { codeSpans } from '../../lib/markdown.ts';
import { codexFile } from './scan.ts';
import { replaceNote, writing } from './write.ts';

/** Only these two notes of Faber's take an approved line, never a path someone names. */
export const LEARNING: Readonly<Record<LearningKind, { file: string; target: number }>> = {
  taste: { file: 'taste.md', target: 1024 },
  lessons: { file: 'lessons.md', target: 2048 },
};
export const learningAt = (path: string): LearningKind | undefined => (['taste', 'lessons'] as const).find((kind) => path === `.faber/${LEARNING[kind].file}`);

/** The names a text writes between backticks, with forward slashes. */
export const namesIn = (body: string): string[] => codeSpans(body).map((name) => name.replaceAll('\\', '/'));

/** The record of a decision the person keeps, with the files it names that are there; stale from the start when one is not. */
const keptItem = async (project: Project, body: string): Promise<KeptDecision> => {
  const files: string[] = [];
  let stale = trimEnd(body).endsWith(STALE);
  for (const name of [...new Set(namesIn(body))].sort(byteOrder)) {
    if (await holdsFile(project, name)) files.push(name);
    else stale ||= isReference(name);
  }
  return { ...keptOf(body), ...(files.length ? { files } : {}), ...(stale ? { stale } : {}) };
};

/** The new words with the line ends of the note, and the entry's own last one. */
const replacement = (bytes: Buffer, entry: MemoryEntry, text: string): string => {
  const old = bytes.toString('utf8', entry.start, entry.end);
  const first = /^[^\n]*\n/.exec(old)?.[0] ?? /^[^\n]*\n/.exec(bytes.toString('utf8'))?.[0];
  const words = text.replaceAll('\r\n', '\n').replaceAll('\n', first?.endsWith('\r\n') ? '\r\n' : '\n');
  return withoutLineEnd(words) + (/(?:\r\n?|\n)$/.exec(old)?.[0] ?? '');
};
const checkText = (text: string): void => {
  if (isBlank(text) || text.includes('\0') || byteLength(text) > MAX_BYTES) throw refused();
};
const entryOf = (bytes: Buffer, edit: Pick<MemoryEdit, 'start' | 'end'>): MemoryEntry => {
  textOf(bytes);
  const entry = entries(bytes, MAX_ENTRIES).find((e) => e.start === edit.start && e.end === edit.end);
  if (!entry) throw refused();
  return entry;
};
/** The bytes of the note as the person saw it. */
const seen = async (file: HeldFile, edit: Pick<MemoryEdit, 'revision'>, identity: string): Promise<Buffer> => {
  const bytes = await orFail(READ, readUpTo(file, MAX_BYTES));
  if (bytes.length > MAX_BYTES || `${identity}:${revision(bytes)}` !== edit.revision) throw new Fail(CHANGED);
  return bytes;
};
/** The note with other words in the place of an entry. */
const spliced = (bytes: Buffer, { start, end }: Pick<MemoryEdit, 'start' | 'end'>, words: string): Buffer =>
  Buffer.concat([bytes.subarray(0, start), Buffer.from(words), bytes.subarray(end)]);

export const editWith = (path: string, edit: MemoryEdit, places: readonly string[]): Promise<KeptDecision | undefined> =>
  writing(async () => {
    const from = edit.path === '.faber/rules.md' ? undefined : source(edit.path);
    if (!from) throw refused();
    using project = await Project.open(path, places);
    if (project.private(edit.path)) throw refused();
    const identity = await project.identity();
    if (!edit.revision.startsWith(`${identity}:`)) throw new Fail(CHANGED);
    return await project.beside(edit.path, async (dir, name) => {
      const bytes = await (async () => {
        using file = await opened(dir, name);
        if ((await orFail(READ, file.metadata())).readOnly && !edit.keep) throw new Fail(READ_ONLY);
        const folder = edit.path.slice(0, -name.length - 1);
        if (from === 'codex' && (await codexFile(project, dir, folder)) !== name) throw new Fail(CHANGED);
        return await seen(file, edit, identity);
      })();
      const entry = entryOf(bytes, edit);
      const recorded = isDecisions(edit.path);
      if (edit.keep) {
        const words = bytes.toString('utf8', entry.start, entry.end);
        const by = recorded ? mark(words) : undefined;
        if (!by) throw refused();
        return await keptItem(project, words.slice(0, by.open));
      }
      if (typeof edit.text === 'string') checkText(edit.text);
      const words = typeof edit.text === 'string' ? replacement(bytes, entry, edit.text) : '';
      const next = spliced(bytes, entry, words);
      const kind = learningAt(edit.path);
      const over = typeof edit.text === 'string' && !edit.overTarget && kind !== undefined && next.length > LEARNING[kind].target;
      if (next.length > MAX_BYTES || over) throw refused();
      await replaceNote(dir, name, next, edit.revision.slice(identity.length + 1));
      // Words the person wrote here and marked as theirs are recorded as theirs, like a Keep.
      const by = recorded ? mark(words) : undefined;
      return by?.author === 'person' ? await keptItem(project, words.slice(0, by.open)) : undefined;
    });
  });
/** Applies one change. For `keep` nothing is written: the answer is the decision's record, for Faber to store. */
export const apply = (project: string, edit: MemoryEdit): Promise<KeptDecision | undefined> => editWith(project, edit, privateRoots());
/** The new words of some entries of one note, the last entry first. */
export interface NoteMarks extends Pick<MemoryEdit, 'path' | 'revision'> {
  marks: (Pick<MemoryEdit, 'start' | 'end'> & { text: string })[];
}
/** Changes these entries in one write, as many as the note has room for. Answers how many. */
export const markNote = (path: string, { path: note, revision: expected, marks }: NoteMarks): Promise<number> =>
  writing(async () => {
    using project = await Project.open(path);
    if (project.private(note)) throw refused();
    const identity = await project.identity();
    return await project.beside(note, async (dir, name) => {
      const bytes = await (async () => {
        using file = await opened(dir, name);
        if ((await orFail(READ, file.metadata())).readOnly) throw new Fail(READ_ONLY);
        return await seen(file, { revision: expected }, identity);
      })();
      const found = new Map(entries(bytes, MAX_ENTRIES).map((entry) => [entry.start, entry]));
      const kind = learningAt(note);
      const limit = kind ? LEARNING[kind].target : MAX_BYTES;
      let [next, done] = [bytes, 0];
      for (const { start, end, text } of marks) {
        const entry = found.get(start);
        if (entry?.end !== end) throw refused();
        const marked = spliced(next, entry, replacement(bytes, entry, text));
        if (marked.length > limit) break;
        next = marked;
        done++;
      }
      if (done > 0) await replaceNote(dir, name, next, expected.slice(identity.length + 1));
      return done;
    });
  });
export const edit = async (project: string, change: MemoryEdit): Promise<void> => void (await apply(project, change));

export type RemovedReview = { decision: KeptDecision } | { kind: LearningKind; hash: string };

/**
 * The review an edit takes away, read before it writes: an entry deleted, or rewritten in other words, loses the review of
 * its words, so the same words written again later are not reviewed by themselves. Every copy of them loses it, since no list
 * can vouch that another copy is still there; the person keeps them again. What `apply` would refuse is refused here.
 */
export const removes = async (path: string, edit: MemoryEdit): Promise<RemovedReview | undefined> => {
  const kind = learningAt(edit.path);
  if (edit.keep || (!isDecisions(edit.path) && !kind)) return undefined;
  if (!source(edit.path)) throw refused();
  const text = edit.text ?? undefined;
  if (text !== undefined) checkText(text);
  using project = await Project.open(path);
  if (project.private(edit.path)) throw refused();
  const identity = await project.identity();
  const bytes = await project.beside(edit.path, async (dir, name) => {
    using file = await opened(dir, name);
    if ((await orFail(READ, file.metadata())).readOnly) throw new Fail(READ_ONLY);
    return await seen(file, edit, identity);
  });
  const entry = entryOf(bytes, edit);
  const unix = (words: string): string => words.replaceAll('\r\n', '\n');
  if (kind) {
    if (text !== undefined) {
      const size = bytes.length - (entry.end - entry.start) + byteLength(replacement(bytes, entry, text));
      if (size > MAX_BYTES || (!edit.overTarget && size > LEARNING[kind].target)) throw refused();
    }
    const same = text !== undefined && unix(trim(text)) === unix(trim(entry.text));
    return same ? undefined : { kind, hash: revision(trim(entry.text)) };
  }
  const old = unmarked(entry.text);
  // Compared with the line ends `apply` writes: saving the same words with others takes nothing back.
  const same = text !== undefined && keptSame(unix(unmarked(text)), unix(old));
  return same ? undefined : { decision: keptOf(old) };
};
const keptSame = (a: string, b: string): boolean => keptOf(a).id === keptOf(b).id && keptOf(a).hash === keptOf(b).hash;
