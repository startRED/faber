// The words the screen sent last, kept in `shell-texts.json` of the data folder.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { realDisk, replaceFile } from '../../lib/files.ts';
import { keyedMutex } from '../../lib/mutex.ts';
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

const writes = keyedMutex();
export function saveTexts(dataDir: string, texts: ShellTexts): Promise<void> {
  const file = path.join(dataDir, TEXTS);
  return writes.run(file, () => replaceFile(realDisk, file, JSON.stringify(texts)));
}
