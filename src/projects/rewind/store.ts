// The history's own files: a bare SHA-256 Git object store per project folder, with its points and journals, in Faber's
// data folder. No working tree, index, hooks or references of the person's. One caller at a time.
//
// The format is the first engine's: each engine opens, restores and cleans what the other wrote.
import { createHash } from 'node:crypto';
import type { Dirent } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { constants, inflateSync } from 'node:zlib';
import { newId } from '../../lib/ids.ts';
import { openRoot, privateDir, type HeldFile, type ProtectedRoot } from '../../native/index.ts';
import { unlessMissing, utf8 } from '../../store/fault.ts';
import { join } from '../../store/permissions/path.ts';
import type { Codec } from '../../shared/codec/codec.ts';
import { decode, encode } from '../../shared/codec/json.ts';
import { Fail } from '../../shared/failure.ts';
import { BASELINE_LIMIT, Budget, FILE_LIMIT, FOLDER_LIMIT, POINT_LIMIT, RECOVERY_RESERVE, RETENTION, TOTAL_LIMIT, asFail, isKey } from './budget.ts';
import { Batch, blobName, entryReach, readEntry, stored } from './pack.ts';
import { PathCheck } from './policy.ts';
import { type Bytes, type Image, type Journal, type Point, type Snapshot, journalTexts, newPool, pointText, rawOf, readPoint, recordsWith } from './records.ts';

/** What finishing one file may add beyond its bytes: allocation rounding and the stream's own framing. */
const ROUNDING = 64 * 1024;
/** The pack's trailer and its index. */
const PACK_ENDS = 2 * 1024 * 1024;
const MAX_ENTRIES = 200_000;
/** Files read ahead while a history opens. */
const READERS = 4;
/** A history file bigger than this is read while no other is: opening then never holds four big ones at once. */
const BIG_FILE = 8 * 1024 * 1024;
const CONFIG = '[core]\nrepositoryformatversion = 1\nbare = true\n[extensions]\nobjectformat = sha256\n';
const FOLDERS = ['', 'objects', 'objects/info', 'objects/pack', 'refs', 'refs/heads', 'points', 'journals', 'staging'];
const LEFTOVER = /^\.faber-rewind-(?:metadata-)?\d+-\d+$/;

const storage = (): Fail => new Fail('error.rewind.storage');
const outside = (): Fail => new Fail('error.rewind.path');
export const hexName = (name: string, length: number): boolean => name.length === length && /^[0-9a-f]+$/.test(name);
export const uuidName = (name: string): boolean => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(name);
const ownStaging = (name: string): boolean => name.endsWith('.tmp') && uuidName(name.slice(0, -4));
export const codeOf = (error: unknown): string | undefined => (error as { code?: string } | null)?.code;
export const notFound = (error: unknown): boolean => codeOf(error) === 'NotFound';
const taken = (error: unknown): boolean => codeOf(error) === 'AlreadyExists';

/** Opens, uses and closes. */
export const using = async <T>(opening: Promise<HeldFile>, work: (file: HeldFile) => Promise<T>): Promise<T> => {
  const file = await opening;
  try {
    return await work(file);
  } finally {
    file.close();
  }
};
/** `length` bytes from `position` of a file nobody changed meanwhile. */
const readPart = async (file: HeldFile, position: number, length: number): Promise<Buffer> => {
  const before = await file.fingerprint();
  const bytes = await file.read(position, length);
  if (!before.equals(await file.fingerprint())) throw storage();
  return bytes;
};
/** Room on the disk: its length or what is allocated for it, whichever is more. */
const roomOf = async (file: HeldFile): Promise<number> => {
  const [{ size }, allocated] = await Promise.all([file.metadata(), file.allocated()]);
  return Math.max(size, allocated);
};

/** What the last calls cost, for the proof of the history's cost; never saved. */
export interface Work {
  filesRead: number;
  filesReused: number;
  bytesRead: number;
  objectsWritten: number;
  objectFlushes: number;
  objectReads: number;
  fullCleanups: number;
  filesDeleted: number;
  pathChecks: number;
}
const noWork = (): Work => ({ filesRead: 0, filesReused: 0, bytesRead: 0, objectsWritten: 0, objectFlushes: 0, objectReads: 0, fullCleanups: 0, filesDeleted: 0, pathChecks: 0 });

