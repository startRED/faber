// What a CLI sent besides words (parts.rs). The pictures of a tool's result go to files of the conversation's folder, named by
// their content, so the record holds only where they are; the screen asks for one when it draws it. An event Faber has no
// name for goes to a bounded log beside the conversation and shows as a plain step.
import { createHash } from 'node:crypto';
import { copyFile, lstat, mkdir, readFile, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MAX_PART_IMAGE, pictureKey } from '../core/content.ts';
import { appendBounded } from '../lib/files.ts';
import { validId } from '../lib/ids.ts';
import { takeChars, trim } from '../lib/text.ts';
import type { Services } from '../contract/ports.ts';
import type { Message, Part, ToolUse, Vendor } from '../shared/model.ts';
import type { TranscriptStore } from '../store/transcript.ts';
import { TOOL_OUTPUT_CHARS } from '../contract/driver.ts';

/** The log of a conversation's unknown events stops growing here. */
const NATIVE_LOG_BYTES = 2 * 1024 * 1024;
/** The most such steps one reply shows; the log holds the rest. */
const NATIVE_STEPS = 40;
const NATIVE_ID = 'native:';
const PICTURES_DIR = 'tool-pictures';
/** A result with more pictures than this is listing files, not showing something. */
export const RESULT_PICTURES = 8;
/** Base64 of one result: two pictures of the largest size a part may be, with room to spare. */
const RESULT_PICTURE_BYTES = 16 * 1024 * 1024;
/** A long session of screen work stays under this many distinct pictures. */
export const CONVERSATION_PICTURES = 300;
/** What one conversation may take on disk for them. */
const CONVERSATION_PICTURE_BYTES = 256 * 1024 * 1024;

const digestOf = (data: string): string => createHash('sha256').update(data).digest('hex');
const HEX = /^[0-9a-f]{64}$/i;

export interface Parts {
  /** The parts as the conversation keeps them. A temporary chat writes nothing, and a picture past a cap keeps its kind alone. */
  keep(conversation: string, call: string, parts: readonly Part[]): Part[];
  note(conversation: string, vendor: Vendor, kind: string, call: string | undefined, payload: unknown): void;
  /** A branch gets its own copy of the pictures its messages show, so it never reads another conversation's folder. */
  copy(source: string, destination: string, messages: readonly Readonly<Message>[]): Promise<void>;
  /** The base64 of picture `n` of a call: a file named `hash`, or, in older records, `pages` of the details. */
  image(conversation: string, call: string, n: number, pages: number, bytes: number, hash: string): Promise<string | null>;
  /** Every picture asked so far is on disk or stays in memory. */
  settled(): Promise<void>;
}

const made = new WeakMap<Services, Parts>();
/** One for each engine: the pictures not written yet are read from it. */
export const partsOf = (s: Services): Parts => {
  const known = made.get(s);
  if (known) return known;
  const parts = create(s);
  made.set(s, parts);
  return parts;
};

