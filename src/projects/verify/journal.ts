// The results journal: each check that ended, per project and command, with the content it read (its input key), whether it
// passed and how long it took. It orders a run (failed first, then cheapest) and tells a flaky check (one that passed and
// failed on the same content). One JSON line per result in the data folder, the last `KEPT` per check in memory; the file is
// rewritten from memory once it holds twice that. Idle it costs nothing: it is read once, at the first run.
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { keyedMutex } from '../../lib/mutex.ts';
import { lines } from '../../lib/text.ts';
import { decode, encode } from '../../shared/codec/json.ts';
import { verifyJournalEntry } from '../../shared/codec/projects.ts';
import type { VerifyJournalEntry } from '../../shared/projects.ts';

/** One result of one check. */
export type Entry = VerifyJournalEntry;

/** The results kept per check. */
export const KEPT = 50;
/** The checks kept: past it, the one with the oldest result goes. */
const MAX_CHECKS = 512;
/** Lines read or written before the engine gets its turn again. */
const SLICE = 500;
const breathe = (): Promise<void> => new Promise((go) => setImmediate(go));

/** What the journal knows of one check. */
export interface Known {
  /** Its last result failed. */
  readonly failed: boolean;
  /** The median time of its passes, in milliseconds. */
  readonly cost?: number;
  /** The most memory any of its kept runs held at once, in bytes: what a build is admitted against. */
  readonly peak?: number;
  /** Among its kept results, it passed and failed on the same content: a failure of it is run once more on its own. */
  readonly flaky: boolean;
}
const NOTHING: Known = { failed: false, flaky: false };

export interface Journal {
  known(project: string, command: string): Promise<Known>;
  /** Adds a result, in memory and on disk, and tells whether the check is flaky: it both passed and failed on this result's
   * content. A journal that cannot be written loses history, never a check. */
  add(entry: Entry): Promise<boolean>;
  /** The kept results of a check, the oldest first (tests). */
  kept(project: string, command: string): Promise<readonly Entry[]>;
}

const keyOf = (project: string, command: string): string => JSON.stringify([project, command]);
const entryOf = (line: string): Entry | undefined => {
  try {
    return decode(verifyJournalEntry, line);
  } catch {
    // A line that cannot be read (a torn last write) is skipped: the rest still counts.
    return undefined;
  }
};

/** Without a file it lives in memory only. */
export function journal(file?: string): Journal {
  const checks = new Map<string, Entry[]>();
  const one = keyedMutex();
  let loaded = false;
  /** Lines in the file since it was last rewritten. */
  let written = 0;

  const keep = (entry: Entry): void => {
    const key = keyOf(entry.project, entry.command);
    let entries = checks.get(key);
    if (!entries) {
      if (checks.size >= MAX_CHECKS) {
        const [oldest] = [...checks].reduce((a, b) => ((b[1].at(-1)?.at ?? 0) < (a[1].at(-1)?.at ?? 0) ? b : a));
        checks.delete(oldest);
      }
      checks.set(key, (entries = []));
    }
    entries.push(entry);
    if (entries.length > KEPT) entries.shift();
  };
  const load = async (): Promise<void> => {
    if (loaded) return;
    loaded = true;
    if (file === undefined) return;
    const text = await readFile(file, 'utf8').catch(() => '');
    // Ends the torn line, so the next result starts a line of its own.
    if (text !== '' && !text.endsWith('\n')) await appendFile(file, '\n').catch(() => {});
    for (const [at, line] of lines(text).entries()) {
      if (at % SLICE === SLICE - 1) await breathe();
      const entry = entryOf(line);
      if (!entry) continue;
      written++;
      keep(entry);
    }
  };
  const save = async (path: string, entry: Entry): Promise<void> => {
    written++;
    const all = [...checks.values()].flat();
    if (written <= 2 * Math.max(all.length, KEPT)) {
      await mkdir(dirname(path), { recursive: true });
      return appendFile(path, `${encode(verifyJournalEntry, entry)}\n`);
    }
    // Rewritten from memory, oldest first, through a temporary file so a crash leaves the old one whole.
    all.sort((a, b) => a.at - b.at);
    written = all.length;
    const temporary = `${path.replace(/\.[^.\\/]*$/, '')}.jsonl.tmp`;
    let text = '';
    for (const [at, e] of all.entries()) {
      if (at % SLICE === SLICE - 1) await breathe();
      text += `${encode(verifyJournalEntry, e)}\n`;
    }
    await writeFile(temporary, text);
    await rename(temporary, path);
  };
  /** One at a time, after the file was read. */
  const alone = <T>(work: () => T | Promise<T>): Promise<T> => one.run('', async () => (await load(), work()));

  return {
    known: (project, command) =>
      alone(() => {
        const entries = checks.get(keyOf(project, command));
        if (!entries) return NOTHING;
        const passes = entries.filter((e) => e.ok).map((e) => e.millis).sort((a, b) => a - b);
        const cost = passes[Math.floor(passes.length / 2)];
        const peaks = entries.flatMap((e) => e.peak ?? []);
        const good = new Set(entries.flatMap((e) => (e.ok && e.key !== undefined ? [e.key] : [])));
        return {
          failed: entries.at(-1)?.ok === false,
          ...(cost !== undefined && { cost }),
          ...(peaks.length > 0 && { peak: Math.max(...peaks) }),
          flaky: entries.some((e) => !e.ok && e.key !== undefined && good.has(e.key)),
        };
      }),
    add: (entry) =>
      alone(async () => {
        keep(entry);
        if (file !== undefined) await save(file, entry).catch(() => {});
        const same = (checks.get(keyOf(entry.project, entry.command)) ?? []).filter((e) => e.key === entry.key);
        return entry.key !== undefined && same.some((e) => e.ok) && same.some((e) => !e.ok);
      }),
    kept: (project, command) => alone(() => [...(checks.get(keyOf(project, command)) ?? [])]),
  };
}
