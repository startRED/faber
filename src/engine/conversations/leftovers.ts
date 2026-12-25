// After the answer the original path may already belong to somebody else.
import { lstat, readdir, readFile, realpath, rename, stat } from 'node:fs/promises';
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
const isAside = (name: string): boolean => validId(/^\.faber-gone-(.+)-[0-9a-f]{12}$/.exec(name)?.[1] ?? '');
const IN_PLACE = 1_000;
const LIMIT = 10_000;

export interface Leftovers {
  remove(id: string, chosen?: string): Promise<void>;
  resume(): Promise<void>;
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
// File IDs also match paths through this PC's network shares.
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
  // A home folder used as a project would otherwise keep every chat under it.
  const meets = async (mine: Place, theirs: Place): Promise<boolean> => {
    const own = await (tops ??= Promise.all([dataDir, chatDir].map(placeOf)).then((both) => both.flatMap(({ paths }) => paths)));
    const around = (path: string, folder: string): boolean => pathWithin(path, folder) && !own.some((top) => pathWithin(path, top));
    return (mine.ids[0] && theirs.ids.includes(mine.ids[0])) || mine.paths.some((path) => theirs.paths.some((folder) => pathWithin(folder, path) || around(path, folder)));
  };
  let looking: Promise<Chosen> | undefined;
  const chosenNow = (): Promise<Chosen> => (looking ??= chosen().finally(() => (looking = undefined)));

  const inUse = async (path: string, id: string, own?: string): Promise<boolean> => {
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
  const later = (path: string, quiet = false): void => {
    work = work.then(async () => {
      if (stopped) return;
      await removeFolder(path, LIMIT, quiet).catch(() => log('a folder of a deleted conversation is not gone yet: the next start goes on'));
    });
  };
  const take = async (id: string, top: string, own?: string): Promise<void> => {
    const [path, aside] = [join(top, id), join(top, `${ASIDE}${id}-${newEpoch().slice(0, 12)}`)];
    if (await absent(path).catch(() => false)) return;
    try {
      await retryBusy(async () => {
        if (await inUse(path, id, own)) return log('a folder of a deleted conversation stays: somebody may work there');
        await rename(path, aside);
        later(aside);
      });
    } catch {
      await removeFolder(path, IN_PLACE, false, async () => {
        if (await inUse(path, id, own)) throw new Error('folder in use');
      }).catch(() => log('a folder of a deleted conversation was in use: what is left of it stays'));
    }
  };
  return {
    async remove(id, own) {
      await Promise.all([chatDir, attached].map((top) => take(id, top, own)));
    },
    async resume() {
      for (const top of [chatDir, attached]) {
        if (stopped) return;
        const names = await readdir(top).catch(() => []);
        if (stopped) return;
        for (const name of names) if (isAside(name)) later(join(top, name), true);
      }
    },
    async stop() {
      stopped = true;
      await work;
    },
  };
};
