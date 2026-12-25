// How much room the data folder takes, by kind and by project: a bounded look that reads only names and sizes, and never
// goes through a link.
import type { Dirent } from 'node:fs';
import { lstat, open, readFile, readdir, realpath, statfs } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Buffer } from 'node:buffer';
import { type Clock, systemClock } from '../lib/clock.ts';
import { asciiLower } from '../lib/text.ts';
import { isRemoteDrive } from '../native/index.ts';
import type { StorageKinds, StorageUsage } from '../shared/store.ts';
import { CONVERSATIONS_DIR, TRANSCRIPTS_DIR } from './archive.ts';
import { firstFields } from './scan.ts';

export { CHOICE_FILE } from './permissions/ports.ts';

const MAX_ENTRIES = 250_000;
const TIME_LIMIT_MS = 3_000;
const HEADER_BYTES = 256 * 1024;
/** How many files are asked their size at once. */
const AT_ONCE = 64;

const windows = process.platform === 'win32';
const KINDS: Readonly<Record<string, keyof StorageKinds>> = {
  copies: 'copies', reports: 'reports', tools: 'tools', rewind: 'rewind', [TRANSCRIPTS_DIR]: 'helperTranscripts', [CONVERSATIONS_DIR]: 'conversations',
};
const kindOf = (name: string): keyof StorageKinds => KINDS[windows ? asciiLower(name) : name] ?? 'rest';
const allKinds = (bytes: number | null): StorageKinds => ({ copies: bytes, reports: bytes, tools: bytes, rewind: bytes, helperTranscripts: bytes, conversations: bytes, rest: bytes });
/** Unknown and anything is unknown. */
const plus = (a: number | null, b: number | null): number | null => (a === null || b === null ? null : a + b);

interface Budget {
  left: number;
  deadline: number;
  clock: Clock;
  partial: boolean;
}
/** The entries still inside the budget; the rest are not looked at, and the answer says it is partial. */
const within = (budget: Budget, entries: Dirent[]): Dirent[] => {
  const some = budget.clock.steady() >= budget.deadline ? [] : entries.slice(0, budget.left);
  budget.left -= some.length;
  if (some.length < entries.length) budget.partial = true;
  return some;
};
const entriesOf = (folder: string): Promise<Dirent[]> => readdir(folder, { withFileTypes: true });

/** The bytes of a file, or of everything under a folder; null when any of it cannot be known. A link is nothing. */
const bytesOf = async (path: string, entry: Pick<Dirent, 'isFile' | 'isDirectory'>, budget: Budget): Promise<number | null> => {
  if (entry.isFile()) return sizeOf(path);
  if (!entry.isDirectory()) return 0;
  let bytes = 0;
  const folders = [path];
  for (let folder = folders.pop(); folder !== undefined && !budget.partial; folder = folders.pop()) {
    let found: Dirent[];
    try {
      found = within(budget, await entriesOf(folder));
    } catch {
      return null;
    }
    const files: string[] = [];
    for (const child of found) {
      const at = join(folder, child.name);
      if (child.isDirectory()) folders.push(at);
      else if (child.isFile()) files.push(at);
    }
    for (let from = 0; from < files.length; from += AT_ONCE) {
      for (const size of await Promise.all(files.slice(from, from + AT_ONCE).map(sizeOf))) {
        if (size === null) return null;
        bytes += size;
      }
      if (budget.clock.steady() < budget.deadline) continue;
      budget.partial = true;
      break;
    }
  }
  return bytes;
};
const sizeOf = async (path: string): Promise<number | null> => {
  try {
    const found = await lstat(path);
    return found.isFile() ? found.size : 0;
  } catch {
    return null;
  }
};

/** The project of a conversation, from the start of its record. */
const projectInRecord = async (data: string, id: string): Promise<string | undefined> => {
  if (!/^[A-Za-z0-9-]{1,64}$/.test(id)) return undefined;
  const path = join(data, CONVERSATIONS_DIR, `${id}.json`);
  try {
    if (!(await lstat(path)).isFile() || !(await lstat(dirname(path))).isDirectory()) return undefined;
    const file = await open(path);
    try {
      const { buffer, bytesRead } = await file.read(Buffer.alloc(HEADER_BYTES), 0, HEADER_BYTES, 0);
      const fields = firstFields(buffer.subarray(0, bytesRead), ['id', 'projectId']);
      return fields.get('id') === id ? (fields.get('projectId') ?? undefined) : undefined;
    } finally {
      await file.close();
    }
  } catch {
    return undefined;
  }
};

