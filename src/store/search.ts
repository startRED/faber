// A bounded index of the person's words and the final answers, in memory alone. It says which conversations may hold what was
// asked; the words around a match are read from the file. No tool, thinking or attachment text is kept. The words of each
// conversation are also kept in a small file beside them (`wordsOf` in jobs.ts) and go with it.
import { lstat, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Area, Summary } from '../shared/model.ts';
import { byteLength } from '../lib/text.ts';
import { fault, plainId } from './fault.ts';
import { type Asked, type Hit, type StoreJobs, type Words, wordsFile, wordsFolder } from './jobs.ts';
import { promptHistoryOf, recentFiles } from './prompt_history.ts';
import { hasPrefix, queryWords, stemsOf, sum, worthOf } from './search_text.ts';

export { heldIn, matches, stemsOf, sum, worthOf } from './search_text.ts';
export type { Hit } from './jobs.ts';

const HIT_LIMIT = 30;
/** With fewer full matches than this an agent also gets the closest ones, at most `NEAR`, out of `LOOKED` conversations read. */
const FEW = 3;
const NEAR = 5;
const LOOKED = 8;
/** What the words of all conversations may take: the oldest lose theirs first and are then looked for in their files. */
const PAYLOAD_BUDGET = 16 << 20;

export interface Results {
  /** False while the conversations of before this start are still being read. */
  ready: boolean;
  hits: Hit[];
  /** For an agent whose words were together in few or no messages: those that hold the most of them, the closest first. */
  near?: Hit[];
}
export type SavedRow = Pick<Summary, 'id' | 'area' | 'projectId' | 'updatedAt'>;

export interface Search {
  /** Reads every conversation once, then keeps up with the saves. Answers when the index is ready. */
  start(): Promise<void>;
  /** Waits until every save heard so far is in the index. */
  settled(): Promise<void>;
  stop(): void;
  /** A record was saved. Only what describes it is taken: its words are read later, and until then from the file. */
  saved(row: SavedRow, temporary: boolean): void;
  removed(id: string): void;
  /** Thirty conversations at most, the newest first, each with its first message that has every word. */
  query(text: string, area: Area, signal?: AbortSignal): Promise<Results>;
  /** For an agent of `project`: that project's conversations alone, without the one that asks. */
  queryProject(text: string, project: string, asking: string, limit: number): Promise<Results>;
  /** What the person wrote before, the newest first and the open conversation's own before the others'. Empty when cancelled. */
  promptHistory(conversation: string | undefined, area: Area, project?: string, signal?: AbortSignal): Promise<string[]>;
}

interface Document extends Words {
  bytes: number;
  revision: number;
}

/**
 * How long a conversation goes without a save before its words are read. One at work is saved ten times a second, and each
 * reading takes the whole file in a thread of its own; until then a search looks in the file, as it does for any without words.
 */
const QUIET = 5_000;

