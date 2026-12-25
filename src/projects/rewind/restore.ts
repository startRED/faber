// Putting files and messages back, and back again. Every step is written to a journal before it happens, so a cut at any
// point can be told from what is on the disk, and the version a step replaces is in the history before it is touched.
import { type BigIntStats, lstatSync, readdirSync, rmdirSync } from 'node:fs';
import { chmod } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { newId } from '../../lib/ids.ts';
import { openRoot, swapPaths, type DesiredFile, type ExpectedFile, type HeldFile, type ProtectedRoot, type SwapStage } from '../../native/index.ts';
import { realOf } from '../../store/permissions/disk.ts';
import { WINDOWS, join, parent } from '../../store/permissions/path.ts';
import { byteOrder, list } from '../../shared/codec/codec.ts';
import { toWire } from '../../shared/codec/json.ts';
import { message as messageCodec } from '../../shared/codec/model.ts';
import { Fail } from '../../shared/failure.ts';
import type { Message, RewindCoverage, RewindPoint } from '../../shared/model.ts';
import type { RewindPreview, RewindRedoInfo, RewindRedoRequest, RewindRequest, RewindResult, RewindSavedConversation } from '../../shared/projects.ts';
import { FILE_LIMIT, RETENTION, isKey } from './budget.ts';
import { CapturePolicy, PathCheck, allowed, fileAbove, linkedTo, sharedFolder } from './policy.ts';
import { type Bytes, type FileOperation, type Image, type Journal, type Point, type Snapshot, bytesOf, excludes, known, rawOf, sameBytes } from './records.ts';
import { Store, notFound, using } from './store.ts';

const storage = (): Fail => new Fail('error.rewind.storage');
const OLD_HANDLE = 'note.rewind.oldHandle';
const SAVED_MESSAGES = 'note.rewind.savedMessages';
const summaryOf = (message: string): string =>
  `Faber restored the files to their saved state before message ${message}. The conversation remains unchanged. Some files may have been kept because they changed or could not be restored; inspect the current files before continuing. Do not replay earlier commands.`;

/** A conversation as a restore sees it. */
export interface Conversing {
  readonly id: string;
  readonly saved: RewindSavedConversation;
}
/** What a restore did, and what the conversation becomes: null leaves it as it is, for the recovery to finish. */
export interface Restored {
  readonly result: RewindResult;
  readonly conversation: RewindSavedConversation | null;
}
export interface Recovered {
  /** What the conversation becomes; null: nothing changes. */
  readonly conversation: RewindSavedConversation | null;
  /** Some files went back and others did not: the person has to be told. */
  readonly mixed: boolean;
}
/** A file as it is now. */
interface Current {
  readonly identity: Bytes;
  readonly bytes: Buffer;
  readonly protection: Bytes;
  readonly readOnly: boolean;
}
interface Change {
  /** What the file was before the message; null: nothing was there. */
  readonly target: Image | null;
  /** What the turns left; null: nothing. */
  readonly post: Image | null;
  /** Somebody else may have changed it too. */
  readonly unknown: boolean;
}

const wholeCoverage = (more: Partial<RewindCoverage> = {}): RewindCoverage => ({ saved: 0, skipped: 0, unavailable: false, incomplete: false, ...more });
const emptyPreview = (more: Partial<RewindPreview> = {}): RewindPreview => ({
  files: [], replacements: 0, recreations: 0, removals: 0, conflicts: 0, messages: 0, coverage: wholeCoverage(), running: [], recovery: false, redoExpiresAt: null, notice: OLD_HANDLE, ...more,
});
const messagesCodec = list(messageCodec);
/** The same messages by what a file would hold of them, however their numbers were spelled there. */
export const sameMessages = (a: readonly Message[], b: readonly Message[]): boolean =>
  a === b || (a.length === b.length && a.every((one, i) => one.id === b[i]?.id) && isDeepStrictEqual(toWire(messagesCodec, a as Message[]), toWire(messagesCodec, b as Message[])));
const hasAll = (those: RewindSavedConversation, these: RewindSavedConversation): boolean => {
  const ids = new Set(those.messages.map(({ id }) => id));
  return these.messages.every(({ id }) => ids.has(id));
};
const expectedOf = (now: Current | null): ExpectedFile | null => now && { fingerprint: rawOf(now.identity), bytes: now.bytes };
/** What a conversation holds once `saved` was put into it: its sessions are gone, except a native one that goes back too. */
export const taken = (saved: RewindSavedConversation): RewindSavedConversation => ({
  ...saved, sessions: saved.native ? { codex: saved.native.thread } : {}, tentative: {}, queued: saved.queued.map(({ sending: _sending, ...queued }) => queued),
});

const onDisk = (path: string): BigIntStats | undefined => {
  try {
    return lstatSync(path, { bigint: true });
  } catch {
    return undefined;
  }
};
/** What was never saved, by its name or because git ignores it, and is gone since the message: nothing can bring it back. */
const lostSince = ({ before, root }: Point, last: Snapshot): number => {
  if (!last.complete || before.excluded.size === 0) return 0;
  const there = new Set<string>();
  for (const names of [last.excluded, last.skipped, last.files.keys()]) {
    for (const name of names) for (let end = name.length; end > 0; end = name.lastIndexOf('/', end - 1)) there.add(name.slice(0, end));
  }
  return [...before.excluded].filter((name) => !there.has(name) && !excludes(last.excluded, name) && !onDisk(join(root, name))).length;
};
/** One for all names that some disk may take for the same, `ΟΔΟΣ` and `οδοσ` too; whether they are, only the disk knows. */
const anyCase = (path: string): string => path.toLowerCase().toUpperCase();
/** The path with its folders as the disk writes them: git goes on naming `Docs/x` where the folder is `docs`, and a swap
 * takes a file that is not under the very name it was given for one that somebody moved. */
