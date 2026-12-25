// The private history of what turns did to a project's files: a point before each turn, what the turn left, and the way back.
// Bounded in size and age. Git only names the files; their bytes come from plain files held open.
//
// It reads and hashes whole projects, so it belongs in a thread of its own (src/engine/rewind/). One call at a time.
import { newId } from '../lib/ids.ts';
import { withoutLast } from '../lib/text.ts';
import { type Capture, type HeldFile, openRoot, type ProtectedRoot } from '../native/index.ts';
import { utf8 } from '../store/fault.ts';
import { linkStat, realOf } from '../store/permissions/disk.ts';
import { join } from '../store/permissions/path.ts';
import { inside } from '../store/permissions/places.ts';
import { byteOrder } from '../shared/codec/codec.ts';
import { Fail } from '../shared/failure.ts';
import type { RewindCursor, RewindPoint } from '../shared/model.ts';
import type { RewindSavedConversation } from '../shared/projects.ts';
import { BASELINE_LIMIT, FILE_LIMIT, PATH_LIMIT, RECOVERY_RESERVE } from './rewind/budget.ts';
import { folderLinks, LISTING_LIMIT, type Names } from './rewind/names.ts';
import { CapturePolicy, fileAbove, folderInPlace, nestedRepository, silentlyExcluded } from './rewind/policy.ts';
import { type Image, type Point, type Snapshot, bytesOf, coverageOf, emptySnapshot, excludes } from './rewind/records.ts';
import { Restorer } from './rewind/restore.ts';
import { Reviewer } from './rewind/review.ts';
import { codeOf, notFound } from './rewind/store.ts';

export type { Conversing, Restored } from './rewind/restore.ts';
export { gitNames, type Names } from './rewind/names.ts';

/** How long listing and reading one project may take. What is left by then counts as not saved. */
const SCAN_MS = 10_000;
/** A listing slower than this may be going round in a link to a folder above it. */
const SLOW_MS = 2_000;
const LINKS_MS = 2_000;
/** They all go in one command line. */
const NOTED_LINKS = 100;
/** Files are opened this many at a time, one such group ahead of the one being saved. */
const TOGETHER = 64;
/** Up to what size a file is read before its turn, and how many bytes one group may read so: two groups are in memory. */
const SMALL = 256 * 1024;
const READ_AHEAD = 8 * 1024 * 1024;
/** The most a capture can need: every file, its record, and the pack's index and rounding. */
const CAPTURE_ROOM = BASELINE_LIMIT + RECOVERY_RESERVE / 2 + 4 * 1024 * 1024;

/** The parts of a conversation that a point keeps: never its messages or attachments. */
export type Bindings = Pick<RewindSavedConversation, 'sessions' | 'tentative' | 'choice' | 'plan' | 'context' | 'summary'>;
export interface CaptureAsked {
  /** As the engine spells the folder, which is part of the history's own name for it. */
  readonly root: string;
  readonly conversation: string;
  readonly saved: Bindings;
  readonly message: string;
  readonly turn: string;
  readonly at: number;
  /** Something else was writing in the folder already. */
  readonly unknownAuthor: boolean;
}
export type Owned = readonly [conversation: string, point: RewindPoint];
/** What the turns left, read but not yet true: the engine first makes sure nothing started writing meanwhile. */
export interface Sealing {
  readonly ids: readonly string[];
  readonly after: Snapshot;
}

export class History extends Reviewer {
  readonly #names: Names;
  /** The links git got lost in, by project. */
  readonly #links = new Map<string, readonly string[]>();

  private constructor(names: Names, data: string, root: ProtectedRoot) {
    super(data, root);
    this.#names = names;
  }
  /** Opens the history in Faber's data folder, finishes removals that were cut and lets go of what is too old. */
  static async open(data: string, at: number, names: Names): Promise<History> {
    const history = new History(names, ...(await Restorer.openData(data)));
    try {
      await history.load();
      await history.recoverOwnCleanup();
      await history.inspectProjects();
      await history.cleanup(at);
      return history;
    } catch (error) {
      history.close();
      throw error;
    }
  }

  // ------------------------------------------------------------------------------------------------------------ capture

