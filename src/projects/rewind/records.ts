// What the history keeps on disk (`points/*.json`, `journals/*.json`), as `rewindSavedPoint` and `rewindJournal` of
// src/shared/codec write it. A folder's history names tens of thousands of files, so in memory their security data and
// identities are one-byte strings instead of lists of numbers, and equal ones are shared while a history is read.
import { randomUUID } from 'node:crypto';
import { type Codec, type Field, type Fields, type Writing, bool, byteOrder, def, keepingUnknown, list, nullable, opt, req, set, str, struct, tuple, u64 } from '../../shared/codec/codec.ts';
import { decode, encode } from '../../shared/codec/json.ts';
import { utf8 } from '../../store/fault.ts';
import { rewindMode, rewindSavedConversation } from '../../shared/codec/projects.ts';
import { rewindPoint } from '../../shared/codec/model.ts';
import type { RewindCoverage, RewindPoint } from '../../shared/model.ts';
import type { RewindMode, RewindSavedConversation } from '../../shared/projects.ts';

/** What a later Faber wrote in a conversation comes back with an undo or a redo too. */
const savedConversation = keepingUnknown(rewindSavedConversation);

/** Bytes as text of one byte per character, compared with `===`. */
export type Bytes = string;
export const bytesOf = (raw: Uint8Array): Bytes => Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength).toString('latin1');
export const rawOf = (bytes: Bytes): Buffer => Buffer.from(bytes, 'latin1');

/** One saved version of a file: where its bytes are, and what else a restore puts back. */
export interface Image {
  readonly oid: string;
  readonly bytes: number;
  readonly protection: Bytes;
  readonly identity: Bytes;
  /** The pack that holds it; without one it is a loose object. */
  readonly pack?: string;
  readonly offset: number;
  /** Only live snapshots can reuse a checked source, so this is never written: a restart always begins cold. */
  readonly token?: Bytes;
}
export interface Snapshot {
  readonly files: Map<string, Image>;
  readonly absent: Set<string>;
  readonly skipped: Set<string>;
  complete: boolean;
  readonly excluded: Set<string>;
}
export interface Point {
  info: RewindPoint;
  folder: string;
  root: string;
  root_identity: Bytes;
  conversation: string;
  parent: string | null;
  sequence: number;
  before: Snapshot;
  after: Snapshot | null;
  saved: RewindSavedConversation;
  writers: string[];
  unknown_author: boolean;
  review_shared?: boolean;
}
export interface TemporaryFile {
  path: string;
  identity: Bytes | null;
}
export interface FileOperation {
  path: string;
  before: Image | null;
  after: Image | null;
  applied: boolean;
  after_identity: Bytes | null;
  temporary: TemporaryFile | null;
  displaced: TemporaryFile | null;
  installing: boolean;
}
export interface Journal {
  id: string;
  conversation: string;
  point: string | null;
  message_id: string | null;
  mode: RewindMode | null;
  folder: string;
  root: string;
  root_identity: Bytes;
  at: number;
  expires: number;
  operations: FileOperation[];
  before: RewindSavedConversation;
  after: RewindSavedConversation;
  files_done: boolean;
  conversation_done: boolean;
  redo: boolean;
  messages_restored?: boolean;
  retained: [string, Image][];
  partial: boolean;
}

export const emptySnapshot = (complete = false): Snapshot => ({ files: new Map(), absent: new Set(), skipped: new Set(), complete, excluded: new Set() });
export const sameBytes = (a: Image | null, b: Image | null): boolean => (a === null || b === null ? a === b : a.oid === b.oid && a.bytes === b.bytes);
export const coverageOf = (snapshot: Snapshot): RewindCoverage => ({
  saved: snapshot.files.size, skipped: snapshot.skipped.size, unavailable: false, incomplete: !snapshot.complete || snapshot.skipped.size > 0,
});
/** What the snapshot says of a path: its version, null when nothing was there, `undefined` when it cannot say. */
export const known = (snapshot: Snapshot, path: string): Image | null | undefined => {
  // What was read counts: an older record can name a folder among what it leaves out and hold the files in it.
  const saved = snapshot.files.get(path);
  if (saved) return saved;
  if (snapshot.skipped.has(path) || excludes(snapshot.excluded, path)) return undefined;
  return snapshot.complete || snapshot.absent.has(path) ? null : undefined;
};
/** The path itself or a folder above it. */
export const excludes = (excluded: ReadonlySet<string>, path: string): boolean => {
  if (excluded.size === 0) return false;
  for (let end = path.length; end > 0; end = path.lastIndexOf('/', end - 1)) if (excluded.has(path.slice(0, end))) return true;
  return false;
};