const asOnDisk = (root: ProtectedRoot, path: string): string => {
  const top = WINDOWS && path.includes('/') ? realOf(root.path) : null;
  if (top === null) return path;
  for (let end = path.lastIndexOf('/'); end > 0; end = path.lastIndexOf('/', end - 1)) {
    const [folder, real] = [path.slice(0, end), realOf(join(root.path, path.slice(0, end)))];
    if (real === null) continue;
    const written = real.slice(top.length).replaceAll('\\', '/').replace(/^\//, '');
    return real.startsWith(top) && anyCase(written) === anyCase(folder) ? written + path.slice(end) : path;
  }
  return path;
};
/** Do two names that differ only in case lead to one file? JavaScript's rule for case is not the disk's: `ẞ` and `ß` are two
 * files. So the disk is asked, and without a file there both of JavaScript's rules have to agree. */
const oneFile = (root: string, old: string, now: string): boolean => {
  const [a, b] = [old, now].map((name) => onDisk(join(root, name)));
  return b ? a !== undefined && a.ino === b.ino && a.dev === b.dev : old.toUpperCase() === now.toUpperCase();
};
/** `Name` became `name`: to Windows that is one file, and removing the new name would remove the person's only one. Git may
 * list the new name, or both. What went under the old name comes back under the new one; a file still listed under the old
 * name is put back by that name alone. */
function joinRenamed(root: string, before: Snapshot, changes: Map<string, Change>): Map<string, Change> {
  const recorded = new Map<string, string[]>();
  for (const names of [before.files.keys(), before.skipped]) for (const name of names) recorded.set(anyCase(name), [...(recorded.get(anyCase(name)) ?? []), name]);
  for (const [path, change] of changes) {
    const earlier = recorded.get(anyCase(path))?.find((name) => name !== path && oneFile(root, name, path));
    if (earlier === undefined) continue;
    const from = changes.get(earlier);
    // Both names were there before the message: one of them is enough.
    if (change.target) {
      if (from?.target) changes.delete(change.post && !from.post ? earlier : path);
      continue;
    }
    const moved = from?.target && !from.post ? from : undefined;
    if (moved) changes.delete(earlier);
    if (!moved || sameBytes(moved.target, change.post)) changes.delete(path);
    else changes.set(path, { target: moved.target, post: change.post, unknown: change.unknown || moved.unknown });
  }
  return changes;
}

/** Nothing is under the name, also because a file is where one of its folders was: the disk has another word for that. */
const nothingAt = (root: ProtectedRoot, path: string, error: unknown): boolean => notFound(error) || fileAbove(root.path, path) !== undefined;
const under = (path: string, names: Iterable<string>): boolean => [...names].some((name) => name.startsWith(`${path}/`));
/** Nothing is in the folder but what goes (`gone`) and other such folders. False for what is no plain folder. */
const onlyHolds = (root: string, path: string, gone: ReadonlySet<string>): boolean => {
  if (!onDisk(join(root, path))?.isDirectory()) return false;
  return readdirSync(join(root, path), { withFileTypes: true }).every((entry) => {
    const name = `${path}/${entry.name}`;
    return entry.isDirectory() ? onlyHolds(root, name, gone) : gone.has(name);
  });
};
/** Removes a folder without files, so that the file that was in its place can come back. One with a file in it stays. */
const clearFolder = (root: string, path: string): void => {
  if (!onlyHolds(root, path, new Set())) return;
  for (const entry of readdirSync(join(root, path))) clearFolder(root, `${path}/${entry}`);
  rmdirSync(join(root, path));
};
/** A folder in the place of a file comes last: what the turns put in it goes first. */
const foldersLast = <T extends { readonly path: string }>(root: string, files: readonly T[]): readonly T[] => {
  const folders = new Set(files.filter(({ path }) => onDisk(join(root, path))?.isDirectory()));
  return folders.size === 0 ? files : [...files.filter((file) => !folders.has(file)), ...folders];
};

/** To work on: what memory holds changes only together with the file. */
const copyOf = (journal: Journal): Journal => ({
  ...journal,
  operations: journal.operations.map((one) => ({ ...one, temporary: one.temporary && { ...one.temporary }, displaced: one.displaced && { ...one.displaced } })),
  retained: [...journal.retained],
});

/** A shared ending cannot vouch for a change already present when the next turn began. */
const changedBetween = (points: readonly Point[], path: string): boolean =>
  points.some(({ before, after, review_shared, writers }, at) => {
    const next = points[at + 1];
    const left = after ? known(after, path) : undefined;
    if (!next || left === undefined) return false;
    if (review_shared && next.review_shared) {
      const start = known(before, path);
      const between = known(next.before, path);
      if (start === undefined || between === undefined) return true;
      if (!sameBytes(start, between) && (sameBytes(left, between) || writers.some((name) => name.startsWith('process-tree')))) return true;
    }
    return ![next.before, next.after].some((snapshot) => {
      const seen = snapshot ? known(snapshot, path) : undefined;
      return seen !== undefined && sameBytes(left, seen);
    });
  });
/** A redo that ended with files it could not give back, or that the person had changed: it can be asked for again. */
const unfinished = (journal: Journal): boolean => journal.redo && journal.conversation_done && journal.operations.some((operation) => operation.applied);

export class Restorer extends Store {
  // --------------------------------------------------------------------------------------------------------------- files

  /** The file under its name now; null when nothing is there. Throws for one that may not be read. */
  protected async current(root: ProtectedRoot, path: string): Promise<Current | null> {
    let file: HeldFile;
    try {
      file = await root.openFile(path);
    } catch (error) {
      if (nothingAt(root, path, error)) return null;
      throw error;
    }
    return using(Promise.resolve(file), () => this.#readCurrent(root, path, file));
  }
  /** The same before a step is written down: one below a file could never be taken. */
  async #toReplace(root: ProtectedRoot, path: string): Promise<Current | null> {
    const now = await this.current(root, path);
    if (now === null && fileAbove(root.path, path) !== undefined) throw new Fail('error.rewind.path');
    return now;
  }
  async #readCurrent(root: ProtectedRoot, path: string, file: HeldFile): Promise<Current> {
    if (!(await new CapturePolicy(root.path).allowsFile(path, file))) throw new Fail('error.rewind.path');
    const [fingerprint, protection, { size, readOnly }] = [await file.fingerprint(), await file.protection(), await file.metadata()];
    if (size > FILE_LIMIT) throw new Fail('error.rewind.tooLarge');
    const bytes = await file.readStable(fingerprint, FILE_LIMIT + 1);
    if (bytes.length > FILE_LIMIT || !fingerprint.equals(await file.fingerprint())) throw new Fail('error.rewind.changed');
    return { identity: bytesOf(fingerprint), bytes, protection: bytesOf(protection), readOnly };
  }
  /** The file as it will be found once `gone`, removed before it, is: a folder can have taken its place, or a file that of its
   * folder. Undefined: it cannot be read. */
  async #found(root: ProtectedRoot, folder: string, path: string, gone: ReadonlySet<string>): Promise<Current | null | undefined> {
    try {
      const now = await this.current(root, path);
      const above = now ? undefined : fileAbove(folder, path);
      return above === undefined || gone.has(above) ? now : undefined;
    } catch {
      try {
        return onlyHolds(folder, path, gone) ? null : undefined;
      } catch {
        return undefined;
      }
    }
  }
  /** What a swap left under the name; undefined: it cannot be read. A removed file is gone also where a folder has its name now. */
  async #left(root: ProtectedRoot, path: string, desired: Image | null): Promise<Current | null | undefined> {
    return this.current(root, path).catch(() => (desired === null && onDisk(join(root.path, path))?.isDirectory() ? null : undefined));
  }
  /** The files the restore removed so far, or its redo. */
  #gone(journal: Journal): Set<string> {
    return new Set(journal.operations.filter(({ applied, before, after }) => (journal.redo ? !applied && before === null : applied && after === null)).map(({ path }) => path));
  }
  /** A folder took the place of the file and holds nothing any more, once the versions moved aside in it are saved. */
  async #emptied(root: ProtectedRoot, journal: Journal, path: string): Promise<boolean> {
    if (!onDisk(join(journal.root, path))?.isDirectory()) return false;
    if (under(path, this.#gone(journal))) for (const [index, operation] of journal.operations.entries()) if (under(path, [operation.path])) await this.#recoverOperation(root, journal, index);
    return onlyHolds(journal.root, path, new Set());
  }
  /** Opens the folder a record was made in, only while it is still that very folder. */
  async #inFolder<T>(record: { readonly root: string; readonly root_identity: Bytes }, work: (root: ProtectedRoot) => Promise<T>): Promise<T> {
    const changed = (): Fail => new Fail('error.rewind.folderChanged', record.root);
    const root = await openRoot(record.root).catch(() => Promise.reject(changed()));
    try {
      if (bytesOf(root.identity) !== record.root_identity) throw changed();
      return await work(root);
    } finally {
      root.close();
    }
  }
  async #readable(folder: string, image: Image | null): Promise<boolean> {
    return image === null || this.blob(folder, image).then(() => true, () => false);
  }

  // ------------------------------------------------------------------------------------------------------------ previews

  /** The newest point of a message. */
  protected pointOf(conversation: string, message: string): Point | undefined {
    let newest: Point | undefined;
    for (const point of this.points.values()) {
      if (point.conversation === conversation && point.info.messageId === message && (!newest || point.sequence >= newest.sequence)) newest = point;
    }
    return newest;
  }
  /** The folder a message's files came from. */
  pointRoot(conversation: string, message: string): string | undefined {
    return this.pointOf(conversation, message)?.root;
  }
  /** The folder a restore moved files in; undefined when it moved none. */
  redoRoot(id: string): string | undefined {
    const journal = this.journals.get(id);
    return journal && journal.operations.length > 0 ? journal.root : undefined;
  }
  /** The conversations with a restore that a cut left unfinished. */
  recoveryConversations(): string[] {
    return [...new Set([...this.journals.values()].filter((journal) => !journal.conversation_done).map((journal) => journal.conversation))].sort(byteOrder);
  }
  protected coverageFrom(first: Point): RewindCoverage {
    const coverage = { ...first.info.coverage };
    let last = first;
    for (const point of this.points.values()) {
      if (point.conversation !== first.conversation || point.folder !== first.folder || point.sequence <= first.sequence) continue;
      const { skipped, incomplete, unavailable } = point.info.coverage;
      coverage.skipped += skipped;
      coverage.incomplete ||= incomplete;
      coverage.unavailable ||= unavailable;
      if (point.after && point.sequence > last.sequence) last = point;
    }
    const lost = last.after ? lostSince(first, last.after) : 0;
    return { ...coverage, skipped: coverage.skipped + lost, incomplete: coverage.incomplete || lost > 0 };
  }
  missing(marker: RewindPoint): boolean {
    return marker.coverage.unavailable || !this.points.has(marker.id);
  }
  recoveryFor(conversation: string): boolean {
    return this.pending(conversation).length > 0;
  }
  /** The restores of a conversation whose record is not known to be saved. */
  pending(conversation: string): Journal[] {
    return [...this.journals.values()].filter((journal) => journal.conversation === conversation && !journal.conversation_done);
  }

  /** The files the turns since the message changed, as far as the history can tell. */
  #changesFrom(first: Point): Map<string, Change> {
    const own = [...this.points.values()].filter((point) => point.folder === first.folder && point.sequence >= first.sequence);
    const later = own.filter((point) => point.conversation === first.conversation).sort((a, b) => a.sequence - b.sequence);
    // A file another conversation may have written since has no certain author.
    const unknown = own.length > later.length || later.some((point) => point.unknown_author || !point.after);
    // Also one that is open on a folder inside this one, or around it.
    const others = new Set([...this.points.values()].filter((point) => point.folder !== first.folder && point.conversation !== first.conversation && point.info.at >= first.info.at).map(({ root }) => root));
    const shared = [...others].map((other) => sharedFolder(first.root, other)).filter((folder) => folder !== null);
    const inShared = (path: string): boolean => shared.some((folder) => folder === '' || path.toLowerCase().startsWith(`${folder}/`));
    const paths = new Set<string>();
    for (const { before, after } of later) for (const snapshot of [before, after]) if (snapshot) for (const path of [...snapshot.files.keys(), ...snapshot.absent]) paths.add(path);
    const changes = new Map<string, Change>();
    for (const path of [...paths].sort(byteOrder)) {
      const target = known(first.before, path);
      if (target === undefined) continue;
      let post: Image | null | undefined;
      for (const { after } of later) if (after) post = known(after, path);
      if (post !== undefined && sameBytes(target, post)) continue;
      changes.set(path, { target, post: post ?? null, unknown: unknown || post === undefined || inShared(path) || changedBetween(later, path) });
    }
    return WINDOWS ? joinRenamed(first.root, first.before, changes) : changes;
  }
  /** The same in order, with one doubt more: a folder that was moved and left a link in its place cannot come back through the
   * link, and removing the files from where they are now would leave them in neither place. */
  async #changesOf(root: ProtectedRoot, first: Point): Promise<(Change & { readonly path: string })[]> {
    const changes = [...this.#changesFrom(first)].map(([path, change]) => ({ path, ...change }));
    const going = new Set(changes.flatMap(({ target, post }) => (target === null && post ? post.oid : [])));
    if (going.size === 0) return changes;
    // Only what goes without a question makes room; one that is in nobody's way need not be read.
    const back = changes.filter(({ target }) => target !== null).map(({ path }) => path);
    const gone = new Set<string>();
    for (const { path, target, post, unknown } of foldersLast(first.root, changes)) {
      if (target !== null || unknown || !back.some((other) => under(other, [path]) || under(path, [other]))) continue;
      const now = allowed(first.root, path) ? await this.#found(root, first.root, path, gone) : undefined;
      if (now !== undefined && !this.#differs(now, post)) gone.add(path);
    }
    const lost = new Set<string>();
    // Where the names that have a version to bring back lead to now: the turn may have edited the file besides moving it.
    const led = new Set<string>();
    for (const { path, target } of changes) {
      if (!target) continue;
      const leads = linkedTo(first.root, path);
      if (leads !== null) led.add(leads);
      if (!going.has(target.oid) || lost.has(target.oid)) continue;
      if (!allowed(first.root, path) || (await this.#found(root, first.root, path, gone)) === undefined || !(await this.#readable(first.folder, target))) lost.add(target.oid);
    }
    return changes.map((change) => (change.target === null && change.post && (lost.has(change.post.oid) || led.has(change.path.toLowerCase())) ? { ...change, unknown: true } : change));
  }
  /** Is the file no longer what the turns left? */
  #differs(now: Current | null, post: Image | null): boolean {
    return now ? !post || !this.matches(post, now.bytes) : post !== null;
  }

  async previewRestore({ conversationId, messageId, mode }: RewindRequest): Promise<RewindPreview> {
    const expires = [...this.journals.values()].filter((journal) => journal.conversation === conversationId && (!journal.redo || unfinished(journal))).map((journal) => journal.expires);
    const preview = emptyPreview({ redoExpiresAt: expires.length ? Math.max(...expires) : null, recovery: this.recoveryFor(conversationId) });
    if (mode === 'conversation') return preview;
    const point = this.pointOf(conversationId, messageId);
    if (!point) {
      if (mode === 'files') throw new Fail('error.rewind.unavailable');
      return { ...preview, coverage: wholeCoverage({ unavailable: true, incomplete: true }) };
    }
    preview.coverage = this.coverageFrom(point);
    const check = new PathCheck();
    await this.#inFolder(point, async (root) => {
      const changes = await this.#changesOf(root, point);
      const gone = new Set<string>();
      const rows = new Map<string, () => void>();
      for (const { path, target, post, unknown } of foldersLast(point.root, changes)) {
        const now = check.allowed(point.root, path) ? await this.#found(root, point.root, path, gone) : undefined;
        const unavailable = now === undefined || !(await this.#readable(point.folder, target));
        const conflict = unknown || unavailable || this.#differs(now ?? null, post);
        if (target === null && !conflict) gone.add(path);
        rows.set(path, () => {
          preview.coverage.incomplete ||= unavailable;
          this.#row(preview, path, target, now, conflict, unavailable);
        });
      }
      for (const { path } of changes) rows.get(path)?.();
    });
    return preview;
  }
  /** Adds one file: `desired` is what it would become, `now` what it is (`undefined`: it cannot be read). */
  #row(preview: RewindPreview, path: string, desired: Image | null, now: Current | null | undefined, conflict: boolean, unavailable: boolean): void {
    const action = desired === null ? 'remove' : now === null ? 'recreate' : 'replace';
    if (action === 'remove') preview.removals++;
    else if (action === 'recreate') preview.recreations++;
    else preview.replacements++;
    if (conflict) preview.conflicts++;
    preview.files.push({ path, action, conflict, unavailable });
  }

  /** The redo ended without its messages: Faber 2.0 closes one that was cut so, and the record is all that still has them. The
   * conversation is as the restore left it, and no later restore made it so: that one has the messages then. The clock may have
   * been set back since, so one that has them all and can be undone counts whatever its time; and one that nobody can read may
   * be that one. */
  #owesMessages({ id, folder, conversation, at, redo, conversation_done, messages_restored, before, after }: Journal, { saved }: Conversing): boolean {
    if (!redo || !conversation_done || messages_restored || this.keepsAll(folder) || sameMessages(before.messages, after.messages) || !sameMessages(after.messages, saved.messages)) return false;
    return ![...this.journals.values()].some((other) =>
      other.id !== id && other.conversation === conversation && !other.messages_restored && (other.at >= at || !other.redo) && !sameMessages(other.before.messages, other.after.messages) &&
      sameMessages(other.after.messages, saved.messages) && hasAll(other.before, before));
  }
  #offered(journal: Journal, conversation: Conversing, at: number): boolean {
    return (!journal.redo || unfinished(journal) || this.#owesMessages(journal, conversation)) && journal.files_done && journal.expires > at;
  }
  /** The restores of the conversation that can be undone now, those to finish first. */
  redos(conversation: Conversing, at: number): RewindRedoInfo[] {
    const { id, saved } = conversation;
    return [...this.journals.values()]
      .filter((journal) => journal.conversation === id && (!journal.conversation_done || (this.#offered(journal, conversation, at) && (journal.redo || sameMessages(journal.after.messages, saved.messages)))))
      // What a redo left comes before the offer the same redo made, which has its time.
      .sort((a, b) => Number(a.conversation_done) - Number(b.conversation_done) || b.at - a.at || Number(b.redo) - Number(a.redo) || b.expires - a.expires)
      .map((journal) => {
        const { before, after, operations } = journal;
        const guessed = sameMessages(before.messages, after.messages) ? 'files' : operations.length === 0 ? 'conversation' : 'both';
        // The messages are back already, and only files are left.
        const rest = journal.conversation_done && (journal.messages_restored || !sameMessages(after.messages, saved.messages));
        return {
          id: journal.id,
          // Journals of earlier versions named neither.
          messageId: journal.message_id ?? (journal.point === null ? undefined : this.points.get(journal.point)?.info.messageId) ?? before.messages[after.messages.length]?.id ?? '',
          mode: rest ? 'files' : (journal.mode ?? guessed),
          expiresAt: journal.expires,
          recovery: !journal.conversation_done,
        };
      });
  }
  async previewRedo({ conversationId, id }: RewindRedoRequest, conversation: Conversing, at: number): Promise<RewindPreview> {
    const { saved } = conversation;
    const journal = this.journals.get(id);
    if (!journal || journal.conversation !== conversationId) throw new Fail('error.rewind.unavailable');
    if (!journal.conversation_done) return emptyPreview({ recovery: true, coverage: wholeCoverage({ incomplete: true }), redoExpiresAt: journal.expires });
    if (!this.#offered(journal, conversation, at)) throw new Fail('error.rewind.unavailable');
    const same = !journal.messages_restored && sameMessages(saved.messages, journal.after.messages);
    if (!same && !journal.redo) throw new Fail('error.rewind.conversationChanged');
    const preview = emptyPreview({
      messages: same ? Math.max(0, journal.before.messages.length - journal.after.messages.length) : 0,
      coverage: wholeCoverage({ incomplete: journal.partial }), redoExpiresAt: journal.expires, recovery: this.recoveryFor(conversationId),
    });
    if (journal.operations.length === 0) return preview;
    const check = new PathCheck();
    await this.#inFolder(journal, async (root) => {
      const gone = new Set<string>();
      const rows = new Map<FileOperation, () => void>();
      for (const operation of foldersLast(journal.root, journal.operations.toReversed())) {
        if (!operation.applied) continue;
        const { path, before } = operation;
        const now = check.allowed(journal.root, path) ? await this.#found(root, journal.root, path, gone) : undefined;
        const unavailable = now === undefined || !(await this.#readable(journal.folder, before));
        const conflict = unavailable || this.#changedSince(operation, now ?? null);
        if (before === null && !conflict) gone.add(path);
        rows.set(operation, () => {
          preview.coverage.incomplete ||= unavailable;
          preview.coverage[unavailable ? 'skipped' : 'saved']++;
          this.#row(preview, path, before, now, conflict, unavailable);
        });
      }
      for (const operation of journal.operations) rows.get(operation)?.();
    });
    return preview;
  }
  /** The same bytes in a file put there by somebody else count as a change too. */
  #changedSince(operation: FileOperation, now: Current | null): boolean {
    return now ? operation.after_identity !== now.identity || this.#differs(now, operation.after) : operation.after !== null;
  }

  // ------------------------------------------------------------------------------------------------------------ restores

  /** Saves the journal, then believes it: what memory holds is what a restart would read. */
  async #commit(journal: Journal): Promise<void> {
    await this.saveJournal(journal);
    this.#remember(journal);
  }
  #remember(journal: Journal): void {
    this.journals.set(journal.id, copyOf(journal));
  }

  /** What the conversation becomes. */
  #cut(request: RewindRequest, saved: RewindSavedConversation, point: Point | undefined): RewindSavedConversation {
    if (request.mode === 'files') return { ...saved, summary: summaryOf(request.messageId) };
    const cut = saved.messages.findIndex((message) => message.id === request.messageId && message.role === 'user');
    if (cut < 0) throw new Fail('error.rewind.message');
    const messages = saved.messages.slice(0, cut);
    const kept = new Set(messages.map((message) => message.id));
    const codex = saved.messages.findLast((message) => message.vendor !== undefined)?.vendor === 'codex';
    return {
      ...saved, messages, piece_values: saved.piece_values.filter((value) => kept.has(value.messageId)), queued: [],
      ...(point ? { plan: point.saved.plan, context: point.saved.context, choice: point.saved.choice } : { plan: null, context: null }),
      ...(point?.saved.native && codex ? { native: point.saved.native } : {}),
    };
  }
  async restore(request: RewindRequest, conversation: Conversing, at: number): Promise<Restored> {
    const files = request.mode !== 'conversation';
    const point = files
      ? this.pointOf(request.conversationId, request.messageId)
      : [...this.points.values()].filter((one) => one.conversation === request.conversationId && one.info.messageId === request.messageId).sort((a, b) => (a.info.id < b.info.id ? -1 : 1))[0];
    if (!point && request.mode === 'files') throw new Fail('error.rewind.unavailable');
    // Undoing always hands the saved messages over again, also when it undoes a cut the AI's own session made.
    const { native: _native, ...before } = conversation.saved;
    const after = this.#cut(request, before, point);
    const work = async (root: ProtectedRoot | null): Promise<Restored> => {
      const identity = root ? bytesOf(root.identity) : '';
      const folder = point?.folder ?? this.folderId('.', identity);
      await this.prepareFolder(folder);
      const from = before.messages.findIndex((message) => message.id === request.messageId);
      const gap = from >= 0 && before.messages.slice(from).some((message) => message.rewind && this.missing(message.rewind));
      const coverage = point && this.coverageFrom(point);
      const journal: Journal = {
        id: newId(), conversation: conversation.id, point: point?.info.id ?? null, message_id: request.messageId, mode: request.mode, folder,
        root: point?.root ?? '.', root_identity: identity, at, expires: at + RETENTION, operations: [], before, after,
        files_done: false, conversation_done: false, redo: false, retained: [],
        partial: files && (gap || !coverage || coverage.incomplete || coverage.unavailable),
      };
      const result: RewindResult = { id: journal.id, restored: [], kept: [], failed: [], partial: false, recovery: false, notice: after.native ? null : SAVED_MESSAGES };
      // The messages are in the journal even when every file is kept.
      await this.#commit(journal);
      if (root && point) {
        const changes = (await this.#changesOf(root, point)).map((change) => ({ ...change, unknown: change.unknown || gap }));
        for (const change of foldersLast(point.root, changes)) await this.#restoreFile(root, journal, result, change.path, change, request.savedVersions);
        const places = new Map(changes.map(({ path }, at) => [path, at]));
        for (const names of [result.restored, result.kept, result.failed]) names.sort((a, b) => (places.get(a) ?? 0) - (places.get(b) ?? 0));
      }
      return this.#finish(journal, result);
    };
    return files && point ? this.#inFolder(point, work) : work(null);
  }
  async #restoreFile(root: ProtectedRoot, journal: Journal, result: RewindResult, path: string, change: Change, chosen: readonly string[]): Promise<void> {
    const { target } = change;
    const index = journal.operations.length;
    const name = `.faber-rewind-${journal.id}-${index}`;
    try {
      if (!allowed(journal.root, path)) throw new Fail('error.rewind.path');
      const emptied = target !== null && (await this.#emptied(root, journal, path));
      const now = emptied ? null : await this.#toReplace(root, path);
      if ((change.unknown || this.#differs(now, change.post)) && !chosen.includes(path)) return void result.kept.push(path);
      if (emptied) clearFolder(journal.root, path);
      const saved = now && (await this.saveBytes(journal.folder, now.bytes, now.protection, now.identity));
      journal.operations.push({
        path, before: saved, after: target, applied: false, after_identity: null,
        temporary: target && { path: swapPaths(path, name).prepared, identity: null }, displaced: null, installing: false,
      });
      try {
        await this.#commit(journal);
      } catch (error) {
        journal.operations.pop();
        throw error;
      }
      const desired = await this.#desired(journal.folder, target);
      await root.mutate(asOnDisk(root, path), expectedOf(now), desired, name, (stage, file) => this.#recordSwap(journal, index, name, stage, file));
      if (now?.readOnly && desired) await this.#lock(root, path);
    } catch {
      return void result.failed.push(path);
    }
    const operation = journal.operations[index] as FileOperation;
    operation.applied = true;
    operation.after_identity = (await this.current(root, path).catch(() => null))?.identity ?? null;
    await this.#acknowledged(journal, result);
    result.restored.push(path);
  }
  /** A read-only file is replaced by one that is not. History has no word for it, so it stays as the replaced one was. */
  async #lock(root: ProtectedRoot, path: string): Promise<void> {
    // Elsewhere it is part of the protection, which goes back with the file.
    if (process.platform !== 'win32') return;
    await using(root.openFile(path), async (file) => {
      const there = await file.resolvedPath();
      if (there !== null) await chmod(there, 0o400);
    }).catch(() => {});
  }
  async #desired(folder: string, image: Image | null): Promise<DesiredFile | null> {
    return image && { bytes: await this.blob(folder, image), protection: rawOf(image.protection) };
  }
  /** The file is in place; a journal that could not say so is finished by the recovery. */
  async #acknowledged(journal: Journal, result: RewindResult): Promise<void> {
    await this.saveJournal(journal).catch(() => (result.recovery = true));
    this.#remember(journal);
  }
  async #finish(journal: Journal, result: RewindResult): Promise<Restored> {
    journal.partial ||= result.kept.length > 0 || result.failed.length > 0;
    journal.files_done = await this.#recoverTemporaries(journal).then(() => true, () => false);
    const saved = await this.saveJournal(journal).then(() => true, () => false);
    const whole = saved && journal.files_done;
    if (!whole) {
      journal.files_done = false;
      result.recovery = true;
    }
    result.partial = journal.partial || result.recovery;
    this.#remember(journal);
    return { result, conversation: whole ? (journal.redo ? journal.before : journal.after) : null };
  }

  /** The conversation is durably saved with what the restore made of it. */
  async acknowledge(id: string): Promise<void> {
    const journal = this.journals.get(id);
    if (!journal) throw new Fail('error.rewind.unavailable');
    if (!journal.files_done) throw new Fail('error.rewind.recovery');
    // 2.0 can close a cut redo without returning its messages. Only acknowledgement proves they were saved.
    const restored = journal.redo && !sameMessages(journal.before.messages, journal.after.messages);
    await this.#commit({ ...journal, conversation_done: true, ...(restored && { messages_restored: true }) });
  }

  /** Never sends a turn or runs a command again. What could not go back this time can be asked for again. */
  async redo(request: RewindRedoRequest, conversation: Conversing, at: number): Promise<Restored> {
    const found = this.journals.get(request.id);
    if (!found || found.conversation !== request.conversationId || !this.#offered(found, conversation, at)) throw new Fail('error.rewind.unavailable');
    const journal = copyOf(found);
    const work = async (root: ProtectedRoot | null): Promise<Restored> => {
      if (journal.messages_restored || !sameMessages(conversation.saved.messages, journal.after.messages)) {
        if (!journal.redo) throw new Fail('error.rewind.conversationChanged');
        // The messages went back the first time, and the conversation may have gone on: only files are left to undo.
        journal.before = journal.after = conversation.saved;
        delete journal.messages_restored;
      } else if (sameMessages(journal.before.messages, journal.after.messages)) {
        // Only files: the model chosen since and the messages that wait stay as they are now.
        // The sessions are gone since the restore, and the record keeps those it had, as that of 2.0 does.
        const { native: _native, ...now } = conversation.saved;
        const since = ({ sessions, tentative, summary }: RewindSavedConversation): RewindSavedConversation => ({ ...now, sessions, tentative, summary });
        [journal.before, journal.after] = [since(journal.before), since(journal.after)];
      }
      // The second time counts by itself: what the first one kept may all be back after it.
      Object.assign(journal, { partial: journal.partial && !journal.redo, redo: true, files_done: false, conversation_done: false });
      await this.#commit(journal);
      // What the person had written in the files they choose to give back can be had again, as after a restore. It has the time
      // of that one, so it never stands before the files this redo leaves, nor before a newer restore.
      const saved = taken(journal.before);
      const theirs: Journal = {
        ...journal, id: newId(), mode: 'files', expires: at + RETENTION, operations: [], before: saved, after: saved, files_done: true, conversation_done: true, redo: false, retained: [], partial: false,
      };
      return this.#redoFiles(root, journal, request.savedVersions, theirs);
    };
    return journal.operations.length ? this.#inFolder(journal, work) : work(null);
  }
  async #redoFiles(root: ProtectedRoot | null, journal: Journal, chosen: readonly string[], offer: Journal | null = null): Promise<Restored> {
    const result: RewindResult = { id: journal.id, restored: [], kept: [], failed: [], partial: false, recovery: false, notice: SAVED_MESSAGES };
    const order = journal.operations.map((_operation, index) => index).reverse();
    if (root) for (const { index } of foldersLast(journal.root, order.map((index) => ({ index, path: (journal.operations[index] as FileOperation).path })))) await this.#redoFile(root, journal, result, index, chosen, offer);
    if (offer && offer.operations.length > 0) {
      offer.operations = offer.operations.filter(({ applied }) => applied);
      if (offer.operations.length === 0) offer.expires = 0;
      await this.#commit(offer).catch(() => {});
    }
    return this.#finish(journal, result);
  }
  async #redoFile(root: ProtectedRoot, journal: Journal, result: RewindResult, index: number, chosen: readonly string[], offer: Journal | null): Promise<void> {
    const operation = journal.operations[index] as FileOperation;
    const { path, before } = operation;
    if (!operation.applied) return;
    let theirs: FileOperation | undefined;
    const name = `.faber-rewind-${journal.id}-redo-${index}`;
    try {
      if (!allowed(journal.root, path)) throw new Fail('error.rewind.path');
      const emptied = before !== null && (await this.#emptied(root, journal, path));
      const now = emptied ? null : await this.#toReplace(root, path);
      const changed = this.#changedSince(operation, now);
      if (changed && !chosen.includes(path)) return void result.kept.push(path);
      if (emptied) clearFolder(journal.root, path);
      // Also a version nobody expected is saved before it is replaced or removed.
      const saved = now && (await this.saveBytes(journal.folder, now.bytes, now.protection, now.identity));
      if (saved) journal.retained.push([path, saved]);
      if (saved && changed && offer) {
        // On the disk before the file goes: a cut must not lose it either.
        theirs = { path, before: saved, after: before, applied: true, after_identity: null, temporary: null, displaced: null, installing: false };
        offer.operations.push(theirs);
        await this.#commit(offer);
      }
      await this.#commit(journal);
      const desired = await this.#desired(journal.folder, before);
      Object.assign(operation, { temporary: before && { path: swapPaths(path, name).prepared, identity: null }, displaced: null, installing: false });
      await this.#commit(journal);
      await root.mutate(asOnDisk(root, path), expectedOf(now), desired, name, (stage, file) => this.#recordSwap(journal, index, name, stage, file));
      if (now?.readOnly && desired) await this.#lock(root, path);
      if (theirs) theirs.after_identity = (await this.current(root, path).catch(() => null))?.identity ?? null;
    } catch {
      if (theirs) theirs.applied = false;
      return void result.failed.push(path);
    }
    operation.applied = false;
    await this.#acknowledged(journal, result);
    result.restored.push(path);
  }

  /** Writes down what the next step of a swap is about to do, or what it moved. */
  async #recordSwap(journal: Journal, index: number, name: string, stage: SwapStage, file: HeldFile): Promise<void> {
    const operation = journal.operations[index] as FileOperation;
    const identity = bytesOf(await file.identity());
    if (stage === 'prepared') {
      if (!operation.temporary) throw storage();
      operation.temporary.identity = identity;
    } else if (stage === 'beforeDisplace') {
      operation.displaced = { path: swapPaths(operation.path, name).displaced, identity };
    } else if (stage === 'beforeInstall') {
      operation.installing = true;
    } else {
      // Elsewhere than on Windows a newer file can have been moved: that version is saved before it is refused.
      if (!operation.displaced || !(await new CapturePolicy(journal.root).allowsFile(operation.path, file))) throw new Fail('error.rewind.path');
      const fingerprint = await file.fingerprint();
      const bytes = await file.readStable(fingerprint, FILE_LIMIT + 1);
      if (bytes.length > FILE_LIMIT) throw new Fail('error.rewind.changed');
      const image = await this.saveBytes(journal.folder, bytes, bytesOf(await file.protection()), bytesOf(fingerprint));
      operation.displaced.identity = identity;
      journal.retained.push([operation.displaced.path, image]);
    }
    await this.#commit(journal);
  }

  // ------------------------------------------------------------------------------------------------------------ recovery

  /** Finishes the restores of a conversation that were cut. What they saved can be asked for as long as after any other. */
  async recoverConversation({ id, saved }: Conversing, at: number): Promise<Recovered> {
    let changed: RewindSavedConversation | null = null;
    let mixed = false;
    for (const pending of this.pending(id).sort((a, b) => a.at - b.at)) {
      const journal = copyOf(pending);
      journal.expires = Math.max(journal.expires, at + RETENTION);
      // A file the cut came before is no half of anything, also when somebody wrote in it since.
      const begun = journal.operations.map(({ applied, displaced, installing }) => applied || displaced !== null || installing);
      await this.#recoverTemporaries(journal);
      // The cut can be between a file's step and the journal's word of it, so the disk is asked. A version nobody expected
      // is kept, never replaced here.
      if (journal.operations.length) await this.#inFolder(journal, (root) => this.#classify(root, journal));
      if (journal.redo && !journal.files_done) {
        // The person asked for all of it, so what the cut left undone goes back now.
        const current = changed ?? saved;
        if (!sameMessages(current.messages, journal.after.messages)) journal.before = journal.after = taken(current);
        const resume = (root: ProtectedRoot | null): Promise<Restored> => this.#redoFiles(root, journal, []);
        const { conversation, result } = await (journal.operations.length ? this.#inFolder(journal, resume) : resume(null));
        // What the restore itself had kept is not half of anything.
        mixed ||= result.kept.length > 0 || result.failed.length > 0;
        if (!conversation) throw new Fail('error.rewind.recovery');
        changed = conversation;
        await this.#dropUnmoved(journal).catch(() => {});
        continue;
      }
      const current = changed ?? saved;
      // The conversation went on since, under a Faber that could not read this record: neither side of it has what came then, so
      // the messages stay as they are. Both sides say so too, for a Faber that finishes a record without looking.
      if (journal.files_done && !hasAll(journal.before, current) && !hasAll(journal.after, current)) {
        journal.before = journal.after = taken(current);
        mixed ||= !journal.redo && journal.operations.some(({ applied }) => applied);
      } else if (journal.files_done) changed = journal.redo ? journal.before : journal.after;
      // Half of the files moved: the messages stay, and what was saved remains there to be undone.
      else {
        journal.after = changed ? taken(changed) : saved;
        mixed ||= journal.operations.some(({ applied }, index) => applied && begun[index]);
      }
      journal.files_done = true;
      await this.#commit(journal);
    }
    return { conversation: changed, mixed };
  }
  /** A cut came between the offer of the person's version and the step that was to replace it: nothing is to be had again of a
   * file that is still that version. */
  async #dropUnmoved(redone: Journal): Promise<void> {
    for (const one of [...this.journals.values()]) {
      if (one.id === redone.id || one.conversation !== redone.conversation || one.at !== redone.at || one.folder !== redone.folder || one.mode !== 'files' || one.redo) continue;
      const offer = copyOf(one);
      await this.#inFolder(offer, async (root) => {
        for (const operation of offer.operations) if (operation.applied && operation.after_identity === null) operation.applied = this.#toUndo(operation, await this.#left(root, operation.path, operation.after));
      });
      const left = offer.operations.filter(({ applied }) => applied);
      if (left.length === offer.operations.length) continue;
      offer.operations = left;
      if (left.length === 0) offer.expires = 0;
      await this.#commit(offer);
    }
  }
  async #classify(root: ProtectedRoot, journal: Journal): Promise<void> {
    for (const operation of journal.operations) {
      if (!allowed(journal.root, operation.path)) throw new Fail('error.rewind.path');
      const now = await this.#left(root, operation.path, journal.redo ? operation.before : operation.after);
      if (journal.redo) {
        operation.applied &&= this.#toUndo(operation, now);
        continue;
      }
      if (now === undefined) journal.partial = true;
      operation.applied = this.#toUndo(operation, now);
      // Nobody noted which file it became, so undoing asks before it touches it.
      if (!journal.files_done) operation.after_identity = null;
    }
  }
  /** There is this file to give back, now or by a later redo: also one that cannot be read, or that somebody saved over since.
   * Asking for the text that the restore left would drop the version from before from every redo. */
  #toUndo(operation: FileOperation, now: Current | null | undefined): boolean {
    return now === undefined || this.#differs(now, operation.before);
  }
  /** Clears what the swaps of a restore left beside the files: each version there is saved, or goes back to its name. */
  async #recoverTemporaries(journal: Journal): Promise<void> {
    if (journal.operations.length === 0) return;
    await this.#inFolder(journal, async (root) => {
      for (const { path } of await root.recoverCleanupTree()) {
        const original = cleanupOriginal(journal, path);
        if (original !== undefined) await this.#recoverCleanup(root, path, original, journal);
        else if (!this.apartRoots().includes(journal.root) && ![...this.journals.values()].some((other) => other.root === journal.root && cleanupOriginal(other, path) !== undefined)) throw new Fail('error.rewind.recovery');
      }
      for (let index = 0; index < journal.operations.length; index++) await this.#recoverOperation(root, journal, index);
    });
  }
  async #recoverOperation(root: ProtectedRoot, journal: Journal, index: number): Promise<void> {
    const operation = journal.operations[index] as FileOperation;
    const { path } = operation;
    const name = this.#swapName(journal, index);
    const places = swapPaths(path, name);
    const desired = journal.redo ? operation.before : operation.after;
    const moved = operation.displaced !== null;
    await root.validateSwap(path, name).catch((error: unknown) => {
      if (!nothingAt(root, path, error)) throw error;
    });
    for (const retained of await root.recoverCleanup(path, name)) await this.#recoverCleanup(root, retained, path, journal);
    if (operation.displaced) {
      if (operation.displaced.path !== places.displaced || !allowed(journal.root, operation.displaced.path)) throw new Fail('error.rewind.path');
      await this.#recoverDisplaced(root, journal, operation, places.displaced, desired);
      operation.displaced = null;
      await this.saveJournal(journal);
    }
    const now = await this.#left(root, path, desired);
    if (now === undefined) journal.partial = true;
    if (!journal.redo) operation.applied = this.#toUndo(operation, now);
    else {
      operation.applied &&= this.#toUndo(operation, now);
      // The swap had this very version aside: back under its name it is still the one that the redo replaces.
      if (moved && now && !this.#differs(now, operation.after)) operation.after_identity = now.identity;
    }
    await this.#recoverPrepared(root, journal, index);
  }
  #swapName(journal: Journal, index: number): string {
    return `.faber-rewind-${journal.id}-${journal.redo ? 'redo-' : ''}${index}`;
  }
  /** Removes the version that was being put in place, and ends the swap. */
  async #recoverPrepared(root: ProtectedRoot, journal: Journal, index: number): Promise<void> {
    const operation = journal.operations[index] as FileOperation;
    const { path, temporary } = operation;
    const name = this.#swapName(journal, index);
    const places = swapPaths(path, name);
    const desired = journal.redo ? operation.before : operation.after;
    if (!temporary) return root.finishSwap(path, name);
    if (temporary.path !== places.prepared || !allowed(journal.root, temporary.path)) throw new Fail('error.rewind.path');
    let file: HeldFile;
    try {
      file = await root.openRemovable(temporary.path);
    } catch (error) {
      if (!nothingAt(root, temporary.path, error)) throw error;
      operation.temporary = null;
      return root.finishSwap(path, name);
    }
    const ours = await using(Promise.resolve(file), async () => {
      if (temporary.identity !== null && temporary.identity !== bytesOf(await file.identity())) return false;
      const left = await this.#readCurrent(root, temporary.path, file);
      // Part of what was being written is no new version; anything else is saved before it goes.
      const whole = desired && (await this.blob(journal.folder, desired).catch(() => null));
      if (!whole?.subarray(0, left.bytes.length).equals(left.bytes)) {
        // Of a conversation that is gone, its record would be the only copy.
        if (journal.conversation_done) return false;
        journal.retained.push([temporary.path, await this.saveBytes(journal.folder, left.bytes, left.protection, left.identity)]);
        await this.#commit(journal);
      }
      await this.#removeSaved(root, temporary.path, file, journal);
      return true;
    });
    if (!ours) return;
    operation.temporary = null;
    await root.finishSwap(path, name);
  }
  /** The version that was moved aside: saved and removed, or put back where the swap did not finish. */
  async #recoverDisplaced(root: ProtectedRoot, journal: Journal, operation: FileOperation, aside: string, desired: Image | null): Promise<void> {
    const nothingThere = (): Promise<boolean> => root.openFile(operation.path).then((file) => (file.close(), false), notFound);
    let file: HeldFile | undefined;
    try {
      try {
        file = await root.openRemovable(aside);
      } catch (error) {
        if (nothingAt(root, aside, error)) return;
      }
      const image = file && (await this.#saveHeld(root, aside, file, journal.folder).catch(() => undefined));
      if (!file || !image) {
        // Its name needs no reading, and never replaces what is there.
        await root.renameNew(aside, operation.path);
        journal.partial = true;
        return;
      }
      journal.retained.push([aside, image]);
      await this.#commit(journal);
      if ((desired !== null || !operation.installing) && (await nothingThere())) {
        if (await root.renameNew(aside, operation.path).then(() => true, () => false)) return;
        // Somebody made a new file meanwhile: it stays, and this version is saved.
        if (await nothingThere()) throw new Fail('error.rewind.recovery');
      }
      await this.#removeSaved(root, aside, file, journal);
    } finally {
      file?.close();
    }
  }
  async #saveHeld(root: ProtectedRoot, path: string, file: HeldFile, folder: string): Promise<Image> {
    const { bytes, protection, identity } = await this.#readCurrent(root, path, file);
    return this.saveBytes(folder, bytes, protection, identity);
  }
  /** A removal of a project file that was cut (not on Windows): its version is saved, or goes back to its name. */
  async #recoverCleanup(root: ProtectedRoot, retained: string, original: string, journal: Journal): Promise<void> {
    let file: HeldFile | undefined;
    try {
      file = await root.openRemovable(retained).catch(() => undefined);
      const image = file && (await this.#saveHeld(root, original, file, journal.folder).catch(() => undefined));
      if (file && image) {
        journal.retained.push([retained, image]);
        await this.#commit(journal);
        await this.#removeSaved(root, retained, file, journal);
      } else {
        await root.renameNew(retained, original);
        journal.partial = true;
        await this.#commit(journal);
      }
    } finally {
      file?.close();
    }
  }
  async #removeSaved(root: ProtectedRoot, path: string, file: HeldFile, journal: Journal): Promise<void> {
    // Windows removes no read-only file, and one left beside its restored version would keep the restore open for ever.
    // By the real path of the file that is held, whose bytes are saved: no other name leads to it.
    const place = (await file.metadata()).readOnly ? await file.resolvedPath() : null;
    if (place !== null) await chmod(place, 0o600).catch(() => {});
    const kept = await root.removePreserved(asOnDisk(root, path), file);
    if (kept === null) return;
    // Another file took the name: it stays on the disk, even when the history has no room for it.
    journal.partial = true;
    const now = await this.current(root, kept).catch(() => null);
    const image = now && (await this.saveBytes(journal.folder, now.bytes, now.protection, now.identity).catch(() => null));
    if (image) journal.retained.push([kept, image]);
    await this.#commit(journal);
  }

  // ---------------------------------------------------------------------------------------------- folders of projects

  /** The folders whose removals a cut may have left half done. */
  cleanupRoots(): string[] {
    return [...new Set([...this.points.values(), ...this.journals.values()].map(({ root }) => root))].sort();
  }
  /** Every unfinished restore of it that moved files did so in a folder that is no longer there: it can never be finished. */
  async lostFolder(conversation: string): Promise<boolean> {
    const moved = this.pending(conversation).filter((journal) => journal.operations.length > 0);
    for (const journal of moved) {
      if (!(await this.#inFolder(journal, async () => false).catch((error: unknown) => isKey(error, 'folderChanged')))) return false;
    }
    return moved.length > 0;
  }
  /** The conversation is gone, so nothing waits for these restores any more. What they saved stays as long as that of any other,
   * and `cleanupProject` puts the files right if the folder comes back: only they are not done. */
  async setApart(conversation: string): Promise<void> {
    for (const journal of this.pending(conversation)) await this.#commit({ ...copyOf(journal), conversation_done: true });
  }
  /** Nobody can ask for these files any more, so a version that a cut left aside goes only where the restore's own file has its
   * place. Otherwise it goes back to its name, and where somebody made another file meanwhile both stay. */
  async #putApart(root: ProtectedRoot, journal: Journal): Promise<void> {
    let left = false;
    for (const [index, operation] of journal.operations.entries()) {
      const { path, displaced } = operation;
      const [had, desired] = journal.redo ? [operation.after, operation.before] : [operation.before, operation.after];
      const aside = displaced && (await this.current(root, displaced.path).catch(() => undefined));
      if (displaced && aside !== null) {
        const now = await this.current(root, path).catch(() => undefined);
        const done = aside && !this.#differs(aside, had) && now && !this.#differs(now, desired);
        if (now === null && fileAbove(root.path, path) === undefined) await root.renameNew(displaced.path, path);
        else if (!done) {
          left = true;
          await this.#recoverPrepared(root, journal, index).catch(() => {});
          continue;
        }
      }
      await this.#recoverOperation(root, journal, index);
    }
    journal.files_done = !left;
    await this.#commit(journal);
  }
  protected async finishApart(path: string, identity: Bytes): Promise<void> {
    let failed: unknown;
    for (const one of [...this.journals.values()]) {
      if (!one.conversation_done || one.files_done || one.root !== path || one.root_identity !== identity) continue;
      const journal = copyOf(one);
      try {
        await this.#inFolder(journal, (root) => this.#putApart(root, journal));
      } catch (error) {
        // The next one may still go.
        failed ??= error;
      }
    }
    if (failed) throw failed;
  }
  /** Only once nobody writes in the folder. */
  async cleanupProject(path: string): Promise<void> {
    const root = await openRoot(path).catch(() => null);
    if (!root) return;
    try {
      const identity = bytesOf(root.identity);
      await this.finishApart(path, identity);
      if ([...this.points.values(), ...this.journals.values()].some((one) => one.root === path && one.root_identity === identity)) await root.recoverCleanupTree();
    } finally {
      root.close();
    }
  }
  /** A half removed file that no journal can put back or save closes the history; its bytes stay. */
  protected async inspectProjects(): Promise<void> {
    const roots = new Map<string, Set<Bytes>>();
    // Where a journal cannot be read, nobody knows whose the half removed file is: only that folder waits.
    const broken = new Set([...this.brokenRoots(), ...this.apartRoots()]);
    for (const { root, root_identity } of [...this.points.values(), ...this.journals.values()]) if (!broken.has(root)) roots.set(root, (roots.get(root) ?? new Set()).add(root_identity));
    let incomplete = false;
    for (const [path, identities] of roots) {
      // A folder that is not there now may come back: its restore can be finished then.
      const root = await openRoot(path).catch(() => null);
      if (!root) continue;
      try {
        if (!identities.has(bytesOf(root.identity))) continue;
        for (const { path: retained } of await root.inspectCleanupTree()) {
          if (![...this.journals.values()].some((journal) => journal.root === path && cleanupOriginal(journal, retained) !== undefined)) incomplete = true;
        }
      } finally {
        root.close();
      }
    }
    if (incomplete) throw new Fail('error.rewind.recovery');
  }
}

/** The file a half removed one was, by the name of the swap it is in. */
function cleanupOriginal(journal: Journal, retained: string): string | undefined {
  const above = parent(retained);
  const swap = above === null ? null : parent(above);
  if (swap === null) return undefined;
  const found = journal.operations.find(({ path }, index) =>
    ['', 'redo-'].some((kind) => parent(swapPaths(path, `.faber-rewind-${journal.id}-${kind}${index}`).prepared) === swap));
  return found?.path;
}
