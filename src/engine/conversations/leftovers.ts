// The folders of deleted conversations: the one its AI worked in among the chats, and what was attached to it. Before the
// deletion is answered each is renamed to a name only Faber uses, and goes from there in the background: what somebody puts at
// the old place later is out of reach. One that cannot be renamed, because something in it is in use, loses what will go at its
// place, also before the answer; the rest stays for good. A folder that a project or another chat works in stays whole.
import { lstat, readdir, readFile, realpath, rename, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import type { Services } from '../../contract/ports.ts';
import type { Conversation } from '../../shared/model.ts';
import { inBatches } from '../../lib/batch.ts';
import { missing, retryBusy } from '../../lib/files.ts';
import { newEpoch, validId } from '../../lib/ids.ts';
import { pathWithin } from '../../projects/project/git.ts';
import { ancestors } from '../../store/permissions/path.ts';
import { removeFolder } from '../../store/removal.ts';

const ASIDE = '.faber-gone-';
/** Only a name with the random end is Faber's: a folder that is merely called like one is not touched. */
const isAside = (name: string): boolean => validId(/^\.faber-gone-(.+)-[0-9a-f]{12}$/.exec(name)?.[1] ?? '');
/** What earlier builds wrote about a deletion under way. Only the note goes: nobody knows what was done in the folder since. */
const isOldNote = (name: string): boolean => validId(/^\.removing-(.+?)(?:\.[0-9a-f]{12}\.tmp)?$/.exec(name)?.[1] ?? '');
/** How long a folder that cannot be renamed is tried for at its place, while the person waits for the answer. */
const IN_PLACE = 1_000;
/** How long a renamed one is tried for. The next start tries again. */
const LIMIT = 10_000;

export interface Leftovers {
  /** Called once the record is gone, and awaited before the deletion is answered. `chosen`: the folder the person chose for it,
   * whose files stay also when it is one of these. Never throws. */
  remove(id: string, chosen?: string): Promise<void>;
  /** Removes the renamed folders an earlier run left, in the background. */
  resume(): Promise<void>;
  /** Faber closes, and the removals with it (src/store/removal.ts). */
  stop(): Promise<void>;
}
export interface LeftoverNeeds extends Pick<Services, 'dataDir' | 'chatDir' | 'log'> {
  readonly store: { readonly projects: Pick<Services['store']['projects'], 'checked'>; readonly conversations: Pick<Services['store']['conversations'], 'head'> };
}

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

/** `loaded`: the conversations in memory, which may work in a folder their file does not name yet. */
export const leftoversOf = ({ dataDir, chatDir, log, store }: LeftoverNeeds, loaded: () => Iterable<Pick<Conversation, 'id' | 'workingFolder'>>): Leftovers => {
  const [attached, records] = [join(dataDir, 'attachments'), join(dataDir, 'conversations')];
  const recordOf = (id: string): string => join(records, `${id}.json`);
  let stopped = false;

  /** The folders the saved conversations chose. `unclear`: one of them cannot say. */
  const chosen = async (): Promise<Chosen> => {
    const names = await readdir(records).catch((e: unknown) => (missing(e) ? [] : undefined));
    let unclear = names === undefined;
    const found = await inBatches(names ?? [], async (name) => {
      const id = name.endsWith('.json') ? name.slice(0, -'.json'.length) : '';
      if (!validId(id)) return [];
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
  /** One look for all that ask at the same time: many chats may be deleted together. */
  const chosenNow = (): Promise<Chosen> => (looking ??= chosen().finally(() => (looking = undefined)));

  /** Whether somebody works in the folder (`meets`), also when that cannot be told. */
  const inUse = async (path: string, id?: string, own?: string): Promise<boolean> => {
    try {
      const [mine, saved, projects] = [await placeOf(path), await chosenNow(), await store.projects.checked()];
      const inMemory = [...loaded()].flatMap((c) => (c.id === id ? [] : (c.workingFolder ?? [])));
      for (const folder of new Set([own ?? [], inMemory, saved.folders, projects.map((project) => project.path)].flat())) {
        if (await meets(mine, await placeOf(folder))) return true;
      }
      return saved.unclear;
    } catch {
      return true;
    }
  };

  let work = Promise.resolve();
  /** One folder at a time: the disk is for what the person does. */
  const later = (path: string, stays?: () => Promise<boolean>): void => {
    work = work.then(async () => {
      if (stopped || (await stays?.()) || stopped) return;
      await removeFolder(path, LIMIT).catch(() => log('a folder of a deleted conversation is not gone yet: the next start goes on'));
    });
  };
  const take = async (id: string, top: string, own?: string): Promise<void> => {
    const [path, aside] = [join(top, id), join(top, `${ASIDE}${id}-${newEpoch().slice(0, 12)}`)];
    if (await absent(path).catch(() => false)) return;
    if (await inUse(path, id, own)) return log('a folder of a deleted conversation stays: somebody may work there');
    if (await retryBusy(() => rename(path, aside)).then(() => true, () => false)) return later(aside);
    await removeFolder(path, IN_PLACE).catch(() => log('a folder of a deleted conversation was in use: what is left of it stays'));
  };
  return {
    async remove(id, own) {
      await Promise.all([chatDir, attached].map((top) => take(id, top, own)));
    },
    async resume() {
      for (const name of await readdir(attached).catch(() => [])) if (isOldNote(name)) await unlink(join(attached, name)).catch(() => {});
      for (const top of [chatDir, attached]) {
        for (const name of await readdir(top).catch(() => [])) if (isAside(name)) later(join(top, name), () => inUse(join(top, name)));
      }
    },
    async stop() {
      stopped = true;
      await work;
    },
  };
};