/** Shares equal values while many records are read. Dropped afterwards, so it keeps nothing alive. */
export interface Pool {
  text(value: string): string;
  image(value: Image): Image;
}
export const newPool = (): Pool => {
  const texts = new Map<string, string>();
  const images = new Map<string, Image[]>();
  const text = (value: string): string => {
    const seen = texts.get(value);
    if (seen === undefined) texts.set(value, value);
    return seen ?? value;
  };
  return {
    text,
    image(value) {
      const alike = images.get(value.oid) ?? [];
      const seen = alike.find((one) => one.bytes === value.bytes && one.offset === value.offset && one.pack === value.pack && one.identity === value.identity && one.protection === value.protection);
      if (seen) return seen;
      const { pack, ...rest } = value;
      const kept: Image = { ...rest, oid: text(value.oid), protection: text(value.protection), identity: text(value.identity), ...(pack === undefined ? {} : { pack: text(pack) }) };
      alike.push(kept);
      images.set(kept.oid, alike);
      return kept;
    },
  };
};
const NO_POOL: Pool = { text: (value) => value, image: (value) => value };

const refuse = (at: string, want: string): never => {
  throw new TypeError(`${at}: expected ${want}`);
};
/** `Vec<u8>`: a list of numbers in the file. Read here in one pass; the general codec asks about every number. */
const byteList: Codec<Bytes> = {
  read: (v, at) => {
    if (!Array.isArray(v)) return refuse(at, 'a list of bytes');
    const out = Buffer.allocUnsafe(v.length);
    for (let i = 0; i < v.length; i++) {
      const byte: unknown = v[i];
      if (typeof byte !== 'number' || !Number.isInteger(byte) || byte < 0 || byte > 255) return refuse(at, 'a list of bytes');
      out[i] = byte;
    }
    return out.toString('latin1');
  },
  write: (v) => Array.from(rawOf(v)),
};
/**
 * The files of a project have the same few protections, each about a kilobyte as numbers: three quarters of the text of a
 * point. So a point is read and written with a short name in the place of each (`readPoint`, `pointText`), and each different
 * one is made into text or read once. The names are new every time and no file can hold one; the text of a point stays the same.
 */
