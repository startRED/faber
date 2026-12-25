import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { KeptDecision } from '../../../../src/shared/kept.ts';
import type { MemoryEdit, MemoryFile } from '../../../../src/shared/store.ts';
import { apply, list, markKept, markNote, moveKept, refreshStale as refresh, staleNotes } from '../../../../src/store/project_memory.ts';
import { temporaryFolder } from '../../temp.ts';

export const DECISIONS = '.faber/decisions.md';
export const put = (root: string, path: string, text: string | Uint8Array): void => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};
export const text = (root: string, path: string): string => readFileSync(join(root, path), 'utf8');
/** A folder at `path` that is a link to `target`. */
export const link = (target: string, path: string): void => {
  mkdirSync(dirname(path), { recursive: true });
  symlinkSync(target, path, 'junction');
};
/** A project with these files. */
export const project = (files: Record<string, string | Uint8Array> = {}): string => {
  const root = temporaryFolder('project');
  for (const [path, words] of Object.entries(files)) put(root, path, words);
  return root;
};
export const listed = async (root: string, path = DECISIONS, kept: KeptDecision[] = []): Promise<MemoryFile> => {
  const all = await list(root);
  markKept(all, kept);
  return all.files.find((file) => file.path === path)!;
};
export const change = (file: MemoryFile, i: number, more: Partial<MemoryEdit>): MemoryEdit => {
  const { start, end } = file.entries[i]!;
  return { path: file.path, revision: file.revision, start, end, ...more };
};
export const keep = async (root: string, file: MemoryFile, i: number): Promise<KeptDecision> => (await apply(root, change(file, i, { keep: true })))!;
/** What the engine does after a conclusion, with the records in `kept`. */
export const refreshStale = (root: string, kept: KeptDecision[]): Promise<void> =>
  refresh({ find: () => staleNotes(root, kept), mark: (note) => markNote(root, note), move: async (moved) => void kept.splice(0, kept.length, ...moveKept(kept, moved)) });
export const fails = (key: string) => ({ key });
