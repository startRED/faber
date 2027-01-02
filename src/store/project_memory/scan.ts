// The list of a project's notes: which files are read, and how much of them.
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { MemoryEntry, MemoryFile, MemoryList } from '../../shared/store.ts';
import { byteOrder } from '../../shared/codec/codec.ts';
import { revision } from '../../lib/ids.ts';
import { asciiLower, byteLength, isBlank, trimEnd } from '../../lib/text.ts';
import { isPythonHome, retryHeld } from '../../lib/files.ts';
import type { MemoryDirectory } from '../../native/index.ts';
import { Fail } from '../../shared/failure.ts';
import { paced } from '../pace.ts';
import { MAX_ENTRIES, STALE, entries, excludedPart, isDecisions, mark, noteTarget, source } from './entries.ts';
import { MAX_BYTES, Project, READ, opened, orFail, orNone, privateRoots, readUpTo, refused, textOf } from './folder.ts';
import { orMissing } from './write.ts';

const MAX_NAMES = 20_000;
const MAX_FILES = 256;
const MAX_TEXT = 4 * 1024 * 1024;
const LONGEST_MS = 5000;

/** One note and its entries. A file too long to read is told by its size alone. */
export const readNote = async (dir: MemoryDirectory, name: string, path: string, from: MemoryFile['source'], limit = MAX_ENTRIES): Promise<MemoryFile> => {
  using file = await opened(dir, name);
  const { size } = await orFail(READ, file.metadata());
  const target = noteTarget(path);
  const over = (bytes: number): [number, number] | null => (target !== undefined && bytes > target ? [bytes, target] : null);
  if (size > MAX_BYTES) return { path, source: from, revision: '', tooLarge: true, overLimit: over(size), entries: [] };
  const bytes = await orFail(READ, readUpTo(file, MAX_BYTES));
  const tooLarge = bytes.length > MAX_BYTES;
  if (!tooLarge) textOf(bytes);
  const found = tooLarge ? [] : entries(bytes, limit);
  for (const entry of found) {
    const by = isDecisions(path) ? mark(entry.text) : undefined;
    if (by) Object.assign(entry, { body: trimEnd(entry.text.slice(0, by.open)), author: by.author } satisfies Partial<MemoryEntry>);
    if (trimEnd(entry.body ?? entry.text).endsWith(STALE)) entry.stale = true;
  }
  return { path, source: from, revision: revision(bytes), tooLarge, overLimit: over(bytes.length), entries: found };
};

/** The one of a folder's two files Codex reads: the override when it says something. */
export const codexFile = async (project: Project, dir: MemoryDirectory, folder: string): Promise<string | undefined> => {
  for (const name of ['AGENTS.override.md', 'AGENTS.md']) {
    if (project.private(`${folder}/${name}`)) throw refused();
    using file = await orMissing(retryHeld(() => dir.file(name, false)));
    if (!file) continue;
    // Past the limit only its name counts: it is never read to look for something else.
    if ((await orFail(READ, file.metadata())).size > MAX_BYTES) return name;
    if (!isBlank(textOf(await orFail(READ, readUpTo(file, MAX_BYTES))))) return name;
  }
  return undefined;
};

const BUILT = ['node_modules', 'target', 'dist', 'vendor'];
const NOTE_FOLDERS = ['decisions', 'taste', 'lessons', 'plans', 'recipes', 'learning', 'memory', 'tasks', 'notes'];
/** Whether a folder may hold notes. */
const descend = (path: string): boolean => {
  const parts = path.split('/');
  const at = (name: string): number => parts.findIndex((p) => asciiLower(p) === name);
  const [claude, faber] = [at('.claude'), at('.faber')];
  if (parts.length > 64 || parts.some((p) => excludedPart(p, faber < 0) || BUILT.includes(asciiLower(p)))) return false;
  if (claude >= 0) return parts[claude] === '.claude' && claude + 1 === parts.length;
  if (faber >= 0) return parts[faber] === '.faber' && (faber + 1 === parts.length || NOTE_FOLDERS.includes(parts[faber + 1]!));
  return true;
};