export const searchOf = (directory: string, jobs: StoreJobs, quiet = QUIET): Search => {
  const documents = new Map<string, Document>();
  /** The ones whose words are to be read, and when each was last saved. */
  const pending = new Map<string, number>();
  let waking: NodeJS.Timeout | undefined;
  /** What was saved or removed while the first reading runs: it knows better than the older record that was read. */
  let touched: Set<string> | undefined = new Set();
  let failed = false;
  let stopped = false;
  let revision = 0;
  let payload = 0;
  let working: Promise<void> | undefined;

  const drop = (id: string): void => {
    payload -= documents.get(id)?.bytes ?? 0;
    documents.delete(id);
  };
  const insert = (id: string, words: Words, at: number): void => {
    drop(id);
    const bytes = byteLength(words.words);
    documents.set(id, { ...words, bytes, revision: at });
    payload += bytes;
    if (payload <= PAYLOAD_BUDGET) return;
    for (const [old, doc] of [...documents].filter(([, d]) => d.bytes).sort(([, a], [, b]) => a.updated - b.updated)) {
      documents.set(old, { ...doc, words: '', bytes: 0, complete: false });
      payload -= doc.bytes;
      if (payload <= PAYLOAD_BUDGET) return;
    }
  };

  const build = async (): Promise<void> => {
    const files = (await readdir(directory)).filter((f) => f.endsWith('.json'));
    // The words of a conversation deleted while Faber was being cut.
    const there = new Set(files.map((file) => `${file.slice(0, -5)}.txt`));
    const kept = wordsFolder(directory);
    // A link leads to a folder that is not Faber's to clean.
    const own = (await lstat(kept).catch(() => undefined))?.isDirectory();
    for (const name of own ? await readdir(kept).catch(() => []) : []) if (!there.has(name)) await rm(join(kept, name), { force: true }).catch(() => {});
    for (const file of files) {
      if (stopped) return;
      const id = file.slice(0, -5);
      if (!plainId(id)) continue;
      const words = await jobs.wordsOf(directory, id);
      if (words && !touched!.has(id)) insert(id, words, 0);
    }
    touched = undefined;
  };
  const catchUp = async (now: boolean): Promise<void> => {
    while (!stopped) {
      const id = [...pending].find(([, at]) => now || performance.now() - at >= quiet)?.[0];
      if (id === undefined) break;
      pending.delete(id);
      const at = documents.get(id)?.revision;
      // One that could not be read stays without words, and is looked for in its file.
      const words = await jobs.wordsOf(directory, id).catch(() => undefined);
      if (words && at !== undefined && documents.get(id)?.revision === at) insert(id, words, at);
    }
  };
  const work = (now = false): void => {
    if (touched || failed) return;
    working ??= catchUp(now).finally(() => {
      working = undefined;
      later();
    });
  };
  const later = (): void => {
    if (stopped || waking || !pending.size) return;
    // What is left for the one that waits longest, so none waits the whole time twice.
    const left = quiet - (performance.now() - Math.min(...pending.values()));
    waking = setTimeout(() => {
      waking = undefined;
      work();
    }, Math.max(1, Math.ceil(left)));
    waking.unref();
  };

  const removed = (id: string): void => {
    touched?.add(id);
    pending.delete(id);
    drop(id);
    if (plainId(id)) void rm(wordsFile(directory, id), { force: true }).catch(() => {});
  };

  const query = async (text: string, { area, project }: Omit<Asked, 'words'>, limit: number, signal?: AbortSignal, asking?: string): Promise<Results> => {
    if (failed) throw fault('read');
    const [words, ready] = [queryWords(text), !touched];
    if (!words.length || limit === 0) return { ready, hits: [] };
    const candidates = [...documents]
      .filter(([id, d]) => id !== asking && d.area === area && (project === undefined || d.projectId === project))
      .sort(([a, one], [b, two]) => two.updated - one.updated || (a < b ? -1 : 1));
    const hits: Hit[] = [];
    for (const [id, doc] of candidates) {
      if (signal?.aborted || hits.length === limit) break;
      if (doc.complete && !words.every((w) => hasPrefix(doc.words, w))) continue;
      const hit = await jobs.hitIn(directory, id, { words, area, ...(project === undefined ? {} : { project }) });
      if (hit) hits.push(hit);
    }
    return { ready, hits };
  };

  const near = async (text: string, project: string, asking: string, known: readonly Hit[]): Promise<Hit[]> => {
    const [stems, left] = [stemsOf(text), new Set([asking, ...known.map((hit) => hit.conversationId)])];
    const inProject = [...documents].filter(([, d]) => d.area === 'project' && d.projectId === project && d.words);
    const weights = worthOf(stems.map((w) => inProject.filter(([, d]) => hasPrefix(d.words, w)).length), inProject.length);
    const closest = inProject
      .map(([id, d]) => ({ id, updated: d.updated, held: sum(stems.map((w, i) => (hasPrefix(d.words, w) ? weights[i]! : 0))) }))
      // Less than half of what was asked is another subject.
      .filter(({ id, held }) => !left.has(id) && held > 0 && held >= sum(weights) / 2)
      .sort((a, b) => b.held - a.held || b.updated - a.updated)
      .slice(0, LOOKED);
    const hits: Hit[] = [];
    for (const { id } of closest) {
      const hit = await jobs.hitIn(directory, id, { words: stems, weights, area: 'project', project });
      if (hit) hits.push(hit);
    }
    return hits.sort((a, b) => b.held! - a.held! || b.updatedAt - a.updatedAt).slice(0, NEAR);
  };

  return {
    async start() {
      try {
        await build();
      } catch {
        failed = true;
        return;
      }
      work();
    },
    async settled() {
      do {
        await working;
        if (pending.size && !stopped) work(true);
      } while (working);
    },
    stop() {
      stopped = true;
      clearTimeout(waking);
    },
    saved({ id, area, projectId, updatedAt }, temporary) {
      if (temporary) return removed(id);
      if (!plainId(id)) return;
      touched?.add(id);
      insert(id, { area, ...(projectId === undefined ? {} : { projectId }), updated: updatedAt, words: '', complete: false }, ++revision);
      pending.set(id, performance.now());
      later();
    },
    removed,
    query: (text, area, signal) => query(text, { area }, HIT_LIMIT, signal),
    async queryProject(text, project, asking, limit) {
      const found = await query(text, { area: 'project', project }, limit, undefined, asking);
      return limit === 0 || found.hits.length >= Math.min(FEW, limit) ? found : { ...found, near: await near(text, project, asking, found.hits) };
    },
    async promptHistory(conversation, area, project, signal) {
      // The first press of Up never waits for the index: until it is ready the files' own times say which are newer.
      const ids = touched
        ? await recentFiles(directory, conversation)
        : [...documents]
            .filter(([, d]) => d.area === area && (area !== 'project' || d.projectId === project))
            .sort(([a, one], [b, two]) => Number(b === conversation) - Number(a === conversation) || two.updated - one.updated || (a < b ? -1 : 1))
            .map(([id]) => id);
      return promptHistoryOf(directory, jobs, ids, area, project, signal);
    },
  };
};
