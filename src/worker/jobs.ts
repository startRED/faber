// The work that runs off the engine's loop, by name. A job takes and answers plain values, holds no state between calls,
// and answers less than it reads: a value that crosses back is copied, which costs about as much as parsing it did.
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { answer, scan } from '../core/map.ts';
import { LOCAL_JOBS } from '../engine/local/look.ts';
import { storageOf } from '../engine/copies/storage.ts';
import type { WorkCopy } from '../shared/model.ts';
import { roomsOf } from '../engine/rooms.ts';
import { atlasOf } from '../projects/atlas.ts';
import { copyRoots } from '../host/storage_choice/saved.ts';
import { changedFiles, folderFiles } from '../projects/verify/changes.ts';
import { cleanPart } from '../projects/verify/clean.ts';
import { programFor } from '../projects/verify/run.ts';
import { seedCopy } from '../projects/project/seed.ts';
import { serverNames, serverSetup } from '../projects/mcp_servers.ts';
import { result } from '../projects/verify/outcome.ts';
import { exportJob } from '../store/export.ts';
import { hashWhole } from '../store/install/download.ts';
import { STORE_JOBS } from '../store/jobs.ts';
import { hostWriteAllowed } from '../store/permissions/links.ts';
import { checkedFolder, workingRoot } from '../store/permissions/folders.ts';
import { insideFolder } from '../store/workspace.ts';
import { searchNotes } from '../projects/memory_search.ts';
import { NOTE_JOBS } from '../store/project_memory/jobs.ts';
import { landing, landings } from '../store/permissions/names.ts';
import { judgeRequest } from '../store/permissions/request.ts';
import { savedUsage } from '../store/usage_history.ts';

export const JOBS = {
  /** SHA-256 of a file, in hexadecimal. */
  hashFile: async (path: string): Promise<string> => createHash('sha256').update(await readFile(path)).digest('hex'),
  /** The digest of a file of any size, in hexadecimal. In a thread of its own: `digestOf`. */
  hashWhole,
  /** The model files on this PC and what they say about themselves. */
  ...LOCAL_JOBS,
  /** The text of a large JSON value; for a small one the copy across costs more than it saves. Never one
   *  a codec wrote: its exact numbers do not survive the way across. */
  stringify: (value: unknown): string => JSON.stringify(value) ?? 'null',
  /** The usage counters of one saved conversation. */
  savedUsage,
  /** The drives the saved conversations name copies on, for a storage choice that cannot be read. */
  copyRoots,
  checkedFolder,
  workingRoot,
  hostWriteAllowed,
  insideFolder,
  copyFolder: (data: string, roots: readonly string[], id: string, copy: WorkCopy) => storageOf(data, () => roots).folder(id, copy),
  /** The words, matches and prompts of one saved conversation. */
  ...STORE_JOBS,
  /** The notes of a project, which come with its repository. */
  ...NOTE_JOBS,
  searchNotes,
  /** One saved conversation as Markdown. In a thread of its own: `exportConversation`. */
  exportJob,
  /** Whether a long request of an AI must be refused. In a thread of its own: `store/permissions/request.ts`. */
  judgeRequest,
  /** Where the files of a long edit, or of many, lead. In a thread of its own: `store/permissions/request.ts`. */
  landing,
  landings,
  /** The rooms of a project's folder, whose every source file is read and taken apart. */
  rooms: roomsOf,
  /** A whole project for its map: every folder listed and every source file read for what it uses. */
  atlas: atlasOf,
  /** A new copy's build folders, from the project's. In a thread of its own: src/engine/projects/seeds.ts. */
  seedCopy,
  /** A part of what a check printed, without its secrets. */
  cleanPart,
  programFor,
  /** What changed in a folder, or its sources when git knows nothing of it, with what tells each content. */
  changedFiles,
  folderFiles,
  /** What a check printed, read into its short form. */
  checkResult: result,
  /** What a project's own file of tool servers says, when it is a long one. */
  serverNames,
  serverSetup,
  /** The project's map for the agent, from every file of its folder. */
  projectMap: async (folder: string, input: unknown): Promise<[boolean, string]> => answer(await scan(folder), input),
};
export type Jobs = typeof JOBS;
export type JobName = keyof Jobs;
