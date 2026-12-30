// Saving, opening and removing conversations. Each keeps its own small state here (what of it is on the disk); none is held
// in memory.
import { constants, mkdirSync } from 'node:fs';
import { access, open as openFile, readFile, readdir, realpath, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { type HeldFile, type MemoryDirectory, openMemoryDirectory } from '../native/index.ts';
import { type Disk, missing, replaceFile, retryBusy, writeFault } from '../lib/files.ts';
import type { KeyedMutex } from '../lib/mutex.ts';
import { fromWire } from '../shared/codec/json.ts';
import { bool, def, parseJson, req, str, struct } from '../shared/codec/codec.ts';
import type { Conversation, Message, Role, RunStateName, Summary } from '../shared/model.ts';
import type { ChildOnStart, ConversationHeaders } from '../shared/store.ts';
import { savedState } from '../core/conversation_state.ts';
import { fault, isFault, plainId, utf8 } from './fault.ts';
import { type Row, type Rows, stampOf } from './list.ts';
import { type Page, type ProjectHistory, type Selection, inProject, readHeaders, readLatest, readPage } from './history.ts';
import { type Rest, paced } from './pace.ts';
import { type Stamp, look } from './plain.ts';
import { fieldBefore } from './scan.ts';
import { type Frozen, type Known, type Loaded, type Newest, type Opened, exists, freezeRecord, load, loadMain, nothingKnown, prepare, recordBytes, sweep, tidy, withRecord } from './records.ts';
import { type Indexed, childOnStartOf, indexOf } from './row.ts';
import type { TranscriptStore } from './transcript.ts';

/** A conversation as it was at one moment, to write later. Taking it does not wait for anything. */
export interface Snapshot {
  readonly id: string;
  readonly record: Frozen;
  readonly row: Indexed;
  /** The conversation it branched from. */
  readonly parent?: string;
}
/** Refuses a conversation that lacks its earlier messages (`head`, `windowOf`): saved, it would take the place of the whole. */
export const snapshotOf = (c: Conversation): Snapshot => {
  if (c.earlier) throw fault('corrupt');
  return { id: c.id, record: freezeRecord(c), row: indexOf(c), ...(c.branchOf ? { parent: c.branchOf.conversationId } : {}) };
};

/** The version of a conversation's file that was read. */
export type Version = Stamp;

/** What a start found in the conversation files, by id. */
export interface StartScan {
  keepGoing: string[];
  startedBy: string[];
  waitingOn: string[];
}

export interface Conversations {
  /**
   * Replaces the record on the disk before it answers; throws the store's `Fail` when the old one had to stay. The
   * conversation is taken as it is at the call, so it may change while this waits. `patient` false does not wait for a busy
   * file: the caller knows it keeps failing.
   */
  saveChecked(c: Conversation, patient?: boolean): Promise<void>;
  /** Reserves a place in the order of a conversation's saves, before its snapshot is taken. */
  nextGeneration(id: string): number;
  /** Writes a snapshot, unless one of the same or a later generation was written already. */
  savePrepared(id: string, snapshot: Snapshot, generation: number, patient?: boolean): Promise<void>;
  /** How many records this store wrote. */
  conversationWrites(): number;

  get(id: string): Promise<Conversation | undefined>;
  /** With the version of its file, which is missing when the file changed while it was read. */
  getAsOf(id: string, newest?: Newest): Promise<{ conversation: Conversation; version: Version | undefined } | undefined>;
  /** Every field but, when it is long, its earlier messages. */
  head(id: string, strict?: boolean): Promise<Conversation | undefined>;
  /** Whether the file is still the one `version` was read from. */
  still(id: string, version: Version): Promise<boolean>;
  /** Whether the file is still the one this store last listed or wrote. */
  unchanged(id: string): Promise<boolean>;

  /**
   * A saved project conversation's newest reply, or the whole conversation when that is not enough to say where it stands.
   * Undefined when the record is not that project's.
   */
  projectHistoryRecord(id: string, project: string): Promise<{ history: ProjectHistory; version: Version } | undefined>;
  /** Messages of a saved conversation, as it is on the disk. With `project`, only of that project's own. */
  historyPage(id: string, start: number, limit: number, project?: string): Promise<Page | undefined>;
  /** The same for a page chosen by how many messages there are. */
  historySelected(id: string, select: Selection, project?: string): Promise<Page | undefined>;
  /** Its newest `last` messages. */
  historyTail(id: string, last: number): Promise<Page | undefined>;
  historyHeaders(id: string, start: number, limit: number, role?: Role, project?: string): Promise<{ headers: ConversationHeaders; version: Version } | undefined>;

  /** Deletes the record, or says why it stayed. One that is not there is already removed. */
  removeChecked(id: string): Promise<void>;
  /** The same for a temporary conversation alone: anything else under that id is refused. */
  removeTemporaryChecked(id: string, owned?: () => Promise<string[]>): Promise<void>;

  temporaryIds(): Promise<string[]>;
  /** Which conversation branched from which: child, then parent. Looks at the start of every file. */
  branchLinks(): Promise<[string, string][]>;
  /** The same from memory, once `branchLinks` looked. */
  branches(): [string, string][];
  /** Takes the "always allow" back from every saved conversation without a level of its own, but the ones `loaded` names. */
  clearGrants(loaded: (id: string) => boolean): Promise<void>;
  keepGoingIds(): Promise<string[]>;
  /** The ids of the conversations whose files mention `text`, read without parsing. */
  mentioning(text: string): Promise<string[]>;
  /** The candidates for recovery at a start. Only files without a current row are read. */
  startScan(): Promise<StartScan>;
  childOnStart(id: string): Promise<[parent: string, state: ChildOnStart] | undefined>;
  /** Whether it follows a pull request that is still read, from its row when that says. */
  followsPr(id: string): Promise<boolean>;
  cachedConversationProject(id: string): string | undefined;
  /** The state and work copy of a row of this project just listed; undefined when it is no longer that one. */
  listedProjectDetail(row: Summary, project: string): Promise<{ state: RunStateName; copyPath: string | null } | undefined>;
}

/** What other parts of the store do around a save or a removal. */
export interface Around {
  /** Called with the shared lock held, before the main file is replaced or removed. `area` is missing for a removal. */
  before(id: string, area?: Conversation['area']): Promise<void>;
  saved(row: Summary, temporary: boolean): void;
  removed(id: string): void;
  /** Removes the side chat kept beside a conversation. */
  removeSideChat(id: string, together?: (side?: string) => Promise<void>): Promise<void>;
}

export interface ConversationsOptions {
  directory: string;
  disk: Disk;
  locks: KeyedMutex;
  rows: Rows;
  transcripts: TranscriptStore;
  around: Around;
}

/** The lock every save holds while it replaces a main file, shared with the move of a chat into a project. */
export const MOVE_LOCK = 'group move';
export const conversationLock = (id: string): string => `conversation ${id}`;

/** One conversation's saves. An entry stays for the session: a deleted one keeps a late snapshot from bringing it back. */
export interface Saves {
  next: number;
  written: number;
  readonly known: Known;
  /** The save that waits for the one under way. A later one takes its place, and who asked for either hears of that one. */
  waiting?: { snapshot: Snapshot; generation: number; patient: boolean; done: Promise<void> };
}

/** How much of a file is read to tell where its conversation branched from. */
const START = 65_536;
const branchOf = struct<{ conversationId: string }>({ conversationId: req(str) });
const temporaryFlag = struct<{ id: string; temporary: boolean }>({ id: req(str), temporary: def(bool, () => false) });

/** The internals the group move needs beside the public calls. */
export interface ConversationsInside extends Conversations {
  saves(id: string): Saves;
  /** Writes a snapshot, its lock held by the caller. `publish` is given the last step, the one that makes the save count. */
  write(snapshot: Snapshot, generation: number, patient: boolean, publish: (replace: () => Promise<void>) => Promise<void>): Promise<void>;
  exists(id: string): Promise<boolean>;
}

export const conversations = ({ directory, disk, locks, rows, transcripts, around }: ConversationsOptions): ConversationsInside => {
  mkdirSync(directory, { recursive: true });
  const all = new Map<string, Saves>();
  let writes = 0;
  /** Which conversation each branch came from, as far as `branchLinks` looked and saves said since. */
  const links = new Map<string, string>();
  const path = (id: string): string => join(directory, `${id}.json`);
  const saves = (id: string): Saves => {
    let mine = all.get(id);
    if (!mine) all.set(id, (mine = { next: 0, written: 0, known: nothingKnown() }));
    return mine;
  };

  const write: ConversationsInside['write'] = async (snapshot, generation, patient, publish) => {
    const { id, record, row } = snapshot;
    const mine = saves(id);
    // Everything slow happens before the lock that other conversations also take.
    const prepared = await prepare(disk, directory, record, mine.known, paced());
    try {
      await publish(() => replaceFile(disk, path(id), prepared.main, patient));
    } catch (e) {
      await prepared.undo();
      throw e;
    }
    prepared.done();
    mine.written = generation;
    writes++;
    if (snapshot.parent === undefined) links.delete(id);
    else links.set(id, snapshot.parent);
    around.saved(row.index.row, row.temporary);
    // The file just written is the one in hand, so the next list need not read it back.
    rows.readable(id);
    const stamp = await stampOf(path(id));
    if (stamp !== undefined) rows.set(id, { stamp, ...row });
    await tidy(directory, id, mine.known.parts);
  };
  const save = (snapshot: Snapshot, generation: number, patient: boolean): Promise<void> => {
    const { id } = snapshot;
    const mine = saves(id);
    mine.next = Math.max(mine.next, generation);
    if (mine.waiting) {
      if (generation > mine.waiting.generation) Object.assign(mine.waiting, { snapshot, generation, patient });
      return mine.waiting.done;
    }
    const waiting = { snapshot, generation, patient, done: Promise.resolve() };
    mine.waiting = waiting;
    waiting.done = locks.run(conversationLock(id), async () => {
      delete mine.waiting;
      if (mine.written >= waiting.generation) return;
      await write(waiting.snapshot, waiting.generation, waiting.patient, (replace) =>
        locks.run(MOVE_LOCK, async () => {
          await around.before(id, waiting.snapshot.row.index.row.area);
          await replace();
        }),
      );
    });
    return waiting.done;
  };
  const nextGeneration = (id: string): number => ++saves(id).next;

  const getAsOf: Conversations['getAsOf'] = async (id, newest) => {
    if (!plainId(id)) return undefined;
    const before = await stampOf(path(id));
    const row = newest && rows.known(id);
    // What a helper kept after the record was saved may change any message: then nothing is said before all of it is read.
    const asSaidYet = row && row.stamp === before && !(await transcripts.hasMore(id, row.index.agent?.pages));
    const hear = asSaidYet ? { count: newest!.count, hear: (c: Conversation) => void (c.id === id && newest!.hear(c)) } : undefined;
    const loaded = await load(directory, id, paced(), hear).catch(() => undefined);
    if (!loaded || loaded.conversation.id !== id) return undefined;
    rows.readable(id);
    const { conversation: c } = loaded;
    const saved = indexOf(c);
    // Pages and helper steps reach the disk before the record counts them.
    const asSaved = c.messages;
    c.messages = await transcripts.recover(id, asSaved);
    const version = before !== undefined && (await stampOf(path(id))) === before ? before : undefined;
    if (version !== undefined) {
      learn(id, loaded);
      // The agent's part of the row stays as the record says: its pages tell what recovery still has to look at.
      const now = c.messages === asSaved ? saved : indexOf(c);
      rows.set(id, { stamp: version, temporary: now.temporary, index: { ...now.index, agent: saved.index.agent } });
    }
    return { conversation: c, version };
  };
  /** The next save writes only the parts that changed since this reading. A save under way knows them better. */
  const learn = (id: string, { parts, homes }: Loaded): void => {
    if (locks.busy(conversationLock(id))) return;
    const { known } = saves(id);
    known.parts = parts;
    // A part never changes, so what is known of messages read before stays true beside these.
    for (const [m, home] of homes) known.homes.set(m, home);
  };

  /** Windows finds a file by its name in other letters too: that conversation is another one's to open or remove. */
  const underAnotherName = async (id: string): Promise<boolean> => {
    const name = `${id}.json`;
    const real = basename(await realpath(path(id)).catch(() => name));
    return real !== name && real.toLowerCase() === name.toLowerCase();
  };
  const remove = async (id: string, temporaryOnly: boolean, owned?: () => Promise<string[]>): Promise<void> => {
    if (!plainId(id)) return;
    const mine = saves(id);
    if (await underAnotherName(id)) throw fault('corrupt');
    await locks.run(conversationLock(id), async () => {
      const removed = async (): Promise<void> => {
        around.removed(id);
        rows.forget(id);
        links.delete(id);
        mine.known.parts = [];
        // A snapshot still on its way never makes it again.
        mine.written = Infinity;
        await tidy(directory, id, []);
        // An ordinary side chat goes with its record; the conversation is gone already whatever happens to it.
        if (!temporaryOnly) await around.removeSideChat(id).catch(() => {});
      };
      if (!temporaryOnly) return locks.run(MOVE_LOCK, async () => {
        await around.before(id);
        try {
          await retryBusy(() => rm(path(id)));
        } catch (e) {
          if (!missing(e)) throw writeFault(e);
        }
        await removed();
      });
      // Moves take this conversation's lock first. Other conversations need not wait for private files.
      await locks.run(MOVE_LOCK, () => around.before(id));
      const c = await loadMain(directory, id, paced());
      if (c && (c.id !== id || !c.temporary)) throw fault('corrupt');
      await transcripts.removeConversation(id, 'temporary', (clear) => around.removeSideChat(id, async (side) => {
        const files = (await owned?.()) ?? [];
        if (side && (await look(side))) files.push(side);
        if (c) files.push(path(id));
        // A locked file must refuse the whole close before the first private page goes.
        using held = new DisposableStack();
        const dirs = new Map<string, MemoryDirectory>();
        const discard: { dir: MemoryDirectory; handle: HeldFile }[] = [];
        for (const file of files) {
          const found = await look(file);
          if (!found?.isFile()) throw fault('write');
          const parent = dirname(file);
          if (process.platform === 'win32') {
            if (!(found.mode & 0o222n)) throw fault('write');
            const dir = dirs.get(parent) ?? held.use(await openMemoryDirectory(parent));
            dirs.set(parent, dir);
            const handle = held.use(await retryBusy(() => dir.removalFile(basename(file))));
            discard.push({ dir, handle });
          } else await access(parent, constants.W_OK | constants.X_OK);
        }
        for (const { handle } of discard) if ((await handle.metadata()).readOnly) throw fault('write');
        await clear();
        if (process.platform === 'win32') {
          for (const { dir, handle } of discard) await dir.discard(handle);
        } else {
          for (const file of files) await retryBusy(() => rm(file, { force: true }));
        }
      }));
      await removed();
    });
  };

  const mentions = async (id: string, words: readonly string[]): Promise<boolean[]> => {
    const wanted = words.map((w) => Buffer.from(w));
    const found = words.map(() => false);
    try {
      for await (const bytes of recordBytes(directory, id)) wanted.forEach((w, i) => (found[i] ||= bytes.includes(w)));
    } catch {
      return words.map(() => false);
    }
    return found;
  };
  /** The files that hold `word`, from their main file alone: it has every field but the messages. */
  const mainMentions = async (id: string, words: readonly string[]): Promise<boolean[] | undefined> => {
    try {
      const bytes = await readFile(path(id));
      return words.map((w) => bytes.includes(w));
    } catch {
      return undefined;
    }
  };

  /** `branchOf` is written before the messages, so for most files their start is enough. */
  const parentOf = async (id: string): Promise<string | undefined> => {
    const file = await openFile(path(id)).catch(() => undefined);
    if (!file) return undefined;
    try {
      const { buffer, bytesRead } = await file.read(Buffer.alloc(START), 0, START, 0);
      const start = buffer.subarray(0, bytesRead);
      const found = fieldBefore(start, 'branchOf', 'messages') ?? (bytesRead < START ? undefined : fieldBefore(await readFile(path(id)), 'branchOf', 'messages'));
      return found?.length ? fromWire(branchOf, parseJson(utf8(found))).conversationId : undefined;
    } catch {
      return undefined;
    } finally {
      await file.close();
    }
  };

  const childOnStart: Conversations['childOnStart'] = async (id) => {
    if (!plainId(id)) return undefined;
    const row = await rows.current(id);
    if (row?.index.row.id === id && row.index.row.startedBy !== undefined && row.index.child_on_start) return [row.index.row.startedBy, row.index.child_on_start];
    const c = (await getAsOf(id))?.conversation;
    const state = c && childOnStartOf(c);
    return c?.id === id && c.startedBy !== undefined && state ? [c.startedBy, state] : undefined;
  };

  /** Rows whose helpers wrote pages after the record: what the whole conversation said, by the journal it was read with. */
  const recovered = new Map<string, { row: Row; journal: string; state: RunStateName }>();
  const listedProjectDetail: Conversations['listedProjectDetail'] = async (row, project) => {
    const { id } = row;
    if (!plainId(id)) return undefined;
    const kept = await rows.current(id);
    const saved = kept?.index.row;
    if (!kept || !saved || saved.id !== id || saved.projectId !== project || kept.temporary || saved.archived || saved.title !== row.title || saved.updatedAt !== row.updatedAt) return undefined;
    const { agent } = kept.index;
    if (!agent) return undefined;
    const now = { state: agent.state, copyPath: agent.copy_path };
    if (!(await transcripts.hasMore(id, agent.pages))) return now;
    // Pages may have landed after the record, with edits that ask for a real conclusion.
    const journal = await transcripts.recoveryRevision(id);
    const before = recovered.get(id);
    if (before?.row.stamp === kept.stamp && journal !== undefined && journal === before.journal) return { ...now, state: before.state };
    const c = (await getAsOf(id))?.conversation;
    if ((await stampOf(path(id))) !== kept.stamp) return undefined;
    if (!c) return { ...now, state: 'unconcluded' };
    if (c.id !== id || c.projectId !== project || c.temporary || c.archivedAt !== undefined || c.title !== row.title || c.updatedAt !== row.updatedAt) return undefined;
    const state = savedState(c);
    if (journal !== undefined && journal === (await transcripts.recoveryRevision(id))) recovered.set(id, { row: kept, journal, state });
    return { state, copyPath: c.copy?.path ?? null };
  };

  const readRecord = async <T>(id: string, use: (record: Opened, rest: Rest) => Promise<T>): Promise<T | undefined> => {
    if (!plainId(id)) return undefined;
    const rest = paced();
    // A reader of what is saved is told nothing of a record that cannot be read, as of one that is not there.
    return withRecord(directory, id, rest, (record) => use(record, rest)).catch(() => undefined);
  };
  /** The page, if it is of `id` and in scope: scope is settled before anything of its transcripts is brought in. */
  const pageFrom = async (id: string, select: Selection, project?: string): Promise<Page | undefined> => {
    const page = await readRecord(id, (record, rest) => readPage(record, select, rest));
    if (!page || page.id !== id || (project !== undefined && !inProject(page, project))) return undefined;
    return page.messages.length ? { ...page, messages: await transcripts.recover(id, page.messages) } : page;
  };
  const projectHistoryRecord: Conversations['projectHistoryRecord'] = (id, project) =>
    readRecord(id, async (record) => {
      const { fields, stamp } = record;
      if (fields.id !== id || (fields.temporary ?? false) !== false || fields.projectId !== project) return undefined;
      const row = rows.known(id);
      const agent = row?.stamp === stamp && row.index.row.id === id && !row.temporary && row.index.row.projectId === project ? row.index.agent : undefined;
      if (agent?.latest_reply && !(await transcripts.hasMore(id, agent.pages))) {
        const latest = await readLatest(record, agent.latest_reply, agent.state);
        if (latest) return { history: { latest }, version: stamp };
      }
      const loaded = await load(directory, id, paced());
      const c = loaded?.conversation;
      if (!c || c.id !== id || c.temporary || c.projectId !== project) return undefined;
      c.messages = await transcripts.recover(id, c.messages);
      return { history: { complete: c }, version: stamp };
    });

  return {
    saves,
    write,
    exists: async (id) => (await exists(path(id))) && !(await underAnotherName(id)),
    // Until its first wait an async function runs at the call: the conversation is taken as it is now.
    async saveChecked(c, patient = true) {
      if (!plainId(c.id)) throw fault('corrupt');
      await save(snapshotOf(c), nextGeneration(c.id), patient);
    },
    nextGeneration,
    savePrepared(id, snapshot, generation, patient = true) {
      if (snapshot.id !== id || !plainId(id)) return Promise.reject(fault('corrupt'));
      return save(snapshot, generation, patient);
    },
    conversationWrites: () => writes,
    get: async (id) => (await getAsOf(id))?.conversation,
    getAsOf,
    async head(id, strict) {
      if (!plainId(id)) return undefined;
      const c = await loadMain(directory, id, paced()).catch((e: unknown) => {
        if (!strict && isFault(e, 'corrupt')) return undefined;
        throw e;
      });
      if (strict && c && c.id !== id) throw fault('corrupt');
      return c?.id === id ? c : undefined;
    },
    still: async (id, version) => (await stampOf(path(id))) === version,
    unchanged: async (id) => (await rows.current(id)) !== undefined,
    projectHistoryRecord,
    historySelected: pageFrom,
    historyPage: (id, start, limit, project) => pageFrom(id, () => ({ start, limit }), project),
    historyTail: (id, last) => pageFrom(id, (count) => ({ start: Math.max(0, count - last), limit: last })),
    historyHeaders: (id, start, limit, role, project) =>
      readRecord(id, async (record, rest) => {
        const { headers, page } = await readHeaders(record, start, limit, rest, role);
        return headers.id === id && (project === undefined || inProject(page, project)) ? { headers, version: record.stamp } : undefined;
      }),
    removeChecked: (id) => remove(id, false),
    removeTemporaryChecked: (id, owned) => remove(id, true, owned),
    async temporaryIds() {
      await rows.ready();
      const found: string[] = [];
      for (const id of await rows.ids()) {
        if ((await rows.current(id))?.temporary === false) continue;
        if (!(await mainMentions(id, ['"temporary"']))?.[0]) continue;
        const flag = await flagged(path(id));
        if (flag?.temporary && flag.id === id) found.push(id);
      }
      return found;
    },
    async branchLinks() {
      const ids = await rows.ids();
      for (let from = 0; from < ids.length; from += 16) {
        await Promise.all(
          ids.slice(from, from + 16).map(async (id) => {
            const parent = await parentOf(id);
            // A save meanwhile knows better.
            if (parent !== undefined && !all.get(id)?.written) links.set(id, parent);
          }),
        );
      }
      return [...links];
    },
    branches: () => [...links],
    async clearGrants(loaded) {
      for (const id of await rows.ids()) {
        if (!plainId(id) || !(await mainMentions(id, ['"allowAlways"']))?.[0]) continue;
        const c = (await getAsOf(id))?.conversation;
        if (!c || c.id !== id || c.allowAlways === undefined || c.access !== undefined || loaded(id)) continue;
        delete c.allowAlways;
        delete c.allowAlwaysEpochs;
        // Silent on purpose: the new epoch of the settings already voids these grants, so a file that stays old costs nothing.
        await save(snapshotOf(c), nextGeneration(id), true).catch(() => {});
      }
    },
    async keepGoingIds() {
      const found: string[] = [];
      for (const id of await rows.ids()) if ((await mainMentions(id, ['"keepGoing"']))?.[0]) found.push(id);
      return found;
    },
    async mentioning(text) {
      const found: string[] = [];
      for (const id of await rows.ids()) if ((await mentions(id, [text]))[0]) found.push(id);
      return found;
    },
    async startScan() {
      await rows.ready();
      const scan: StartScan = { keepGoing: [], startedBy: [], waitingOn: [] };
      for (const name of await readdir(directory).catch(() => [])) {
        const id = name.slice(0, name.lastIndexOf('.'));
        // A save writes its parts first and holds this lock until it ends.
        if (name.endsWith('.parts')) await locks.run(conversationLock(id), () => sweep(directory, id));
        if (!name.endsWith('.json')) continue;
        const row = await rows.current(id);
        const [going, started, waiting] =
          row?.index.row.id === id
            ? [row.index.row.keepGoing, row.index.row.startedBy !== undefined, row.index.row.waitingOn !== undefined]
            : ((await mainMentions(id, ['"keepGoing"', '"startedBy"', '"waitingOn"'])) ?? []);
        if (going) scan.keepGoing.push(id);
        if (started) scan.startedBy.push(id);
        if (waiting) scan.waitingOn.push(id);
      }
      return scan;
    },
    childOnStart,
    async followsPr(id) {
      const told = (await rows.current(id))?.index.follows_pr;
      return told ?? (await rows.again(id))?.index.follows_pr ?? false;
    },
    cachedConversationProject(id) {
      const row = rows.known(id)?.index.row;
      return row?.id === id ? row.projectId : undefined;
    },
    listedProjectDetail,
  };
};

const flagged = async (path: string): Promise<{ id: string; temporary: boolean } | undefined> => {
  try {
    return fromWire(temporaryFlag, parseJson(utf8(await readFile(path))));
  } catch {
    return undefined;
  }
};

// ---- What the screen shows of an open conversation ----

/** How many of the newest messages an opened conversation shows at once. */
export const WINDOW = 40;
/** The conversation with its newest messages alone and how many came before them. */
export const windowOf = (c: Conversation, last = WINDOW): Conversation => {
  const earlier = Math.max(0, c.messages.length - last);
  return earlier ? { ...c, messages: c.messages.slice(earlier), earlier } : c;
};
/** The `count` messages just before the one named; undefined when it is not there any more. */
export const messagesBefore = (c: Conversation, message: string, count = WINDOW): Message[] | undefined => {
  const at = c.messages.findIndex((m) => m.id === message);
  return at < 0 ? undefined : c.messages.slice(Math.max(0, at - count), at);
};
