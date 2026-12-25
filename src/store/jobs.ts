// What reads whole conversations for search and for the prompts of the past: hundreds of megabytes at a start, so it can run
// in a worker. Each takes and answers plain values and keeps nothing.
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { retryBusy } from '../lib/files.ts';
import { byteLength, isBlank } from '../lib/text.ts';
import { type Codec, bool, def, json, opt, req, str, struct, u64 } from '../shared/codec/codec.ts';
import { fromWire } from '../shared/codec/json.ts';
import { area as areaCodec, role as roleCodec } from '../shared/codec/model.ts';
import type { Area, Role } from '../shared/model.ts';
import type { MessageHit } from '../shared/store.ts';
import { fault, isFault } from './fault.ts';
import { paced } from './pace.ts';
import { type Opened, type Run, load, withRecord } from './records.ts';
import { type Indexed, indexOf } from './row.ts';
import { firstFields } from './scan.ts';
import { type SearchMessage, searchHead, searchMessage, snippet, visible, vocabulary } from './search_text.ts';

/** A message that matched, with what a project's agent is told of it beside what the screen shows. */
export interface Hit extends MessageHit {
  updatedAt: number;
  archived: boolean;
  /** The message and when it was written. */
  message: string;
  at: number;
  /** Neither a reply nor the brief another agent opened the conversation with. */
  byPerson: boolean;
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

const readable = async <T>(directory: string, id: string, use: (record: Opened) => Promise<T | undefined>): Promise<T | undefined> =>
  withRecord(directory, id, paced(), use).catch(() => undefined);

const messagesOf = async (run: Run): Promise<SearchMessage[]> => (await run.read()).map((m) => fromWire(searchMessage, m));

const wordsOf: StoreJobs['wordsOf'] = (directory, id) =>
  readable(directory, id, async ({ fields, runs }) => {
    const head = fromWire(searchHead, fields);
    if (head.temporary || head.id !== id) return undefined;
    const found = vocabulary();
    for (const run of runs) for (const m of await messagesOf(run)) found.add(visible(m));
    return { area: head.area, ...(head.projectId === undefined ? {} : { projectId: head.projectId }), updated: head.updatedAt, ...found.done() };
  });

const latestVendor = async (runs: readonly Run[]): Promise<string | undefined> => {
  for (const run of runs.toReversed()) {
    const said = (await messagesOf(run)).findLast((m) => m.vendor);
    if (said) return said.vendor;
  }
  return undefined;
};
const hitIn: StoreJobs['hitIn'] = (directory, id, { words, area, project }) =>
  readable(directory, id, async ({ fields, runs }) => {
    const head = fromWire(searchHead, fields);
    if (head.temporary || head.id !== id || head.area !== area || (project !== undefined && head.projectId !== project)) return undefined;
    // An agent's own search never carries what a model on this PC answers to a subscription; the person's does.
    if (project !== undefined && (await latestVendor(runs)) === 'local') return undefined;
    // A conversation another agent started opens with that agent's brief, which is not the person's own words.
    let brief = head.startedBy !== undefined;
    let index = 0;
    for (const run of runs) {
      for (const m of await messagesOf(run)) {
        const person = m.role === 'user' && !brief;
        if (m.role === 'user') brief = false;
        const found = snippet(visible(m), words);
        if (found) return { conversationId: id, area, title: head.title, messageIndex: index, ...found, updatedAt: head.updatedAt, archived: head.archivedAt !== undefined, byPerson: person, message: m.id, at: m.at };
        index++;
      }
    }
    return undefined;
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
  const c = (await retryBusy(() => load(directory, id, paced()), { when: (e) => isFault(e, 'read') }))?.conversation;
  if (!c) return undefined;
  if (c.id !== id) throw fault('corrupt');
  return indexOf(c);
};

export const STORE_JOBS: StoreJobs = { rowOf, wordsOf, hitIn, promptsOf };
