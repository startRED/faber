// What the engine asks of the disk (src/store). Every write is atomic and answers once it is on the disk; a failure is a
// `Fail` with the key of the fault (`error.save.*`). The small whole files (settings, projects, groups) are read once at the
// start and answered from memory after that; whole conversations are read and written off the main loop's critical path.
import type { AutoLearned, ChatGroup, ConversationHeaders, ExportWords, Lesson, LocalModels, ModelInstruction, Recents } from '../shared/store.ts';
import type { KeptDecision } from '../shared/kept.ts';
import type { Conversation, Message, OwnServer, Project, SentinelChecks, Settings, Summary } from '../shared/model.ts';
import type { Codec } from '../shared/codec/codec.ts';
import type { LedgerFile } from '../store/budget.ts';
import type { Conversations as SavedConversations } from '../store/conversations.ts';
import type { Exported } from '../store/export.ts';
import type { ProjectHistory } from '../store/history.ts';
import type { KeptFile } from '../store/kept.ts';
import type { Newest } from '../store/records.ts';
import type { Search } from '../store/search.ts';
import type { TranscriptStore } from '../store/transcript.ts';
import type { Trust } from '../store/trust.ts';

/** Which bytes of a conversation were read: another one means the file changed since. */
export interface Version {
  readonly length: number;
  readonly modifiedNs: bigint;
}
export interface HistoryPage {
  readonly messages: readonly Message[];
  /** Where the page starts, and how many there are in all. */
  readonly start: number;
  readonly total: number;
  readonly version: Version;
}
export interface SearchQuery {
  readonly text: string;
  readonly projectId?: string;
  readonly limit: number;
}
export interface SearchHit {
  readonly conversation: string;
  readonly message: string;
  readonly at: number;
}

/** One file kept whole in memory. `change` reads, changes and writes with no other change in between; a failed write changes nothing. */
export interface Kept<T> {
  now(): T;
  /** Answers what is kept from now on. `change` answers a new value and never alters the one it was given. */
  change(change: (now: T) => T): Promise<T>;
}
/** The same for a file each project has. */
export interface KeptByProject<T> {
  read(project: string): Promise<T>;
  /** As `read`, where a file that cannot be read is an error and not an empty record. */
  checked(project: string): Promise<T>;
  change(project: string, change: (now: T) => T): Promise<T>;
}

export interface ConversationFiles {
  /** The list as its index says, without reading conversations. */
  list(): readonly Summary[];
  /** The rows in memory changed: the index is written soon, or `now`. */
  keepList(now: boolean): Promise<void>;
  exists(id: string): boolean;
  /**
   * Null: there is none. Throws `error.conversationDamaged` for one that cannot be read, and never repairs it by itself. The command
   * `open` turns that into null: the conversation's row in the list says it is damaged. `newest`
   * hears the last messages of a long one while the rest is read.
   */
  read(id: string, newest?: Newest): Promise<{ readonly conversation: Conversation; readonly version: Version } | null>;
  /** Only the record, with no messages: cheap for a big conversation. */
  head(id: string, strict?: boolean): Promise<Conversation | null>;
  projectHistoryRecord(id: string, project: string): Promise<{ history: ProjectHistory; version: Version } | null>;
  current(id: string, version: Version): Promise<boolean>;
  /**
   * Writes it as it is at this call; later changes are not in it. Two writes of one conversation land in the order asked,
   * and a write that a later one replaced is skipped and answers with that one. `patient` false does not wait for a file
   * another program holds.
   */
  write(conversation: Conversation, patient?: boolean): Promise<void>;
  remove(id: string, temporary?: boolean, owned?: () => Promise<string[]>): Promise<void>;
  /** Reads the messages without keeping the conversation in memory. A negative `start` counts from the end. */
  page(id: string, start: number, limit: number): Promise<HistoryPage | null>;
  headers(id: string, start: number, limit: number): Promise<ConversationHeaders | null>;
  search(query: SearchQuery, stop: AbortSignal): Promise<readonly SearchHit[]>;
  /** Child to parent, for the branches of a conversation. */
  branches(): readonly (readonly [string, string])[];
  damaged(id: string): Promise<string>;
  removeDamaged(id: string): Promise<void>;
  temporaryIds(): Promise<readonly string[]>;
  /** Whether it follows a pull request that is still read, without opening it. */
  followsPr(id: string): Promise<boolean>;
}

/** What a saved conversation can be asked beyond `ConversationFiles`, on the same files. */
export interface ConversationArchive
  extends Pick<SavedConversations, 'nextGeneration' | 'historySelected' | 'historyHeaders' | 'still' | 'mentioning' | 'clearGrants' | 'startScan' | 'childOnStart'> {
  /** The pages of helpers and long steps, kept beside the record. */
  readonly transcripts: TranscriptStore;
}

/** The person's approvals of a project's memory, skills and rules (`Trust`) are asked of the store itself. */
export interface Store extends Omit<Trust, 'lessons' | 'decisions'> {
  readonly dataDir: string;
  readonly settings: Kept<Settings>;
  /** A list that cannot be read is empty for `now` and throws for `checked`: grants are in it, so nobody may take it for an empty one. */
  readonly projects: KeptFile<readonly Project[]>;
  readonly groups: Kept<readonly ChatGroup[]>;
  readonly recents: KeptFile<Recents>;
  readonly ownServers: Kept<readonly OwnServer[]>;
  readonly localModels: Kept<LocalModels>;
  readonly modelInstructions: Kept<readonly ModelInstruction[]>;
  readonly ledger: LedgerFile;
  readonly learned: Kept<AutoLearned>;
  readonly lessons: KeptByProject<readonly Lesson[]>;
  readonly decisions: KeptByProject<readonly KeptDecision[]>;
  /** What each tool's last version broke of Faber's. */
  readonly toolChecks: KeptFile<SentinelChecks>;
  readonly conversations: ConversationFiles;
  readonly archive: ConversationArchive;
  /** The words of every conversation, and what the person wrote before. */
  readonly search: Search;
  /**
   * Saves a chat as a project's conversation and takes it out of its group, both or neither. `ready` runs before anything is
   * written and may refuse. False: a newer save of it was written meanwhile.
   */
  moveChatToProject(conversation: Conversation, generation: number, ready?: () => Promise<void>): Promise<boolean>;
  /**
   * A saved conversation as Markdown, for a person to read. `workingFolder` and `home` go out by name alone. Save it first: the
   * file is what is exported, or `unsaved` when it could not be written. Throws `error.export.read`.
   */
  exported(id: string, words: ExportWords, workingFolder: string, home: string, unsaved?: Conversation): Promise<Exported>;
  /** The side chat kept with a conversation: none when it has no file or a damaged one. An empty one removes its file. */
  sideChat<T>(id: string, turn: Codec<T>): Promise<T[]>;
  saveSideChat<T>(id: string, turn: Codec<T>, turns: readonly T[]): Promise<void>;
  /** Answers the id it made for it: a caller's text never chooses a path. */
  saveCreativeReview(value: unknown): Promise<string>;
  /** Adds a line to a local log that nothing reads back for sending. */
  logCacheHealth(line: unknown): Promise<void>;
  /** A file of the data folder with a shape of its own (side chats, journals, records), named from that folder. */
  readJson(name: string): Promise<unknown>;
  writeJson(name: string, value: unknown): Promise<void>;
  /** Everything asked so far is on the disk. */
  settled(): Promise<void>;
}