class Protections {
  readonly #secret = randomUUID();
  readonly #byName = new Map<unknown, Bytes>();
  readonly #byBytes = new Map<Bytes, string>();
  read(name: unknown): Bytes | undefined {
    return this.#byName.get(name);
  }
  name(protection: Bytes): string {
    const seen = this.#byBytes.get(protection);
    if (seen !== undefined) return seen;
    const name = `${this.#secret}:${this.#byName.size}`;
    this.#byName.set(name, protection);
    this.#byBytes.set(protection, name);
    return name;
  }
  /** The text with every protection it names written out. */
  written(text: string): string {
    const lists = [...this.#byName.values()].map((protection) => JSON.stringify(byteList.write(protection, PLAIN)));
    return text.replace(new RegExp(`"${this.#secret}:(\\d+)"`, 'g'), (_, at) => lists[Number(at)] as string);
  }
}
const PROTECTION = '"protection":';
/** Undefined for a list that is no bytes: whether that matters is for the format to say. */
const nameOf = (list: string, names: Protections): Buffer | undefined => {
  try {
    return Buffer.from(`"${names.name(byteList.read(JSON.parse(list), PROTECTION))}"`);
  } catch {
    return undefined;
  }
};
/** Bytes, because a text compares letter by letter and a point has thousands of these. */
const named = (source: Buffer, names: Protections): Buffer => {
  // Between these are the snapshots, and nothing that comes back as it was found. Quotes inside a text are escaped, so none of
  // these can be part of one; a file with such a name only ends this sooner.
  let from = Math.max(0, source.indexOf('"before":'));
  const end = source.indexOf('"saved"', from);
  const seen = new Map<string, Buffer>();
  const parts: Buffer[] = [source.subarray(0, from)];
  let list: Buffer = Buffer.alloc(0);
  let name: Buffer = list;
  for (;;) {
    const at = source.indexOf(`${PROTECTION}[`, from) + PROTECTION.length;
    if (at < PROTECTION.length || at >= end) break;
    if (list.length === 0 || at + list.length > end || source.compare(list, 0, list.length, at, at + list.length) !== 0) {
      const close = source.indexOf(']', at);
      if (close < 0) break;
      list = source.subarray(at, close + 1);
      const text = list.toString('latin1');
      name = seen.get(text) ?? nameOf(text, names) ?? list;
      seen.set(text, name);
    }
    parts.push(source.subarray(from, at), name);
    from = at + list.length;
  }
  return Buffer.concat([...parts, source.subarray(from)]);
};
/** A point from its file. Throws for one that is no text, no JSON or no point. */
export const readPoint = (source: Buffer, pool: Pool): Point => {
  const names = new Protections();
  return decode(recordsWith(pool, names).point, utf8(named(source, names)));
};
/** The text of a point, as `encode` makes it. */
export const pointText = (point: Point): string => {
  const names = new Protections();
  return names.written(encode(recordsWith(NO_POOL, names).point, point));
};

const imageWith = (pool: Pool, names?: Protections): Codec<Image> => ({
  read: (v, at) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return refuse(at, 'a saved file');
    const raw = v as Record<string, unknown>;
    const pack = raw.pack === undefined || raw.pack === null ? undefined : str.read(raw.pack, at);
    return pool.image({
      oid: str.read(raw.oid, at),
      bytes: u64.read(raw.bytes, at),
      protection: names?.read(raw.protection) ?? byteList.read(raw.protection, at),
      identity: byteList.read(raw.identity, at),
      ...(pack === undefined ? {} : { pack }),
      offset: raw.offset === undefined ? 0 : u64.read(raw.offset, at),
    });
  },
  write: (v) => ({
    oid: v.oid, bytes: v.bytes, protection: names?.name(v.protection) ?? byteList.write(v.protection, PLAIN), identity: byteList.write(v.identity, PLAIN),
    ...(v.pack === undefined ? {} : { pack: v.pack }), ...(v.offset === 0 ? {} : { offset: v.offset }),
  }),
});
const PLAIN: Writing = { text: true, ordered: false };
const IMAGE = imageWith(NO_POOL);
const textSet = (pool: Pool): Codec<Set<string>> => ({
  read: (v, at) => new Set(list(str).read(v, at).map(pool.text)),
  write: (v, to) => set(str).write([...v], to),
});
/** A map keyed by path. Its keys reach the disk in the order of their bytes, as Rust writes them. */
const filesWith = (pool: Pool, names?: Protections): Codec<Map<string, Image>> => {
  const image = imageWith(pool, names);
  return {
    read: (v, at) => {
      if (typeof v !== 'object' || v === null || Array.isArray(v)) return refuse(at, 'the saved files');
      return new Map(Object.entries(v).map(([path, one]) => [pool.text(path), image.read(one, at)]));
    },
    write: (v, to) => {
      const paths = [...v.keys()].sort(byteOrder);
      const entries = paths.map((path): [string, unknown] => [path.toWellFormed(), image.write(v.get(path) as Image, to)]);
      // JavaScript puts a name like `7` first, and `__proto__` is no key of an object made here.
      if (!paths.some((path) => /^(?:0|[1-9]\d{0,9})$/.test(path) || path === '__proto__')) return Object.fromEntries(entries);
      to.ordered = true;
      return new Map(entries);
    },
  };
};

