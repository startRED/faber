// How one conversation lies on disk.
//
// A conversation is one JSON file, `{id}.json`. A long one also has `{id}.parts/`: its earlier messages, a few megabytes per
// file, written once and never changed. The main file names them and keeps only the newest messages, so a save writes what
// changed and not the whole conversation.
//
// The parts are written before the main file that names them and removed after the one that stopped naming them, so a crash
// leaves a whole conversation, at worst with a file nobody reads.
//
// The main file calls its messages `newestMessages`: a Faber from before the parts reads a conversation without `messages`
// as damaged and leaves it alone, where `messages` would have it save the newest ones as if they were all.
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { type Disk, missing, replaceFile, retryBusy, retryHeld, writeFault } from '../lib/files.ts';
import { type Codec, type Writing, keepingUnknown, parseJson } from '../shared/codec/codec.ts';
import { decode, encode, encodeSorted, fromWire } from '../shared/codec/json.ts';
import { conversation, message, toolUse as step } from '../shared/codec/model.ts';
import { recordEarlier } from '../shared/codec/store.ts';
import type { Conversation, Message, ToolUse } from '../shared/model.ts';
import type { RecordPart } from '../shared/store.ts';
import { fault, readFault, utf8 } from './fault.ts';
import { distinctSteps, KEPT, settle, settled } from './messages.ts';
import { type Rest, paced } from './pace.ts';
import { type Stamp, folderThere, readPlain } from './plain.ts';
import { cutList } from './scan.ts';

/** Above this a conversation's earlier messages go to parts. */
export const SPLIT = 3 << 20;
/** A part takes messages until it reaches this. */
export const PART = 4 << 20;
/** Above this size, parse a message or tool at a time, even within a single part. */
const WHOLE = 512 << 10;
/** How a main file with parts begins; every other conversation file begins with its own first field. */
const MARK = '{"earlierMessages":';
const NEWEST = '"newestMessages":[';

type Json = Record<string, unknown>;
/** A later Faber may have written the record: what this one does not know goes back as it came. */
const conversationCodec = keepingUnknown(conversation);
const messageCodec = keepingUnknown(message);
const toolUse = keepingUnknown(step);

/** Where a message lies: message number `index` of the part `file`. */
interface Home {
  file: string;
  index: number;
}
/** What is known of one conversation's files: the parts its main file names and the messages in memory that lie in them. */
export interface Known {
  parts: readonly RecordPart[];
  homes: WeakMap<Message, Home>;
  texts?: Texts;
}
export const nothingKnown = (): Known => ({ parts: [], homes: new WeakMap() });

const mainFile = (directory: string, id: string): string => join(directory, `${id}.json`);
const partsFolder = (directory: string, id: string): string => join(directory, `${id}.parts`);

// ---- Text ----

/** A value a codec already made ready for text. */
interface Ready {
  value: unknown;
  ordered: boolean;
}
const ready: Codec<Ready> = {
  read: () => {
    throw new TypeError('only written');
  },
  write: ({ value, ordered }, to) => {
    if (ordered) to.ordered = true;
    return value;
  },
};
const made = <T>(codec: Codec<T>, value: T, sorted = false): Ready => {
  const to: Writing = { text: true, ordered: false, value: sorted };
  return { value: codec.write(value, to), ordered: to.ordered };
};

/** The fields of a value made ready: a `Map` when one is named like an index, as a later Faber may name it. */
const fieldsOf = (value: unknown): [string, unknown][] => (value instanceof Map ? [...(value as Map<string, unknown>)] : Object.entries(value as Json));

/** The object's text around the list under `key`, which is left for the caller to fill: what comes before it and after. */
const around = ({ value, ordered }: Ready, key: string): [string, string] => {
  const fields = fieldsOf(value);
  const at = fields.findIndex(([name]) => name === key);
  const text = (some: [string, unknown][]): string => encode(ready, { value: ordered ? new Map(some) : Object.fromEntries(some), ordered });
  const before = text(fields.slice(0, at)).slice(0, -1);
  const after = text(fields.slice(at + 1));
  const name = `${JSON.stringify(key)}:[`;
  return [before + (before === '{' ? '' : ',') + name, after === '{}' ? ']}' : `],${after.slice(1)}`];
};

