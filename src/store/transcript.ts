// The visible part of a helper's session, kept a page at a time. Pages are immutable and written whole, so a crash can lose
// what was still in memory and never damages an earlier page.
import { createHash } from 'node:crypto';
import { readdir, rm, rmdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { inBatches } from '../lib/batch.ts';
import { type Disk, realDisk, replaceFile, retryBusy, writeFault } from '../lib/files.ts';
import { revision } from '../lib/ids.ts';
import { keyedMutex } from '../lib/mutex.ts';
import { byteLength, cutBytes } from '../lib/text.ts';
import { type HeldFile, type MemoryDirectory, openMemoryDirectory } from '../native/index.ts';
import { type Codec, byteOrder, parseJson } from '../shared/codec/codec.ts';
import { decode, encode, valueText } from '../shared/codec/json.ts';
import { toolUse } from '../shared/codec/model.ts';
import { transcriptCallRecord, transcriptPage } from '../shared/codec/store.ts';
import type { Message, ToolDetail, ToolUse, TranscriptPages } from '../shared/model.ts';
import type { TranscriptEntry } from '../shared/store.ts';
import { fault, utf8 } from './fault.ts';
import { ensureFolder, folderThere, look, readPlain, refuseLink } from './plain.ts';

export const MAX_PAGE_BYTES = 64 * 1024;
export const MAX_TEXT_CHUNK_BYTES = 8 * 1024;
const MAX_ENTRIES = 128;
const MAX_CONVERSATION_ID = 128;
const MAX_CALL_ID = 1024;
const VERSION = 1;
const CALL_FILE = 'call.json';

// ---- Names ----

const validConversation = (id: string): boolean => id.length <= MAX_CONVERSATION_ID && /^[A-Za-z0-9-]+$/.test(id);
const validCall = (id: string): boolean => id !== '' && byteLength(id) <= MAX_CALL_ID;
const callFolder = (id: string): string => revision(id);
const numbered = (page: number): string => String(page).padStart(20, '0');
const pageFile = (page: number, detail = false): string => `${numbered(page)}${detail ? '.input' : ''}.json`;

// ---- Pages ----

const validEntry = (e: TranscriptEntry): boolean =>
  byteLength(e.text) <= MAX_TEXT_CHUNK_BYTES && (e.kind === 'text' ? e.tool === undefined : e.tool !== undefined && validCall(e.tool));
const validEntries = (entries: readonly TranscriptEntry[]): boolean => entries.length > 0 && entries.length <= MAX_ENTRIES && entries.every(validEntry);

/** The most a text can take as JSON, so a page that could not be read again is refused before it is made. */
const jsonBound = (text: string): number => {
  let bound = 2 + byteLength(text);
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c <= 0x1f) bound += 5;
    else if (c === 0x22 || c === 0x5c) bound++;
  }
  return bound;
};
const encodePage = (entries: readonly TranscriptEntry[]): string => {
  if (!validEntries(entries)) throw fault('corrupt');
  const bound = entries.reduce((sum, e) => sum + 128 + jsonBound(e.text) + (e.tool === undefined ? 0 : jsonBound(e.tool)), 64);
  if (bound > MAX_PAGE_BYTES) throw fault('corrupt');
  return encode(transcriptPage, { version: VERSION, entries: [...entries] });
};
const decodeAs = <T>(codec: Codec<T>, bytes: Uint8Array): T => {
  try {
    return decode(codec, utf8(bytes));
  } catch {
    throw fault('corrupt');
  }
};
const decodePage = (bytes: Uint8Array): TranscriptEntry[] => {
  const page = decodeAs(transcriptPage, bytes);
  if (page.version !== VERSION || !validEntries(page.entries)) throw fault('corrupt');
  return page.entries;
};
const sameEntries = (a: readonly TranscriptEntry[] | undefined, b: readonly TranscriptEntry[]): boolean =>
  a?.length === b.length && a.every((e, i) => e.at === b[i]!.at && e.kind === b[i]!.kind && e.tool === b[i]!.tool && e.text === b[i]!.text);

/** Cuts text into pieces a page can hold, never inside a character. */
export const splitText = (text: string): string[] => {
  const pieces: string[] = [];
  for (let rest = text; rest !== ''; ) {
    const piece = cutBytes(rest, MAX_TEXT_CHUNK_BYTES);
    pieces.push(piece);
    rest = rest.slice(piece.length);
  }
  return pieces;
};

/** What a call's input is known by, however its keys are ordered. */
export const inputHash = (input: unknown): string => revision(valueText(input));

// ---- Input kept apart ----

