// When a conversation closes: the notes that name a file which is gone say so, and those whose file came back stop saying it.
import type { KeptDecision } from '../../shared/kept.ts';
import type { MemoryEntry, MemoryFile } from '../../shared/store.ts';
import { Fail } from '../../shared/failure.ts';
import { STALE } from './entries.ts';
import { edit, namesIn } from './edit.ts';
import { Project, holdsFile, orNone, plainRelative } from './folder.ts';
import { keptMatches, keptOf } from './kept.ts';
import { listFaber, readNote } from './scan.ts';

/** How many names one closing checks. */
const MAX_PROBES = 200;
const FILES = new Set('rs ts tsx js jsx mjs md json toml yaml yml txt py go html css luau lua'.split(' '));
/** Whether a name between backticks is a file of the project: a word alone needs a known ending, so a setting is no file. */
const isReference = (name: string): boolean => {
  if (/[\s`$|<>"?*]/u.test(name) || !plainRelative(name)) return false;
  const ending = /[^/]\.([^./]*)$/.exec(name)?.[1];
  return ending !== undefined && (FILES.has(ending) || name.includes('/'));
};
const wordsOf = (entry: MemoryEntry): string => entry.body ?? entry.text;

/** Checks the notes' files and marks what changed. Words the person kept as theirs are never rewritten: `kept` takes the mark. */
export const refreshStale = async (path: string, kept: KeptDecision[]): Promise<void> => {
  using project = await Project.open(path);
  const identity = await project.identity();
  const { files } = await listFaber(path);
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
  /** Marks one entry. Answers the note's new revision, or undefined when someone else changed it: their words win. */
  const settle = async (file: MemoryFile, revision: string, entry: MemoryEntry, gone: boolean): Promise<string | undefined> => {
    const body = wordsOf(entry);
    const old = keptOf(body);
    const plain = body.endsWith(STALE) ? body.slice(0, -STALE.length) : body;
    const next = own.some((item) => keptMatches(item, old)) ? body : gone ? plain + STALE : plain;
    if (next !== body) {
      const change = { path: file.path, revision, start: entry.start, end: entry.end, text: next + entry.text.slice(body.length) };
      try {
        await edit(path, change);
      } catch (e) {
        if (e instanceof Fail) return undefined;
        throw e;
      }
    }
    for (const [i, record] of kept.entries()) {
      if (!keptMatches(record, old)) continue;
      const held = typeof record === 'string' ? undefined : record.files;
      kept[i] = { ...keptOf(next), ...(held?.length ? { files: held } : {}), ...(gone ? { stale: true } : {}) };
    }
    if (next === body) return revision;
    const updated = await orNone(project.beside(file.path, (dir, name) => readNote(dir, name, file.path, 'faber')));
    return updated && `${identity}:${updated.revision}`;
  };

  for (const file of files) {
    if (file.path === '.faber/rules.md' || file.path.startsWith('.faber/tasks/') || !file.revision.startsWith(`${identity}:`)) continue;
    let revision: string | undefined = file.revision;
    // From the end, so the places of the entries above stay true.
    for (const [entry, gone] of (await probe(file)).reverse()) {
      revision = await settle(file, revision, entry, gone);
      if (revision === undefined) break;
    }
    if (left === 0) break;
  }
};
