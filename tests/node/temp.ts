import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { after } from 'node:test';

const living: { folder: string; stop: () => Promise<unknown> }[] = [];
/** What works in this folder, stopped before the folder is removed: Windows keeps one that a turn still holds. */
export const stopBeforeRemoval = (folder: string, stop: () => Promise<unknown>): void => void living.push({ folder, stop });

/** A folder for one test file, on the disk of the checkout (the system's may be another), removed when the tests end. */
export const temporaryFolder = (name: string): string => {
  const base = join(import.meta.dirname, '../../node_modules/.cache/faber-tests');
  mkdirSync(base, { recursive: true });
  // The real path: a worktree may share node_modules through a junction, and the store refuses a folder behind a link.
  const folder = realpathSync(mkdtempSync(join(base, `${name}-`)));
  after(async () => {
    await Promise.allSettled(living.filter((l) => l.folder.startsWith(folder)).map((l) => l.stop()));
    // Files just written or closed may be held for a moment (a program ending, the antivirus): it tries again without stopping the loop.
    await rm(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
  });
  return folder;
};
