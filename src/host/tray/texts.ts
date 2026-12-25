// The words the screen sent last, kept in `shell-texts.json` of the data folder.
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { ShellTexts } from '../../shared/host.ts';
import { ENGLISH, shellTexts } from './decide.ts';

const TEXTS = 'shell-texts.json';

/** The words the screen sent last, so a Faber started with the system speaks the person's language. */
export function loadTexts(dataDir: string): ShellTexts {
  try {
    return shellTexts(JSON.parse(readFileSync(path.join(dataDir, TEXTS), 'utf8'))) ?? ENGLISH;
  } catch {
    return ENGLISH;
  }
}

export function saveTexts(dataDir: string, texts: ShellTexts): void {
  const file = path.join(dataDir, TEXTS);
  const part = `${file}.tmp`;
  try {
    writeFileSync(part, JSON.stringify(texts), { flush: true });
    renameSync(part, file);
  } catch (error) {
    rmSync(part, { force: true });
    throw error;
  }
}