/**
 * Walks the project for its notes, within limits of names, files, text and time; past one, the list says it is incomplete.
 * Faber's own notes come first and then the nearest folders, so a limit only ever costs the instructions of far ones.
 * With `faberOnly` just the notes of the root `.faber`: no other folder is opened, no `CLAUDE.md` or `AGENTS.md` is read,
 * and a note that cannot be read is left out instead of failing the list.
 */
export const scan = async (path: string, places: readonly string[], faberOnly: boolean, maxNames = MAX_NAMES): Promise<MemoryList> => {
  using project = await Project.open(path, places);
  const identity = await project.identity();
  const files: MemoryFile[] = [];
  const pending = faberOnly ? ['.faber'] : ['.faber', ''];
  const until = performance.now() + LONGEST_MS;
  const rest = paced();
  let [visited, texts, count, skipped, cut] = [0, 0, 0, false, false];
  const full = (): boolean => files.length >= MAX_FILES || texts >= MAX_TEXT || count >= MAX_ENTRIES || performance.now() >= until;

  /** Adds a note, as many of its entries as fit. */
  const add = (file: MemoryFile): void => {
    let kept = 0;
    let size = texts;
    for (const entry of file.entries.slice(0, MAX_ENTRIES - count)) {
      size += byteLength(entry.text);
      if (size > MAX_TEXT) break;
      texts = size;
      kept++;
    }
    if (kept < file.entries.length) cut = true;
    count += kept;
    files.push({ ...file, revision: file.tooLarge ? file.revision : `${identity}:${file.revision}`, entries: file.entries.slice(0, kept) });
  };
  /** Reads one folder. Says whether the walk may go on. */
  const visit = async (folder: string): Promise<boolean> => {
    if (project.private(folder)) return true;
    using dir = await orNone(project.dir.under(folder));
    // No `.faber`, or a link in its place, is no notes.
    if (!dir && folder === '.faber') return true;
    if (!dir) throw refused();
    const below = (name: string): string => (folder ? `${folder}/${name}` : name);
    const names = (await orFail(READ, dir.names(maxNames + 1))).sort(byteOrder);
    const asked = !faberOnly && source(below('AGENTS.md')) === 'codex' && names.some((name) => name === 'AGENTS.md' || name === 'AGENTS.override.md');
    const codex = asked ? await codexFile(project, dir, folder) : undefined;
    const packages = folder !== '' && isPythonHome(names);
    // Only a hint of what is no folder, so thousands of files are not each opened to learn it: whatever is read is still opened by the held folder.
    const plain = new Set((await readdir(join(project.root, folder), { withFileTypes: true }).catch(() => [])).filter((one) => one.isFile()).map((one) => one.name));
    for (const name of names) {
      if (++visited > maxNames || full()) return false;
      await rest();
      const path = below(name);
      if (project.private(path)) continue;
      const from = source(path);
      if (from === undefined) {
        if (packages || plain.has(name) || path === '.faber' || !descend(path)) continue;
        using child = await orNone(project.dir.under(path));
        if (child) pending.push(path);
      } else if (from !== 'codex' || name === codex) {
        const file = await readNote(dir, name, path, from).catch((e: unknown) => {
          if (!faberOnly || !(e instanceof Fail)) throw e;
          skipped = true;
        });
        if (file) add(file);
      }
    }
    return !cut;
  };

  let whole = true;
  // The list grows while it is walked: wide before deep.
  for (const folder of pending) if (whole) whole = performance.now() < until && (await visit(folder));
  return { files: files.sort((a, b) => byteOrder(a.path, b.path)), incomplete: !whole || skipped };
};

/** The notes of a project: Faber's own and the instruction files of the CLIs. */
export const list = (project: string): Promise<MemoryList> => scan(project, privateRoots(), false);
export const listFaber = (project: string): Promise<MemoryList> => scan(project, privateRoots(), true);