function create(s: Services): Parts {
  // contract-request: `Store.transcripts` (readDetail, copyDetails).
  const transcripts = (): TranscriptStore => (s.store as unknown as { readonly archive: { readonly transcripts: TranscriptStore } }).archive.transcripts;
  /** Not on disk yet, by conversation and then digest. */
  const waiting = new Map<string, Map<string, string>>();
  let writing: Promise<void> = Promise.resolve();

  const folderOf = (conversation: string): string => join(s.dataDir, 'attachments', conversation, PICTURES_DIR);
  const plain = async (path: string, folder: boolean): Promise<number | undefined> => {
    const found = await lstat(path).catch(() => undefined);
    return found && (folder ? found.isDirectory() : found.isFile()) ? found.size : undefined;
  };
  const write = async (dir: string, hash: string, data: string): Promise<void> => {
    await mkdir(dir, { recursive: true });
    if ((await plain(dir, true)) === undefined) throw new Error('a link');
    const path = join(dir, hash);
    if ((await plain(path, false)) !== undefined) return;
    const temporary = `${path}.${s.newId()}.tmp`;
    await writeFile(temporary, data);
    await rename(temporary, path).catch(async (e: unknown) => {
      await rm(temporary, { force: true });
      throw e;
    });
  };
  const flush = async (conversation: string, hash: string): Promise<void> => {
    const data = waiting.get(conversation)?.get(hash);
    if (data === undefined) return;
    const dir = folderOf(conversation);
    try {
      await write(dir, hash, data);
    } catch {
      // What the disk refused stays in memory, readable until Faber closes.
      if (waiting.get(conversation)?.has(hash)) return;
    }
    const held = waiting.get(conversation);
    // Gone from the list while it was written: the conversation was deleted, so the write is undone.
    if (!held?.delete(hash)) {
      await rm(join(dir, hash), { force: true });
      await rmdir(dir).catch(() => {});
      await rmdir(join(dir, '..')).catch(() => {});
    } else if (held.size === 0) waiting.delete(conversation);
  };
  s.news.on('gone', ({ conversation, removed }) => {
    if (removed) waiting.delete(conversation);
  });

  const pictureFile = async (conversation: string, hash: string, bytes: number): Promise<string | undefined> => {
    if (!HEX.test(hash) || !validId(conversation)) return undefined;
    const dir = folderOf(conversation);
    if ((await plain(join(dir, '..'), true)) === undefined || (await plain(dir, true)) === undefined) return undefined;
    const path = join(dir, hash);
    return (await plain(path, false)) === bytes ? path : undefined;
  };

  return {
    keep(conversation, call, parts) {
      const record = s.conversations.get(conversation);
      const held = new Map<string, number>();
      if (parts.some((p) => p.type === 'image')) {
        for (const tool of record?.messages.flatMap((m) => m.tools ?? []) ?? []) {
          if (tool.id === call) continue;
          for (const part of tool.parts ?? []) if (part.type === 'image' && part.stored) held.set(part.stored.hash, part.stored.bytes);
        }
      }
      let total = [...held.values()].reduce((sum, n) => sum + n, 0);
      let count = 0;
      let size = 0;
      const queued: string[] = [];
      const kept = parts.map((part): Part => {
        if (part.type !== 'image' || part.data === undefined) return part;
        const { data, ...rest } = part;
        const bytes = data.length;
        if (record?.temporary || count >= RESULT_PICTURES || size + bytes > RESULT_PICTURE_BYTES) return rest;
        const hash = digestOf(data);
        if (!held.has(hash)) {
          if (held.size >= CONVERSATION_PICTURES || total + bytes > CONVERSATION_PICTURE_BYTES) return rest;
          held.set(hash, bytes);
          total += bytes;
        }
        count += 1;
        size += bytes;
        const of = waiting.get(conversation) ?? new Map<string, string>();
        waiting.set(conversation, of);
        if (!of.has(hash)) {
          of.set(hash, data);
          queued.push(hash);
        }
        return { ...rest, stored: { pages: 0, bytes, hash } };
      });
      for (const hash of queued) writing = writing.then(() => flush(conversation, hash)).catch(() => s.log('a picture could not be written'));
      return kept;
    },
    note(conversation, vendor, kind, call, payload) {
      const record = s.conversations.get(conversation);
      if (!record || record.temporary) return;
      const dir = join(s.dataDir, 'attachments', conversation);
      const line = { at: s.clock.now(), vendor, kind, call: call ?? null, payload };
      void mkdir(dir, { recursive: true })
        .then(() => appendBounded(join(dir, 'native.jsonl'), NATIVE_LOG_BYTES, line))
        .catch(() => {});
      // A notice written for a person is its own sentence, then its reason; the log above keeps the rest.
      const said = (key: string): string | undefined => {
        const found = (payload as Record<string, unknown> | null)?.[key];
        return typeof found === 'string' && trim(found) !== '' ? found : undefined;
      };
      const message = said('message');
      const why = said('decision_reason');
      const words = takeChars(message ? (why ? `${message}\n${why}` : message) : (JSON.stringify(payload, null, 2) ?? ''), TOOL_OUTPUT_CHARS);
      const reply = s.turns.current(conversation)?.reply;
      if (reply === undefined) return;
      const changed = s.conversations.message(conversation, reply, (m) => {
        if (m.status !== 'streaming') return;
        const tools = m.tools ?? [];
        const step = tools.find((t) => t.name === kind && (kind.endsWith('plan') || kind.endsWith('plan/updated')));
        const steps = tools.filter((t) => t.id.startsWith(NATIVE_ID)).length;
        if (step) m.tools = tools.map((t) => (t === step ? Object.freeze({ ...t, output: words }) : t));
        else if (steps < NATIVE_STEPS) {
          const now = s.clock.now();
          const added: ToolUse = { id: `${NATIVE_ID}${steps}`, name: kind, input: null, ok: true, output: words, at: m.text.length, started: now, ended: now };
          m.tools = [...tools, Object.freeze(added)];
        }
      });
      if (changed) s.turns.show(conversation, reply);
    },
    async copy(source, destination, messages) {
      const copied = new Set<string>();
      for (const tool of messages.flatMap((m) => m.tools ?? [])) {
        for (const [n, part] of (tool.parts ?? []).entries()) {
          if (part.type !== 'image' || !part.stored) continue;
          const { pages, hash, bytes } = part.stored;
          if (pages > 0) {
            await transcripts().copyDetails(source, destination, [[pictureKey(tool.id, n), pages]]).catch(() => {});
            continue;
          }
          if (copied.has(hash)) continue;
          copied.add(hash);
          const dir = folderOf(destination);
          const held = waiting.get(source)?.get(hash);
          if (held !== undefined) {
            await write(dir, hash, held).catch(() => {});
            continue;
          }
          const from = await pictureFile(source, hash, bytes);
          if (from === undefined) continue;
          // Never a second name for the same file: a linked file in the data folder refuses every guarded command.
          const to = join(dir, hash);
          await mkdir(dir, { recursive: true }).catch(() => {});
          if ((await plain(to, false)) === undefined) await copyFile(from, to).catch(() => rm(to, { force: true }));
        }
      }
    },
    async image(conversation, call, n, pages, bytes, hash) {
      if (bytes > MAX_PART_IMAGE) return null;
      if (pages > 0) return transcripts().readDetail(conversation, pictureKey(call, n), pages, bytes).catch(() => null);
      const held = waiting.get(conversation)?.get(hash);
      if (held !== undefined) return held;
      const path = await pictureFile(conversation, hash, bytes);
      const data = path === undefined ? undefined : await readFile(path, 'utf8').catch(() => undefined);
      return data !== undefined && digestOf(data) === hash ? data : null;
    },
    settled: () => writing,
  };
}