type Pieces = readonly Buffer[];
const [OPEN, COMMA, CLOSE] = ['[', ',', ']'].map((c) => Buffer.from(c)) as [Buffer, Buffer, Buffer];
const lengthOf = (pieces: Pieces): number => pieces.reduce((sum, piece) => sum + piece.length, 0);
const listed = (all: readonly Pieces[]): Buffer[] => all.flatMap((pieces, i) => (i ? [COMMA, ...pieces] : pieces));

/**
 * The bytes of what can no longer change: a settled message, a finished step (`freezeTools`). A reply at work is saved ten
 * times a second, and each save would make the text of every step before the new one again. Forgotten when the saves of that
 * conversation stop, and once a message lies in a part, which no later save writes again.
 */
interface Texts {
  readonly messages: WeakMap<Message, Pieces>;
  readonly steps: WeakMap<ToolUse, Buffer>;
  readonly forgetting: NodeJS.Timeout;
}
const KEPT_FOR = 5_000;
const kept = (known: Known): Texts => {
  if (known.texts) known.texts.forgetting.refresh();
  else {
    known.texts = { messages: new WeakMap(), steps: new WeakMap(), forgetting: setTimeout(() => delete known.texts, KEPT_FOR) };
    known.texts.forgetting.unref();
  }
  return known.texts;
};

/**
 * A finished step is frozen, but what it holds is not: changed in there after a save, it would go on being saved as it was, and
 * nobody would be told. Under the test runner its kept bytes are compared with what it says now, and a difference ends the test.
 */
export const guard = { steps: process.env.NODE_TEST_CONTEXT !== undefined };
const unchanged = (step: ToolUse, bytes: Buffer): void => {
  if (bytes.equals(Buffer.from(encode(toolUse, step)))) return;
  const error = new Error(`the step ${step.id} changed in place after it was saved: put a new one in its place`);
  // Apart from the save, whose failures the engine tells the person and goes on from.
  setImmediate(() => {
    throw error;
  });
};

/** A reply with this many steps has them apart: they are written a step at a time. Under the guard each one has, to be compared. */
const apart = (): number => (guard.steps ? 1 : 8);
/** A message ready for text. */
interface Written {
  readonly message: Ready;
  /** A step that can still change was made ready at once; a frozen one is itself. */
  readonly steps?: readonly { readonly step: ToolUse; readonly now?: Ready }[];
}
const written = (m: Message): Written => {
  const { tools } = m;
  if (!tools || tools.length < apart()) return { message: made(messageCodec, m) };
  // One step stays, so that the message still has its list and the place of it.
  return { message: made(messageCodec, { ...m, tools: tools.slice(0, 1) }), steps: tools.map((step) => (Object.isFrozen(step) ? { step } : { step, now: made(toolUse, step) })) };
};
const messagePieces = async ({ message, steps }: Written, known: Known, rest: Rest): Promise<Pieces> => {
  if (!steps) return [Buffer.from(encode(ready, message))];
  const [before, after] = around(message, 'tools');
  const pieces: Buffer[] = [Buffer.from(before)];
  for (const [i, { step, now }] of steps.entries()) {
    const texts = kept(known).steps;
    const saved = now ? undefined : texts.get(step);
    const bytes = saved ?? Buffer.from(now ? encode(ready, now) : encode(toolUse, step));
    if (guard.steps && saved) unchanged(step, saved);
    if (!now) texts.set(step, bytes);
    if (i) pieces.push(COMMA);
    pieces.push(bytes);
    const wait = rest();
    if (wait) await wait;
  }
  pieces.push(Buffer.from(after));
  return pieces;
};
const settledPieces = async (m: Message, known: Known, rest: Rest): Promise<Pieces> => {
  const texts = kept(known).messages;
  const pieces = texts.get(m) ?? (await messagePieces(written(m), known, rest));
  texts.set(m, pieces);
  return pieces;
};

