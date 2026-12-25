// Plain JSON files in the app's data folder: readable by people and by any future tool. Every write goes to a file beside
// the old one first, so a crash never leaves a half-written conversation.
//
// This file only puts the parts together; each part is a file of this folder and keeps its own state.
import { join } from 'node:path';
import { type Clock, systemClock } from '../lib/clock.ts';
import { type Disk, realDisk } from '../lib/files.ts';
import { keyedMutex } from '../lib/mutex.ts';
import { type Conversations, conversations } from './conversations.ts';
import { STORE_JOBS, type StoreJobs } from './jobs.ts';
import { type Rows, rowsOf } from './list.ts';
import { load } from './records.ts';
import { paced } from './pace.ts';
import { type Search, searchOf } from './search.ts';
import { type TranscriptStore, transcriptStore } from './transcript.ts';

export const CONVERSATIONS_DIR = 'conversations';
export const TRANSCRIPTS_DIR = 'child-transcripts';

export interface StoreOptions {
  /** Tests pass one that fails like a full disk. */
  disk?: Disk;
  clock?: Clock;
  /** Names the program, so rows another build kept are not believed. */
  build?: string;
  /** Where whole conversations are read for search: a worker, or this loop when nothing is said. */
  jobs?: StoreJobs;
}

export interface Store extends Conversations, Pick<Rows, 'list' | 'damaged' | 'removeDamaged'> {
  readonly transcripts: TranscriptStore;
  readonly search: Search;
  /** Writes the kept list when it changed, at most every half a minute unless `now`: closing passes true. */
  keepList(now: boolean): Promise<void>;
}

export const openStore = (dataDir: string, { disk = realDisk, clock = systemClock, build, jobs = STORE_JOBS }: StoreOptions = {}): Store => {
  const directory = join(dataDir, CONVERSATIONS_DIR);
  const locks = keyedMutex();
  const transcripts = transcriptStore(join(dataDir, TRANSCRIPTS_DIR), disk);
  const rows = rowsOf({
    directory,
    file: join(dataDir, 'conversation-list.json'),
    clock,
    ...(build === undefined ? {} : { build }),
    read: async (id) => (await load(directory, id, paced()).catch(() => undefined))?.conversation,
  });
  const search = searchOf(directory, jobs);
  const around = { before: async () => {}, saved: search.saved, removed: search.removed, removeSideChat: async () => {} };
  const { saves: _saves, write: _write, ...saved } = conversations({ directory, disk, locks, rows, transcripts, around });
  return { ...saved, list: rows.list, damaged: rows.damaged, removeDamaged: rows.removeDamaged, keepList: rows.keep, transcripts, search };
};
