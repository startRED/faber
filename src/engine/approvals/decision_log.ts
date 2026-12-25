// The record of what was decided about Faber itself, `self-changes.jsonl` in the data folder. A decision is written before it
// is acted on, so a log that cannot be written stops the change.
import { open, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { retryBusy } from '../../lib/files.ts';
import { jsonLine } from '../../lib/jsonl.ts';
import { keyedMutex } from '../../lib/mutex.ts';

const MAX = 200_000;
const NEWLINE = 10;

const append = async (path: string, line: string): Promise<void> => {
  const size = await stat(path).then((found) => found.size, () => 0);
  if (size >= MAX) {
    // The newest half, from the start of a line, replaces the file in one rename.
    const old = await readFile(path);
    const cut = old.indexOf(NEWLINE, Math.max(0, old.length - MAX / 2));
    const part = path.replace(/\.jsonl$/, '.part');
    await writeFile(part, cut < 0 ? '' : old.subarray(cut + 1));
    await retryBusy(() => rename(part, path));
  }
  const file = await open(path, 'a+');
  try {
    const { size: end } = await file.stat();
    const last = Buffer.alloc(1);
    // A line cut short by a crash never swallows the next one.
    const torn = end > 0 && (await file.read(last, 0, 1, end - 1)).bytesRead === 1 && last[0] !== NEWLINE;
    await file.appendFile(torn ? `\n${line}` : line);
  } finally {
    await file.close();
  }
};
/** Answers whether the line is in the file. */
export type DecisionLog = (line: Readonly<Record<string, unknown>>) => Promise<boolean>;
export const decisionLog = (dataDir: string): DecisionLog => {
  const one = keyedMutex();
  const path = join(dataDir, 'self-changes.jsonl');
  return (line) =>
    one.run(path, () => append(path, jsonLine(line))).then(
      () => true,
      () => false,
    );
};
