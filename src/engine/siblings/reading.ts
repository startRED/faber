// What an agent may read of the project's other conversations: their latest answer, numbered messages, headers, steps, the
// ends of their background commands, and the list. A saved conversation is read from its file without coming to memory, and
// the answer goes out only if the file and the reader's project are still the same.
import { createHash } from 'node:crypto';
import type { Services } from '../../contract/ports.ts';
import type { Read } from '../../contract/state.ts';
import type { Version } from '../../contract/store.ts';
import { TOOL_OUTPUT_CHARS } from '../../contract/driver.ts';
import type { CommandRecord } from '../../core/background.ts';
import { savedState } from '../../core/conversation_state.ts';
import { said, visibleWords } from '../../core/model.ts';
import { valueText } from '../../drivers/json.ts';
import { refuse } from '../../drivers/progress/common.ts';
import * as words from '../../drivers/sibling.ts';
import type { Request } from '../../drivers/sibling/request.ts';
import { field } from '../../lib/json.ts';
import { byCodePoint, byteLength, charCount, isBlank, lastChars, nthAt, takeChars } from '../../lib/text.ts';
import type { Conversation, Message, Role, RunStateName, Summary, ToolUse } from '../../shared/model.ts';
import type { ConversationHeaders } from '../../shared/store.ts';
import { headersOf } from '../../store/history.ts';
import { liveState } from '../plans/members.ts';
import { DIAGNOSTIC_CHARS, MAX_DIAGNOSTIC_BYTES, maskedDiagnostic } from './masking.ts';
import { lastReply } from './rules.ts';

const OUTSIDE = 'no conversation with that id is in this project';
const NO_PROJECT = 'this conversation has no project';
const CHANGED = 'the saved conversation changed; read it again';

type Of<T extends Request['type']> = Extract<Request, { readonly type: T }>;
/** With the number the newest ones begin at in place of none. */
type Numbered<T extends 'readMessages' | 'readSteps'> = Of<T> & { readonly from: number };
interface Page {
  readonly id: string;
  readonly startedBy: string | undefined;
  readonly count: number;
  readonly messages: readonly Readonly<Message>[];
}
/** What was read of a file, once its record says that the reader may have it. */
interface Found<T> {
  readonly version: Version;
  of(head: Conversation): T;
}
interface Preview {
  readonly title: string;
  readonly state: RunStateName;
  /** The reply it is of; none for a conversation with no words yet. */
  readonly reply: string | undefined;
  readonly words: string;
}
/** One read of another conversation: the reader's turn, what it was answered, and how full its context was then. */
interface Seen {
  readonly turn: string;
  readonly answer: string;
  readonly used: number;
}
// ---- What a page says ----

const failed = (call: ToolUse): boolean => call.ok === false && !call.declined && !call.interrupted;

/** Messages by number, each cut to its share of one answer. */
const messagesText = (page: Page, { from, limit, offset }: Numbered<'readMessages'>): string => {
  const most = Math.floor(words.MAX_READ / limit);
  const messages = page.messages.map((m, index) => {
    const failures = m.tools?.filter(failed).length ?? 0;
    let room = most;
    let error = {};
    if (offset === 0 && m.error !== undefined) {
      const masked = maskedDiagnostic(m.error);
      const excerpt = takeChars(masked, Math.min(Math.floor(most / 4), 400));
      room -= charCount(excerpt);
      error = { error: excerpt, ...(excerpt.length < masked.length || byteLength(m.error) > MAX_DIAGNOSTIC_BYTES ? { errorTruncated: true } : {}) };
    }
    const recap = m.wrapUp ? maskedDiagnostic(visibleWords(m.wrapUp)) : '';
    const whole = m.text === '' || recap === '' ? m.text + recap : `${m.text}\n\n${recap}`;
    const rest = whole.slice(nthAt(whole, offset) ?? whole.length);
    const text = takeChars(rest, room);
    return {
      id: m.id, number: from + index, role: m.role, text, ...error,
      ...(m.status === undefined ? {} : { status: m.status }),
      ...(m.closed ? { closed: true } : {}),
      ...(failures > 0 ? { failedSteps: failures } : {}),
      ...(text.length < rest.length ? { nextOffset: offset + room } : {}),
    };
  });
  return valueText({ id: page.id, count: page.count, messages });
};