const KEPT_KEYS = new Set(['command', 'file_path', 'notebook_path', 'path']);
const HELPER_KEYS = new Set(['prompt', 'brief']);
/** Shortens the long texts of an input in place, so its numbers stay spelled as they were. */
const shorten = (value: unknown, keep: boolean, helper: boolean): unknown => {
  if (typeof value === 'string') return keep || byteLength(value) <= 256 ? value : `${cutBytes(value, 256)}…`;
  if (typeof value !== 'object' || value === null) return value;
  const holder = value as Record<string, unknown>;
  for (const [key, inner] of Object.entries(holder)) holder[key] = shorten(inner, keep || KEPT_KEYS.has(key) || (helper && HELPER_KEYS.has(key)), helper);
  return value;
};

// ---- The first page each reader has not seen ----

export type Positions = Record<string, number>;
/** By call folder. Only helpers with pages have an entry. */
export const pagePositions = (messages: readonly Message[]): Positions => {
  const positions: Positions = {};
  for (const m of messages) {
    for (const tool of m.tools ?? []) {
      if (!tool.transcript) continue;
      const folder = callFolder(tool.id);
      positions[folder] = Math.min(positions[folder] ?? Infinity, tool.transcript.pages);
    }
  }
  return positions;
};

export interface TranscriptStore {
  /** Saves one numbered page, once. The caller counts it only after this answers. */
  appendPage(conversation: string, call: string, page: number, entries: readonly TranscriptEntry[]): Promise<void>;
  /** Undefined for a page that is not there; a damaged one throws. */
  readPage(conversation: string, call: string, page: number): Promise<TranscriptEntry[] | undefined>;
  /** The short form of a large input and where the whole of it now lies; undefined when it stays as it is. */
  keepInput(conversation: string, call: string, name: string, input: unknown): Promise<{ input: unknown; detail: ToolDetail } | undefined>;
  appendDetail(conversation: string, call: string, input: string): Promise<number>;
  readDetail(conversation: string, call: string, pages: number, bytes: number): Promise<string>;
  copyDetails(source: string, destination: string, calls: readonly [string, number][]): Promise<void>;
  /** Keeps the step a page names beside it: the record may not hold it yet when Faber is cut off. */
  appendTool(conversation: string, call: string, page: number, tool: ToolUse): Promise<void>;
  /** Keeps a helper call the record may not hold yet, with the message it belongs to. Written with its first page. */
  appendCall(conversation: string, message: string, tool: ToolUse): Promise<void>;
  /** The messages with what reached the disk after their record was saved. Only a message with something new is replaced. */
  recover(conversation: string, messages: Message[]): Promise<Message[]>;
  /** A cheap test for what `recover` would add. A journal that cannot be read is left to recovery: yes. */
  hasMore(conversation: string, positions?: Positions): Promise<boolean>;
  /** The same answer means the same pages; undefined when it cannot be told. */
  recoveryRevision(conversation: string): Promise<string | undefined>;
  copyCalls(source: string, destination: string, calls: readonly [string, number][]): Promise<void>;
  removeConversation(conversation: string, record?: 'temporary' | (() => Promise<void>), temporary?: (clear: () => Promise<void>) => Promise<void>): Promise<void>;
}

let temporaries = 0;

