// What Basalt keeps on the disk of the conversations it has read, so that one that comes back after another took its place, or after
// a restart, is not read again from its first word. It holds the words of those conversations: it goes with any of them the person
// removes, with the model, and by itself after a week without use.
// Cost: up to `SAVED_MIB` (`store/local_models/basalt.ts`) of the model's own disk; the engine leaves 4 GiB of it free, and drops the
// oldest first. A start of Faber looks at the dates in it.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isPack } from '../../store/local_models/basalt.ts';

const FOLDER = 'faber-conversations';
/** The conversations it may hold, by their ids in Faber. A folder without it is not Faber's, and is left alone. */
const WHOSE = 'whose.json';
/** One of them was removed: the folder is emptied as soon as no engine uses it. */
const EMPTY = 'empty';
const UNUSED_MS = 7 * 86_400_000;

/** Beside the model: the disk the person gave to files of this size. */
export const savedAt = (file: string): string => path.join(path.dirname(file), FOLDER);
const whose = (folder: string): string[] => {
  try {
    const ids: unknown = JSON.parse(readFileSync(path.join(folder, WHOSE), 'utf8'));
    return Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
};
const ours = (folder: string): boolean => existsSync(path.join(folder, WHOSE));
const newest = (folder: string): number =>
  Math.max(0, ...readdirSync(folder, { recursive: true, encoding: 'utf8' }).map((name) => statSync(path.join(folder, name), { throwIfNoEntry: false })?.mtimeMs ?? 0));

export const holds = (folder: string, conversation: string): boolean => whose(folder).includes(conversation);
/** Empties it when a conversation of it was removed or nobody used it for a week. Only while no engine uses it. */
export const tidySaved = (folder: string, now: number): void => {
  if (ours(folder) && (existsSync(path.join(folder, EMPTY)) || now - newest(folder) > UNUSED_MS)) rmSync(folder, { recursive: true, force: true });
};
export const emptySoon = (folder: string): void => {
  if (ours(folder)) writeFileSync(path.join(folder, EMPTY), '');
};

/** Written before the engine may keep a word of them. */
export function noteSaved(folder: string, conversations: Iterable<string>): void {
  const [before, ids] = [whose(folder), new Set([...whose(folder), ...conversations])];
  if (!ours(folder) || ids.size > before.length) writeFileSync(path.join(folder, WHOSE), JSON.stringify([...ids]));
}
/** The folder, ready for a start at `now` that answers `conversations`; undefined for the engine that keeps none and where it cannot
 * be written: the model then runs without it. */
export function savedFor(file: string, now: number, conversations: Iterable<string>): string | undefined {
  if (!isPack(file)) return undefined;
  const folder = savedAt(file);
  try {
    tidySaved(folder, now);
    mkdirSync(folder, { recursive: true });
    if (!ours(folder) && readdirSync(folder).length > 0) return undefined;
    noteSaved(folder, conversations);
    return folder;
  } catch {
    return undefined;
  }
}