/** What a step left that helps to understand it: the end of a failure, or what a search on the web asked. */
const diagnosticOf = (call: ToolUse): { readonly text: string; readonly whole: boolean } | null => {
  const words = (value: unknown, whole: boolean) => (typeof value === 'string' && !isBlank(value) ? { text: value, whole } : null);
  if (failed(call)) return words(call.failure_tail ?? call.output, false);
  if (call.ok !== true || call.declined || call.interrupted) return null;
  if (call.name === 'webSearch') return words(call.output, true);
  if (call.name === 'WebSearch') return words(field(call.input, 'query'), true);
  return call.name === 'WebFetch' ? words(field(call.input, 'url'), true) : null;
};
const excerptOf = (call: ToolUse, { text, whole }: { readonly text: string; readonly whole: boolean }): Record<string, unknown> => {
  const kept = failed(call) && call.failure_tail !== undefined;
  // Older records do not say whether they were cut. The last line can hold part of a credential.
  const cut = !kept && charCount(text) >= TOOL_OUTPUT_CHARS;
  const masked = maskedDiagnostic(cut ? text.slice(0, Math.max(0, text.lastIndexOf('\n'))) : text);
  const diagnostic = whole ? takeChars(masked, DIAGNOSTIC_CHARS) : lastChars(masked, DIAGNOSTIC_CHARS);
  return { diagnostic, ...(diagnostic.length < masked.length || cut || kept ? { diagnosticTruncated: true } : {}) };
};
/** The tools one message used. Their diagnostics are for its own conversation and the one that started it. */
const stepsText = (page: Page, reader: string, { from, limit, offset, tool, failedOnly }: Numbered<'readSteps'>): string => {
  const m = page.messages[0] ?? refuse('there is no message at that number');
  const tools = m.tools ?? [];
  const owns = reader === page.id || page.startedBy === reader;
  const step = (call: ToolUse, whole: boolean): Record<string, unknown> => {
    const found = owns ? diagnosticOf(call) : null;
    const took = call.ended !== undefined && call.started !== undefined && call.ended >= call.started ? call.ended - call.started : null;
    return {
      id: call.id, name: call.name, ok: call.ok ?? null, declined: call.declined ?? false, interrupted: call.interrupted ?? false,
      check: call.check ?? false, parent: call.parent ?? null, durationMs: took, diagnosticAvailable: found !== null,
      ...(call.exitCode === undefined ? {} : { exitCode: call.exitCode }),
      ...(whole && found ? excerptOf(call, found) : {}),
    };
  };
  const head = { id: page.id, messageId: m.id, number: from };
  if (tool !== null) {
    const call = tools.find((one) => one.id === tool) ?? refuse('no tool with that id in this message');
    return valueText({ ...head, count: tools.length, tools: [step(call, true)] });
  }
  const all = failedOnly ? tools.filter(failed) : tools;
  const end = offset + limit;
  return valueText({ ...head, count: all.length, tools: all.slice(offset, end).map((call) => step(call, false)), ...(end < all.length ? { nextOffset: end } : {}) });
};

const commandRows = (id: string, rows: readonly CommandRecord[], details: boolean, runningOnly: boolean): string => {
  const items = rows.map((row) => {
    const available = !row.outputTruncated && !isBlank(row.output);
    const masked = details && available ? maskedDiagnostic(row.output) : null;
    const output = masked === null ? null : lastChars(masked, DIAGNOSTIC_CHARS);
    return {
      id: row.id, vendor: row.vendor, started: row.started, ended: row.ended, state: row.state ?? 'unknown', outputAvailable: available,
      outputTruncated: output === null ? row.outputTruncated : output.length < (masked as string).length, terminalOutput: row.terminalOutput,
      ...(row.command === null ? {} : { label: maskedDiagnostic(row.command) }),
      ...(output === null ? {} : { output }),
    };
  });
  return valueText({ id, scope: runningOnly ? 'runningInThisFaberRun' : 'recentInThisFaberRun', items });
};

// ---- Where it is read ----

