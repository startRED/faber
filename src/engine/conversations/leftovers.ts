// The folders of deleted conversations: the one its AI worked in among the chats, and what was attached to it. Each is renamed
// in one step to a name only Faber uses, and only there anything is deleted: what somebody puts at the old place later is out
// of reach. Nothing is deleted at the old place, also when the rename is refused because something in the folder is in use:
// it is tried again later, in this run or from the next start on. A folder that a project or another chat works in stays, and
// so does one that anything was done in after the deletion. A note beside the attachments says since when it is going.
import { createHash } from 'node:crypto';
import { lstat, mkdir, opendir, readdir, readFile, realpath, rename, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import type { Services } from '../../contract/ports.ts';
import type { Conversation } from '../../shared/model.ts';
import { inBatches } from '../../lib/batch.ts';
import { isTemporary, missing, realDisk, replaceFile, retryBusy } from '../../lib/files.ts';
import { newEpoch, validId } from '../../lib/ids.ts';
import { keyedMutex } from '../../lib/mutex.ts';
import { pathWithin } from '../../projects/project/git.ts';
import { ancestors } from '../../store/permissions/path.ts';
import { removeFolder } from '../../store/removal.ts';

const NOTE = '.removing-';
const ASIDE = '.faber-gone-';
/** How long a folder in use is tried for at a time: what the AI started there may take a moment to end. */
const LIMIT = 10_000;
const AGAIN = 100;
/** How long after a try that left something the next one comes. Twice as long each time: a dev server may hold it for hours. */
const LATER = 10 * 60_000;

/** `work`: the folder among the chats. `attached`: the one in Faber's own data. */
const KINDS = ['work', 'attached'] as const;
type Kind = (typeof KINDS)[number];
interface Note {
  /** When it was deleted, in Unix milliseconds: right before its record went. */
  readonly at: number;
  /** Still at their place, or renamed and not looked at since. */
  readonly there: readonly Kind[];
  /** Renamed, and found to be nobody's: what has the name of its own goes, and the old place is never looked at again. */
  readonly aside: readonly Kind[];
  /** What was in the ones that would not go at once (`stateOf`). */
  readonly seen: Readonly<Partial<Record<Kind, string>>>;
  /** What ends the name they are given, new for each deletion: a folder that has the name already is not Faber's. */
  readonly tag: string;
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

/** Thrown between two parts of a removal: the chat came back. */
const BACK = new Error('the conversation is back');
interface Chosen {
  readonly folders: readonly string[];
  readonly unclear: boolean;
}
const plain = (text: string): string | undefined => {
  try {
    return JSON.parse(text) as string;
  } catch {
    return undefined;
  }
};
const absent = (path: string): Promise<boolean> => lstat(path).then(() => false, missing);
/** Where a folder is: its path as it is written and as the disk has it, and which one it is, then the ones around it. A path
 * by the network name of this PC leads to the same ones. */
interface Place {
  readonly paths: readonly string[];
  readonly ids: readonly string[];
}
const placeOf = async (path: string): Promise<Place> => {
  const real = await realpath(path).catch(() => path);
  const ids = await Promise.all(ancestors(real).map((folder) => stat(folder, { bigint: true }).then(({ dev, ino }) => (ino ? `${dev}:${ino}` : ''), () => '')));
  return { paths: [path, real], ids };
};

/** What is in the folder and when each thing was made, written, changed or moved, in a few letters: two equal ones say that
 * nothing was done in it meanwhile, whatever the clock said. Of the folder itself its own rename is not counted. Undefined:
 * something came after `at`. Throws when stopped, or when anything cannot be seen. */
const stateOf = async (top: string, at: number, stopped: () => boolean): Promise<string | undefined> => {
  const folders = [''];
  let sum = 0n;
  const fits = async (inside: string): Promise<boolean> => {
    const own = await lstat(join(top, inside));
    if (inside && own.isDirectory()) folders.push(inside);
    const times = [own.birthtimeMs, own.mtimeMs, inside ? own.ctimeMs : 0];
    const text = JSON.stringify([inside, own.isDirectory() ? 0 : own.size, ...times]);
    sum += createHash('sha256').update(text).digest().readBigUInt64LE();
    return Math.max(...times) <= at;
  };
  const all = async (some: string[]): Promise<boolean> => {
    if (stopped()) throw new Error('Faber closes');
    return !(await inBatches(some, fits)).includes(false);
  };
  if (!(await all(['']))) return undefined;
  if (!(await lstat(top)).isDirectory()) return sum.toString(36);
  for (let folder = folders.pop(); folder !== undefined; folder = folders.pop()) {
    let some: string[] = [];
    // A few names at a time: a folder of packages has tens of thousands.
    for await (const { name } of await opendir(join(top, folder), { bufferSize: 64 })) {
      if (some.push(join(folder, name)) < 64) continue;
      if (!(await all(some))) return undefined;
      some = [];
    }
    if (!(await all(some))) return undefined;
  }
  return BigInt.asUintN(64, sum).toString(36);
};

/** `loaded`: the conversations in memory, which may work in a folder their file does not name yet. */
export const leftoversOf = ({ dataDir, chatDir, clock, log, store }: LeftoverNeeds, loaded: () => Iterable<Pick<Conversation, 'id' | 'workingFolder'>>, limit = LIMIT): Leftovers => {
  const [attached, records] = [join(dataDir, 'attachments'), join(dataDir, 'conversations')];
  const noteOf = (id: string): string => join(attached, `${NOTE}${id}`);
  const recordOf = (id: string): string => join(records, `${id}.json`);
  const folderOf = (id: string, kind: Kind): string => join(kind === 'work' ? chatDir : attached, id);
  const asideOf = (id: string, kind: Kind, { tag }: Pick<Note, 'tag'>): string => join(kind === 'work' ? chatDir : attached, `${ASIDE}${id}${tag && `-${tag}`}`);
  const going = new Map<string, Promise<void>>();
  const waiting = new Map<string, { cancel(): void; now(): void }>();
  /** One folder is gone through at a time: a start may find many notes, and the disk is for what the person does. */
  const walks = keyedMutex();
  let stopped = false;

  const drop = (id: string): Promise<void> => unlink(noteOf(id)).catch(() => {});
  /** Never through a link that stands in the note's place. Without room for it the folders go all the same, only not in a later run. */
  const write = (id: string, note: Note): Promise<void> =>
    mkdir(attached, { recursive: true }).then(() => replaceFile(realDisk, noteOf(id), JSON.stringify(note))).catch(() => {});
  const read = async (id: string): Promise<Note | undefined> => {
    try {
      const { at, there, aside, seen, tag = '' } = JSON.parse(await readFile(noteOf(id), 'utf8')) as Partial<Record<keyof Note, unknown>>;
      if (typeof at === 'number' && at > 0 && Array.isArray(there) && Array.isArray(aside) && typeof seen === 'object' && seen && typeof tag === 'string' && /^(?:[0-9a-f]{12})?$/.test(tag)) {
        const [first, second] = [there, aside].map((all) => KINDS.filter((kind) => all.includes(kind)));
        return { at, there: first!, aside: second!, seen, tag };
      }
    } catch {
      // Nobody can say since when it is going.
    }
    return undefined;
  };

  /** The folders the saved conversations chose. `unclear`: one of them cannot say. */
  const chosen = async (): Promise<Chosen> => {
    const names = await readdir(records).catch((e: unknown) => (missing(e) ? [] : undefined));
    let unclear = names === undefined;
    const found = await inBatches(names ?? [], async (name) => {
      const id = name.endsWith('.json') ? name.slice(0, -'.json'.length) : '';
      if (!validId(id) || stopped) return [];
      const bytes = await readFile(recordOf(id)).catch((e: unknown) => (missing(e) ? undefined : null));
      if (bytes === undefined) return [];
      // Most chose none: every field but the messages is in this file, and `sessions` is always written, after the folder.
      if (bytes && !bytes.includes('"workingFolder"') && bytes.includes('"sessions"')) return [];
      const record = bytes && (await store.conversations.head(id));
      if (record) return record.workingFolder ?? [];
      if (await absent(recordOf(id))) return [];
      // A damaged one may still name it.
      const named = [...(bytes?.toString('utf8') ?? '').matchAll(/"workingFolder"\s*:\s*("(?:[^"\\]|\\.)*")/g)].flatMap(([, text]) => plain(text!) ?? []);
      unclear ||= !named.length;
      return named;
    }, 8);
    return { folders: found.flat(), unclear };
  };
  let tops: Promise<string[]> | undefined;
  /** Whether who works in `theirs` works in `mine`: it is that folder or one inside it. A folder around it counts only when `mine`
   * leads out of Faber's own folders: somebody's home folder as a project holds all of those, and would keep every one. */
  const meets = async (mine: Place, theirs: Place): Promise<boolean> => {
    const own = await (tops ??= Promise.all([dataDir, chatDir].map(placeOf)).then((both) => both.flatMap(({ paths }) => paths)));
    const around = (path: string, folder: string): boolean => pathWithin(path, folder) && !own.some((top) => pathWithin(path, top));
    return (mine.ids[0] && theirs.ids.includes(mine.ids[0])) || mine.paths.some((path) => theirs.paths.some((folder) => pathWithin(folder, path) || around(path, folder)));
  };
  let looking: Promise<Chosen> | undefined;
  /** One look for all that ask at the same time: a start may find many notes. */
  const chosenNow = (): Promise<Chosen> => (looking ??= chosen().finally(() => (looking = undefined)));

  /** Whether the chat is back, or a project or a chat works in the folder (`meets`). Without `also`, only by what is in memory:
   * that is where a choice made meanwhile is. */
  const userOf = (id: string, path: string): ((also?: Chosen) => Promise<'free' | 'used' | 'unclear'>) => {
    const known = new Map<string, Promise<Place>>();
    const place = (folder: string): Promise<Place> => known.get(folder) ?? known.set(folder, placeOf(folder)).get(folder)!;
    return async (also = { folders: [], unclear: false }) => {
      try {
        if (!(await absent(recordOf(id)))) return 'used';
        const own = await place(path);
        const inMemory = [...loaded()].flatMap((c) => (c.id === id || c.workingFolder === undefined ? [] : c.workingFolder));
        for (const folder of [...inMemory, ...also.folders, ...(await store.projects.checked()).map((project) => project.path)]) {
          if (await meets(own, await place(folder))) return 'used';
        }
        return also.unclear ? 'unclear' : 'free';
      } catch {
        return 'unclear';
      }
    };
  };

  /** Gives the folder its name back, or one beside it when somebody made another there meanwhile. False: it would not go. */
  const putBack = async (id: string, kind: Kind, note: Note): Promise<boolean> => {
    for (const to of [folderOf(id, kind), `${folderOf(id, kind)}-kept`]) {
      if ((await absent(to)) && (await retryBusy(() => rename(asideOf(id, kind, note), to)).then(() => true, () => false))) return true;
    }
    return false;
  };
  const setAside = async (path: string, aside: string): Promise<'done' | 'gone' | 'in use'> => {
    try {
      await rename(path, aside);
      return 'done';
    } catch (e) {
      return missing(e) ? 'gone' : 'in use';
    }
  };
  /** Takes the folder from its place. `aside`: it may be deleted there. `kept`: it is somebody's, or there is none. `asked`:
   * the person deleted the chat just now. */
  const take = async (id: string, kind: Kind, note: Note, asked: boolean): Promise<{ now: 'aside' | 'kept' | 'later'; state?: string | undefined }> => {
    const { at } = note;
    const [path, aside] = [folderOf(id, kind), asideOf(id, kind, note)];
    let state = note.seen[kind];
    /** Nothing was done in it since the deletion, nor since it was looked at first. */
    const same = async (folder: string): Promise<boolean> => {
      const now = await walks.run('', () => stateOf(folder, at, () => stopped));
      const fits = now !== undefined && (state === undefined || now === state);
      state ??= now;
      return fits;
    };
    const back = async () => ({ now: (await putBack(id, kind, note)) ? ('kept' as const) : ('later' as const), state });
    try {
      // Faber ended right after the rename.
      const moved = !(await absent(aside));
      if (!moved && (await absent(path))) return { now: 'kept' };
      const used = userOf(id, path);
      const by = await used(await chosenNow());
      // A clock that went back says nothing of what is newer.
      if (by === 'used' || (!asked && clock.now() < at)) return moved ? await back() : { now: 'kept' };
      if (by === 'unclear' || stopped) return { now: 'later', state };
      if (!moved) {
        let went = asked ? await setAside(path, aside) : 'in use';
        const until = performance.now() + limit;
        if (went === 'in use') {
          // Looked at in its place first, so that a folder somebody works in does not vanish for a moment.
          if (!(await same(path))) return { now: 'kept' };
          for (;;) {
            // Asked while its place still leads somewhere: a link or a network name does not lead to the renamed one.
            if ((await used()) === 'used') return { now: 'kept' };
            went = await setAside(path, aside);
            if (went !== 'in use') break;
            if (stopped || performance.now() + AGAIN >= until) return { now: 'later', state };
            await new Promise((resolve) => setTimeout(resolve, AGAIN));
          }
        }
        if (went === 'gone') return { now: 'kept' };
      }
      // Nobody writes in it by its old name any more: what was not done yet cannot be lost. Looked at also right after the
      // deletion, which was answered a moment ago: the person may have written there since.
      if ((await used()) !== 'free' || !(await same(aside))) return await back();
      return { now: 'aside' };
    } catch {
      return { now: 'later', state };
    }
  };

  const go = async (id: string, note: Note, wait: number, asked: boolean): Promise<void> => {
    const [there, aside, seen] = [[] as Kind[], [...note.aside], { ...note.seen }];
    for (const kind of note.there) {
      const { now, state } = await take(id, kind, note, asked);
      if (now === 'aside') aside.push(kind);
      else if (now === 'later') {
        there.push(kind);
        if (state) seen[kind] = state;
      } else if (!(await absent(folderOf(id, kind)))) log('a folder of a deleted conversation stays: somebody works there');
    }
    // Before anything in it goes: a half empty folder no longer says what was done in it.
    if (aside.length > note.aside.length) await write(id, { ...note, there, aside, seen });
    const before = async (): Promise<void> => {
      if (!(await absent(recordOf(id)))) throw BACK;
    };
    const left = stopped ? aside : (await Promise.all(aside.map((kind) => removeFolder(asideOf(id, kind, note), limit, false, before).then(() => [], async (e: unknown) => (e === BACK && (await putBack(id, kind, note)) ? [] : [kind]))))).flat();
    if (!there.length && !left.length) return drop(id);
    const rest = { ...note, there, aside: left, seen };
    // The first time also for the disk's own time of the deletion.
    if (asked || JSON.stringify(rest) !== JSON.stringify(note)) await write(id, rest);
    if (stopped) return;
    log('a folder of a deleted conversation stayed: it goes later');
    const again = (): void => {
      waiting.delete(id);
      begin(id, rest, 2 * wait, false);
    };
    const cancel = clock.after(wait, again);
    waiting.set(id, { cancel, now: () => (cancel(), again()) });
  };
  const begin = (id: string, note: Note, wait: number, asked: boolean): void => {
    const work = go(id, note, wait, asked).finally(() => {
      if (going.get(id) === work) going.delete(id);
    });
    going.set(id, work);
  };
  return {
    async leaving(id, chosen) {
      // One deleted before, which came back: what is left of its folder has its name again before this deletion begins.
      waiting.get(id)?.now();
      await going.get(id);
      waiting.get(id)?.cancel();
      waiting.delete(id);
      const there = await Promise.all(KINDS.map(async (kind) => {
        const path = folderOf(id, kind);
        const kept = (await absent(path)) || (chosen !== undefined && (await meets(await placeOf(path), await placeOf(chosen))));
        return kept ? [] : [kind];
      }));
      const note: Note = { at: clock.now(), there: there.flat(), aside: [], seen: {}, tag: newEpoch().slice(0, 12) };
      if (note.there.length) await write(id, note);
      // The time the disk gave the note: the clock may be some milliseconds beside the disk's, and then the last file its AI
      // wrote would look newer, or a page written at once older.
      const at = await lstat(noteOf(id)).then((own) => own.mtimeMs, () => note.at);
      return {
        go: () => {
          if (note.there.length) begin(id, { ...note, at }, LATER, true);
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
      for (const { cancel } of waiting.values()) cancel();
      await Promise.all(going.values());
    },
  };
};
