// What reads whole conversations for search and for the prompts of the past: hundreds of megabytes at a start, so it can run
// in a worker. Each takes and answers plain values and keeps nothing in memory.
import { open, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { temporaryBeside } from '../lib/files.ts';
import { byteLength, isBlank } from '../lib/text.ts';
import { type Codec, bool, def, json, opt, req, str, struct, u64 } from '../shared/codec/codec.ts';
import { fromWire } from '../shared/codec/json.ts';
import { area as areaCodec, role as roleCodec } from '../shared/codec/model.ts';
import type { Area, Role } from '../shared/model.ts';
import type { MessageHit } from '../shared/store.ts';
import { fault } from './fault.ts';
import { stampOf } from './list.ts';
import { paced } from './pace.ts';
import { ensureFolder, readPlain } from './plain.ts';
import { type Opened, type Run, load, withRecord } from './records.ts';
import { type Indexed, indexOf } from './row.ts';
import { firstFields } from './scan.ts';
import { type SearchMessage, heldIn, searchHead, searchMessage, snippet, sum, visible, vocabulary } from './search_text.ts';

/** A message that matched, with what a project's agent is told of it beside what the screen shows. */
export interface Hit extends MessageHit {
  updatedAt: number;
  archived: boolean;
  /** The message and when it was written. */
  message: string;
  at: number;
  /** Neither a reply nor the brief another agent opened the conversation with. */
  byPerson: boolean;
  /** With weights: what the message holds of them. */
  held?: number;
}
export interface Words {
  area: Area;
  projectId?: string;
  updated: number;
  /** Sorted, a line each. */
  words: string;
  /** Whether they are all of them. */
  complete: boolean;
}
export interface Asked {
  words: readonly string[];
  area: Area;
  /** The project whose agent asks. */
  project?: string;
  /** What each word is worth: the message that holds the most is the answer, instead of the first that holds them all. */
  weights?: readonly number[];
}
export interface PromptsAsked {
  area: Area;
  projectId?: string;
  /** How many bytes may still be read for this answer. */
  budget: number;
}

/** What each answers undefined for: a conversation that is not there, cannot be read or is not asked for. */
export interface StoreJobs {
  rowOf(directory: string, id: string, signal?: AbortSignal): Promise<Indexed | undefined>;
  wordsOf(directory: string, id: string): Promise<Words | undefined>;
  hitIn(directory: string, id: string, asked: Asked): Promise<Hit | undefined>;
  /** The person's own prompts, the newest first, and how much was read to find them. */
  promptsOf(directory: string, id: string, asked: PromptsAsked): Promise<{ read: number; prompts: string[] }>;
}

/** How much of a message an agent is shown: the screen's 80 characters seldom told it whether to read on. */
const AGENT_SPAN = 160;

const readable = async <T>(directory: string, id: string, use: (record: Opened) => Promise<T | undefined>): Promise<T | undefined> =>
  withRecord(directory, id, paced(), use).catch(() => undefined);

const messagesOf = async (run: Run): Promise<SearchMessage[]> => (await run.read()).map((m) => fromWire(searchMessage, m));

const takeWords: StoreJobs['wordsOf'] = (directory, id) =>
  readable(directory, id, async ({ fields, runs }) => {
    const head = fromWire(searchHead, fields);
    if (head.temporary || head.id !== id) return undefined;
    const found = vocabulary();
    for (const run of runs) for (const m of await messagesOf(run)) found.add(visible(m));
    return { area: head.area, ...(head.projectId === undefined ? {} : { projectId: head.projectId }), updated: head.updatedAt, ...found.done() };
  });

// ---- The words, kept beside the conversations ----

/** One small file for each conversation, so a start reads a megabyte of words and not every conversation again. */
export const wordsFolder = (directory: string): string => join(dirname(directory), 'search-words');
export const wordsFile = (directory: string, id: string): string => join(wordsFolder(directory), `${id}.txt`);
/** Raise it when what `visible` or `vocabulary` takes of a message changes: words kept under other rules are taken again. */
const WORDS_VERSION = 1;

const keptHead = struct<Omit<Words, 'words'> & { version: number; stamp: string; bytes: number }>({
  version: req(u64), stamp: req(str), bytes: req(u64), area: req(areaCodec), projectId: opt(str), updated: req(u64), complete: req(bool),
});
/** What was kept of the file with this stamp; undefined when there is none, or it is not whole. */
const keptWords = async (file: string, stamp: string): Promise<Words | undefined> => {
  try {
    const text = (await readPlain(file))?.bytes.toString() ?? '';
    const end = text.indexOf('\n');
    const { version, stamp: of, bytes, ...rest } = fromWire(keptHead, JSON.parse(text.slice(0, end)));
    const words = text.slice(end + 1);
    return version === WORDS_VERSION && of === stamp && byteLength(words) === bytes ? { ...rest, words } : undefined;
  } catch {
    return undefined;
  }
};
/** Only a help for the next start: one that cannot be written leaves that start to read the conversation. */
const keepWords = async (file: string, stamp: string, { words, ...rest }: Words): Promise<void> => {
  const temporary = temporaryBeside(file);
  try {
    await ensureFolder(dirname(file));
    await writeFile(temporary, `${JSON.stringify({ version: WORDS_VERSION, stamp, bytes: byteLength(words), ...rest })}\n${words}`);
    await rename(temporary, file);
  } catch {
    await rm(temporary, { force: true }).catch(() => {});
  }
};
const wordsOf: StoreJobs['wordsOf'] = async (directory, id) => {
  const [main, file] = [join(directory, `${id}.json`), wordsFile(directory, id)];
  const stamp = await stampOf(main);
  const kept = stamp && (await keptWords(file, stamp));
  if (kept) return kept;
  const words = await takeWords(directory, id);
  // Saved or deleted meanwhile: these are not the words of what is there now.
  if (words && stamp && (await stampOf(main)) === stamp) {
    await keepWords(file, stamp, words);
    // Deleted while they were written: what the deletion took away must not come back.
    if (!(await stampOf(main))) await rm(file, { force: true }).catch(() => {});
  }
  return words;
};

const latestVendor = async (runs: readonly Run[]): Promise<string | undefined> => {
  for (const run of runs.toReversed()) {
    const said = (await messagesOf(run)).findLast((m) => m.vendor);
    if (said) return said.vendor;
  }
  return undefined;
};
const hitIn: StoreJobs['hitIn'] = (directory, id, { words, area, project, weights }) =>
  readable(directory, id, async ({ fields, runs }) => {
    const head = fromWire(searchHead, fields);
    if (head.temporary || head.id !== id || head.area !== area || (project !== undefined && head.projectId !== project)) return undefined;
    // An agent's own search never carries what a model on this PC answers to a subscription; the person's does.
    if (project !== undefined && (await latestVendor(runs)) === 'local') return undefined;
    // A conversation another agent started opens with that agent's brief, which is not the person's own words.
    let brief = head.startedBy !== undefined;
    let index = 0;
    let best: Hit | undefined;
    for (const run of runs) {
      for (const m of await messagesOf(run)) {
        const person = m.role === 'user' && !brief;
        if (m.role === 'user') brief = false;
        const text = visible(m);
        const each = weights && heldIn(text, words, weights);
        const held = each && sum(each);
        // The rarest word it holds says best what the message is about.
        const shown = each ? words.filter((_, i) => i === each.indexOf(Math.max(...each))) : words;
        const found = held === undefined || held > (best?.held ?? 0) ? snippet(text, shown, project === undefined ? undefined : AGENT_SPAN) : undefined;
        if (found) best = { conversationId: id, area, title: head.title, messageIndex: index, ...found, updatedAt: head.updatedAt, archived: head.archivedAt !== undefined, byPerson: person, message: m.id, at: m.at, ...(held === undefined ? {} : { held }) };
        if (best && !weights) return best;
        index++;
      }
    }
    return best;
  });

// ---- Prompts of the past ----

export const PROMPTS = 200;
export const PROMPT_BYTES = 2 << 20;
/** No more than this of one conversation is read, its newest part first. */
const FILE_LIMIT = 16 << 20;
/** The scope is among the first fields of the files written today. */
const PROBE = 8 << 10;

const scope = struct<{ id: string; temporary: boolean; area: Area; projectId?: string }>({ id: req(str), temporary: def(bool, () => false), area: req(areaCodec), projectId: opt(str) });
/** Only of the person's own messages is the text looked at: an answer's may be anything. */
const kind: Codec<{ role: Role; wake?: unknown }> = struct<{ role: Role; wake?: unknown }>({ role: req(roleCodec), wake: opt(json) });
const prompt = struct<{ text: string; at: number }>({ text: req(str), at: req(u64) });

/** How long the file is, when its first bytes do not already say it is another scope's. */
const probe = async (path: string, id: string, { area, projectId }: PromptsAsked): Promise<{ read: number; size?: number }> => {
  const file = await open(path).catch(() => undefined);
  if (!file) return { read: 0 };
  try {
    const { size } = await file.stat();
    const { bytesRead, buffer } = await file.read(Buffer.alloc(Math.min(PROBE, size)), 0);
    const first = firstFields(buffer.subarray(0, bytesRead), ['id', 'area', 'projectId']);
    const other = (name: string, wanted: string | null): boolean => first.has(name) && first.get(name) !== wanted;
    const foreign = other('id', id) || other('area', area) || (area === 'project' && other('projectId', projectId ?? null));
    return foreign ? { read: bytesRead } : { read: 0, size };
  } catch {
    return { read: 0 };
  } finally {
    await file.close();
  }
};

/** The newest prompts of one conversation, each text once, within what an answer may hold. */
const newest = (all: { text: string; at: number }[]): string[] => {
  const seen = new Set<string>();
  let bytes = 0;
  // Of two at the same moment the later in the conversation is the newer.
  for (const { text } of all.reverse().sort((a, b) => b.at - a.at)) {
    if (seen.has(text)) continue;
    bytes += byteLength(text);
    if (seen.size === PROMPTS || bytes > PROMPT_BYTES) break;
    seen.add(text);
  }
  return [...seen];
};
const promptsOf: StoreJobs['promptsOf'] = async (directory, id, asked) => {
  const nothing = await probe(join(directory, `${id}.json`), id, asked);
  const { size } = nothing;
  if (size === undefined || size > FILE_LIMIT || size > asked.budget) return { read: nothing.read, prompts: [] };
  let read = size;
  const prompts = await readable(directory, id, async ({ fields, runs }) => {
    const head = fromWire(scope, fields);
    if (head.temporary || head.id !== id || head.area !== asked.area || (asked.area === 'project' && head.projectId !== asked.projectId)) return undefined;
    const pages: { text: string; at: number }[][] = [];
    const limit = Math.min(FILE_LIMIT, asked.budget);
    for (const run of runs.toReversed()) {
      if (run.apart && read + run.bytes > limit) break;
      if (run.apart) read += run.bytes;
      const mine = (await run.read()).filter((m) => {
        const { role, wake } = fromWire(kind, m);
        return role === 'user' && wake === undefined;
      });
      pages.unshift(mine.map((m) => fromWire(prompt, m)).filter(({ text }) => !isBlank(text) && byteLength(text) <= PROMPT_BYTES));
    }
    return newest(pages.flat());
  });
  return { read, prompts: prompts ?? [] };
};

const rowOf: StoreJobs['rowOf'] = async (directory, id) => {
  const c = (await load(directory, id, paced()))?.conversation;
  if (!c) return undefined;
  if (c.id !== id) throw fault('corrupt');
  return indexOf(c);
};

export const STORE_JOBS: StoreJobs = { rowOf, wordsOf, hitIn, promptsOf };
