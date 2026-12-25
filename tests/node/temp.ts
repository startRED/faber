import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { after } from 'node:test';

/** A folder for one test file, on the disk of the checkout (the system's may be another), removed when the tests end. */
export const temporaryFolder = (name: string): string => {
  const base = join(import.meta.dirname, '../../node_modules/.cache/faber-tests');
  mkdirSync(base, { recursive: true });
  // The real path: a worktree may share node_modules through a junction, and the store refuses a folder behind a link.
  const folder = realpathSync(mkdtempSync(join(base, `${name}-`)));
  // Files just written or closed may be held for a moment (a program ending, the antivirus): it tries again without stopping the loop.
  after(() => rm(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }));
  return folder;
};
