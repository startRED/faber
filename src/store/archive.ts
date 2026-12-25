// Everything about the saved conversations in one place: their records, their rows, the pages of their helpers and the words
// in them. This file only puts the parts together; each part is a file of this folder and keeps its own state.
import { join } from 'node:path';
import { type Clock, systemClock } from '../lib/clock.ts';
import { type Disk, realDisk } from '../lib/files.ts';
import { type KeyedMutex, keyedMutex } from '../lib/mutex.ts';
import { type Around, type ConversationsInside, conversations } from './conversations.ts';
import { STORE_JOBS, type StoreJobs } from './jobs.ts';
import { type Rows, rowsOf } from './list.ts';
import { load } from './records.ts';
import { paced } from './pace.ts';
import { type Search, searchOf } from './search.ts';
import { type TranscriptStore, transcriptStore } from './transcript.ts';

export const CONVERSATIONS_DIR = 'conversations';
export const TRANSCRIPTS_DIR = 'child-transcripts';

export interface ArchiveOptions {
  /** Tests pass one that fails like a full disk. */
  disk?: Disk;
  clock?: Clock;
  /** Names the program, so rows another build kept are not believed. */
  build?: string;
  /** Where whole conversations are read for search: a worker, or this loop when nothing is said. */
  jobs?: StoreJobs;
  locks?: KeyedMutex;
  /** What the rest of the store does around a save or a removal. */
  around?: Partial<Pick<Around, 'before' | 'removeSideChat'>>;
}

export interface Archive extends ConversationsInside, Pick<Rows, 'list' | 'damaged' | 'removeDamaged'> {
  readonly rows: Rows;
  readonly transcripts: TranscriptStore;
  readonly search: Search;
  /** Writes the kept list when it changed, at most every half a minute unless `now`: closing passes true. */
  keepList(now: boolean): Promise<void>;
}

export const openArchive = (dataDir: string, { disk = realDisk, clock = systemClock, build, jobs = STORE_JOBS, locks = keyedMutex(), around = {} }: ArchiveOptions = {}): Archive => {
  const directory = join(dataDir, CONVERSATIONS_DIR);
  const transcripts = transcriptStore(join(dataDir, TRANSCRIPTS_DIR), disk);
  const rows = rowsOf({
    directory,
    file: join(dataDir, 'conversation-list.json'),
    clock,
    ...(build === undefined ? {} : { build }),
    read: async (id) => (await load(directory, id, paced()).catch(() => undefined))?.conversation,
  });
  const search = searchOf(directory, jobs);
  const before = around.before ?? (async () => {});
  const removeSideChat: Around['removeSideChat'] = around.removeSideChat ?? (async (_id, together) => { await together?.(); });
  const saved = conversations({ directory, disk, locks, rows, transcripts, around: { before, removeSideChat, saved: search.saved, removed: search.removed } });
  return { ...saved, rows, list: rows.list, damaged: rows.damaged, removeDamaged: rows.removeDamaged, keepList: rows.keep, transcripts, search };
};
