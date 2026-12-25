// What the engine asks of the disk (src/store). Every write is atomic and answers once it is on the disk; a failure is a
// `Fail` with the key of the fault (`error.save.*`). The small whole files (settings, projects, groups) are read once at the
// start and answered from memory after that; whole conversations are read and written off the main loop's critical path.
import type { AutoLearned, ChatGroup, ConversationHeaders, Ledger, Lesson, LocalModels, Recents } from '../shared/store.ts';
import type { KeptDecision } from '../shared/kept.ts';
import type { Conversation, Message, OwnServer, Project, Settings, Summary } from '../shared/model.ts';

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
  change(project: string, change: (now: T) => T): Promise<T>;
}

export interface ConversationFiles {
  /** The list as its index says, without reading conversations. */
  list(): readonly Summary[];
  /** The rows in memory changed: the index is written soon, or `now`. */
  keepList(now: boolean): Promise<void>;
  exists(id: string): boolean;
  /** Null: there is none. Throws `error.conversationDamaged` for one that cannot be read, and never repairs it by itself. */
  read(id: string): Promise<{ readonly conversation: Conversation; readonly version: Version } | null>;
  /** Only the record, with no messages: cheap for a big conversation. */
  head(id: string): Promise<Conversation | null>;
  current(id: string, version: Version): Promise<boolean>;
  /**
   * Writes it as it is at this call; later changes are not in it. Two writes of one conversation land in the order asked,
   * and a write that a later one replaced is skipped and answers with that one.
   */
  write(conversation: Conversation): Promise<void>;
  remove(id: string): Promise<void>;
  /** Reads the messages without keeping the conversation in memory. A negative `start` counts from the end. */
  page(id: string, start: number, limit: number): Promise<HistoryPage | null>;
  headers(id: string, start: number, limit: number): Promise<ConversationHeaders | null>;
  search(query: SearchQuery, stop: AbortSignal): Promise<readonly SearchHit[]>;
  /** Child to parent, for the branches of a conversation. */
  branches(): readonly (readonly [string, string])[];
  damaged(id: string): Promise<string>;
  removeDamaged(id: string): Promise<void>;
  temporaryIds(): Promise<readonly string[]>;
}

export interface Store {
  readonly dataDir: string;
  readonly settings: Kept<Settings>;
  readonly projects: Kept<readonly Project[]>;
  readonly groups: Kept<readonly ChatGroup[]>;
  readonly recents: Kept<Recents>;
  readonly ownServers: Kept<readonly OwnServer[]>;
  readonly localModels: Kept<LocalModels>;
  readonly ledger: Kept<Ledger>;
  readonly learned: Kept<AutoLearned>;
  readonly lessons: KeptByProject<readonly Lesson[]>;
  readonly decisions: KeptByProject<readonly KeptDecision[]>;
  readonly conversations: ConversationFiles;
  /** A file of the data folder with a shape of its own (side chats, journals, records), named from that folder. */
  readJson(name: string): Promise<unknown>;
  writeJson(name: string, value: unknown): Promise<void>;
  /** Everything asked so far is on the disk. */
  settled(): Promise<void>;
}
