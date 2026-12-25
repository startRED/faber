// The folders of deleted conversations: the one its AI worked in among the chats, and what was attached to it. One that is
// large or in use outlasts the deletion, so a note beside the attachments says since when it is going, and what is left goes
// later: in this run, or from the next start on. By then it may be somebody's: a folder that a project or another chat works
// in stays, and so does one with anything in it that came after the deletion. In doubt it stays, and the note goes.
import { lstat, mkdir, opendir, readdir, readFile, realpath, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import type { Services } from '../../contract/ports.ts';
import type { Conversation } from '../../shared/model.ts';
import { inBatches } from '../../lib/batch.ts';
import { isTemporary, missing, realDisk, replaceFile } from '../../lib/files.ts';
import { validId } from '../../lib/ids.ts';
import { keyedMutex } from '../../lib/mutex.ts';
import { pathWithin } from '../../projects/project/git.ts';
import { removeFolder } from '../../store/removal.ts';

const NOTE = '.removing-';
/** How long a folder in use is tried for at a time: what the AI started there may take a moment to end. */
const LIMIT = 10_000;
/** How long after a try that left something the next one comes. Twice as long each time: a dev server may hold it for hours. */
const LATER = 10 * 60_000;

/** `work`: the folder among the chats. `attached`: the one in Faber's own data. */
const KINDS = ['work', 'attached'] as const;
type Kind = (typeof KINDS)[number];
interface Note {
  /** When it was deleted, in Unix milliseconds. */
  readonly at: number;
  /** What still goes. One that was kept once is never looked at again. */
  readonly folders: readonly Kind[];
}

/** The folders of a conversation that is about to be deleted, written down already: Faber may end at any moment from here on. */
export interface Leaving {
  /** Its record is gone. */
  go(): void;
  /** It was not deleted after all. */
  stay(): Promise<void>;
}
export interface Leftovers {
  /** Called right before the record goes. `chosen`: the folder the person chose for it, whose files stay also when it is one of
   * these. Never throws. */
  leaving(id: string, chosen?: string): Promise<Leaving>;
  /** Goes on with what an earlier run left. */
  resume(): Promise<void>;
  /** Faber closes, and the removals with it (src/store/removal.ts). */
  stop(): Promise<void>;
}
export interface LeftoverNeeds extends Pick<Services, 'dataDir' | 'chatDir' | 'clock' | 'log'> {
  readonly store: { readonly projects: Pick<Services['store']['projects'], 'checked'>; readonly conversations: Pick<Services['store']['conversations'], 'head'> };
}

/** Thrown between two parts of a removal: somebody works there now, or the chat came back. */
const KEPT = new Error('the folder is in use');
const absent = (path: string): Promise<boolean> => lstat(path).then(() => false, missing);
/** The path as it is written and as the disk has it. */
const spellings = async (path: string): Promise<string[]> => [path, await realpath(path).catch(() => path)];

/** Whether anything in the folder came after `at`. What a removal left behind has old times, but for the folders it took
 * something out of: both of their times are new, while one that was moved in keeps the old time of its content. */
const newerThan = async (top: string, at: number, stopped: () => boolean): Promise<boolean> => {
  const folders = [top];
  const look = async (path: string): Promise<boolean> => {
    const own = await lstat(path).catch((e: unknown) => {
      if (missing(e)) return undefined;
      throw e;
    });
    if (!own) return false;
    const [born, changed, written] = [own.birthtimeMs, own.ctimeMs, own.mtimeMs].map((time) => time >= at + 1);
    if (!own.isDirectory()) return Boolean(born || changed || written);
    if (path !== top) folders.push(path);
    return Boolean(born || (changed && !written));
  };
  if (await look(top)) return true;
  for (let folder = folders.pop(); folder !== undefined && !stopped(); folder = folders.pop()) {
    let some: string[] = [];
    try {
      // A few names at a time: a folder of packages has tens of thousands.
      for await (const { name } of await opendir(folder, { bufferSize: 64 })) {
        if (some.push(join(folder, name)) < 64) continue;
        if ((await inBatches(some, look)).includes(true)) return true;
        if (stopped()) return false;
        some = [];
      }
    } catch (e) {
      if (!missing(e)) throw e;
    }
    if ((await inBatches(some, look)).includes(true)) return true;
  }
  return false;
};

/** `loaded`: the conversations in memory, which may work in a folder their file does not name yet. */
export const leftoversOf = ({ dataDir, chatDir, clock, log, store }: LeftoverNeeds, loaded: () => Iterable<Pick<Conversation, 'id' | 'workingFolder'>>, limit = LIMIT): Leftovers => {
  const [attached, records] = [join(dataDir, 'attachments'), join(dataDir, 'conversations')];
  const noteOf = (id: string): string => join(attached, `${NOTE}${id}`);
  const recordOf = (id: string): string => join(records, `${id}.json`);
  const folderOf = (id: string, kind: Kind): string => join(kind === 'work' ? chatDir : attached, id);
  const going = new Map<string, Promise<void>>();
  const waiting = new Map<string, () => void>();
  /** One folder is gone through at a time: a start may find many notes, and the disk is for what the person does. */
  const walks = keyedMutex();
  let stopped = false;

  const drop = (id: string): Promise<void> => unlink(noteOf(id)).catch(() => {});
  /** Never through a link that stands in the note's place. Without room for it the folders go all the same, only not in a later run. */
  const write = (id: string, note: Note): Promise<void> =>
    mkdir(attached, { recursive: true }).then(() => replaceFile(realDisk, noteOf(id), JSON.stringify(note))).catch(() => {});
  const read = async (id: string): Promise<Note | undefined> => {
    try {
      const { at, folders } = JSON.parse(await readFile(noteOf(id), 'utf8')) as Partial<Record<keyof Note, unknown>>;
      if (typeof at === 'number' && at > 0 && Array.isArray(folders)) return { at, folders: KINDS.filter((kind) => folders.includes(kind)) };
    } catch {
      // Nobody can say since when it is going.
    }
    return undefined;
  };

  /** The folders the saved conversations chose. Throws when one cannot say. */
  const chosen = async (): Promise<string[]> => {
    const names = await readdir(records).catch((e: unknown) => {
      if (missing(e)) return [];
      throw e;
    });
    const found = await inBatches(names, async (name) => {
      const id = name.endsWith('.json') ? name.slice(0, -'.json'.length) : '';
      if (!validId(id) || stopped) return undefined;
      const bytes = await readFile(recordOf(id)).catch((e: unknown) => {
        if (missing(e)) return undefined;
        throw e;
      });
      // Most chose none, and every field but the messages is in this file. One cut short may have lost the name.
      if (!bytes || (!bytes.includes('"workingFolder"') && bytes.subarray(-16).toString('latin1').trimEnd().endsWith('}'))) return undefined;
      const record = await store.conversations.head(id);
      if (!record && !(await absent(recordOf(id)))) throw new Error('a conversation cannot be read');
      return record?.workingFolder;
    }, 8);
    return found.filter((folder) => folder !== undefined);
  };
  /** Whether who works in `theirs` works in `mine`: it is that folder or one inside it. A folder around it counts only when `mine`
   * leads out of Faber's own folders: somebody's home folder as a project holds all of those, and would keep every one. */
  const meets = async (mine: readonly string[], theirs: readonly string[]): Promise<boolean> => {
    const own = (await Promise.all([dataDir, chatDir].map(spellings))).flat();
    return mine.some((path) => theirs.some((folder) => pathWithin(folder, path) || (pathWithin(path, folder) && !own.some((top) => pathWithin(path, top)))));
  };
  let looking: Promise<string[]> | undefined;
  /** One look for all that ask at the same time: a start may find many notes. */
  const chosenNow = (): Promise<string[]> => (looking ??= chosen().finally(() => (looking = undefined)));

  /** Whether the chat is back, or a project or a chat works in the folder (`meets`). Without `also`, only by what is
   * in memory: that is where a choice made meanwhile is. */
  const userOf = (id: string, path: string): ((also?: readonly string[]) => Promise<boolean>) => {
    const known = new Map<string, Promise<string[]>>();
    const spelled = (folder: string): Promise<string[]> => known.get(folder) ?? known.set(folder, spellings(folder)).get(folder)!;
    return async (also = []) => {
      try {
        if (!(await absent(recordOf(id)))) return true;
        const inMemory = [...loaded()].flatMap((c) => (c.id === id || c.workingFolder === undefined ? [] : c.workingFolder));
        const own = await spelled(path);
        for (const folder of [...(await store.projects.checked()).map((project) => project.path), ...inMemory, ...also]) {
          if (await meets(own, await spelled(folder))) return true;
        }
        return false;
      } catch {
        return true;
      }
    };
  };
  /** `since`: the deletion, for a try that comes later. */
  const stays = async (used: ReturnType<typeof userOf>, path: string, since: number | undefined): Promise<boolean> => {
    try {
      const others = await chosenNow();
      if (since === undefined) return await used(others);
      // A clock that went back says nothing of what is newer.
      if (clock.now() < since || (await used(others)) || (await walks.run('', () => newerThan(path, since, () => stopped)))) return true;
      return await used(others);
    } catch {
      return true;
    }
  };

  const go = async (id: string, note: Note, wait: number, first: boolean): Promise<void> => {
    const goes: { kind: Kind; path: string; used: ReturnType<typeof userOf> }[] = [];
    for (const kind of note.folders) {
      const path = folderOf(id, kind);
      if (await absent(path)) continue;
      const used = userOf(id, path);
      const kept = await stays(used, path, first ? undefined : note.at);
      if (stopped) return;
      if (kept) log('a folder of a deleted conversation stays: somebody works there, or it cannot be ruled out');
      else goes.push({ kind, path, used });
    }
    if (stopped) return;
    if (!goes.length) return drop(id);
    if (goes.length < note.folders.length) await write(id, { ...note, folders: goes.map(({ kind }) => kind) });
    const left = await Promise.all(goes.map(async ({ kind, path, used }) => {
      const before = async (): Promise<void> => {
        if (await used()) throw KEPT;
      };
      return removeFolder(path, limit, false, before).then(() => [], (e: unknown) => (e === KEPT ? [] : [kind]));
    }));
    const folders = left.flat();
    if (!folders.length) return drop(id);
    const rest = { ...note, folders };
    if (folders.length < goes.length) await write(id, rest);
    if (stopped) return;
    log('a folder of a deleted conversation stayed: it goes later');
    waiting.set(id, clock.after(wait, () => {
      waiting.delete(id);
      begin(id, rest, 2 * wait, false);
    }));
  };
  const begin = (id: string, note: Note, wait: number, first: boolean): void => {
    const work = go(id, note, wait, first).finally(() => {
      if (going.get(id) === work) going.delete(id);
    });
    going.set(id, work);
  };
  return {
    async leaving(id, chosen) {
      // One deleted before, which came back.
      waiting.get(id)?.();
      waiting.delete(id);
      await going.get(id);
      const there = await Promise.all(KINDS.map(async (kind) => {
        const path = folderOf(id, kind);
        const kept = (await absent(path)) || (chosen !== undefined && (await meets(await spellings(path), await spellings(chosen))));
        return kept ? [] : [kind];
      }));
      const note = { at: clock.now(), folders: there.flat() };
      if (note.folders.length) await write(id, note);
      return {
        go: () => {
          if (note.folders.length) begin(id, note, LATER, true);
        },
        stay: () => drop(id),
      };
    },
    async resume() {
      for (const name of await readdir(attached).catch(() => [])) {
        if (!name.startsWith(NOTE) || stopped) continue;
        const id = name.slice(NOTE.length);
        // Faber ended while it wrote the note: the chat is still there.
        if (isTemporary(name)) await unlink(join(attached, name)).catch(() => {});
        if (!validId(id)) continue;
        const note = await read(id);
        if (note) begin(id, note, LATER, false);
        else await drop(id);
      }
    },
    async stop() {
      stopped = true;
      for (const cancel of waiting.values()) cancel();
      await Promise.all(going.values());
    },
  };
};