  async capture({ root, conversation, saved, message, turn, at, unknownAuthor }: CaptureAsked): Promise<RewindPoint> {
    const reader = await openRoot(root);
    try {
      const identity = bytesOf(reader.identity);
      const folder = this.folderId(root, identity);
      await this.admit(folder, CAPTURE_ROOM);
      await this.prepareFolder(folder);
      // The folder came back while Faber was open: a file that a cut left under another name belongs in this point.
      await this.finishApart(root, identity).catch(() => {});
      const before = await this.#snapshot(root, folder, reader);
      const previous = this.#newestIn(folder);
      const info: RewindPoint = { id: newId(), messageId: message, turnId: turn, at, coverage: coverageOf(before), sealed: false, cursor: { entry: null, turn: null } };
      const point: Point = {
        info, folder, root, root_identity: identity, conversation, parent: previous?.info.id ?? null, sequence: (previous?.sequence ?? 0) + 1, before, after: null,
        saved: { ...saved, messages: [], piece_values: [], queued: [] }, writers: [`turn:${turn}`], unknown_author: unknownAuthor,
      };
      await this.savePoint(point);
      this.points.set(info.id, point);
      this.active.add(info.id);
      return { ...info };
    } finally {
      reader.close();
    }
  }
  #newestIn(folder: string): Point | undefined {
    let newest: Point | undefined;
    for (const point of this.points.values()) if (point.folder === folder && (!newest || point.sequence >= newest.sequence)) newest = point;
    return newest;
  }
  async #snapshot(root: string, folder: string, reader: ProtectedRoot): Promise<Snapshot> {
    await this.beginBatch(folder);
    const snapshot = await this.#scan(root, folder, reader);
    await this.finishBatch(snapshot);
    return snapshot;
  }
  async #scan(root: string, folder: string, reader: ProtectedRoot): Promise<Snapshot> {
    const last = this.#newestIn(folder);
    const previous = last && (last.after ?? last.before);
    const deadline = performance.now() + SCAN_MS;
    const gitDir = this.folderDir(folder);
    const list = (ignored: boolean, leaveOut: readonly string[]): Promise<Uint8Array> => this.#names({ root, gitDir, ignored, leaveOut }, Math.max(0, deadline - performance.now()));
    const [listed, ignored, leftOut] = await this.#listings(folder, reader.path, list);
    const snapshot = emptySnapshot(listed.length <= LISTING_LIMIT && ignored.length <= LISTING_LIMIT);
    for (const path of namesIn(ignored, snapshot)) {
      snapshot.excluded.add(withoutLast(path, '/'));
      if (snapshot.excluded.size > PATH_LIMIT) {
        snapshot.complete = false;
        break;
      }
    }
    this.#tellLinks(reader.path, leftOut, snapshot);
    const policy = new CapturePolicy(reader.path);
    const paths = new Set<string>();
    const nested = new Map<string, boolean>();
    for (const path of namesIn(listed, snapshot)) {
      // What is no plain file is only asked about once opening it fails: the safe open refuses it by itself.
      if (policy.namesAllow(path) && !nestedRepository(reader.path, path, nested)) paths.add(path);
      // Git goes on listing a file of its own that was removed. Without its name here, the next point tells that it went.
      else if (linkStat(join(reader.path, path)).ok) snapshot.excluded.add(withoutLast(path, '/'));
      if (paths.size > PATH_LIMIT) {
        snapshot.complete = false;
        break;
      }
    }
    const ordered = [...paths].sort(byteOrder).slice(0, PATH_LIMIT);
    const scan: Scan = { folder, reader, policy, snapshot, cached: previous?.files };
    // One file at a time would spend the whole time limit waiting on the disk. They are still taken in the order of their names.
    const open = (from: number): Promise<readonly First[]> => {
      const opened = this.#openFiles(ordered.slice(from, from + TOGETHER), scan, deadline);
      opened.catch(() => undefined);
      return opened;
    };
    let size = 0;
    let ahead = open(0);
    try {
      for (let from = 0; from < ordered.length; from += TOGETHER) {
        const group = await ahead;
        ahead = open(from + TOGETHER);
        for (const [at, first] of group.entries()) {
          const path = ordered[from + at] as string;
          const image = await this.#saveFile(path, scan, first, BASELINE_LIMIT - size);
          if (!image) continue;
          size += image.bytes;
          snapshot.files.set(path, image);
        }
      }
    } finally {
      // The root closes next: nothing may still be opening files under it.
      await ahead.catch(() => undefined);
    }
    this.#noteLinks(folder, reader.path, snapshot);
    return snapshot;
  }
  /** The project's names and those it ignores. Git may never come back from a folder that holds a link to one above it: when
   * it is slow or finds more than fits, the links are looked for and it is asked again without them. */
  async #listings(folder: string, root: string, list: (ignored: boolean, leaveOut: readonly string[]) => Promise<Uint8Array>): Promise<[listed: Uint8Array, ignored: Uint8Array, leftOut: readonly string[]]> {
    // A link that became a folder holds files of the project.
    let leaveOut: readonly string[] = (this.#links.get(folder) ?? []).filter((path) => {
      const now = linkStat(join(root, path));
      return now.ok && now.value.isSymbolicLink();
    });
    const usual = async (first: Promise<Uint8Array>, ignored: boolean): Promise<Uint8Array> => {
      const slow = Promise.withResolvers<null>();
      const timer = setTimeout(slow.resolve, SLOW_MS, null);
      const soon = await Promise.race([first, slow.promise]).finally(() => clearTimeout(timer));
      if (soon && soon.length <= LISTING_LIMIT) return soon;
      const links = await folderLinks(root, LINKS_MS);
      if (links.every((path) => leaveOut.includes(path))) return first;
      // The first may still be the one that ends: a big project is slow without any loop.
      const fits = async (listing: Promise<Uint8Array>, out: readonly string[]): Promise<[Uint8Array, readonly string[]]> => {
        const names = await listing;
        if (names.length > LISTING_LIMIT) throw new Fail('error.rewind.git');
        return [names, out];
      };
      const won = await Promise.any([fits(first, leaveOut), fits(list(ignored, links), links)]).catch(() => null);
      if (!won) return first;
      const [names, out] = won;
      if (out === links) this.#links.set(folder, links);
      leaveOut = out;
      return names;
    };
    // The two name different files, so git is asked both at once; each call still checks the repository before it lists. Only
    // a link the first finds changes what the second is asked: then it is asked again.
    const asked = leaveOut;
    const kept = list(false, asked);
    const ignoring = list(true, asked);
    ignoring.catch(() => {});
    const listed = await usual(kept, false);
    const names = [listed, await usual(leaveOut === asked ? ignoring : list(true, leaveOut), true)] as const;
    return [...names, leaveOut];
  }
  /** What a link that was left out leads to outside the project is not saved, and that is told. */
  #tellLinks(root: string, leftOut: readonly string[], snapshot: Snapshot): void {
    const top = realOf(root);
    for (const path of leftOut) {
      const above = path.lastIndexOf('/');
      if (above > 0 && excludes(snapshot.excluded, path.slice(0, above))) continue;
      const leads = realOf(join(root, path));
      if (leads !== null && top !== null && !inside(leads, top)) snapshot.skipped.add(path);
    }
  }
  /** Git went round in a small loop, or through a link, and came back by itself: the next time it need not go in. */
  #noteLinks(folder: string, root: string, { skipped }: Snapshot): void {
    const links = new Set(this.#links.get(folder));
    const folders = new Map<string, boolean>();
    const isLink = (path: string): boolean => {
      let known = folders.get(path);
      if (known === undefined) {
        const now = linkStat(join(root, path));
        folders.set(path, (known = now.ok && now.value.isSymbolicLink()));
      }
      return known;
    };
    for (const path of skipped) {
      for (let end = path.indexOf('/'); end > 0; end = path.indexOf('/', end + 1)) {
        if (!isLink(path.slice(0, end))) continue;
        if (links.size < NOTED_LINKS) links.add(path.slice(0, end));
        break;
      }
    }
    if (links.size > 0) this.#links.set(folder, [...links]);
  }
  /** Saves one file, or notes in the snapshot why not. One that changes while it is read gets a second try. */
  async #saveFile(path: string, scan: Scan, first: First, left: number): Promise<Image | null> {
    const { snapshot, reader } = scan;
    for (let tries = 0; tries < 2; tries++) {
      let opened: Opened | null;
      try {
        if (tries === 0 && first?.found === 'failed') throw first.error;
        opened = tries === 0 ? (first as Opened | null) : await this.#openFile(path, scan);
        // While a file is read no other program can open it to write: a big one only in its turn, never many at once.
        if (opened?.found === 'large') opened = await this.#openFile(path, scan, true);
        if (opened === null) {
          snapshot.complete = false;
          break;
        }
        const image = await this.#keep(opened, scan, left);
        if (image) return image;
        snapshot.excluded.add(path);
        return null;
      } catch (error) {
        // Leaving the name out would leave out everything below it.
        if (folderInPlace(reader.path, path)) return null;
        if (silentlyExcluded(reader.path, path)) {
          snapshot.excluded.add(path);
          return null;
        }
        // Git goes on listing the files it tracks in a folder that became a file.
        if (notFound(error) || fileAbove(reader.path, path) !== undefined) {
          snapshot.absent.add(path);
          return null;
        }
        if (codeOf(error) !== 'WouldBlock') break;
      }
    }
    snapshot.skipped.add(path);
    return null;
  }
  /** What reading ahead does: everything but writing. A big file is closed again unread until its own turn. */
  async #openFiles(paths: readonly string[], scan: Scan, deadline: number): Promise<readonly First[]> {
    const within = deadline - performance.now();
    if (paths.length === 0 || within <= 0) return paths.map(() => null);
    const many = await scan.reader.openMany(paths, { keep: SMALL, within });
    try {
      const firsts: First[] = [];
      const reading: { readonly at: number; readonly about: About }[] = [];
      let bytes = 0;
      for (const [at, path] of paths.entries()) {
        const file = many.files[at];
        if (!file || file.found === 'late') firsts.push(null);
        else if (file.found === 'failed') firsts.push(file);
        else {
          try {
            const judged = await this.#judge(path, scan, file, file);
            if (judged.found !== 'allowed') firsts.push(judged);
            else {
              firsts.push({ ...judged, found: 'large' });
              if (judged.size > SMALL || bytes + judged.size > READ_AHEAD) continue;
              bytes += judged.size;
              reading.push({ at, about: judged });
            }
          } catch (error) {
            firsts.push({ found: 'failed', error });
          }
        }
      }
      // No other program can save a file while it is open here.
      many.keepOnly(reading.map(({ at }) => at));
      const read = await many.read(reading.map(({ at }) => at));
      for (const [i, { at, about }] of reading.entries()) {
        const one = read[i];
        if (!one || 'error' in one) firsts[at] = { found: 'failed', error: one?.error };
        else if (one.bytes.length !== about.size) firsts[at] = { found: 'failed', error: new Fail('error.rewind.storage') };
        else firsts[at] = { ...about, found: 'read', bytes: one.bytes };
      }
      return firsts;
    } finally {
      many.close();
    }
  }
  /** One file in its own turn: a big one, or one that changed while it was read. */
  async #openFile(path: string, scan: Scan, whole = false): Promise<Opened> {
    const { file, ...captured } = await scan.reader.openCaptured(path);
    try {
      const judged = await this.#judge(path, scan, captured, file);
      if (judged.found !== 'allowed') return judged;
      if (judged.size > SMALL && !whole) return { ...judged, found: 'large' };
      const bytes = await file.readStable(captured.fingerprint, judged.size + 1);
      if (bytes.length !== judged.size) throw new Fail('error.rewind.storage');
      return { ...judged, found: 'read', bytes };
    } finally {
      file.close();
    }
  }
  /** What may be done with an open file, before any byte of it is read. `file` is the one that would be read. */
  async #judge(path: string, { policy, cached: saved }: Scan, { fingerprint, token: mark, protection: security, size }: Capture & { readonly protection: Buffer }, file: Pick<HeldFile, 'resolvedPath'>): Promise<Judged> {
    if (size > FILE_LIMIT) throw new Fail('error.rewind.tooLarge');
    const [identity, protection, token] = [bytesOf(fingerprint), bytesOf(security), mark ? bytesOf(mark) : undefined];
    const about = { size, identity, protection, token };
    const cached = saved?.get(path);
    const unchanged = cached !== undefined && token !== undefined && cached.token === token && cached.identity === identity && cached.protection === protection && cached.bytes === size;
    if (!(unchanged && policy.canReuseAdmission(path)) && !(await policy.allowsCopy(path, file))) return { ...about, found: 'refused' };
    return unchanged ? { ...about, found: 'unchanged', image: cached } : { ...about, found: 'allowed' };
  }
  /** Null: the name led to a file the history may not read. */
  async #keep(opened: Opened, { folder }: Scan, left: number): Promise<Image | null> {
    const { size, identity, protection, token } = opened;
    if (size > left) throw new Fail('error.rewind.tooLarge');
    if (opened.found === 'refused') return null;
    if (opened.found === 'unchanged') {
      this.work.filesReused++;
      return opened.image;
    }
    if (opened.found === 'large') throw new Fail('error.rewind.storage');
    this.work.filesRead++;
    this.work.bytesRead += size;
    const place = await this.writeCaptureBlob(folder, opened.bytes);
    return { ...place, bytes: size, protection, identity, ...(token === undefined ? {} : { token }) };
  }

  // --------------------------------------------------------------------------------------------------------------- seal

  /** The points still open in a folder. */
  #open(root: string): Point[] {
    return [...this.points.values()].filter((point) => point.root === root && this.active.has(point.info.id) && !point.info.sealed);
  }
  openIn(root: string): Owned[] {
    return this.#open(root).map((point) => [point.conversation, { ...point.info }]);
  }
  list(conversation: string): RewindPoint[] {
    return [...this.points.values()].filter((point) => point.conversation === conversation).map(({ info }) => ({ ...info })).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
  }
  /** Where the AI's own session was before this turn: a restore can then cut that session instead of starting another. */
  turnCursor(conversation: string, turn: string, cursor: RewindCursor, thread: string | undefined): void {
    for (const point of this.points.values()) {
      if (point.conversation !== conversation || point.info.turnId !== turn) continue;
      if (point.info.cursor.turn === null) {
        const saved = point.saved.sessions.codex ?? point.saved.tentative.codex;
        const { native: _native, ...rest } = point.saved;
        point.saved = saved && saved === thread && cursor.turn ? { ...rest, native: { thread: saved, before_turn: cursor.turn } } : rest;
      }
      point.info = { ...point.info, cursor: { ...cursor } };
    }
  }
  recordWriters(conversation: string, writers: readonly string[]): void {
    for (const point of this.points.values()) {
      if (point.conversation === conversation && this.active.has(point.info.id)) point.writers = [...new Set([...point.writers, ...writers])].sort();
    }
  }
  /** Reads what the turns left. It proves nothing by itself: something may have started writing meanwhile. */
  async scanSeal(root: string): Promise<Sealing> {
    const reader = await openRoot(root);
    try {
      const identity = bytesOf(reader.identity);
      const folder = this.folderId(root, identity);
      const ids = [...this.points.values()]
        .filter((point) => point.folder === folder && point.root_identity === identity && this.active.has(point.info.id) && !point.info.sealed)
        .map((point) => point.info.id);
      if (ids.length === 0) throw new Fail('error.rewind.folderChanged');
      return { ids, after: await this.#snapshot(root, folder, reader) };
    } finally {
      reader.close();
    }
  }
  /** Makes it true in memory at once, then on the disk. A point whose record cannot be saved is not to be trusted. */
  async seal({ ids, after }: Sealing, at: number): Promise<void> {
    const { incomplete, skipped } = coverageOf(after);
    const updates: Point[] = [];
    for (const id of ids) {
      const point = this.points.get(id);
      if (!point) continue;
      const { coverage } = point.info;
      const info: RewindPoint = { ...point.info, sealed: true, coverage: { ...coverage, incomplete: coverage.incomplete || incomplete, skipped: coverage.skipped + skipped } };
      updates.push({ ...point, info, after, review_shared: ids.length > 1 || point.unknown_author });
    }
    for (const point of updates) {
      this.points.set(point.info.id, { ...point, info: { ...point.info, sealed: false } });
      this.active.delete(point.info.id);
      this.publishing.add(point.info.id);
    }
    for (const [index, point] of updates.entries()) {
      try {
        await this.savePoint(point);
      } catch (error) {
        for (const { info } of updates.slice(index)) {
          this.publishing.delete(info.id);
          const kept = this.points.get(info.id);
          if (kept) kept.info = { ...info, sealed: false, coverage: { ...info.coverage, unavailable: true, incomplete: true } };
        }
        throw error;
      }
      this.points.set(point.info.id, point);
      this.publishing.delete(point.info.id);
    }
    await this.cleanupKnown(at);
  }
}

