// How the notes of `.faber/notes` connect: which note links to which, and which files of the project each one is about. It is
// read from the notes' own links, so nobody keeps a second list by hand.
import { posix } from 'node:path';
import type { MappedNote, MemoryFile } from '../../shared/store.ts';
import { asciiLower, trim } from '../../lib/text.ts';
import { namesIn } from './edit.ts';
import { Project, holdsFile, isReference, orNone } from './folder.ts';
import { listFaber } from './scan.ts';

const FOLDER = '.faber/notes/';
export const INDEX = `${FOLDER}index.md`;
/** A note as people write it: its path without the folder and the ending. */
export const topicOf = (path: string): string => path.slice(FOLDER.length).replace(/\.md$/i, '');
const isNote = ({ path }: MemoryFile): boolean => path.startsWith(FOLDER) && path.endsWith('.md');

/** The targets of `[[wiki links]]` and of relative Markdown links to another note. What is written as code links nothing. */
const targetsIn = (text: string): { wiki: boolean; to: string }[] => {
  const prose = text.replace(/```[^]*?(?:```|$)/g, ' ').replace(/`[^`\n]*`/g, ' ');
  const wiki = [...prose.matchAll(/\[\[([^[\]|#\n]{1,200})(?:[|#][^[\]\n]{0,200})?\]\]/g)].map(([, to]) => ({ wiki: true, to: trim(to!) }));
  const plain = [...prose.matchAll(/\]\(<?([^()<>\s:#]{1,200}\.md)(?:#[^()<>\s]{0,200})?>?\)/gi)].map(([, to]) => ({ wiki: false, to: to! }));
  return [...wiki, ...plain];
};
const decoded = (path: string): string => {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
};

/** The notes among these files, each with what it links to and the files it names. */
export const mapOf = (files: readonly MemoryFile[]): MappedNote[] => {
  const notes = files.filter(isNote);
  const byPath = new Map(notes.map(({ path }) => [asciiLower(path), path]));
  // A wiki link names a note by its last part wherever it is; of two with one name the first in order is meant.
  const byName = new Map(notes.toReversed().map(({ path }) => [asciiLower(posix.basename(topicOf(path))), path]));
  const find = (from: string, { wiki, to }: { wiki: boolean; to: string }): string | undefined => {
    const written = asciiLower(decoded(to)).replace(/\.md$/, '');
    if (wiki) return byPath.get(`${FOLDER}${written}.md`) ?? byName.get(written);
    return byPath.get(asciiLower(posix.normalize(posix.join(posix.dirname(from), `${written}.md`))));
  };
  return notes.map(({ path, entries }) => {
    const text = entries.map((entry) => entry.text).join('\n\n');
    const links = new Set<string>();
    const missing = new Set<string>();
    for (const target of targetsIn(text)) {
      const found = find(path, target);
      if (found === undefined) {
        // A Markdown link out of the notes folder leads to another document, which is no gap of the map.
        if (target.wiki || !target.to.startsWith('../')) missing.add(target.to);
      } else if (found !== path) links.add(found);
    }
    const cited = entries.flatMap((entry) => namesIn(entry.body ?? entry.text)).filter((name) => isReference(name) && !name.startsWith('.faber/'));
    return { path, links: [...links], missing: [...missing], files: [...new Set(cited)], stale: entries.some((entry) => entry.stale === true) };
  });
};

/** What a session is told of the notes before it reads any. */
export interface NotesState {
  readonly notes: readonly MappedNote[];
  /** The page that opens the documentation the project already keeps in its own way. */
  readonly own?: string;
}
const OWN_DOCS = ['docs/README.md', 'docs/index.md', 'docs/INDEX.md', 'wiki/index.md', 'index.md'];
export const notesState = async (path: string, files?: readonly MemoryFile[]): Promise<NotesState> => {
  const notes = mapOf(files ?? (await listFaber(path)).files);
  using project = await Project.open(path);
  // The plain `index.md` of a folder is a vault's only beside the vault's own settings.
  using vault = await orNone(project.dir.under('.obsidian'));
  for (const name of vault ? OWN_DOCS : OWN_DOCS.slice(0, -1)) if (await holdsFile(project, name)) return { notes, own: name };
  return { notes, ...(vault ? { own: '.' } : {}) };
};

/** Which notes speak of a file among `changed`, as written from the project's folder, and were not among them. */
export const notesAbout = (notes: readonly MappedNote[], changed: readonly string[]): { path: string; files: string[] }[] => {
  const touched = new Set(changed.map(asciiLower));
  return notes.flatMap(({ path, files }) => {
    const about = touched.has(asciiLower(path)) ? [] : files.filter((file) => touched.has(asciiLower(file)));
    return about.length ? [{ path, files: about }] : [];
  });
};
