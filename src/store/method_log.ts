// A local count, per project, of how a result holds after the closing box said done. A line is an event (`closed`: a done
// box, with the seconds from the person's last message; `corrected`: the person's next message after a done box), never a
// word, a path or an id of the person's work. The lines sit in `method/<project id>.jsonl` in the data folder (never in the
// person's repository), stay bounded, go with the project, and nothing sends them anywhere.
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { appendBounded } from '../lib/files.ts';
import { keyedMutex } from '../lib/mutex.ts';
import { valueText } from '../shared/codec/json.ts';
import { lines } from '../lib/text.ts';
import { field, linesOf } from './jsonl.ts';
import { plainId, utf8 } from './fault.ts';

const DIR = 'method';
/** About 3,000 lines. Past it the oldest half is dropped, so the count follows the recent work. */
export const MAX = 100_000;
/**
 * One at a time for every write and every removal: a rotation that read an older file must not overwrite a line written
 * meanwhile, nor a queued write bring back a removed log.
 */
const locks = keyedMutex();
const alone = <T>(work: () => Promise<T>): Promise<T> => locks.run('method', work);

/** The log of a project, or none for an id that is not a plain file name. */
export const file = (dir: string, project: string): string | undefined => (plainId(project) ? join(dir, DIR, `${project}.jsonl`) : undefined);
/** A log as text; empty when there is none or it is not text. */
const read = (path: string): Promise<string> => readFile(path).then(utf8).catch(() => '');

/** Whether the project is still in the data folder's project list (`projects.json`). */
const listed = async (dir: string, project: string): Promise<boolean> => {
  try {
    const list: unknown = JSON.parse(utf8(await readFile(join(dir, 'projects.json'))));
    return Array.isArray(list) && list.some((p) => field(p, 'id') === project);
  } catch {
    return false;
  }
};

/**
 * One line of a project's log, for a project still in the list. The same event at the same time is written once: a turn
 * started again after a failure shows the same message. A failed write is ignored, so it can never break a turn.
 */
export const note = async (dir: string, project: string, at: number, event: 'closed' | 'corrected', secs: number, max = MAX): Promise<void> => {
  const path = file(dir, project);
  if (path === undefined) return;
  await alone(async () => {
    if (!(await listed(dir, project))) return;
    const line = { at, event, secs };
    const text = await read(path);
    // Any kept line, not only the last: another conversation of the project may have written in between.
    if (lines(text).includes(valueText(line))) return;
    try {
      await mkdir(dirname(path), { recursive: true });
      const bytes = Buffer.from(text);
      if (bytes.length >= max) {
        const from = bytes.indexOf(0x0a, Math.floor(bytes.length / 2));
        await writeFile(path, from < 0 ? '' : bytes.subarray(from + 1));
      }
    } catch {
      return;
    }
    await appendBounded(path, Infinity, line);
  });
};

/** What the log of a project holds: the done boxes, the corrections after one, and the seconds the done boxes took. */
export interface Counts {
  closed: number;
  corrected: number;
  closeSecs: number;
}

/** A line that does not parse is skipped. */
export const counts = (dir: string, project: string): Promise<Counts> =>
  alone(async () => {
    const path = file(dir, project);
    const out: Counts = { closed: 0, corrected: 0, closeSecs: 0 };
    for (const line of linesOf(path === undefined ? '' : await read(path))) {
      const event = field(line, 'event');
      if (event === 'closed') {
        out.closed++;
        const secs = field(line, 'secs');
        if (typeof secs === 'number' && Number.isInteger(secs) && secs >= 0) out.closeSecs += secs;
      } else if (event === 'corrected') out.corrected++;
    }
    return out;
  });

/** Removes the logs of the projects not in `kept`: a project taken out of the list takes its count with it. */
export const forget = (dir: string, kept: readonly string[]): Promise<void> =>
  alone(async () => {
    for (const name of await readdir(join(dir, DIR)).catch(() => [])) {
      if (name.endsWith('.jsonl') && !kept.includes(name.slice(0, -'.jsonl'.length))) await rm(join(dir, DIR, name)).catch(() => {});
    }
  });