export interface Records {
  readonly point: Codec<Point>;
  readonly journal: Codec<Journal>;
  readonly fields: { readonly journal: Fields<Journal>; readonly operation: Fields<FileOperation> };
}
export const recordsWith = (pool: Pool = NO_POOL, names?: Protections): Records => {
  const image = imageWith(pool);
  const paths = textSet(pool);
  const text: Codec<string> = { read: (v, at) => pool.text(str.read(v, at)), write: str.write };
  const snapshot: Codec<Snapshot> = struct<Snapshot>({
    files: req(filesWith(pool, names)),
    absent: req(paths),
    skipped: req(paths),
    complete: req(bool),
    excluded: def(paths, () => new Set()),
  });
  // Nothing changes a snapshot once it is taken, so one that several points share is written once per file and never copied.
  const point: Codec<Point> = struct<Point>({
    info: req(rewindPoint) as Field<RewindPoint>,
    folder: req(text),
    root: req(text),
    root_identity: req(byteList),
    conversation: req(text),
    parent: nullable(str),
    sequence: req(u64),
    before: req(snapshot),
    after: nullable(snapshot),
    saved: req(savedConversation),
    writers: req(list(str)),
    unknown_author: req(bool),
    review_shared: opt(bool) as Field<boolean>,
  });
  const temporary: Codec<TemporaryFile> = struct<TemporaryFile>({ path: req(str), identity: nullable(byteList) });
  const operation: Fields<FileOperation> = {
    path: req(str),
    before: nullable(image),
    after: nullable(image),
    applied: req(bool),
    after_identity: nullable(byteList),
    temporary: nullable(temporary),
    displaced: nullable(temporary),
    installing: def(bool, () => false),
  };
  const journal: Fields<Journal> = {
    id: req(str),
    conversation: req(str),
    point: nullable(str),
    message_id: nullable(str),
    mode: nullable(rewindMode),
    folder: req(str),
    root: req(str),
    root_identity: req(byteList),
    at: req(u64),
    expires: req(u64),
    operations: req(list(struct<FileOperation>(operation))),
    before: req(savedConversation),
    after: req(savedConversation),
    files_done: req(bool),
    conversation_done: req(bool),
    redo: req(bool),
    messages_restored: opt(bool) as Field<boolean>,
    retained: req(list(tuple<[string, Image]>(str, image))),
    partial: req(bool),
  };
  return { point, journal: struct<Journal>(journal), fields: { journal, operation } };
};

type Texts<T> = { readonly [K in keyof T]?: (value: T[K]) => string };
/** An object of these fields, with the text of some made by `own`. */
const objectText = <T extends object>(fields: Fields<T>, value: T, own: Texts<T>): string => {
  const parts: string[] = [];
  for (const [name, field] of Object.entries(fields) as [keyof T & string, Field<unknown>][]) {
    const text = own[name]?.(value[name]) ?? JSON.stringify(field.write(value[name], PLAIN));
    if (text !== undefined) parts.push(`"${name}":${text}`);
  }
  return `{${parts.join(',')}}`;
};
/**
 * The text of a journal, as `encode` makes it. A restore writes its journal again at every step, and a step changes one
 * operation: the versions of the files and the conversation, which nobody changes in place, are made into text once.
 */
export const journalTexts = ({ fields }: Records): ((journal: Journal) => string) => {
  const once = <T extends object>(make: (value: T) => string): ((value: T) => string) => {
    const made = new WeakMap<T, string>();
    return (value) => {
      const text = made.get(value) ?? make(value);
      made.set(value, text);
      return text;
    };
  };
  const image = once((value: Image) => encode(IMAGE, value));
  const version = (value: Image | null): string => (value ? image(value) : 'null');
  const saved = once((value: RewindSavedConversation) => encode(rewindSavedConversation, value));
  const operations = (all: readonly FileOperation[]): string => `[${all.map((one) => objectText(fields.operation, one, { before: version, after: version })).join(',')}]`;
  const retained = (all: readonly (readonly [string, Image])[]): string => `[${all.map(([path, one]) => `[${encode(str, path)},${image(one)}]`).join(',')}]`;
  return (journal) => objectText(fields.journal, journal, { operations, retained, before: saved, after: saved });
};