export const reading = (s: Services) => {
  const files = s.store.conversations;
  const seen = new Map<string, Seen>();
  s.news.on('gone', ({ conversation }) => {
    for (const key of seen.keys()) if (key.split('\n').includes(conversation)) seen.delete(key);
  });

  const projectOf = (reader: string): string | undefined => {
    const c = s.conversations.get(reader);
    return c?.temporary ? undefined : c?.projectId;
  };
  /** What the person says beside a conversation (R654) is for no other agent. */
  const hidden = (reader: string, c: Pick<Read, 'id' | 'sideOf'>): boolean => c.sideOf !== undefined && c.id !== reader;
  /** The one in memory, checked. Undefined when only its file can say. */
  const inMemory = (reader: string, id: string, project: string): Read | undefined => {
    const c = s.conversations.get(id);
    return c && (c.temporary || c.projectId !== project || hidden(reader, c)) ? refuse(OUTSIDE) : c;
  };
  const openPage = (c: Read, start: number, limit: number): Page => ({ id: c.id, startedBy: c.startedBy, count: c.messages.length, messages: c.messages.slice(start, start + limit) });
  /**
   * `live` of the conversation in memory, else what `saved` read of its file. The person may open or move it meanwhile, so
   * the memory is asked again after the file.
   */
  const from = async <T>(reader: string, id: string, live: (c: Read) => T, saved: (project: string) => Promise<Found<T> | null>): Promise<T> => {
    const project = projectOf(reader) ?? refuse(NO_PROJECT);
    const open = inMemory(reader, id, project);
    if (open) return live(open);
    // The record is read after the rest: unchanged since then, both are of the same file.
    const found = await saved(project).catch(() => null);
    const head = found && (await files.head(id).catch(() => null));
    const current = found !== null && (await files.current(id, found.version));
    if (projectOf(reader) !== project) refuse(OUTSIDE);
    const now = inMemory(reader, id, project);
    if (now) return live(now);
    if (!found || !head || head.temporary || head.projectId !== project || hidden(reader, head)) return refuse(OUTSIDE);
    return current ? found.of(head) : refuse(CHANGED);
  };
  const page = (reader: string, id: string, start: number, limit: number): Promise<Page> =>
    from(reader, id, (c) => openPage(c, start, limit), async () => {
      const read = await files.page(id, start, limit);
      return read && { version: read.version, of: (head) => ({ id, startedBy: head.startedBy, count: read.total, messages: read.messages }) };
    });

  /** The number of the first of the newest `count` messages. */
  const newest = async (reader: string, id: string | null, count: number): Promise<number> => Math.max(1, (await page(reader, id ?? reader, 0, 1)).count - count + 1);

  const headers = (reader: string, id: string, start: number, limit: number, role: Role | null): Promise<ConversationHeaders> =>
    from(reader, id, (c) => headersOf(c as Conversation, start, limit, role ?? undefined), async () => {
      const read = await files.read(id);
      if (!read) return null;
      const found = headersOf(read.conversation, start, limit, role ?? undefined);
      // A reply that was streaming when it was saved has stopped by now.
      const headers = found.headers.map((h) => (h.status === 'streaming' ? { ...h, status: 'stopped' as const } : h));
      return { version: read.version, of: () => ({ ...found, headers }) };
    });

  const previewOf = (c: Read): Preview => {
    const last = lastReply(c);
    return { title: c.title, state: liveState(s, c), reply: last?.id, words: last ? said(last as Message) : '' };
  };
  /** Nothing runs a conversation that is not in memory: a reply its file calls under way was cut off. */
  const rowState = (row: Summary, last: Readonly<Message> | undefined): RunStateName => (last?.status === 'streaming' ? 'interrupted' : (row.state ?? 'unconcluded'));
  const preview = (reader: string, id: string): Promise<Preview> =>
    from(reader, id, previewOf, async (project) => {
      const read = await files.projectHistoryRecord(id, project);
      if (!read) return null;
      const { history, version } = read;
      if ('latest' in history) {
        const { title, state, id: reply, words } = history.latest;
        return { version, of: () => ({ title, state, reply, words }) };
      }
      const { messages } = history.complete;
      const last = messages.findLast((m) => m.role === 'assistant');
      const state = last?.status === 'streaming' ? 'interrupted' : savedState(history.complete);
      return { version, of: (head) => ({ title: head.title, state, reply: last?.id, words: last ? said(last) : '' }) };
    });

  /** Reading the same answer again in one turn is answered briefly, unless the context shrank since: it was compacted. */
  const latest = async (reader: string, id: string): Promise<string> => {
    if (id === reader) refuse('that id is this conversation');
    const found = await preview(reader, id);
    const text = words.read(found.title, found.state, found.words);
    const c = s.conversations.get(reader);
    if (!c || found.reply === undefined || isBlank(found.words)) return text;
    const now: Seen = { turn: c.messages.at(-1)?.id ?? '', answer: createHash('sha256').update(`${found.reply}\n${found.words}`).digest('hex'), used: c.context?.used ?? 0 };
    const key = `${reader}\n${id}`;
    const before = seen.get(key);
    if (before && before.turn === now.turn && before.answer === now.answer && now.used >= before.used) return words.readAgain(found.title, found.state);
    seen.set(key, now);
    return text;
  };
  const many = async (reader: string, ids: readonly string[]): Promise<{ readonly ok: boolean; readonly text: string }> => {
    const texts: string[] = [];
    let ok = false;
    for (const id of ids) {
      const text = await latest(reader, id).then((t) => ((ok = true), t), (e: unknown) => `Nothing to read in ${id}: ${e instanceof Error ? e.message : 'unknown'}.`);
      texts.push(text);
    }
    return { ok, text: texts.join('\n\n---\n\n') };
  };

  /** The state of a row and the folder of its own copy; undefined when it left the list meanwhile. */
  const listedRow = async (row: Summary, project: string): Promise<Pick<words.Listed, 'state' | 'folder'> | undefined> => {
    const live = (c: Read) => (c.temporary || c.archivedAt !== undefined || c.projectId !== project ? undefined : { state: liveState(s, c), folder: c.copy?.path ?? null });
    const open = s.conversations.get(row.id);
    if (open) return live(open);
    const head = await files.head(row.id).catch(() => null);
    const busy = row.state === 'working' || row.state === 'stuck';
    const last = busy ? (await files.page(row.id, -1, 1).catch(() => null))?.messages[0] : undefined;
    const now = s.conversations.get(row.id);
    if (now) return live(now);
    return head?.projectId === project ? { state: rowState(row, last), folder: head.copy?.path ?? null } : undefined;
  };
  const list = async (reader: string, { offset, limit }: Of<'list'>): Promise<string> => {
    const project = projectOf(reader) ?? refuse(NO_PROJECT);
    const all = s.conversations
      .listed()
      .filter((row) => row.id !== reader && !row.archived && row.sideOf === undefined && row.projectId === project)
      .toSorted((a, b) => b.updatedAt - a.updatedAt || byCodePoint(a.id, b.id));
    const rows: words.Listed[] = [];
    let at = offset;
    for (; at < all.length && rows.length < limit; at += 1) {
      const row = all[at] as Summary;
      const found = await listedRow(row, project);
      if (found) rows.push({ ...found, id: row.id, title: row.title, minutes: Math.floor(Math.max(0, s.clock.now() - row.updatedAt) / 60_000) });
    }
    const text = rows.length === 0 && offset > 0 ? 'No more project conversations at this offset.' : words.list(s.projects.get(project)?.path ?? '', rows);
    return at < all.length ? `${text}\nMore conversations are available. Pass nextOffset as offset for the next page.\nnextOffset: ${at}` : text;
  };

  /** Only for the conversation that ran them and the one that started it. */
  const commandResults = async (reader: string, asked: Of<'commandResults'>): Promise<string> => {
    const id = asked.id ?? reader;
    const { startedBy } = await page(reader, id, 0, 0);
    if (reader !== id && startedBy !== reader) refuse('command results are available to their conversation or its direct starter');
    const { commands } = s.sessions;
    const rows = asked.runningOnly ? commands.running(id, asked.tool, asked.limit) : commands.results(id, asked.tool, asked.limit);
    if (asked.tool !== null && rows.length === 0) refuse(asked.runningOnly ? 'no running command with that id was found' : 'no result with that id remains in this Faber run');
    return commandRows(id, rows, asked.tool !== null, asked.runningOnly);
  };

  return {
    latest,
    many,
    list,
    commandResults,
    messages: async (reader: string, asked: Of<'readMessages'>): Promise<string> => {
      const from = asked.from ?? (await newest(reader, asked.id, asked.limit));
      return messagesText(await page(reader, asked.id ?? reader, from - 1, asked.limit), { ...asked, from });
    },
    headers: async (reader: string, { id, from: first, limit, role }: Of<'readHeaders'>): Promise<string> => valueText(await headers(reader, id ?? reader, first - 1, limit, role)),
    steps: async (reader: string, asked: Of<'readSteps'>): Promise<string> => {
      const from = asked.from ?? (await newest(reader, asked.id, 1));
      return stepsText(await page(reader, asked.id ?? reader, from - 1, 1), reader, { ...asked, from });
    },
  };
};