// ---- Saving ----

/**
 * A conversation as it is at this moment, to write later: what still changes is copied, what settled is only pointed at.
 * Taken without a pause, so nothing in it can be half of one moment and half of another.
 */
export interface Frozen {
  readonly id: string;
  readonly head: Ready;
  /** The fields of a main file with parts, which has them in the order of their names. */
  readonly sortedHead: Ready;
  readonly messages: readonly Message[];
  readonly changing: ReadonlyMap<Message, Written>;
}
export const freezeRecord = (c: Conversation): Frozen => {
  settle(c.messages);
  const changing = new Map<Message, Written>();
  for (const m of c.messages) if (!settled(m)) changing.set(m, written(m));
  const head = { ...c, messages: [] };
  return { id: c.id, head: made(conversationCodec, head), sortedHead: made(conversationCodec, head, true), messages: [...c.messages], changing };
};

/** A save about to happen: its main file, and what is known once that file is on the disk. */
export interface Prepared {
  readonly main: readonly Uint8Array[];
  /** The main file is on the disk: the parts it names are the ones known now. */
  done(): void;
  /** The save did not happen: what it wrote goes, so tries that fail never pile up. */
  undo(): Promise<void>;
}

class PartWriter {
  readonly parts: RecordPart[] = [];
  readonly written: { file: string; messages: Message[] }[] = [];
  readonly #disk: Disk;
  readonly #folder: string;
  #waiting: { message: Message; text: Pieces; bytes: number }[] = [];
  #size = 0;
  /** Whether part of the messages after the last part kept already went to a part: then all of them do but the newest. */
  #sealing = false;

  constructor(disk: Disk, folder: string) {
    this.#disk = disk;
    this.#folder = folder;
  }