export type ProjectOf = (conversation: string) => string | undefined;

/** The copies of conversations, a folder each, to the project of each one. */
const copies = async (data: string, path: string, projectOf: ProjectOf, usage: StorageUsage, budget: Budget): Promise<number | null> => {
  let found: Dirent[];
  try {
    found = within(budget, await entriesOf(path));
  } catch {
    usage.unassignedCopyBytes = null;
    return null;
  }
  let total: number | null = 0;
  for (const entry of found) {
    if (!entry.isFile() && !entry.isDirectory()) continue;
    const bytes = await bytesOf(join(path, entry.name), entry, budget);
    total = plus(total, bytes);
    const project = projectOf(entry.name) ?? (budget.clock.steady() < budget.deadline ? await projectInRecord(data, entry.name) : undefined);
    if (project === undefined) usage.unassignedCopyBytes = plus(usage.unassignedCopyBytes, bytes);
    else usage.copiesByProject[project] = plus(Object.hasOwn(usage.copiesByProject, project) ? usage.copiesByProject[project]! : 0, bytes);
  }
  return total;
};

export interface MeasureLimits {
  entries?: number;
  timeMs?: number;
  clock?: Clock;
}
/** Measures at most a quarter of a million entries for three seconds; what was left out makes the answer `partial`. */
export const measure = async (dataDir: string, projectOf: ProjectOf, { entries = MAX_ENTRIES, timeMs = TIME_LIMIT_MS, clock = systemClock }: MeasureLimits = {}): Promise<StorageUsage> => {
  const usage: StorageUsage = { totalBytes: null, freeBytes: null, byKind: allKinds(null), copiesByProject: {}, unassignedCopyBytes: null, partial: false };
  const budget: Budget = { left: entries, deadline: clock.steady() + timeMs, clock, partial: false };
  let data: string;
  let found: Dirent[];
  try {
    if (!(await lstat(dataDir)).isDirectory()) return usage;
    data = await realpath(dataDir);
    found = await entriesOf(data);
  } catch {
    return usage;
  }
  usage.freeBytes = await statfs(data).then((s) => s.bavail * s.bsize, () => null);
  usage.byKind = allKinds(0);
  usage.unassignedCopyBytes = 0;
  for (const entry of within(budget, found)) {
    const kind = kindOf(entry.name);
    const path = join(data, entry.name);
    const alone = kind === 'copies' && !entry.isDirectory();
    const bytes = kind === 'copies' && !alone ? await copies(data, path, projectOf, usage, budget) : await bytesOf(path, entry, budget);
    if (alone) usage.unassignedCopyBytes = plus(usage.unassignedCopyBytes, bytes);
    usage.byKind[kind] = plus(usage.byKind[kind], bytes);
  }
  usage.totalBytes = Object.values(usage.byKind).reduce(plus);
  usage.partial = budget.partial || clock.steady() >= budget.deadline;
  return usage;
};

/** Whether a recorded place for storage on another drive has the only shape Faber gives it: an absolute `…/Faber-storage`. */
export const externalRootName = (root: string): boolean => {
  const parts = root.split(windows ? /[\\/]/ : '/').filter((part) => part !== '');
  if (parts.at(-1) !== 'Faber-storage' || parts.includes('..')) return false;
  if (!windows) return root.startsWith('/');
  const drive = /^(?:\\\\\?\\)?([A-Za-z]):[\\/]/.exec(root)?.[1];
  return drive !== undefined && !isRemoteDrive(drive);
};
/** Whether that folder belongs to this data folder: its marker says so, and is a plain file. */
export const ownsExternalRoot = async (dataDir: string, root: string): Promise<boolean> => {
  const marker = join(root, '.faber-owner');
  const expected = Buffer.from(dataDir);
  try {
    const found = await lstat(marker);
    return found.isFile() && found.size === expected.length && expected.equals(await readFile(marker));
  } catch {
    return false;
  }
};
