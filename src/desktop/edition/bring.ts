// The copy of the installed Faber's conversations that the test edition starts with. The original is only read, and only while
// no other Faber can open it (first.ts holds 2.0's own place): 2.0 replaces a file by renaming a new one over it, and Windows
// refuses that while somebody reads the old one, so a copy made beside an open 2.0 could cost it a save.
//
// Everything is copied to a folder of the edition first, and changed only there: what 2.0 would do by itself (go on with an
// answer, a queue, a schedule, a goal) must not be done twice, and nothing in the copy may lead back to 2.0's own folders.
import { constants, type Dirent } from 'node:fs';
import { chmod, copyFile, lstat, mkdir, readdir, readFile, realpath, rename, rm, stat, statfs, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Conversation } from '../../shared/model.ts';
import { CONVERSATIONS_DIR, openArchive } from '../../store/archive.ts';
import { removeEntry, removeFolder } from '../../store/removal.ts';
import { type Edition, isOwn, NotItsFolder, touches } from '../../edition.ts';

/** What comes along of the data folder. Not: tools, models, work copies, schedules, goals, permissions given and sign-ins.
 * `decisions-kept.json` says which of a project's "never touch" rules the person kept: without it they protect nothing. */
const FOLDERS = [CONVERSATIONS_DIR, 'child-transcripts', 'attachments', 'side-chats', 'sent', 'chat-groups'] as const;
const FILES = ['chat-groups.json', 'projects.json', 'settings.json', 'decisions-kept.json'] as const;
/** The files the chats made. In a data folder no Faber opened yet, the engine takes them from here (store/workspace). */
const CHATS = 'chat';
const ALL: readonly string[] = [...FOLDERS, ...FILES, CHATS];
const AT_ONCE = 16;
/** Left free on the disk for the edition itself. */
const ROOM = 1_000_000_000;

/** There is not enough room: `needed` bytes. */
export class NoRoom extends Error {
  readonly needed: number;
  constructor(needed: number) {
    super(`the copy needs ${needed} bytes`);
    this.needed = needed;
  }
}

export interface Brought {
  readonly conversations: number;
  /** Left out: a temporary chat, or a file that could not be read. */
  readonly leftOut: number;
}
interface Found {
  readonly from: string;
  readonly to: string;
  readonly size: number;
  readonly at: number;
}

const missing = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === 'ENOENT';
const noneIfMissing = <T>(none: T) => (error: unknown): T => {
  if (missing(error)) return none;
  throw error;
};

/** The files under `from`. A link inside goes nowhere: what it leads to is not Faber's. */
async function filesOf(from: string, to: string): Promise<Found[]> {
  const found: Found[] = [];
  const folders = [{ from, to }];
  for (let folder = folders.pop(); folder; folder = folders.pop()) {
    const entries: Dirent[] = await readdir(folder.from, { withFileTypes: true });
    for (const entry of entries) {
      const next = { from: path.join(folder.from, entry.name), to: path.join(folder.to, entry.name) };
      if (entry.isDirectory()) folders.push(next);
      else if (entry.isFile()) {
        const { size, mtimeMs } = await lstat(next.from);
        found.push({ ...next, size, at: mtimeMs });
      }
    }
  }
  return found;
}

async function each<T>(items: readonly T[], work: (item: T) => Promise<unknown>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (next < items.length) await work(items[next++] as T);
  }));
}

/** A conversation as the edition may have it: every word, and nothing that would go on by itself or lead to 2.0's folders. */
export function atRest(c: Conversation, installed: readonly string[]): Conversation {
  const {
    // The AI's own memory of it is one file both would write; without it the edition gives the AI the words again.
    sessions: _s, sessionKits: _k, sessionStartCards: _c, sessionResourceDigests: _r, sessionGuideDigests: _g, sessionInstructionDigests: _sid, tentative: _t, costBase: _b,
    codexPlan: _p, codexGoalIntent: _i, nativeFork: _f, rewindNative: _n, context: _x,
    // Work that goes on without the person.
    queued: _q, keepGoing: _a, waitingOn: _w, pendingParentReport: _m, goalFix: _o, browser: _z,
    // What the person allowed was said to the other Faber.
    allowAlways: _l, allowAlwaysEpochs: _e, delegatedSkills: _d,
    // The conversation's folder in 2.0's data.
    copy, workingFolder, ...rest
  } = c;
  return {
    ...rest,
    sessions: {},
    // Its next message makes a copy of the project of its own, as a new conversation's does.
    ...(c.area === 'project' && { projectStartPending: true }),
    ...(workingFolder !== undefined && !installed.some((folder) => touches(workingFolder, folder)) && { workingFolder }),
    messages: c.messages.map(({ permissions: _asked, closed: _closed, waitUntil: _until, recovery: _again, follow: _pull, ...m }) => ({ ...m, ...(m.status === 'streaming' && { status: 'stopped' as const }) })),
  };
}

type Json = Record<string, unknown>;
/** The settings without what reaches outside this Faber: the start with Windows, updates, the browser's own extensions, and the
 * trusts that were given to the other one. */
