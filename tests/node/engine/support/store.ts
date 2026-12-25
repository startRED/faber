// A store over files for the engine's own tests, behind the contract: the conversations are the real ones of src/store, the
// small files are read and written whole. It goes once src/store answers the contract by itself.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Kept, KeptByProject, Store } from '../../../../src/contract/store.ts';
import { realDisk, replaceFile } from '../../../../src/lib/files.ts';
import { keyedMutex } from '../../../../src/lib/mutex.ts';
import type { Codec } from '../../../../src/shared/codec/codec.ts';
import { decode, encode } from '../../../../src/shared/codec/json.ts';
import { settings } from '../../../../src/shared/codec/model.ts';
import type { ChatGroup } from '../../../../src/shared/store.ts';
import type { Project, Summary } from '../../../../src/shared/model.ts';
import { openStore } from '../../../../src/store/store.ts';

export const standInStore = async (dataDir: string): Promise<Store> => {
  const files = openStore(dataDir);
  const locks = keyedMutex();
  const text = (name: string): Promise<string | null> => readFile(join(dataDir, name), 'utf8').catch(() => null);
  const kept = async <T>(name: string, none: T, codec?: Codec<T>): Promise<Kept<T>> => {
    const saved = await text(name);
    let now = saved === null ? none : codec ? decode(codec, saved) : (JSON.parse(saved) as T);
    return {
      now: () => now,
      change: (change) =>
        locks.run(name, async () => {
          const next = change(now);
          await replaceFile(realDisk, join(dataDir, name), Buffer.from(codec ? encode(codec, next) : JSON.stringify(next)));
          return (now = next);
        }),
    };
  };
  let rows: readonly Summary[] = await files.list();
  const byProject = <T>(none: T): KeptByProject<T> => ({ read: async () => none, change: async (_project, change) => change(none) });
  return {
    dataDir,
    settings: await kept('settings.json', {}, settings),
    projects: await kept<readonly Project[]>('projects.json', []),
    groups: await kept<readonly ChatGroup[]>('chat-groups.json', []),
    recents: await kept('recents.json', {} as never),
    ownServers: await kept('own-servers.json', [] as never),
    localModels: await kept('local-models.json', {} as never),
    ledger: await kept('ledger.json', {} as never),
    learned: await kept('learned.json', {} as never),
    lessons: byProject([]),
    decisions: byProject([]),
    conversations: {
      list: () => rows,
      async keepList(now) {
        await files.keepList(now);
      },
      exists: (id) => rows.some((row) => row.id === id),
      async read(id) {
        const found = await files.getAsOf(id);
        const [length, modified] = (found?.version ?? '0:0').split(':');
        return found ? { conversation: found.conversation, version: { length: Number(length), modifiedNs: BigInt(modified ?? 0) } } : null;
      },
      head: async (id) => (await files.head(id)) ?? null,
      current: (id, version) => files.still(id, `${version.length}:${version.modifiedNs}`),
      async write(conversation) {
        await files.saveChecked(conversation);
        rows = await files.list();
      },
      async remove(id) {
        await files.removeChecked(id);
        rows = await files.list();
      },
      page: async () => null,
      headers: async () => null,
      search: async () => [],
      branches: () => [],
      damaged: (id) => files.damaged(id) as never,
      removeDamaged: (id) => files.removeDamaged(id) as never,
      temporaryIds: () => files.temporaryIds(),
    },
    readJson: async (name) => JSON.parse((await text(name)) ?? 'null') as unknown,
    writeJson: (name, value) => locks.run(name, () => replaceFile(realDisk, join(dataDir, name), Buffer.from(JSON.stringify(value)))),
    settled: async () => {},
  };
};