interface PendingBatch {
  /** Stands for the pack's name until it has one. */
  readonly id: string;
  readonly staging: string;
  readonly folder: string;
  readonly writer: Batch;
  charge: number;
}
interface Listed {
  readonly folder: string;
  readonly kind: 'points' | 'journals';
  readonly id: string;
}
interface SetAside extends Listed {
  /** It was read, and reading it again never helps. Otherwise another program may only be holding it, or it is a restore that a
   * later Faber has not finished: that one, or 2.0, finishes it one day, so until then its folder and its conversation wait. */
  readonly damaged: boolean;
  /** Whole all the same, so a later Faber may have written it: it keeps its name, and that one finds it there. */
  readonly later: boolean;
  /** What such an unfinished one says of itself: nothing beside it may be readable either. */
  readonly root?: string;
  readonly conversation?: string;
  /** Its conversations were told, and it holds no folder any more. */
  readonly apart: boolean;
  /** Since when it is there: for a damaged one that is apart, since its conversations were told. */
  readonly written: number;
}
/** A damaged journal under this name is apart. The 2.0 app reads only names that end in `.json`. */
const APART = '.json.damaged';
/** An empty file of this name beside a journal of a later Faber says the same of it. */
const TOLD = '.json.told';
const wholeRecord = (bytes: Buffer | undefined): Readonly<Record<string, unknown>> | null => {
  try {
    const value: unknown = bytes && JSON.parse(utf8(bytes));
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
};
const RECORDS = recordsWith();

export class Store {
  readonly points = new Map<string, Point>();
  /** What was read of a folder before any turn worked there (`prime`), by folder. Only while this history is open. */
  protected readonly primed = new Map<string, { readonly root: string; readonly files: Snapshot }>();
  readonly journals = new Map<string, Journal>();
  /** Points whose turn is not known to be over in this run. */
  readonly active = new Set<string>();
  /** Records that could not be read, by the name of their file. They stay where they are, and so does all their folder keeps. */
  readonly #setAside = new Map<string, SetAside>();
  /** The `TOLD` files, by name. */
  readonly #told = new Set<string>();
  work: Work = noWork();
  protected readonly data: string;
  protected readonly root: ProtectedRoot;
  /** A failed cleanup closes the history to new captures, never the conversation itself. */
  #healthy = true;
  #budget: Budget | null = null;
  /** The room each file of the history is counted with. */
  #charges = new Map<string, number>();
  readonly #prepared = new Set<string>();
  #batch: PendingBatch | null = null;
  #journalText = journalTexts(RECORDS);

  protected constructor(data: string, root: ProtectedRoot) {
    this.data = data;
    this.root = root;
  }
  protected static async openData(data: string): Promise<[string, ProtectedRoot]> {
    const own = join(data, 'rewind');
    await privateDir(own);
    return [own, await openRoot(own)];
  }
  close(): void {
    this.#dropBatch();
    this.root.close();
  }
  resetWork(): void {
    this.work = noWork();
  }
  folderDir(folder: string): string {
    return join(this.data, folder);
  }
  /** One history per folder as it is: another folder put under the same name gets its own. */
  folderId(root: string, identity: Bytes): string {
    return createHash('sha256').update(root.toWellFormed()).update('\0').update(rawOf(identity)).digest('hex');
  }

  // ------------------------------------------------------------------------------------------------------------ opening

  /** Reads every point and journal. One that cannot be read, or names a file it may not, is set aside: the others still serve. */
  protected async load(): Promise<void> {
    await this.#read(await this.#listRecords());
  }
  /** Tries the records again that were set aside. Answers `brokenRoots`. */
  async readAgain(): Promise<string[]> {
    const again = [...this.#setAside].filter(([, { apart }]) => !apart);
    for (const [name] of again) this.#setAside.delete(name);
    await this.#read(again.map(([, one]) => one));
    return this.brokenRoots();
  }
  /**
   * The project folders with a journal nobody can read: a restore may be half done there. The folder is known from the records
   * beside it. An unfinished journal keeps its point, so one with no readable record beside it was finished, or both are damaged.
   */
  brokenRoots(): string[] {
    const said = [...this.#setAside.values()].flatMap(({ damaged, root }) => (damaged ? [] : root ?? []));
    return [...new Set([...this.#rootsWith(false), ...said])];
  }
  /** The conversations whose unfinished restore only a later Faber can read. */
  brokenFor(): string[] {
    return [...this.#setAside.values()].flatMap(({ damaged, conversation }) => (damaged ? [] : conversation ?? []));
  }
  /** The folders with a journal that is apart: what a cut left there may have no record. */
  protected apartRoots(): string[] {
    return this.#rootsWith(true);
  }
  #rootsWith(put: boolean): string[] {
    const folders = new Set([...this.#setAside.values()].filter(({ kind, apart }) => kind === 'journals' && apart === put).map(({ folder }) => folder));
    return [...new Set([...this.points.values(), ...this.journals.values()].filter(({ folder }) => folders.has(folder)).map(({ root }) => root))];
  }
  #damagedJournals(): (readonly [string, SetAside])[] {
    return [...this.#setAside].filter(([, { kind, damaged, apart }]) => kind === 'journals' && damaged && !apart);
  }
  /** The conversations with a record beside a journal that says nothing here: one of them had that restore. With each, whether all
   * those journals are whole, as a later Faber writes them. */
  damagedFor(): [conversation: string, later: boolean][] {
    const folders = new Map<string, boolean>();
    for (const [, { folder, later }] of this.#damagedJournals()) folders.set(folder, later && folders.get(folder) !== false);
    const found = new Map<string, boolean>();
    for (const { folder, conversation } of [...this.points.values(), ...this.journals.values()]) {
      const later = folders.get(folder);
      if (later !== undefined) found.set(conversation, later && found.get(conversation) !== false);
    }
    return [...found].sort(([a], [b]) => (a < b ? -1 : 1));
  }
  /** Reading such a journal again never helps, so its folder goes on without it. The text stays as it is, a damaged one under another
   * name, and so does all its folder keeps, for as long as any other record. Answers `brokenRoots`. */
  async putDamagedApart(): Promise<string[]> {
    for (const [name, one] of this.#damagedJournals()) {
      if (one.later) {
        const told = `${one.folder}/journals/${one.id}${TOLD}`;
        if (!this.#told.has(told)) await this.#writeNew(told, Buffer.alloc(0), true);
        this.#told.add(told);
        this.#setAside.set(name, { ...one, apart: true, written: Date.now() });
        continue;
      }
      const kept = `${one.folder}/journals/${one.id}${APART}`;
      await this.root.renameNew(name, kept);
      this.#setAside.delete(name);
      this.#setAside.set(kept, { ...one, apart: true, written: Date.now() });
      const charge = this.#charges.get(name);
      this.#charges.delete(name);
      if (charge !== undefined) this.#charges.set(kept, charge);
    }
    return this.brokenRoots();
  }
  /** Something of the folder could not be read, so nobody knows which saved versions it needs. */
  protected keepsAll(folder: string): boolean {
    return [...this.#setAside.values()].some((one) => one.folder === folder);
  }
  /** A restore may be half done there and nobody was told, so nothing of it goes by its age: the records beside it say who is. */
  #waits(folder: string): boolean {
    return [...this.#setAside.values()].some((one) => one.folder === folder && one.kind === 'journals' && !one.apart);
  }
  async #read(listed: readonly Listed[]): Promise<void> {
    const pool = newPool();
    const records = recordsWith(pool);
    const check = new PathCheck();
    const reads = this.#readAhead(listed.map(({ folder, kind, id }) => `${folder}/${kind}/${id}.json`));
    let damaged = false;
    const checked = (record: Point | Journal, { folder, id }: Listed, own: string, paths: Iterable<string>): void => {
      if (own !== id || record.folder !== folder || !uuidName(record.conversation)) throw outside();
      // By its name alone: what it leads to now may be a link into a folder nobody may read. Nothing opens or writes a file
      // before asking that too. Where credentials are can change, and tomorrow the name may be allowed again.
      damaged = false;
      for (const path of paths) if (!check.named(record.root, path)) throw outside();
    };
    for (const one of listed) {
      damaged = false;
      let undecoded: Buffer | undefined;
      try {
        undecoded = await reads.next();
        damaged = true;
        if (one.kind === 'points') {
          const point = readPoint(undecoded, pool);
          undecoded = undefined;
          const { before } = point;
          // Nothing opens what was skipped: a link into a folder nobody may read is no reason to lose the point.
          checked(point, one, point.info.id, [...before.files.keys(), ...before.absent]);
          this.points.set(one.id, point);
        } else {
          const journal = decode(records.journal, utf8(undecoded));
          undecoded = undefined;
          checked(journal, one, journal.id, journal.operations.map((operation) => operation.path));
          this.journals.set(one.id, journal);
        }
      } catch {
        const { folder, kind, id } = one;
        const name = `${folder}/${kind}/${id}.json`;
        const found = await unlessMissing(lstat(join(this.data, name)));
        if (!found) continue;
        const whole = wholeRecord(undecoded);
        const later = whole !== null;
        // Every Faber passes over a record that says this, so nobody changes the messages for it later.
        const over = kind === 'points' || whole?.conversation_done === true;
        const said = later && !over ? { ...(typeof whole?.root === 'string' && { root: whole.root }), ...(typeof whole?.conversation === 'string' && { conversation: whole.conversation }) } : {};
        const told = `${folder}/${kind}/${id}${TOLD}`;
        const listedNote = later && over && this.#told.has(told);
        // A listed note with an unreadable date still counts, but cannot age out its journal.
        const note = listedNote ? await unlessMissing(lstat(join(this.data, told))).catch(() => ({ mtimeMs: Infinity })) : undefined;
        if (listedNote && !note) this.#told.delete(told);
        const apart = note !== undefined;
        const written = note ? Math.max(found.mtimeMs, note.mtimeMs) : found.mtimeMs;
        this.#setAside.set(name, { folder, kind, id, damaged: damaged && (!later || over), later, apart, written, ...said });
      }
    }
    this.work.pathChecks += check.resolved;
  }
  async #listRecords(): Promise<Listed[]> {
    const found: Listed[] = [];
    for (const folder of await this.#ownFolders()) {
      for (const kind of ['points', 'journals'] as const) {
        const place = join(this.folderDir(folder), kind);
        const own = await lstat(place).catch(() => null);
        if (!own) continue;
        if (!own.isDirectory()) throw outside();
        for (const name of await readdir(place)) {
          const id = name.slice(0, -5);
          if (name.endsWith('.json') && uuidName(id)) found.push({ folder, kind, id });
          const apart = kind === 'journals' && name.endsWith(APART) ? name.slice(0, -APART.length) : '';
          const saved = uuidName(apart) && (await unlessMissing(lstat(join(place, name))));
          if (saved) this.#setAside.set(`${folder}/${kind}/${name}`, { folder, kind, id: apart, damaged: true, later: false, apart: true, written: Math.max(saved.mtimeMs, saved.ctimeMs) });
          if (kind === 'journals' && name.endsWith(TOLD) && uuidName(name.slice(0, -TOLD.length))) this.#told.add(`${folder}/${kind}/${name}`);
        }
      }
    }
    return found;
  }
  /** The files in order, a few of them read before they are asked for. */
  #readAhead(names: readonly string[]): { next(): Promise<Buffer> } {
    const waiting: Promise<Buffer>[] = [];
    let at = 0;
    let bigOnes: Promise<unknown> = Promise.resolve();
    const read = (name: string): Promise<Buffer> => using(this.root.openFile(name), async (file) => {
      const { size } = await file.metadata();
      if (size > RECOVERY_RESERVE) throw new Fail('error.rewind.budget');
      const whole = async (): Promise<Buffer> => file.readStable(await file.fingerprint(), RECOVERY_RESERVE + 1);
      if (size <= BIG_FILE) return whole();
      const mine = bigOnes.then(whole);
      bigOnes = mine.catch(() => {});
      return mine;
    });
    const fill = (): void => {
      while (waiting.length < READERS && at < names.length) {
        const one = read(names[at++] as string);
        one.catch(() => {});
        waiting.push(one);
      }
    };
    return {
      async next() {
        fill();
        const bytes = await (waiting.shift() as Promise<Buffer>);
        fill();
        return bytes;
      },
    };
  }
  async #ownFolders(): Promise<string[]> {
    return (await this.#entries('')).filter((entry) => hexName(entry.name, 64) && entry.isDirectory()).map((entry) => entry.name);
  }
  /** Nothing for a part that is not there: a cut can leave a folder half made. */
  async #entries(relative: string): Promise<Dirent[]> {
    const listing = readdir(relative === '' ? this.data : join(this.data, relative), { withFileTypes: true });
    return (await unlessMissing(listing)) ?? [];
  }

  // -------------------------------------------------------------------------------------------------------------- room

  /** The room a file of the history counts for. An object counts with its own bytes and with what it holds: neither what
   * compresses well nor what is mostly empty buys more history. */
  async #measured(name: string): Promise<number> {
    const [, kind = '', first = '', second = '', ...more] = name.split('/');
    const staging = kind === 'staging' && second === '' && ownStaging(first);
    const object = kind === 'objects' && hexName(first, 2) && hexName(second, 62) && more.length === 0;
    return using(this.root.openFile(name), async (file) => {
      const size = await roomOf(file);
      if (!object && !staging) return size;
      try {
        // The first bytes of the stream say how long the whole is.
        const head = inflateSync(await readPart(file, 0, 4096), { finishFlush: constants.Z_SYNC_FLUSH }).subarray(0, 32);
        const [, length] = /^blob \+?(\d+)$/.exec(utf8(head.subarray(0, head.indexOf(0)))) ?? [];
        if (head.indexOf(0) < 0 || length === undefined || Number(length) > FILE_LIMIT) throw storage();
        return Math.max(size, Number(length) + head.indexOf(0) + 1);
      } catch (error) {
        if (staging) return Math.max(size, FILE_LIMIT + 32);
        throw error;
      }
    });
  }
  async #refreshUsage(): Promise<Budget> {
    const charges = new Map<string, number>();
    const budget = new Budget();
    let count = 0;
    const walk = async (relative: string): Promise<void> => {
      for (const entry of await this.#entries(relative)) {
        if (++count > MAX_ENTRIES) throw new Fail('error.rewind.budget');
        const name = relative === '' ? entry.name : `${relative}/${entry.name}`;
        if (entry.isSymbolicLink()) throw outside();
        if (entry.isDirectory()) {
          await walk(name);
          continue;
        }
        // One that was set aside may not open now either.
        const size = this.#setAside.has(name) ? (await lstat(join(this.data, name))).size : await this.#measured(name);
        charges.set(name, size);
        budget.change(name.split('/', 1)[0] as string, 0, size);
      }
    };
    await walk('');
    budget.free = await this.root.availableSpace();
    this.#budget = budget;
    this.#charges = charges;
    return budget;
  }
  async #room(): Promise<Budget> {
    if (!this.#healthy) throw storage();
    return this.#budget ?? this.#refreshUsage();
  }
  async #reserve(folder: string, bytes: number, recovery: boolean): Promise<void> {
    (await this.#room()).reserve(folder, bytes, recovery);
  }
  #account(folder: string, before: number, after: number): void {
    if (!this.#budget) throw storage();
    this.#budget.change(folder, before, after);
  }
  async usage(): Promise<Budget> {
    return this.#budget ?? this.#refreshUsage();
  }
  /** Room for a whole capture, made by retiring the oldest points when there is none. */
  protected async admit(folder: string, bytes: number): Promise<void> {
    const budget = await this.#room();
    budget.free = await this.root.availableSpace();
    // What could never fit must not cost the person older points.
    new Budget().reserve(folder, bytes, false);
    try {
      return budget.capture(folder, bytes, this.#pointsOf(folder));
    } catch (error) {
      if (!isKey(error, 'budget')) throw error;
    }
    try {
      // What was only read ahead goes before any point, and so does what is left of a reading given up.
      this.primed.clear();
      await this.#collectUnreferenced();
      await this.#makeRoom(budget, folder, bytes);
    } catch (error) {
      if (!isKey(error, 'budget') && !isKey(error, 'space')) this.#healthy = false;
      throw error;
    }
  }
  /** Whether a whole capture fits as things are: no older point goes for one that nobody may ever need. */
  protected async fits(folder: string, bytes: number): Promise<boolean> {
    const budget = await this.#room();
    budget.free = await this.root.availableSpace();
    try {
      budget.capture(folder, bytes, this.#pointsOf(folder));
      return true;
    } catch (error) {
      if (isKey(error, 'budget') || isKey(error, 'space')) return false;
      throw error;
    }
  }
  #pointsOf(folder: string): number {
    let count = 0;
    for (const point of this.points.values()) if (point.folder === folder) count++;
    return count;
  }
  #oldestFirst(): Point[] {
    return [...this.points.values()].sort((a, b) => a.info.at - b.info.at || (a.info.id < b.info.id ? -1 : 1));
  }
  /** A turn still open, or a restore that can still be undone, holds its point. */
  #pinned(id: string): boolean {
    return this.active.has(id) || [...this.journals.values()].some((journal) => journal.point === id);
  }
  async #makeRoom(budget: Budget, folder: string, bytes: number): Promise<void> {
    for (;;) {
      const count = this.#pointsOf(folder);
      try {
        return budget.capture(folder, bytes, count);
      } catch (error) {
        if (!isKey(error, 'budget')) throw error;
      }
      // Only this folder's own points relieve its limit or its count.
      const ownOnly = count >= POINT_LIMIT || budget.of(folder) + bytes > FOLDER_LIMIT - RECOVERY_RESERVE;
      // Letting go of a point gives no room back where everything is kept, only its place in the count.
      const oldest = this.#oldestFirst().find((point) => !this.#pinned(point.info.id) && (!ownOnly || point.folder === folder) && (count >= POINT_LIMIT || !this.keepsAll(point.folder)));
      if (!oldest) throw new Fail('error.rewind.budget');
      await this.#retire(oldest);
    }
  }
  async #retire(point: Point): Promise<void> {
    await this.#delete(`${point.folder}/points/${point.info.id}.json`);
    this.points.delete(point.info.id);
    await this.#collectUnreferenced();
  }

  // ----------------------------------------------------------------------------------------------------------- objects

  async #prepareDir(name: string): Promise<void> {
    if (this.#prepared.has(name)) return;
    await privateDir(join(this.data, name));
    this.#prepared.add(name);
  }
  protected async prepareFolder(folder: string): Promise<void> {
    if (!hexName(folder, 64)) throw outside();
    if (this.#prepared.has(`${folder}/ready`)) return;
    for (const below of FOLDERS) await privateDir(below === '' ? this.folderDir(folder) : join(this.folderDir(folder), below));
    for (const [name, text] of [['config', CONFIG], ['HEAD', 'ref: refs/heads/history\n']] as const) {
      try {
        (await this.root.openFile(`${folder}/${name}`)).close();
      } catch (error) {
        if (!notFound(error)) throw error;
        await this.#writeNew(`${folder}/${name}`, Buffer.from(text), false);
      }
    }
    this.#prepared.add(`${folder}/ready`);
  }

  #dropBatch(): void {
    this.#batch?.writer.file.close();
    this.#batch = null;
  }
  /** Starts the pack of one capture. One a failed capture left is only a file in staging, which the next cleanup removes. */
  protected async beginBatch(folder: string): Promise<void> {
    this.#dropBatch();
    await this.#reserve(folder, ROUNDING, false);
    const id = newId();
    const staging = `${folder}/staging/${id}.tmp`;
    let file: HeldFile;
    try {
      file = await this.root.privateCreate(staging);
    } catch (error) {
      this.#account(folder, ROUNDING, 0);
      throw error;
    }
    try {
      this.#batch = { id, staging, folder, writer: await Batch.start(file), charge: ROUNDING };
      this.#charges.set(staging, ROUNDING);
    } catch (error) {
      file.close();
      if (await this.root.removeOwned(staging).then(() => true, () => false)) this.#account(folder, ROUNDING, 0);
      throw error;
    }
  }
  protected async writeCaptureBlob(folder: string, bytes: Uint8Array): Promise<{ oid: string; pack: string; offset: number }> {
    if (bytes.length > FILE_LIMIT) throw new Fail('error.rewind.tooLarge');
    const batch = this.#batch;
    if (batch?.folder !== folder) throw storage();
    const reservation = bytes.length + ROUNDING;
    await this.#reserve(folder, reservation, false);
    const { count } = batch.writer;
    try {
      const { oid, offset } = await batch.writer.add(bytes);
      if (batch.writer.count !== count) this.work.objectsWritten++;
      return { oid, pack: batch.id, offset };
    } finally {
      // The room is measured once, when the pack is finished; until then its size and one rounding stand for it.
      const charge = batch.writer.size + ROUNDING;
      this.#account(folder, batch.charge + reservation, charge);
      batch.charge = charge;
      this.#charges.set(batch.staging, charge);
    }
  }
  /** Makes the pack durable under its own name, and puts that name in the snapshot's files. */
  protected async finishBatch(snapshot: Snapshot): Promise<void> {
    const batch = this.#batch;
    if (!batch) throw storage();
    this.#batch = null;
    const { id, staging, folder, writer, charge } = batch;
    let finished: Awaited<ReturnType<Batch['finish']>>;
    let room: number;
    try {
      if (writer.count === 0) {
        writer.file.close();
        await this.root.removeOwned(staging);
        this.#account(folder, charge, 0);
        this.#charges.delete(staging);
        return;
      }
      await this.#reserve(folder, PACK_ENDS, false);
      finished = await writer.finish();
      await writer.file.sync();
      this.work.objectFlushes++;
      room = await roomOf(writer.file);
    } finally {
      writer.file.close();
    }
    const { checksum, index } = finished;
    const destination = `${folder}/objects/pack/pack-${checksum}.pack`;
    try {
      await this.root.renameNew(staging, destination);
      this.#account(folder, charge, room);
      this.#charges.set(destination, room);
    } catch (error) {
      if (!taken(error)) throw error;
      await this.#verifyPack(destination, checksum);
      await this.root.removeOwned(staging);
      this.#account(folder, charge, 0);
    }
    this.#charges.delete(staging);
    await this.#writeIndex(folder, checksum, index);
    for (const [path, image] of snapshot.files) if (image.pack === id) snapshot.files.set(path, { ...image, pack: checksum });
  }
  /** Git's index of the pack. The history itself reads by the offsets in its points, so losing one loses nothing. */
  async #writeIndex(folder: string, checksum: string, index: Buffer): Promise<void> {
    const name = `${folder}/objects/pack/pack-${checksum}.idx`;
    let file: HeldFile;
    try {
      file = await this.root.privateCreate(name);
    } catch (error) {
      if (!taken(error)) throw error;
      const saved = await using(this.root.openFile(name), async (held) => held.readStable(await held.fingerprint(), PACK_ENDS));
      if (!saved.equals(index)) throw storage();
      this.#account(folder, PACK_ENDS, 0);
      return;
    }
    const size = await using(Promise.resolve(file), async () => {
      await file.write(0, index);
      return roomOf(file);
    });
    this.#account(folder, PACK_ENDS, size);
    this.#charges.set(name, size);
  }
  async #verifyPack(name: string, expected: string): Promise<void> {
    const bytes = await using(this.root.openFile(name), async (file) => {
      const { size } = await file.metadata();
      if (size < 44 || size > BASELINE_LIMIT + 1024 * 1024) throw storage();
      return file.readStable(await file.fingerprint(), size);
    });
    const end = bytes.length - 32;
    if (createHash('sha256').update(bytes.subarray(0, end)).digest('hex') !== expected || bytes.toString('hex', end) !== expected) throw storage();
  }

  /** One version kept by itself, for a restore: the room set aside for recovery is open to it. */
  async #writeBlob(folder: string, bytes: Uint8Array): Promise<string> {
    if (bytes.length > FILE_LIMIT) throw new Fail('error.rewind.tooLarge');
    const reservation = bytes.length + ROUNDING;
    await this.#reserve(folder, reservation, true);
    const staging = `${folder}/staging/${newId()}.tmp`;
    let file: HeldFile;
    try {
      file = await this.root.privateCreate(staging);
    } catch (error) {
      this.#account(folder, reservation, 0);
      throw error;
    }
    this.#charges.set(staging, reservation);
    let reserved = true;
    try {
      const whole = Buffer.concat([Buffer.from(`blob ${bytes.length}\0`), bytes]);
      const charge = await using(Promise.resolve(file), async () => {
        await file.write(0, stored(whole));
        await file.sync();
        this.work.objectFlushes++;
        return Math.max(await roomOf(file), whole.length);
      });
      const oid = createHash('sha256').update(whole).digest('hex');
      await this.#prepareDir(`${folder}/objects/${oid.slice(0, 2)}`);
      const destination = `${folder}/objects/${oid.slice(0, 2)}/${oid.slice(2)}`;
      try {
        await this.root.renameNew(staging, destination);
        reserved = false;
        this.#account(folder, reservation, charge);
        this.#charges.delete(staging);
        this.#charges.set(destination, charge);
        this.work.objectsWritten++;
      } catch (error) {
        if (!taken(error)) throw error;
        // The copy that is there has to be whole before the new one can go.
        await this.blob(folder, { oid, bytes: bytes.length, protection: '', identity: '', offset: 0 });
        await this.#deleteDisk(staging);
        this.#account(folder, reservation, 0);
        reserved = false;
      }
      return oid;
    } catch (error) {
      if (reserved && (await this.#deleteDisk(staging).then(() => true, () => false))) this.#account(folder, reservation, 0);
      throw error;
    }
  }
  protected async saveBytes(folder: string, bytes: Uint8Array, protection: Bytes, identity: Bytes): Promise<Image> {
    const oid = blobName(bytes);
    const same = this.#savedAs(folder, oid);
    if (same && (await this.blob(folder, same)).equals(bytes)) {
      const { token: _token, ...rest } = same;
      return { ...rest, protection, identity };
    }
    return { oid: await this.#writeBlob(folder, bytes), bytes: bytes.length, protection, identity, offset: 0 };
  }
  #savedAs(folder: string, oid: string): Image | undefined {
    for (const point of this.points.values()) {
      if (point.folder !== folder) continue;
      for (const { files } of [point.before, ...(point.after ? [point.after] : [])]) for (const image of files.values()) if (image.oid === oid) return image;
    }
    return undefined;
  }
  /** The bytes of a saved version, checked against its name. */
  protected async blob(folder: string, image: Image): Promise<Buffer> {
    const { oid, pack, offset } = image;
    if (!hexName(folder, 64) || !hexName(oid, 64) || image.bytes > FILE_LIMIT || (pack !== undefined && !hexName(pack, 64))) throw outside();
    this.work.objectReads++;
    if (pack !== undefined) {
      const source = await using(this.root.openFile(`${folder}/objects/pack/pack-${pack}.pack`), async (file) => {
        const { size } = await file.metadata();
        if (offset < 12 || offset >= size - 32 || size > BASELINE_LIMIT + 1024 * 1024) throw storage();
        return readPart(file, offset, entryReach(image.bytes));
      });
      const bytes = readEntry(source, image.bytes);
      if (!this.matches(image, bytes)) throw storage();
      return bytes;
    }
    const packed = await using(this.root.openFile(`${folder}/objects/${oid.slice(0, 2)}/${oid.slice(2)}`), async (file) => {
      const { size } = await file.metadata();
      if (size > FILE_LIMIT + ROUNDING) throw storage();
      return file.readStable(await file.fingerprint(), size);
    });
    const whole = inflateSync(packed, { maxOutputLength: FILE_LIMIT + 64 });
    const head = Buffer.from(`blob ${image.bytes}\0`);
    if (createHash('sha256').update(whole).digest('hex') !== oid || !whole.subarray(0, head.length).equals(head) || whole.length !== image.bytes + head.length) throw storage();
    return whole.subarray(head.length);
  }
  protected matches(image: Image, bytes: Uint8Array): boolean {
    return image.bytes === bytes.length && blobName(bytes) === image.oid;
  }

  // ----------------------------------------------------------------------------------------------------------- records

  async #replaceRecord(name: string, bytes: Buffer, recovery: boolean): Promise<void> {
    const folder = name.split('/', 1)[0] as string;
    if (bytes.length > RECOVERY_RESERVE / 2) throw new Fail('error.rewind.budget');
    let file: HeldFile;
    try {
      file = await this.root.openFile(name);
    } catch (error) {
      if (!notFound(error)) throw error;
      return this.#writeNew(name, bytes, recovery);
    }
    const before = await using(Promise.resolve(file), async () => {
      const fingerprint = await file.fingerprint();
      const old = await file.readStable(fingerprint, RECOVERY_RESERVE + 1);
      if (old.length > RECOVERY_RESERVE) throw new Fail('error.rewind.budget');
      return { fingerprint, bytes: old, protection: await file.protection(), room: await roomOf(file) };
    });
    const reservation = bytes.length + ROUNDING;
    await this.#reserve(folder, reservation, recovery);
    // One that fails keeps its reservation until the room is measured again.
    await this.root.replaceOwned(name, before, { bytes, protection: before.protection });
    const size = await this.#measured(name);
    this.#account(folder, reservation + before.room, size);
    this.#charges.set(name, size);
  }
  async #writeNew(name: string, bytes: Buffer, recovery: boolean): Promise<void> {
    const folder = name.split('/', 1)[0] as string;
    const reservation = bytes.length + ROUNDING;
    await this.#reserve(folder, reservation, recovery);
    const staging = `${folder}/staging/${newId()}.tmp`;
    try {
      await using(this.root.privateCreate(staging), async (file) => {
        this.#charges.set(staging, reservation);
        await file.write(0, bytes);
        await file.sync();
      });
      await this.root.renameNew(staging, name);
    } catch (error) {
      if (await this.#deleteDisk(staging).then(() => true, () => false)) this.#account(folder, reservation, 0);
      throw error;
    }
    const size = await this.#measured(name);
    this.#account(folder, reservation, size);
    this.#charges.delete(staging);
    this.#charges.set(name, size);
  }
  protected savePoint(point: Point): Promise<void> {
    return this.#replaceRecord(`${point.folder}/points/${point.info.id}.json`, Buffer.from(pointText(point)), false);
  }
  /** Saved first and believed afterwards. */
  protected async saveJournal(journal: Journal): Promise<void> {
    const bytes = Buffer.from(this.#journalText(journal));
    // Nobody keeps those texts once the files are done.
    if (journal.files_done) this.#journalText = journalTexts(RECORDS);
    await this.#replaceRecord(`${journal.folder}/journals/${journal.id}.json`, bytes, true);
  }

  // ----------------------------------------------------------------------------------------------------------- cleanup

  /** A point or journal loses its name before what it names is removed: one that came back without its pack would offer a
   * version that is no longer there. */
  async #delete(name: string): Promise<void> {
    const [folder = '', kind = '', file = ''] = name.split('/');
    const record = (kind === 'points' || kind === 'journals') && file.endsWith('.json');
    const size = await this.#deleteDisk(record ? await this.#retireRecord(name, folder, file) : name);
    this.#account(folder, size, 0);
  }
  async #retireRecord(name: string, folder: string, file: string): Promise<string> {
    if (!hexName(folder, 64) || !uuidName(file.slice(0, -5))) throw outside();
    const size = this.#charges.get(name) ?? (await this.#measured(name));
    const retired = `${folder}/staging/${newId()}.tmp`;
    await this.root.renameNew(name, retired);
    this.#charges.delete(name);
    this.#charges.set(retired, size);
    return retired;
  }
  /** Answers the room it gave back. */
  async #deleteDisk(name: string): Promise<number> {
    let size = this.#charges.get(name);
    if (size === undefined) {
      try {
        size = await this.#measured(name);
      } catch (error) {
        if (notFound(error)) return 0;
        throw error;
      }
    }
    await this.root.removeOwned(name);
    this.#charges.delete(name);
    this.work.filesDeleted++;
    return size;
  }

  /** Measures everything again, then cleans. */
  async cleanup(at: number): Promise<void> {
    this.#dropBatch();
    this.work.fullCleanups++;
    try {
      await this.recoverOwnCleanup();
      await this.#refreshUsage();
      await this.#clean(at);
    } catch (error) {
      this.#healthy = false;
      throw asFail(error);
    }
  }
  /** Cleans by the room already counted: this is the only writer, so nothing changed behind it. */
  async cleanupKnown(at: number): Promise<void> {
    if (!this.#budget) return this.cleanup(at);
    this.#dropBatch();
    try {
      await this.#clean(at);
    } catch (error) {
      this.#healthy = false;
      this.#budget = null;
      throw asFail(error);
    }
  }
  /** Finishes removals of the history's own files that were cut. Windows leaves none. */
  protected async recoverOwnCleanup(): Promise<void> {
    let incomplete = false;
    for (const { path, identity } of await this.root.recoverCleanupTree()) {
      await using(this.root.openRemovable(path), async (held) => {
        // Without its receipt this may be a newer version, not the one that was being removed.
        const same = identity?.equals(await held.identity()) ?? false;
        if (!same || (await this.root.removePreserved(path, held)) !== null) incomplete = true;
      });
    }
    // The last removal can come before that of the emptied folders.
    await this.root.recoverCleanupTree();
    if (incomplete) throw storage();
  }
  async #clean(at: number): Promise<void> {
    for (const { id, folder, conversation_done, files_done, operations, expires } of this.journals.values()) {
      if (!conversation_done || expires > at || this.#waits(folder)) continue;
      // Only this record tells whose the file is that a cut left under another name, in a folder that may come back.
      if (!files_done && operations.some(({ displaced }) => displaced !== null)) continue;
      await this.#delete(`${folder}/journals/${id}.json`);
      this.journals.delete(id);
    }
    // As old as any other that goes, and nobody could ever use it.
    const beside = new Set([...this.points.values(), ...this.journals.values()].map(({ folder }) => folder));
    for (const [name, { damaged, written, kind, folder, apart }] of this.#setAside) {
      if (!damaged || at - written < RETENTION || (kind === 'journals' && !apart && beside.has(folder))) continue;
      await this.#delete(name);
      this.#setAside.delete(name);
    }
    for (const told of this.#told) {
      if (this.#setAside.has(`${told.slice(0, -TOLD.length)}.json`)) continue;
      await this.#delete(told);
      this.#told.delete(told);
    }
    const budget = await this.usage();
    for (const point of this.#oldestFirst()) {
      if (this.#pinned(point.info.id) || this.#waits(point.folder)) continue;
      const young = Math.max(0, at - point.info.at) < RETENTION;
      const fits = this.keepsAll(point.folder) || budget.total < TOTAL_LIMIT - RECOVERY_RESERVE && budget.of(point.folder) < FOLDER_LIMIT - RECOVERY_RESERVE;
      if (!young || !fits || this.#pointsOf(point.folder) >= POINT_LIMIT) await this.#retire(point);
    }
    await this.#collectUnreferenced();
    if (budget.total > TOTAL_LIMIT || [...budget.folders.values()].some((bytes) => bytes > FOLDER_LIMIT)) throw new Fail('error.rewind.budget');
  }
  #referenced(): Set<string> {
    const names = new Set<string>();
    // The files of a point are in few packs, most of them in the one of the file before.
    let last = '';
    let of = '';
    const keep = (folder: string, image: Image | null): void => {
      if (!image || (image.pack !== undefined && image.pack === last && folder === of)) return;
      if (image.pack !== undefined) [last, of] = [image.pack, folder];
      names.add(image.pack === undefined ? `${folder}/${image.oid}` : `${folder}/pack-${image.pack}`);
    };
    for (const { folder, before, after } of this.points.values()) {
      for (const image of before.files.values()) keep(folder, image);
      for (const image of after?.files.values() ?? []) keep(folder, image);
    }
    for (const [folder, { files }] of this.primed) for (const image of files.files.values()) keep(folder, image);
    for (const { folder, operations, retained } of this.journals.values()) {
      for (const operation of operations) {
        keep(folder, operation.before);
        keep(folder, operation.after);
      }
      for (const [, image] of retained) keep(folder, image);
    }
    return names;
  }
  /** Removes only files of the history's own naming that no point or journal needs. */
  async #collectUnreferenced(): Promise<void> {
    const kept = this.#referenced();
    for (const folder of await this.#ownFolders()) {
      const all = this.keepsAll(folder);
      for (const prefix of all ? [] : await this.#entries(`${folder}/objects`)) {
        if (!hexName(prefix.name, 2) || !prefix.isDirectory()) continue;
        for (const { name } of await this.#entries(`${folder}/objects/${prefix.name}`)) {
          if (hexName(name, 62) && !kept.has(`${folder}/${prefix.name}${name}`)) await this.#delete(`${folder}/objects/${prefix.name}/${name}`);
        }
      }
      for (const { name } of all ? [] : await this.#entries(`${folder}/objects/pack`)) {
        const [, pack] = /^(pack-[0-9a-f]{64})\.(?:pack|idx)$/.exec(name) ?? [];
        if (pack !== undefined && !kept.has(`${folder}/${pack}`)) await this.#delete(`${folder}/objects/pack/${name}`);
      }
      for (const { name } of await this.#entries(`${folder}/staging`)) if (ownStaging(name)) await this.#delete(`${folder}/staging/${name}`);
      for (const kind of ['points', 'journals']) {
        for (const { name } of await this.#entries(`${folder}/${kind}`)) if (LEFTOVER.test(name)) await this.#delete(`${folder}/${kind}/${name}`);
      }
    }
  }
}