export function settingsAtRest(settings: Json): Json {
  const { autostart: _a, previews: _p, browserExtensions: _b, extensionDevMode: _d, faberTrust: _f, seeOtherWindows: _s, beforePlan: _l, ...rest } = settings;
  return rest;
}
/** Paused, a project starts nothing by itself: no schedule, goal, watch or helper. The person's own messages work. */
export const projectsAtRest = (projects: readonly Json[]): Json[] => projects.map((project) => ({ ...project, paused: true }));

async function change<T>(file: string, how: (value: T) => T): Promise<void> {
  const text = await readFile(file, 'utf8').catch(noneIfMissing(null));
  if (text === null) return;
  await rm(file, { force: true });
  await writeFile(file, JSON.stringify(how(JSON.parse(text) as T)));
}

/** Puts every copied conversation at rest. One that cannot be read is left out: it may go on by itself in ways nobody sees. */
async function restAll(data: string, installed: readonly string[]): Promise<Brought> {
  const folder = path.join(data, CONVERSATIONS_DIR);
  const archive = openArchive(data);
  let [conversations, leftOut] = [0, 0];
  try {
    for (const name of await readdir(folder).catch(noneIfMissing([] as string[]))) {
      if (!name.endsWith('.json')) continue;
      const id = name.slice(0, -'.json'.length);
      try {
        await chmod(path.join(folder, name), 0o666);
        const c = await archive.get(id);
        if (!c || c.temporary) throw new Error('not one to bring');
        await archive.saveChecked(atRest(c, installed));
        conversations += 1;
      } catch {
        for (const own of [`conversations/${name}`, `conversations/${id}.parts`, `attachments/${id}`, `side-chats/${id}.json`, `sent/${id}`, `child-transcripts/${id}`, `${CHATS}/${id}`]) {
          await rm(path.join(data, own), { recursive: true, force: true });
        }
        leftOut += 1;
      }
    }
  } finally {
    archive.search.stop();
  }
  return { conversations, leftOut };
}

export interface Bringing {
  /** 2.0's data folder. Only read. */
  readonly from: string;
  /** The edition's data folder, which no engine has opened yet. */
  readonly data: string;
  /** Every folder of the installed Faber. */
  readonly installed: readonly string[];
  readonly edition: Edition;
}
/** Where the copy is made whole: in the data folder, so nothing beside it is ever the copy's to remove. */
const HALF = 'bringing';

/** Takes away what an earlier try left. Only before an engine opens the data for the first time, and only in a folder the edition
 * marked as its own: in any other these are somebody's conversations. */
export async function clean(edition: Edition, data: string): Promise<void> {
  if (!isOwn(edition, data)) throw new NotItsFolder(data);
  await removeFolder(path.join(data, HALF));
  for (const name of ALL) await removeEntry(path.join(data, name));
}

/** Copies the conversations at `from` into `data`, all or none. The caller keeps every other Faber out of `from` meanwhile. */
export async function bring({ from, data, installed, edition }: Bringing): Promise<Brought> {
  await clean(edition, data);
  const half = path.join(data, HALF);
  try {
    const found: Found[] = [];
    const place = async (name: string, source: string): Promise<void> => {
      // The folder itself may be a link the person made to another drive.
      const own = await realpath(source).catch(noneIfMissing(null));
      if (own === null) return;
      const about = await stat(own);
      if (about.isDirectory()) found.push(...(await filesOf(own, path.join(half, name))));
      else found.push({ from: own, to: path.join(half, name), size: about.size, at: about.mtimeMs });
    };
    for (const name of [...FOLDERS, ...FILES]) await place(name, path.join(from, name));
    const beside = `${from}-chat-work`;
    await place(CHATS, await stat(beside).then(() => beside, () => path.join(from, CHATS)));

    await mkdir(half, { recursive: true });
    const needed = found.reduce((sum, file) => sum + file.size, 0) + ROOM;
    const disk = await statfs(half);
    if (disk.bavail * disk.bsize < needed) throw new NoRoom(needed);
    for (const folder of new Set(found.map((file) => path.dirname(file.to)))) await mkdir(folder, { recursive: true });
    await each(found, (file) => copyFile(file.from, file.to, constants.COPYFILE_EXCL));
    // Nobody can have written there; if somebody did all the same, half of it could be of another moment.
    await each(found, async ({ from: file, size, at }) => {
      const now = await lstat(file);
      if (now.size !== size || now.mtimeMs !== at) throw new Error(`${path.basename(file)} changed while it was copied`);
    });

    await change<Json>(path.join(half, 'settings.json'), settingsAtRest);
    await change<Json[]>(path.join(half, 'projects.json'), projectsAtRest);
    const brought = await restAll(half, installed);
    await mkdir(data, { recursive: true });
    for (const name of ALL) await rename(path.join(half, name), path.join(data, name)).catch(noneIfMissing(undefined));
    return brought;
  } finally {
    await removeFolder(half).catch(() => {});
  }
}
