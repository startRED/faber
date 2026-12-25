// The person's trust in a project's own settings files: per project, each file and the hashes of the contents they trusted.
// Kept with Faber's other records of the person's decisions, where no agent and no repository can write.
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { type Disk, readJson, realDisk, replaceFile, writeFault } from '../lib/files.ts';
import { keyedMutex } from '../lib/mutex.ts';
import { type Codec, list, map, str } from '../shared/codec/codec.ts';
import { encodePretty } from '../shared/codec/json.ts';

/** File name to the hashes of its trusted contents, the oldest first. */
export type TrustedFiles = Record<string, string[]>;
/** Contents trusted per file: a separate copy of the project made a few versions ago still finds its own. */
const HASHES = 8;
const all = map(map(list(str)) as Codec<TrustedFiles>) as Codec<Record<string, TrustedFiles>>;
const own = <T>(table: Record<string, T>, name: string): T | undefined => (Object.hasOwn(table, name) ? table[name] : undefined);

export interface SettingsTrust {
  /** Reads when the answer is called, not before. A missing or damaged record trusts nothing. */
  settingsTrustReader(project: string): () => Promise<TrustedFiles>;
  /** Throws when it was not saved: trust is never reported as kept by a failed write, and a damaged record is not replaced. */
  trustSettings(project: string, files: Iterable<readonly [file: string, hash: string]>): Promise<void>;
}

export function settingsTrust(dataDir: string, disk: Disk = realDisk): SettingsTrust {
  const path = join(dataDir, 'faber-trust', 'settings-trust.json');
  const one = keyedMutex();
  return {
    settingsTrustReader: (project) => async () => {
      const kept = await readJson(path, all).catch(() => undefined);
      return (kept && own(kept, project)) ?? {};
    },
    trustSettings: (project, files) =>
      one.run(path, async () => {
        const kept = new Map(Object.entries((await readJson(path, all)) ?? {}));
        const record = new Map(Object.entries(kept.get(project) ?? {}));
        for (const [file, hash] of files) record.set(file, [...(record.get(file) ?? []).filter((old) => old !== hash), hash].slice(-HASHES));
        kept.set(project, Object.fromEntries(record));
        await mkdir(dirname(path), { recursive: true }).catch((error: unknown) => {
          throw writeFault(error);
        });
        await replaceFile(disk, path, encodePretty(all, Object.fromEntries(kept)));
      }),
  };
}