  async add(message: Message, text: Pieces, mayGo: boolean): Promise<void> {
    const bytes = lengthOf(text);
    this.#size += bytes + (this.#waiting.length ? 1 : 0);
    this.#waiting.push({ message, text, bytes });
    if (mayGo && this.#size >= PART) await this.#seal(this.#waiting.length);
  }

  /** A part that is still right. Whatever waits before it becomes a part of its own, to keep the order. */
  async keep(part: RecordPart): Promise<void> {
    if (this.#waiting.length) await this.#seal(this.#waiting.length);
    this.#sealing = false;
    this.parts.push(part);
  }

  /** The messages that stay in the main file, as the inside of a list. */
  async finish(): Promise<Pieces> {
    if (this.#waiting.length > KEPT && (this.#sealing || this.#size > SPLIT)) await this.#seal(this.#waiting.length - KEPT);
    return listed(this.#waiting.map((w) => w.text));
  }

  async #seal(count: number): Promise<void> {
    const going = this.#waiting.splice(0, count);
    this.#size = this.#waiting.reduce((sum, w) => sum + w.bytes + 1, -1) + (this.#waiting.length ? 0 : 1);
    this.#sealing = true;
    const bytes = [OPEN, ...listed(going.map((w) => w.text)), CLOSE];
    const file = `${randomUUID().replaceAll('-', '')}.json`;
    await mkdir(this.#folder, { recursive: true }).catch((e: unknown) => {
      throw writeFault(e);
    });
    this.written.push({ file, messages: going.map((w) => w.message) });
    await replaceFile(this.#disk, join(this.#folder, file), bytes);
    this.parts.push({ file, count: going.length, bytes: lengthOf(bytes) });
  }
}

/** The known part that starts with message number `at` and still holds exactly what it held. */
const keptPart = (frozen: Frozen, at: number, known: Known, used: ReadonlySet<string>): RecordPart | undefined => {
  const first = frozen.messages[at]!;
  const home = known.homes.get(first);
  if (home?.index !== 0 || used.has(home.file)) return undefined;
  const part = known.parts.find((p) => p.file === home.file);
  // The newest message always stays in the main file.
  if (!part || at + part.count >= frozen.messages.length) return undefined;
  for (let i = 0; i < part.count; i++) {
    const m = frozen.messages[at + i]!;
    const lies = known.homes.get(m);
    if (!settled(m) || lies?.file !== part.file || lies.index !== i) return undefined;
  }
  return part;
};

/** Writes the parts of a conversation that changed since `known` and gives its main file, still to be written. */
export const prepare = async (disk: Disk, directory: string, frozen: Frozen, known: Known, rest: Rest): Promise<Prepared> => {
  const writer = new PartWriter(disk, partsFolder(directory, frozen.id));
  const undo = (): Promise<void> => forget(directory, frozen.id, writer.written.map((w) => w.file));
  try {
    const used = new Set<string>();
    const last = frozen.messages.length - KEPT;
    for (let at = 0; at < frozen.messages.length; ) {
      const part = keptPart(frozen, at, known, used);
      if (part) {
        used.add(part.file);
        await writer.keep(part);
        at += part.count;
        continue;
      }
      const m = frozen.messages[at]!;
      const changing = frozen.changing.get(m);
      await writer.add(m, await (changing ? messagePieces(changing, known, rest) : settledPieces(m, known, rest)), at < last);
      at++;
      const wait = rest();
      if (wait) await wait;
    }
    const newest = await writer.finish();
    const main = mainText(frozen, writer.parts, newest);
    const done = (): void => {
      known.parts = writer.parts;
      // Only what had settled when it was frozen has a home. One that ended since then lies there as it was before its end.
      for (const { file, messages } of writer.written) {
        messages.forEach((m, index) => (frozen.changing.has(m) ? known.homes.delete(m) : known.homes.set(m, { file, index })));
        for (const m of messages) {
          known.texts?.messages.delete(m);
          for (const step of m.tools ?? []) known.texts?.steps.delete(step);
        }
      }
    };
    return { main, done, undo };
  } catch (e) {
    await undo();
    throw e;
  }
};

const mainText = (frozen: Frozen, parts: RecordPart[], newest: Pieces): Pieces => {
  if (!parts.length) {
    const [before, after] = around(frozen.head, 'messages');
    return [Buffer.from(before), ...newest, Buffer.from(after)];
  }
  const fields = fieldsOf(frozen.sortedHead.value).filter(([name]) => name !== 'messages');
  const head = encodeSorted(ready, { value: new Map(fields), ordered: false });
  const before = `${MARK}${encode(recordEarlier, { newest: lengthOf(newest), parts })},${head.slice(1, -1)},${NEWEST}`;
  return [Buffer.from(before), ...newest, Buffer.from(']}')];
};

/**
 * Removes the part files a failed save wrote. A disk can fail after the main file was replaced, and then that file names
 * them: they stay, and so do they when it cannot be read.
 */
const forget = async (directory: string, id: string, written: readonly string[]): Promise<void> => {
  if (!written.length) return;
  let named: readonly RecordPart[];
  try {
    named = (await split(await readFile(mainFile(directory, id))))?.parts ?? [];
  } catch (e) {
    if (!missing(e)) return;
    named = [];
  }
  for (const file of written) {
    if (!named.some((p) => p.file === file)) await rm(join(partsFolder(directory, id), file), { force: true }).catch(() => {});
  }
};

/** Removes the part files the main file just written does not name. Best effort: one that stays is never read. */
export const tidy = async (directory: string, id: string, named: readonly RecordPart[]): Promise<void> => {
  const folder = partsFolder(directory, id);
  if (!named.length) {
    await rm(folder, { recursive: true, force: true }).catch(() => {});
    return;
  }
  const files = await readdir(folder).catch(() => []);
  for (const file of files) if (!named.some((p) => p.file === file)) await rm(join(folder, file), { force: true }).catch(() => {});
};

/** Removes the parts of a conversation that has no main file any more: a delete that was cut in half. */
export const sweep = async (directory: string, id: string): Promise<void> => {
  try {
    await stat(mainFile(directory, id));
  } catch (e) {
    if (missing(e)) await tidy(directory, id, []);
  }
};

// ---- Reading ----

/** A main file with parts taken apart; undefined for a conversation in one file. */
interface Split {
  /** Its fields, with the newest messages under `messages`. */
  fields: Json;
  items?: Buffer[];
  parts: RecordPart[];
}
const PART_NAME = /^[0-9a-fA-F]{32}\.json$/;
const split = async (main: Buffer, rest = paced()): Promise<Split | undefined> => {
  if (!main.subarray(0, MARK.length).equals(Buffer.from(MARK))) return undefined;
  const cut = main.length > WHOLE ? await cutList(main, 'newestMessages', rest) : undefined;
  const fields = parseJson(cut?.rest ?? utf8(main)) as Json;
  const { earlierMessages } = fields;
  fields.messages = fields.newestMessages;
  // Names of the file, not of the conversation: they would stay as fields it does not know.
  delete fields.newestMessages;
  delete fields.earlierMessages;
  return { fields, parts: namedParts(main, earlierMessages), ...(cut && { items: cut.items }) };
};
const namedParts = (main: Buffer, earlierMessages: unknown): RecordPart[] => {
  const { newest, parts } = fromWire(recordEarlier, earlierMessages);
  const at = main.length - newest - 2;
  // The names come from a file: only the names Faber makes are opened. The size says the file is whole.
  const whole = at > NEWEST.length && main.subarray(at - NEWEST.length, at).equals(Buffer.from(NEWEST));
  if (!whole || !parts.every((p) => PART_NAME.test(p.file))) throw fault('corrupt');
  return parts;
};

/** The messages of a list's text, one by one. */
const readMessages = async (texts: Iterable<Buffer>, rest: Rest): Promise<Message[]> => {
  const messages: Message[] = [];
  for (const text of texts) {
    const tools = text.length > WHOLE ? await cutList(text, 'tools', rest) : undefined;
    const message = decode(messageCodec, tools?.rest ?? utf8(text));
    if (tools) {
      message.tools = [];
      for (const item of tools.items) {
        message.tools.push(decode(toolUse, utf8(item)));
        const pause = rest();
        if (pause) await pause;
      }
    }
    messages.push(distinctSteps(message));
    const wait = rest();
    if (wait) await wait;
  }
  return messages;
};

/** A conversation in one file, however long. */
const readWhole = async (main: Buffer, rest: Rest): Promise<Conversation> => {
  const cut = main.length > WHOLE ? await cutList(main, 'messages', rest) : undefined;
  if (!cut) {
    const c = decode(conversationCodec, utf8(main));
    c.messages.forEach(distinctSteps);
    return c;
  }
  const c = decode(conversationCodec, cut.rest);
  c.messages = await readMessages(cut.items, rest);
  return c;
};

const readPart = async (bytes: Buffer, count: number, rest: Rest): Promise<Message[]> => {
  let messages: Message[];
  if (bytes.length > WHOLE) {
    const cut = await cutList(Buffer.concat([Buffer.from('{"messages":'), bytes, Buffer.from('}')]), 'messages', rest);
    if (!cut || !/^\{"messages":[ \t\r\n]*\[\][ \t\r\n]*\}$/.test(cut.rest)) throw fault('corrupt');
    messages = await readMessages(cut.items, rest);
  } else {
    const found = parseJson(utf8(bytes)) as unknown;
    if (!Array.isArray(found)) throw fault('corrupt');
    messages = [];
    for (const m of found) {
      messages.push(distinctSteps(fromWire(messageCodec, m)));
      const wait = rest();
      if (wait) await wait;
    }
  }
  if (messages.length !== count) throw fault('corrupt');
  return messages;
};

/** A save may replace the main file and remove an old part between opening one and the other: then the new one is read. */
const again = async <T>(read: () => Promise<T>): Promise<T> => {
  for (let left = 3; ; left--) {
    try {
      return await read();
    } catch (e) {
      if (!missing(e) || left === 0) throw e;
    }
  }
};

export const exists = (path: string): Promise<boolean> => stat(path).then(() => true, (e: unknown) => !missing(e));

export interface Loaded {
  conversation: Conversation;
  /** The parts it was read from, and where each message of theirs lies. */
  parts: readonly RecordPart[];
  homes: readonly [Message, Home][];
}
/**
 * Hears the newest messages of a long conversation while the rest is still read: at least `count` of them, with how many come
 * before them in `earlier`. They are the very ones `load` answers in the end, and not to be changed before that.
 */
export interface Newest {
  readonly count: number;
  hear(conversation: Conversation): void;
}
const loadOnce = async (directory: string, id: string, rest: Rest, newest?: Newest): Promise<Loaded> => {
  const main = await retryHeld(() => readFile(mainFile(directory, id)));
  const apart = await split(main, rest);
  if (!apart) {
    const c = await readWhole(main, rest);
    delete c.earlier;
    settle(c.messages);
    return { conversation: c, parts: [], homes: [] };
  }
  const c = fromWire(conversationCodec, apart.fields);
  if (apart.items) c.messages = await readMessages(apart.items, rest);
  else c.messages.forEach(distinctSteps);
  const folder = partsFolder(directory, id);
  const open = (part: RecordPart | undefined): Promise<Buffer> | undefined => {
    const reading = part && retryHeld(() => readFile(join(folder, part.file)));
    // Heard when it is this part's turn.
    reading?.catch(() => {});
    return reading;
  };
  const read: Message[][] = [];
  const homes: [Message, Home][] = [];
  let waits = newest;
  let earlier = apart.parts.reduce((sum, part) => sum + part.count, 0);
  let next = open(apart.parts.at(-1));
  // From the newest to the oldest: whoever opens it looks at its end.
  for (let i = apart.parts.length - 1; i >= 0; i--) {
    const part = apart.parts[i]!;
    // The next file is read while this one is parsed.
    const bytes = await next!;
    next = open(apart.parts[i - 1]);
    const messages = await readPart(bytes, part.count, rest);
    messages.forEach((m, index) => homes.push([m, { file: part.file, index }]));
    read.unshift(messages);
    earlier -= part.count;
    const known = waits ? [...read.flat(), ...c.messages] : [];
    if (waits && earlier > 0 && known.length >= waits.count) {
      waits.hear({ ...c, messages: known, earlier });
      waits = undefined;
      // Whoever heard it answers before the long rest goes on.
      await nextTurn();
    }
  }
  c.messages = [...read.flat(), ...c.messages];
  delete c.earlier;
  settle(c.messages);
  // Only a settled message has a home, as after a save.
  return { conversation: c, parts: apart.parts, homes: homes.filter(([m]) => settled(m)) };
};

/** A whole conversation and what is known of the files it was read from; undefined when there is none. */
export const load = async (directory: string, id: string, rest: Rest, newest?: Newest): Promise<Loaded | undefined> => {
  try {
    return await again(() => loadOnce(directory, id, rest, newest));
  } catch (e) {
    if (!missing(e)) throw readFault(e);
    // A main file without one of its parts is a damaged conversation, not a missing one.
    if (await exists(mainFile(directory, id))) throw fault('corrupt');
    return undefined;
  }
};

/**
 * A conversation as its main file alone says: every field, but only the newest messages of a long one. `earlier` then says how
 * many it lacks, and no save takes it for the whole.
 */
export const loadMain = async (directory: string, id: string, rest: Rest): Promise<Conversation | undefined> => {
  try {
    const main = await retryBusy(() => readFile(mainFile(directory, id)));
    const apart = await split(main, rest);
    if (!apart) return await readWhole(main, rest);
    const c = fromWire(conversationCodec, apart.fields);
    if (apart.items) c.messages = await readMessages(apart.items, rest);
    else c.messages.forEach(distinctSteps);
    return { ...c, earlier: apart.parts.reduce((sum, part) => sum + part.count, 0) };
  } catch (e) {
    if (missing(e)) return undefined;
    throw readFault(e);
  }
};

/** Some messages of a record that follow each other, still to be read. */
export interface Run {
  readonly count: number;
  /** Their length in the files. */
  readonly bytes: number;
  /** They lie in a file of their own, still to be opened. */
  readonly apart: boolean;
  /** The messages as the file says them, checked by nobody yet. */
  read(): Promise<unknown[]>;
}
/** A conversation for a reader that wants some of it: every field but the messages, and those a run at a time. */
export interface Opened {
  readonly stamp: Stamp;
  readonly fields: Readonly<Record<string, unknown>>;
  /** Oldest first. */
  readonly runs: readonly Run[];
}
/** How many messages of the main file are read together. */
const RUN = 64;

/**
 * Hands a record to `use`, which reads the runs it wants; undefined when there is no such conversation. No link is
 * followed. When a save removes a part while it is read, `use` starts again on the newer record.
 */
export const withRecord = async <T>(directory: string, id: string, rest: Rest, use: (record: Opened) => Promise<T>): Promise<T | undefined> => {
  const folder = partsFolder(directory, id);
  const open = async (path: string): Promise<{ bytes: Buffer; stamp: Stamp }> => {
    const file = await readPlain(path);
    if (!file) throw Object.assign(new Error('gone'), { code: 'ENOENT' });
    return file;
  };
  const part = ({ file, count, bytes }: RecordPart): Run => ({
    count,
    bytes,
    apart: true,
    async read() {
      if (!(await folderThere(folder))) throw fault('corrupt');
      const found = parseJson(utf8((await open(join(folder, file))).bytes)) as unknown;
      if (!Array.isArray(found) || found.length !== count) throw fault('corrupt');
      return found;
    },
  });
  const once = async (): Promise<T> => {
    if (!(await folderThere(directory))) throw fault('corrupt');
    const { bytes, stamp } = await open(mainFile(directory, id));
    const inParts = bytes.subarray(0, MARK.length).equals(Buffer.from(MARK));
    const cut = await cutList(bytes, inParts ? 'newestMessages' : 'messages', rest);
    if (!cut) throw fault('corrupt');
    const { earlierMessages, messages: _, newestMessages: __, ...fields } = parseJson(cut.rest) as Json;
    const runs = inParts ? namedParts(bytes, earlierMessages).map(part) : [];
    for (let from = 0; from < cut.items.length; from += RUN) {
      const items = cut.items.slice(from, from + RUN);
      const read = async (): Promise<unknown[]> => {
        const messages: unknown[] = [];
        for (const item of items) {
          messages.push(parseJson(utf8(item)));
          const wait = rest();
          if (wait) await wait;
        }
        return messages;
      };
      runs.push({ count: items.length, bytes: items.reduce((sum, item) => sum + item.length + 1, 0), apart: false, read });
    }
    return use({ stamp, fields, runs });
  };
  try {
    return await again(once);
  } catch (e) {
    if (!missing(e)) throw readFault(e);
    if (await exists(mainFile(directory, id))) throw fault('corrupt');
    return undefined;
  }
};

/** The files that hold a conversation, for a reader of bytes: its main file and then its parts, one in memory at a time. */
export async function* recordBytes(directory: string, id: string): AsyncGenerator<Buffer> {
  const main = await readFile(mainFile(directory, id));
  yield main;
  for (const part of (await split(main))?.parts ?? []) yield await readFile(join(partsFolder(directory, id), part.file));
}