export const transcriptStore = (root: string, disk: Disk = realDisk): TranscriptStore => {
  const locks = keyedMutex();
  const writing = new Map<Promise<unknown>, string>();
  const removed = new Map<string, 'removing' | 'removed'>();
  const write = async <T>(conversation: string, work: () => Promise<T>): Promise<T> => {
    if (removed.has(conversation)) throw fault('write');
    const saving = work();
    writing.set(saving, conversation);
    try {
      return await saving;
    } finally {
      writing.delete(saving);
    }
  };
  const checked = (conversation: string, call?: string): void => {
    if (!validConversation(conversation) || (call !== undefined && !validCall(call))) throw fault('corrupt');
  };
  const madeFolder = async (conversation: string, call: string): Promise<string> => {
    checked(conversation, call);
    const folder = join(root, conversation, callFolder(call));
    for (const path of [root, join(root, conversation), folder]) await ensureFolder(path);
    return folder;
  };
  const foundFolder = async (conversation: string, call: string): Promise<string | undefined> => {
    checked(conversation, call);
    const folder = join(root, conversation, callFolder(call));
    for (const path of [root, join(root, conversation), folder]) if (!(await folderThere(path))) return undefined;
    return folder;
  };

  const read = async (conversation: string, call: string, page: number, detail: boolean): Promise<TranscriptEntry[] | undefined> => {
    const folder = await foundFolder(conversation, call);
    const file = folder ? await readPlain(join(folder, pageFile(page, detail)), MAX_PAGE_BYTES) : undefined;
    return file && decodePage(file.bytes);
  };
  const append = async (conversation: string, call: string, page: number, entries: readonly TranscriptEntry[], detail: boolean): Promise<void> => {
    const text = encodePage(entries);
    const path = join(await madeFolder(conversation, call), pageFile(page, detail));
    await locks.run(path, async () => {
      const there = await look(path);
      if (there && !there.isFile()) throw fault('corrupt');
      if (!there) await publish(path, text);
      // Read back: a page is counted only when what is on the disk is what was said.
      if (!sameEntries(await read(conversation, call, page, detail), entries)) throw fault('write');
    });
  };
  const publish = async (path: string, text: string): Promise<void> => {
    const temporary = `${path}.${process.pid}.${temporaries++}.tmp`;
    await refuseLink(temporary);
    try {
      await disk.write(temporary, text);
      await retryBusy(() => disk.rename(temporary, path));
    } catch (e) {
      await disk.remove(temporary).catch(() => {});
      throw writeFault(e);
    }
  };
  const appendBeside = async (conversation: string, call: string, name: string, text: string): Promise<void> => {
    const path = join(await madeFolder(conversation, call), name);
    await refuseLink(path);
    await locks.run(path, () => replaceFile(disk, path, text));
  };

  const appendDetail = async (conversation: string, call: string, input: string): Promise<number> => {
    let pages = 0;
    for (const text of splitText(input)) await append(conversation, call, pages++, [{ at: 0, kind: 'text', text }], true);
    return pages;
  };
  /** Keeps the whole input apart, proves it reads back the same and flushes every folder above it. */
  const keepWhole = async (conversation: string, call: string, text: string): Promise<ToolDetail | undefined> => {
    const pages = await appendDetail(conversation, call, text);
    const [bytes, hash] = [byteLength(text), revision(text)];
    const found = createHash('sha256');
    let length = 0;
    for (let page = 0; page < pages; page++) {
      for (const e of (await read(conversation, call, page, true)) ?? []) {
        if (e.kind !== 'text') return undefined;
        length += byteLength(e.text);
        found.update(e.text);
      }
    }
    if (length !== bytes || found.digest('hex') !== hash) return undefined;
    let folder = await foundFolder(conversation, call);
    if (!folder) return undefined;
    for (let up = 0; up < 4; up++, folder = dirname(folder)) await disk.flush(folder);
    return { pages, bytes, hash };
  };

  /** Counts the pages written after the ones the record knows, and collects the steps they name. */
  const pagesAfter = async (conversation: string, call: string, known: TranscriptPages): Promise<{ status: TranscriptPages; steps: ToolUse[] }> => {
    const status = { ...known };
    const steps: ToolUse[] = [];
    try {
      for (;;) {
        const entries = await read(conversation, call, status.pages, false);
        if (!entries) break;
        for (const e of entries) {
          if (e.kind !== 'tool') continue;
          const step = await readTool(conversation, call, status.pages).catch(() => null);
          // Undefined: a page written before the separate file existed.
          if (step === undefined) continue;
          if (step && step.id === e.tool && step.parent === call) steps.push(step);
          else status.failed = true;
        }
        status.pages++;
      }
    } catch {
      status.failed = true;
    }
    return { status, steps };
  };
  const readTool = async (conversation: string, call: string, page: number): Promise<ToolUse | undefined> => {
    const folder = await foundFolder(conversation, call);
    const file = folder ? await readPlain(join(folder, `${numbered(page)}.tool.json`)) : undefined;
    return file && decodeAs(toolUse, file.bytes);
  };

  /** The helper calls with files on disk that the record does not hold, oldest first. Nothing can place one that cannot be read. */
  const unrecorded = async (conversation: string, recorded: ReadonlySet<string>, messages: readonly Message[]): Promise<{ message: string; tool: ToolUse }[]> => {
    const folder = join(root, conversation);
    const found: { message: string; tool: ToolUse }[] = [];
    for (const name of await readdir(folder).catch(() => [])) {
      if (recorded.has(name)) continue;
      const file = await readPlain(join(folder, name, CALL_FILE)).catch(() => undefined);
      if (!file) continue;
      try {
        const record = decodeAs(transcriptCallRecord, file.bytes);
        if (callFolder(record.tool.id) === name && messages.some((m) => m.id === record.message)) found.push(record);
      } catch {
        // Left out, as said.
      }
    }
    const order = (a: ToolUse, b: ToolUse): number => (a.started ?? -1) - (b.started ?? -1) || byteOrder(a.id, b.id);
    return found.sort((a, b) => order(a.tool, b.tool));
  };
  /** The message with every page after its calls' saved counts, or itself when there is none. */
  const caughtUp = async (conversation: string, m: Message): Promise<Message> => {
    if (!m.tools?.some((t) => t.transcript)) return m;
    const tools = [...m.tools];
    let changed = false;
    // The list grows while it is read: a step found may itself be a helper with pages.
    for (let i = 0; i < tools.length; i++) {
      const tool = tools[i]!;
      if (!tool.transcript) continue;
      const { status, steps } = await pagesAfter(conversation, tool.id, tool.transcript);
      for (const step of steps) if (!tools.some((t) => t.id === step.id)) tools.push(step);
      if (steps.length === 0 && status.pages === tool.transcript.pages && status.failed === tool.transcript.failed) continue;
      tools[i] = { ...tool, transcript: status };
      changed = true;
    }
    return changed ? { ...m, tools } : m;
  };

  /** A folder's last change; undefined for a link or anything else in its place. */
  const folderTime = async (path: string): Promise<bigint | undefined> => {
    const found = await look(path).catch(() => undefined);
    return found?.isDirectory() ? found.mtimeNs : undefined;
  };

  return {
    appendPage: (conversation, call, page, entries) => write(conversation, () => append(conversation, call, page, entries, false)),
    readPage: (conversation, call, page) => read(conversation, call, page, false),
    async keepInput(conversation, call, name, input) {
      const text = valueText(input);
      if (byteLength(text) <= 4096) return undefined;
      const detail = await write(conversation, () => keepWhole(conversation, call, text)).catch(() => undefined);
      if (!detail) return undefined;
      const wholeRoot = name === 'commandExecution' && typeof input === 'string';
      return { input: shorten(parseJson(text), wholeRoot, ['Agent', 'Task', 'Helper'].includes(name)), detail };
    },
    appendDetail: (conversation, call, input) => write(conversation, () => appendDetail(conversation, call, input)),
    async readDetail(conversation, call, pages, bytes) {
      const texts: string[] = [];
      let length = 0;
      for (let page = 0; page < pages; page++) {
        const entries = await read(conversation, call, page, true);
        if (!entries) throw fault('corrupt');
        for (const e of entries) {
          length += byteLength(e.text);
          if (e.kind !== 'text' || length > bytes) throw fault('corrupt');
          texts.push(e.text);
        }
      }
      if (length !== bytes) throw fault('corrupt');
      return texts.join('');
    },
    copyDetails: (source, destination, calls) => write(destination, async () => {
      const all = calls.flatMap(([call, pages]) => Array.from({ length: pages }, (_, page): [string, number] => [call, page]));
      // Each page waits for the disk three times. One that fails ends the copy only once those beside it are done: the caller
      // then removes the folder, and nothing may be written into it any more.
      const failed: unknown[] = [];
      await inBatches(all, async ([call, page]) => {
        if (failed.length) return;
        try {
          const entries = await read(source, call, page, true);
          if (!entries) throw fault('corrupt');
          await append(destination, call, page, entries, true);
        } catch (e) {
          failed.push(e);
        }
      });
      if (failed.length) throw failed[0];
    }),
    appendTool: (conversation, call, page, tool) => write(conversation, () => appendBeside(conversation, call, `${numbered(page)}.tool.json`, encode(toolUse, tool))),
    appendCall: (conversation, message, tool) => write(conversation, () => appendBeside(conversation, tool.id, CALL_FILE, encode(transcriptCallRecord, { message, tool }))),
    async recover(conversation, messages) {
      if (!validConversation(conversation)) return messages;
      // A conversation no helper ever kept a page for has nothing to find.
      const there = await folderThere(root).then((yes) => yes && folderThere(join(root, conversation)), () => false);
      if (!there) return messages;
      const recorded = new Set(messages.flatMap((m) => (m.tools ?? []).map((t) => callFolder(t.id))));
      const lost = await unrecorded(conversation, recorded, messages);
      const answer: Message[] = [];
      for (const m of messages) {
        const calls = lost.filter((l) => l.message === m.id).map((l) => l.tool);
        // Only the first message of that name takes them, should there be two.
        for (const call of calls) lost.splice(lost.findIndex((l) => l.tool === call), 1);
        answer.push(await caughtUp(conversation, calls.length ? { ...m, tools: [...(m.tools ?? []), ...calls] } : m));
      }
      return answer;
    },
    async hasMore(conversation, positions = {}) {
      if (!validConversation(conversation)) return false;
      const folder = join(root, conversation);
      try {
        if (!(await folderThere(root)) || !(await folderThere(folder))) return false;
        for (const entry of await readdir(folder, { withFileTypes: true })) {
          if (entry.isSymbolicLink()) return true;
          if (!entry.isDirectory()) continue;
          const page = positions[entry.name];
          if (await look(join(folder, entry.name, page === undefined ? CALL_FILE : pageFile(page)))) return true;
        }
        return false;
      } catch {
        return true;
      }
    },
    async recoveryRevision(conversation) {
      if (!validConversation(conversation) || (await folderTime(root)) === undefined) return undefined;
      const folder = join(root, conversation);
      const before = await folderTime(folder);
      if (before === undefined) return undefined;
      const calls: string[] = [];
      try {
        for (const entry of await readdir(folder, { withFileTypes: true })) {
          if (entry.isSymbolicLink()) return undefined;
          if (!entry.isDirectory()) continue;
          const call = join(folder, entry.name);
          const modified = await folderTime(call);
          // Counted too, since two pages can share one time.
          const published = (await readdir(call)).filter((name) => name.endsWith('.json')).length;
          if (modified === undefined || (await folderTime(call)) !== modified) return undefined;
          calls.push(`${entry.name}:${modified}:${published}`);
        }
      } catch {
        return undefined;
      }
      return (await folderTime(folder)) === before ? [String(before), ...calls.sort()].join('|') : undefined;
    },
    copyCalls: (source, destination, calls) => write(destination, async () => {
      checked(source);
      checked(destination);
      for (const [call, pages] of calls) {
        checked(source, call);
        for (let page = 0; page < pages; page++) {
          const entries = await read(source, call, page, false);
          if (!entries) throw fault('corrupt');
          await append(destination, call, page, entries, false);
        }
      }
    }),
    async removeConversation(conversation, record, temporary) {
      checked(conversation);
      const removeRecord = typeof record === 'function' ? record : undefined;
      const already = removed.get(conversation);
      if (already === 'removing') throw fault('write');
      removed.set(conversation, 'removing');
      const pending = [...writing].filter(([, id]) => id === conversation).map(([work]) => work);
      let timer: NodeJS.Timeout | undefined;
      let gone = false;
      try {
        if (pending.length) {
          // Keep the record for the next sweep instead of waiting at shutdown.
          if (record === 'temporary') throw fault('write');
          const limit = new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(fault('write')), removeRecord ? 250 : 2_000);
          });
          await Promise.race([Promise.allSettled(pending), limit]);
        }
        if (removeRecord) {
          await removeRecord();
          gone = true;
        }
        const folder = join(root, conversation);
        const there = (await folderThere(root)) && (await folderThere(folder));
        const clear = async (): Promise<void> => {
          if (!there) return;
          try {
            if (record !== 'temporary' || process.platform !== 'win32') return await rm(folder, { recursive: true });
            // A recursive delete can reach a locked page after deleting its siblings.
            using base = await openMemoryDirectory(root);
            using held = new DisposableStack();
            const folders = [conversation];
            const dirs: { dir: MemoryDirectory; path: string; count: number }[] = [];
            const pages: { dir: MemoryDirectory; file: HeldFile }[] = [];
            for (const parent of folders) {
              const dir = held.use(await base.under(parent));
              const path = join(root, parent);
              const entries = await readdir(path, { withFileTypes: true });
              dirs.push({ dir, path, count: entries.length });
              for (const entry of entries) {
                if (entry.isDirectory()) folders.push(join(parent, entry.name));
                else pages.push({ dir, file: held.use(await dir.removalFile(entry.name)) });
              }
            }
            for (const { path, count } of dirs) if ((await readdir(path)).length !== count) throw fault('write');
            for (const { file } of pages) if ((await file.metadata()).readOnly) throw fault('write');
            for (const { dir, file } of pages) {
              await dir.discard(file);
              file.close();
            }
            for (const { dir, path } of dirs.reverse()) {
              dir.close();
              await rmdir(path);
            }
          } catch (e) {
            throw writeFault(e);
          }
        };
        if (temporary) await temporary(clear);
        else await clear();
        gone = true;
      } catch (e) {
        // An ordinary record is already gone. A temporary one must stay for another attempt.
        if (!gone) throw e;
      } finally {
        clearTimeout(timer);
        if (gone || already) removed.set(conversation, 'removed');
        else removed.delete(conversation);
      }
    },
  };
};
