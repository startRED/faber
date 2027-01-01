// Plain JSON files in the app's data folder: readable by people and by any future tool. Every write goes to a file beside
// the old one first, so a crash never leaves a half-written file.
//
// This file only puts the parts together; each part is a file of this folder and keeps its own state.
//
// Connection, a rule that comes in as an argument:
//   sanitizeLedger(ledger)   src/store/ledger.ts, which the host connects
import { type FileHandle, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { ConversationFiles, Store as StoreContract, Version } from '../contract/store.ts';
import { withoutFolderNow } from '../core/model.ts';
import { sanitized as sanitizedChecks } from '../core/sentinels.ts';
import { type Clock, systemClock } from '../lib/clock.ts';
import { type Disk, appendBounded, missing, realDisk, retryBusy, writeFault } from '../lib/files.ts';
import { newId } from '../lib/ids.ts';
import { type KeyedMutex, keyedMutex } from '../lib/mutex.ts';
import { type Codec, json, list } from '../shared/codec/codec.ts';
import { ownServer, project as projectCodec, sentinelChecks } from '../shared/codec/model.ts';
import { autoLearned, localModels, modelInstruction, recents as recentsCodec } from '../shared/codec/store.ts';
import { Fail } from '../shared/failure.ts';
import type { Conversation, OwnServer, Project, SentinelChecks, Settings } from '../shared/model.ts';
import type { AutoLearned, ExportWords, Ledger, LocalModels, ModelInstruction, Recents } from '../shared/store.ts';
import type { Newest } from './records.ts';
import { type Archive, CONVERSATIONS_DIR, openArchive } from './archive.ts';
import { sanitized as sanitizedLearned } from './auto_learned.ts';
import { type LedgerFile, claimFolder, ledgerFile } from './budget.ts';
import { type Exported, exportConversation, withoutLog } from './export.ts';
import { fault, isFault, plainId } from './fault.ts';
import { type Groups, groupsFile, moveChatToProject } from './groups.ts';
import type { StoreJobs } from './jobs.ts';
import { type KeptFile, type KeptOptions, keptFile, readKept, setAside, writeKept } from './kept.ts';
import { removeLeftovers } from './leftovers.ts';
import { forget as forgetMethods } from './method_log.ts';
import type { Stamp } from './plain.ts';
import { bounded } from './recents.ts';
import { protectDataFolder } from './roots.ts';
import type { Search } from './search.ts';
import { settingsFile } from './settings.ts';
import { type Trust, trustFiles } from './trust.ts';

export { CONVERSATIONS_DIR };

const CACHE_HEALTH_MAX = 1_000_000;
/** A file that failed once may be one a scanner holds: it is looked at again after this. */
const SECOND_LOOK_MS = 300;

export interface StoreParts {
  /** The ledger with what a hand edit or an older Faber left out of range put right. */
  sanitizeLedger(ledger: Ledger): Ledger;
}
export interface StoreOptions {
  parts: StoreParts;
  /**
   * Takes the folder for this engine until `close`, and removes what one that was cut left in it. Throws `error.store.otherFaber` when
   * another engine has it. Every engine passes true; without it the store only borrows the folder, as a test or a script does.
   */
  claim?: boolean;
  /** That claim, when the caller made it already (`claimFolder`): the store lets it go at `close`. */
  claimed?: FileHandle;
  /** Tests pass one that fails like a full disk. */
  disk?: Disk;
  clock?: Clock;
  /** Tests can stand in for other row rules. */
  build?: string;
  /** Where whole conversations are read for rows and search. */
  jobs?: StoreJobs;
}

export interface Store extends StoreContract, Omit<Trust, 'lessons' | 'decisions'> {
  readonly settings: KeptFile<Settings>;
  /** Kept without what each folder says at the moment. A list that cannot be read is empty and takes no change: grants are in it. */
  readonly projects: KeptFile<readonly Project[]>;
  readonly groups: Groups;
  readonly recents: KeptFile<Recents>;
  readonly ownServers: KeptFile<readonly OwnServer[]>;
  readonly localModels: KeptFile<LocalModels>;
  readonly modelInstructions: KeptFile<readonly ModelInstruction[]>;
  readonly ledger: LedgerFile;
  readonly learned: KeptFile<AutoLearned>;
  readonly lessons: Trust['lessons'];
  readonly decisions: Trust['decisions'];
  /** What each tool's last version broke of Faber's. */
  readonly toolChecks: KeptFile<SentinelChecks>;
  /** Everything a saved conversation can be asked, of which `conversations` is the short form. */
  readonly archive: Archive;
  readonly search: Search;
  /**
   * Saves a chat as a project's conversation and takes it out of its group, both or neither. `ready` runs before anything is
   * written and may refuse. False: a newer save of it was written meanwhile.
   */
  moveChatToProject(c: Conversation, generation: number, ready?: () => Promise<void>): Promise<boolean>;
  /**
   * A saved conversation as Markdown, for a person to read. `workingFolder` and `home` go out by name alone. Save it first: the
   * file is what is exported, or `unsaved` when it could not be written. Throws `error.export.read`.
   */
  exported(id: string, words: ExportWords, workingFolder: string, home: string, unsaved?: Conversation): Promise<Exported>;
  /** Looks at every conversation file again, for what another program changed. */
  refresh(): Promise<void>;
  /** The side chat kept with a conversation: none when it has no file or a damaged one. An empty one removes its file. */
  sideChat<T>(id: string, turn: Codec<T>): Promise<T[]>;
  saveSideChat<T>(id: string, turn: Codec<T>, turns: readonly T[]): Promise<void>;
  /** Answers the id it made for it: a caller's text never chooses a path. */
  saveCreativeReview(value: unknown): Promise<string>;
  /** Adds a line to a local log that nothing reads back for sending. */
  logCacheHealth(line: unknown): Promise<void>;
  /** Waits for what was asked, writes the list and lets go of the folder. Nothing may be saved after it. */
  close(): Promise<void>;
}

/** `locks`, and a wait for everything that ran in them. */
const tracked = (): KeyedMutex & { settled(): Promise<void> } => {
  const locks = keyedMutex();
  const running = new Set<Promise<unknown>>();
  return {
    busy: locks.busy,
    run(key, work) {
      const mine = locks.run(key, work);
      running.add(mine);
      const over = (): void => void running.delete(mine);
      mine.then(over, over);
      return mine;
    },
    async settled() {
      while (running.size) await Promise.allSettled(running);
    },
  };
};

const stampOfVersion = ({ length, modifiedNs }: Version): Stamp => `${length}:${modifiedNs}`;
/** A file that changed while it was read has no version: what is answered for it is never the current one. */
const versionOf = (stamp: Stamp | undefined): Version => {
  const [length = '0', modified = '0'] = (stamp ?? '0:0').split(':');
  return { length: Number(length), modifiedNs: BigInt(modified) };
};

const conversationFiles = ({ rows, search, transcripts, ...saved }: Archive): ConversationFiles => ({
  list: rows.now,
  keepList: rows.keep,
  exists: rows.has,
  async read(id: string, newest?: Newest) {
    const found = await saved.getAsOf(id, newest);
    if (found) return { conversation: found.conversation, version: versionOf(found.version) };
    if (plainId(id) && (await saved.exists(id))) throw new Fail('error.conversationDamaged');
    return null;
  },
  head: async (id, strict) => (await saved.head(id, strict)) ?? null,
  async projectHistoryRecord(id, project) {
    const read = await saved.projectHistoryRecord(id, project);
    return read ? { history: read.history, version: versionOf(read.version) } : null;
  },
  current: (id, version) => saved.still(id, stampOfVersion(version)),
  write: (c: Conversation, patient?: boolean) => saved.saveChecked(c, patient),
  async remove(id, temporary, owned) {
    // A temporary chat keeps its record until every private file is gone, so a clean-up that fails is tried again.
    const head = temporary ? undefined : await saved.head(id).catch((e: unknown) => {
      throw writeFault(e);
    });
    if (temporary || head?.temporary) return saved.removeTemporaryChecked(id, owned);
    if (plainId(id)) await transcripts.removeConversation(id, () => saved.removeChecked(id));
  },
  async page(id, start, limit) {
    let from = start;
    const page = await saved.historySelected(id, (count) => ({ start: (from = start < 0 ? Math.max(0, count + start) : Math.min(start, count)), limit }));
    return page ? { messages: page.messages, start: from, total: page.count, version: versionOf(page.savedVersion) } : null;
  },
  headers: async (id, start, limit) => (await saved.historyHeaders(id, start, limit))?.headers ?? null,
  async search({ text, projectId, limit }, stop) {
    const found =
      projectId === undefined
        ? await Promise.all([search.query(text, 'chat', stop), search.query(text, 'project', stop)])
        : [await search.queryProject(text, projectId, '', limit)];
    const hits = found.flatMap((f) => f.hits).sort((a, b) => b.updatedAt - a.updatedAt);
    return stop.aborted ? [] : hits.slice(0, limit).map((h) => ({ conversation: h.conversationId, message: h.message, at: h.at }));
  },
  branches: saved.branches,
  damaged: saved.damaged,
  removeDamaged: saved.removeDamaged,
  temporaryIds: saved.temporaryIds,
  followsPr: saved.followsPr,
});

/** Opens the data folder. Damaged files never stop it: each says by itself what it means. */
export const openStore = async (dataDir: string, { parts, claim = false, claimed, disk = realDisk, clock = systemClock, build, jobs }: StoreOptions): Promise<Store> => {
  const unprotect = protectDataFolder(dataDir);
  const locks = tracked();
  const inside = (name: string): string => join(dataDir, name);
  const small = <T>(name: string, codec: Codec<T>, none: () => T, more: Partial<KeptOptions<T>> = {}): Promise<KeptFile<T>> => {
    const path = inside(name);
    return keptFile<T>({ path, locks, none, read: () => readKept(path, codec), write: (value) => writeKept(disk, path, codec, value), ...more });
  };
  /** A file whose loss costs little: a damaged one starts again. */
  const light = <T>(name: string, codec: Codec<T>, none: () => T, clean: (value: T) => T): Promise<KeptFile<T>> =>
    small(name, codec, none, {
      overDamage: async () => {},
      read: async () => {
        const found = await readKept(inside(name), codec);
        return found && clean(found);
      },
    });

  const sideFile = (id: string): string => join(dataDir, 'side-chats', `${id}.json`);
  const damagedSide = (id: string): string => `${sideFile(id)}.damaged`;
  const unreadSides = new Set<string>();
  const removeSideChat = async (id: string): Promise<void> => {
    try {
      await retryBusy(() => rm(sideFile(id)));
    } catch (e) {
      if (!missing(e)) throw writeFault(e);
    }
    await rm(damagedSide(id), { force: true }).catch(() => {});
  };

  let owner: FileHandle | undefined = claimed;
  try {
    await mkdir(dataDir, { recursive: true });
    if (claim || owner) {
      owner ??= await claimFolder(dataDir);
      await removeLeftovers(dataDir, CONVERSATIONS_DIR, clock.now());
    }
    const groups = await groupsFile(dataDir, inside(CONVERSATIONS_DIR), disk, locks);
    const archive = openArchive(dataDir, { disk, clock, locks, around: {
      before: groups.settle,
      removeSideChat: (id, together) => locks.run(sideFile(id), () => together ? together(sideFile(id)).then(() => rm(damagedSide(id), { force: true }).catch(() => {})) : removeSideChat(id)),
    }, ...(build === undefined ? {} : { build }), ...(jobs ? { jobs } : {}) });
    const stored = list(projectCodec) as Codec<readonly Project[]>;
    const [settings, projects, recents, ownServers, models, modelInstructions, ledger, learned, toolChecks] = await Promise.all([
      settingsFile(dataDir, disk, locks),
      small<readonly Project[]>('projects.json', stored, () => [], {
        async write(projects) {
          await writeKept(disk, inside('projects.json'), stored, projects.map(withoutFolderNow));
          // A project that left the list takes the count of its methods with it.
          await forgetMethods(dataDir, projects.map((p) => p.id)).catch(() => {});
        },
      }),
      light('recents.json', recentsCodec, () => ({ folders: [], environments: [] }), bounded),
      small('faber-trust/own-mcp/servers.json', list(ownServer) as Codec<readonly OwnServer[]>, () => []),
      small('local-models.json', localModels, () => localModels.read({}, '')),
      small('model-instructions.json', list(modelInstruction) as Codec<readonly ModelInstruction[]>, () => []),
      ledgerFile(dataDir, disk, locks, parts.sanitizeLedger, owner),
      light('auto-learned.json', autoLearned, () => autoLearned.read({}, ''), (l) => sanitizedLearned(l, Math.floor(clock.now() / 1000))),
      light('tool-checks.json', sentinelChecks, () => sentinelChecks.read({}, ''), sanitizedChecks),
      archive.branchLinks(),
    ]);
    const refresh = async (): Promise<void> => {
      await archive.list();
    };
    await refresh();
    if (archive.rows.unsure()) {
      await new Promise((done) => setTimeout(done, SECOND_LOOK_MS));
      await archive.list(true);
      if (archive.rows.unsure()) await archive.keepList(true);
    }

    const { lessons, decisions, ...trust } = trustFiles(dataDir, disk, locks);
    const named = (name: string): string => {
      if (!name.split('/').every((part) => /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(part))) throw fault('read');
      return join(dataDir, name);
    };
    return {
      ...trust,
      dataDir,
      settings,
      projects,
      groups,
      recents,
      ownServers,
      localModels: models,
      modelInstructions,
      ledger,
      learned,
      lessons,
      decisions,
      toolChecks,
      archive,
      search: archive.search,
      conversations: conversationFiles(archive),
      moveChatToProject: moveChatToProject(groups, archive, locks),
      exported: async (id, words, workingFolder, home, unsaved) => {
        if (!plainId(id)) throw new Fail('error.export.read');
        return exportConversation({ directory: inside(CONVERSATIONS_DIR), id, words, workingFolder, home, ...(unsaved && { unsaved: withoutLog(unsaved) }) });
      },
      refresh,
      async sideChat(id, turn) {
        if (!plainId(id)) return [];
        const path = sideFile(id);
        return locks.run(path, async () => {
          try {
            const turns = await readKept(path, list(turn));
            unreadSides.delete(id);
            return turns ?? [];
          } catch (e) {
            // The next answer writes over it, so what it held is copied first; without the copy nothing is written.
            if (isFault(e, 'corrupt') && !unreadSides.has(id) && (await setAside(disk, path, damagedSide(id)).then(() => true, () => false))) return [];
            unreadSides.add(id);
            throw e;
          }
        });
      },
      async saveSideChat(id, turn, turns) {
        if (!plainId(id)) return;
        await locks.run(sideFile(id), () => {
          if (unreadSides.has(id)) throw fault('read');
          return turns.length ? writeKept(disk, sideFile(id), list(turn), [...turns]) : removeSideChat(id);
        });
      },
      async saveCreativeReview(value) {
        const id = newId();
        await locks.run('creative reviews', () => writeKept(disk, join(dataDir, 'creative-reviews', `${id}.json`), json, value));
        return id;
      },
      logCacheHealth: (line) => locks.run('cache health', () => appendBounded(inside('cache-health.jsonl'), CACHE_HEALTH_MAX, line)),
      readJson: async (name) => (await readKept(named(name), json)) ?? null,
      writeJson: async (name, value) => {
        const path = named(name);
        await locks.run(path, () => writeKept(disk, path, json, value));
      },
      settled: locks.settled,
      async close() {
        for (const file of [settings, projects, groups, recents, ownServers, models, modelInstructions, ledger, learned, toolChecks]) file.stop();
        await locks.settled();
        archive.search.stop();
        await archive.keepList(true);
        await ledger.release();
        unprotect();
      },
    };
  } catch (e) {
    unprotect();
    await owner?.close();
    throw e;
  }
};