interface Scan {
  readonly folder: string;
  readonly reader: ProtectedRoot;
  readonly policy: CapturePolicy;
  readonly snapshot: Snapshot;
  readonly cached: ReadonlyMap<string, Image> | undefined;
}
/** A file as it was found, before anything of it is written. */
interface About {
  readonly size: number;
  readonly identity: string;
  readonly protection: string;
  readonly token: string | undefined;
}
type Judged = About & ({ readonly found: 'refused' } | { readonly found: 'allowed' } | { readonly found: 'unchanged'; readonly image: Image });
/** What the first look at a file found; null when the time was over. */
type First = Opened | { readonly found: 'failed'; readonly error: unknown } | null;
type Opened = About & (
  | { readonly found: 'refused' }
  | { readonly found: 'unchanged'; readonly image: Image }
  | { readonly found: 'read'; readonly bytes: Buffer }
  /** To be opened again in its turn. */
  | { readonly found: 'large' }
);
/** The names of a listing. One that is no text makes the snapshot incomplete: nothing can name that file later. */
function* namesIn(listing: Uint8Array, snapshot: Snapshot): Generator<string> {
  for (let at = 0; at < listing.length; ) {
    const found = listing.indexOf(0, at);
    const end = found < 0 ? listing.length : found;
    if (end > at) {
      let name: string | undefined;
      try {
        name = utf8(listing.subarray(at, end));
      } catch {
        snapshot.complete = false;
      }
      if (name !== undefined) yield name;
    }
    at = end + 1;
  }
}
