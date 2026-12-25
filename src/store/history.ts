// Some messages of a saved conversation and the little that describes the whole of it, read without opening it in the engine.
import { type Codec, bool, def, json, list, opt, req, str, struct, uint } from '../shared/codec/codec.ts';
import { fromWire } from '../shared/codec/json.ts';
import { area, message as messageCodec, role as roleCodec, status, waitingOn, wrapUp } from '../shared/codec/model.ts';
import type { Conversation, Message, Role, RunStateName, Status, WaitingOn, WrapUp } from '../shared/model.ts';
import type { ConversationHeaders, ReplyIndex } from '../shared/store.ts';
import { trim } from '../lib/text.ts';
import { fault } from './fault.ts';
import type { Rest } from './pace.ts';
import type { Stamp } from './plain.ts';
import type { Opened, Run } from './records.ts';

export interface ClosingBox {
  recap: string;
  done: boolean;
  ask?: string;
}
export interface Conclusion {
  id: string;
  at: number;
  closing: ClosingBox;
}
export interface ReplyEnd {
  id: string;
  status?: Status;
  closed: boolean;
  error: boolean;
  done: boolean;
}
export interface LatestReply {
  title: string;
  id: string;
  words: string;
  state: RunStateName;
}
/** A project's saved conversation: its newest reply when that is enough, else all of it. */
export type ProjectHistory = { latest: LatestReply } | { complete: Conversation };

export interface Page {
  id: string;
  title: string;
  temporary: boolean;
  projectId?: string;
  startedBy?: string;
  waitingOn?: WaitingOn;
  /** How many messages the conversation has. */
  count: number;
  messages: Message[];
  /** How the conversation's last message ended, when it is a reply. */
  lastReply?: ReplyEnd;
  /** The newest closing box. */
  conclusion?: Conclusion;
  /** The version of the file it was read from; missing for a page of a conversation in memory. */
  savedVersion?: Stamp;
}
export const inProject = (page: Pick<Page, 'temporary' | 'projectId'>, project: string): boolean => !page.temporary && page.projectId === project;

/** The reply and its closing words, as another agent reads them. */
export const said = (text: string, wrap?: WrapUp): string => {
  if (!wrap) return text;
  const words = wrap.ask === undefined ? wrap.recap : `${wrap.recap}\n${wrap.ask} (${(wrap.actions ?? []).join(' / ')})`;
  return trim(`${text}\n\n${words}`);
};

// ---- What is read of every message ----

interface Facts {
  id: string;
  at: number;
  role: Role;
  status?: Status;
  closed: boolean;
  /** Only its presence matters here. */
  error?: unknown;
  wrapUp?: ClosingBox;
}
const closingBox: Codec<ClosingBox> = struct<ClosingBox>({ recap: req(str), done: def(bool, () => false), ask: opt(str) });
const facts: Codec<Facts> = struct<Facts>({ id: req(str), at: req(uint), role: req(roleCodec), status: opt(status), closed: def(bool, () => false), error: opt(json), wrapUp: opt(closingBox) });
const header = struct<{ id: string; role: Role; at: number; status?: Status }>({ id: req(str), role: req(roleCodec), at: req(uint), status: opt(status) });

const endOf = (m: Facts): ReplyEnd | undefined =>
  m.role === 'assistant' ? { id: m.id, ...(m.status ? { status: m.status } : {}), closed: m.closed, error: m.error !== undefined, done: m.wrapUp?.done ?? false } : undefined;
const factsOf = (m: Message): Facts => fromWire(facts, { ...m, status: m.status ?? null });

/** The messages before number `end`, newest first, until one closes a reply. */
const conclusionIn = (messages: readonly Facts[]): Conclusion | undefined => {
  const m = messages.findLast((f) => f.role === 'assistant' && f.wrapUp);
  return m && { id: m.id, at: m.at, closing: m.wrapUp! };
};

// ---- A page ----

/** A page of a conversation in memory. */
export const pageOf = (c: Conversation, start: number, limit: number): Page => {
  const last = c.messages.at(-1);
  const closing = c.messages.findLast((m) => m.role === 'assistant' && m.wrapUp);
  const lastReply = last && endOf(factsOf(last));
  const conclusion = closing && conclusionIn([factsOf(closing)]);
  return {
    id: c.id,
    title: c.title,
    temporary: c.temporary ?? false,
    ...(c.projectId === undefined ? {} : { projectId: c.projectId }),
    ...(c.startedBy === undefined ? {} : { startedBy: c.startedBy }),
    ...(c.waitingOn ? { waitingOn: c.waitingOn } : {}),
    count: c.messages.length,
    messages: c.messages.slice(start, start + limit),
    ...(lastReply ? { lastReply } : {}),
    ...(conclusion ? { conclusion } : {}),
  };
};

type Head = Pick<Page, 'id' | 'title' | 'temporary' | 'projectId' | 'startedBy' | 'waitingOn'> & { area: string; createdAt: number; updatedAt: number };
const head: Codec<Head> = struct<Head>({
  id: req(str),
  title: req(str),
  area: req(area),
  createdAt: req(uint),
  updatedAt: req(uint),
  temporary: def(bool, () => false),
  projectId: opt(str),
  startedBy: opt(str),
  waitingOn: opt(waitingOn),
});
const headOf = (record: Opened): Omit<Head, 'area' | 'createdAt' | 'updatedAt'> => {
  const { area: _, createdAt: __, updatedAt: ___, ...page } = fromWire(head, record.fields);
  return page;
};
const countOf = (runs: readonly Run[]): number => runs.reduce((sum, r) => sum + r.count, 0);

/** Which messages a page wants, once it is known how many there are. */
export type Selection = (count: number) => { start: number; limit: number };

/** A page of a saved conversation. Only the runs it needs are read: the ones selected, and back to the newest closing box. */
export const readPage = async (record: Opened, select: Selection, rest: Rest): Promise<Page> => {
  const top = headOf(record);
  const count = countOf(record.runs);
  const { start, limit } = select(count);
  const pieces: Message[][] = [];
  let last: Facts | undefined;
  let conclusion: Conclusion | undefined;
  for (let i = record.runs.length - 1, end = count; i >= 0; i--) {
    const run = record.runs[i]!;
    const from = end - run.count;
    const [first, after] = [Math.max(start, from), Math.min(start + limit, end)];
    if (first < after || !last || !conclusion) {
      const raw = await run.read();
      const all = await paced(raw, (m) => fromWire(facts, m), rest);
      last ??= all.at(-1);
      conclusion ??= conclusionIn(all);
      if (first < after) pieces.unshift(await paced(raw.slice(first - from, after - from), (m) => fromWire(messageCodec, m), rest));
    }
    end = from;
  }
  const lastReply = last && endOf(last);
  return { ...top, count, messages: pieces.flat(), ...(lastReply ? { lastReply } : {}), ...(conclusion ? { conclusion } : {}), savedVersion: record.stamp };
};
const paced = async <T>(raw: readonly unknown[], read: (m: unknown) => T, rest: Rest): Promise<T[]> => {
  const out: T[] = [];
  for (const m of raw) {
    out.push(read(m));
    const wait = rest();
    if (wait) await wait;
  }
  return out;
};

// ---- Headers ----

const headersFrom = (id: string, all: readonly { id: string; role: Role; at: number; status?: Status }[], start: number, limit: number, role?: Role): ConversationHeaders => {
  const numbered = all.map(({ id: message, role: who, at, status: how }, i) => ({ number: i + 1, id: message, role: who, at, ...(how ? { status: how } : {}) }));
  const matching = role ? numbered.filter((h) => h.role === role) : numbered;
  return { id, total: all.length, matching: matching.length, headers: matching.slice(start, start + limit) };
};
/** The positions, roles and times of the messages, numbered from one over the whole conversation. */
export const headersOf = (c: Conversation, start: number, limit: number, role?: Role): ConversationHeaders => headersFrom(c.id, c.messages, start, limit, role);
/** The same of a saved one, whose bodies are not looked at. A reply that was streaming then has stopped by now. */
export const readHeaders = async (record: Opened, start: number, limit: number, rest: Rest, role?: Role): Promise<{ headers: ConversationHeaders; page: Pick<Page, 'temporary' | 'projectId'> }> => {
  const page = headOf(record);
  const all: ReturnType<typeof header.read>[] = [];
  for (const run of record.runs) {
    for (const h of await paced(await run.read(), (m) => fromWire(header, m), rest)) all.push(h.status === 'streaming' ? { ...h, status: 'stopped' } : h);
  }
  return { headers: headersFrom(page.id, all, start, limit, role), page };
};

// ---- The newest reply ----

const latestWords = struct<{ id: string; role: Role; text: string; wrapUp?: WrapUp; status?: Status; permissions?: unknown[] }>({
  id: req(str),
  role: req(roleCodec),
  text: req(str),
  wrapUp: opt(wrapUp),
  status: opt(status),
  permissions: opt(list(json)),
});
const justRole = struct<{ role: Role }>({ role: req(roleCodec) });
/** The reply an index points at, if the record still has it there and it is still the last one. */
export const readLatest = async (record: Opened, index: ReplyIndex, state: RunStateName): Promise<LatestReply | undefined> => {
  if (countOf(record.runs) !== index.count) return undefined;
  const { title } = headOf(record);
  for (let i = record.runs.length - 1, end = index.count; i >= 0; i--) {
    const from = end - record.runs[i]!.count;
    const raw = await record.runs[i]!.read();
    const after = raw.slice(Math.max(0, index.position + 1 - from));
    if (after.some((m) => fromWire(justRole, m).role === 'assistant')) return undefined;
    if (index.position >= from) {
      const reply = fromWire(latestWords, raw[index.position - from]);
      const usable = reply.id === index.id && reply.role === 'assistant' && reply.status !== 'streaming' && !reply.permissions?.length;
      return usable ? { title, id: reply.id, words: said(reply.text, reply.wrapUp), state } : undefined;
    }
    end = from;
  }
  throw fault('corrupt');
};
