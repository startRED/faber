// The person's settings, in `settings.json`.
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { cleanPrograms, cleanReplyStyleText } from '../core/model.ts';
import type { Disk } from '../lib/files.ts';
import { newEpoch } from '../lib/ids.ts';
import type { KeyedMutex } from '../lib/mutex.ts';
import { type Codec, oneOf, opt, struct } from '../shared/codec/codec.ts';
import { settings as settingsCodec } from '../shared/codec/model.ts';
import type { ReplyStyle, Settings } from '../shared/model.ts';
import { type KeptFile, keptFile, readKept, setAside, writeKept } from './kept.ts';

/** How an older Faber said how long an answer should be. */
type Verbosity = 'default' | 'low' | 'medium' | 'high';
const STYLES: Readonly<Record<Verbosity, ReplyStyle>> = { low: 'short', high: 'explained', default: 'default', medium: 'default' };
const older = struct<{ verbosity?: Verbosity }>({ verbosity: opt(oneOf<Verbosity>('default', 'low', 'medium', 'high')) });
const file: Codec<{ settings: Settings; verbosity?: Verbosity }> = {
  read(v, at) {
    // A field this Faber does not know stays, but not the one it replaced.
    const { verbosity: _, ...settings } = settingsCodec.read(v, at) as Settings & { verbosity?: unknown };
    return { settings, ...older.read(v, at) };
  },
  write: ({ settings }, to) => settingsCodec.write(settings, to),
};

/** Asks before every change, unless it was stricter already. */
const cautious = (settings: Settings): Settings => ({ ...settings, permissions: settings.permissions === 'plan' ? 'plan' : 'ask' });

/**
 * No file means the defaults, which give full access, but only when there never was one in this run. A file that cannot be
 * read or understood (a hand edit, or values a newer Faber wrote) is never taken for that: Faber then asks before every change.
 */
export const settingsFile = (dataDir: string, disk: Disk, locks: KeyedMutex): Promise<KeptFile<Settings>> => {
  const path = join(dataDir, 'settings.json');
  /**
   * The epoch of the grants from when the file could not be read. It is the one in force until a save writes it: a file that
   * reads again later never brings back the grants given under its own.
   */
  let recovery: string | undefined;
  /** What the file last said. With it, a file that is gone is one that disappeared, and says nothing about the defaults. */
  let last: Settings | undefined;
  const inForce = (settings: Settings): Settings => (recovery === undefined ? settings : { ...settings, grantsEpoch: recovery, permissionsRevision: recovery });
  const write = (settings: Settings): Promise<void> => writeKept(disk, path, settingsCodec, settings);
  return keptFile<Settings>({
    path,
    locks,
    none: () => inForce({}),
    async read() {
      const found = await readKept(path, file);
      if (!found) {
        if (!last) return undefined;
        recovery ??= newEpoch();
        return inForce(cautious(last));
      }
      const { settings, verbosity } = found;
      if (verbosity) settings.replyStyle ??= STYLES[verbosity];
      if (settings.replyStyleText !== undefined) settings.replyStyleText = cleanReplyStyleText(settings.replyStyleText);
      // A list restored or edited on the disk is read as the screen would have saved it.
      if (settings.programsOutOfReach) settings.programsOutOfReach = cleanPrograms(settings.programsOutOfReach);
      last = settings;
      const now = inForce(settings);
      // A disk that takes no writes leaves the older words there until the person's next save.
      if (verbosity) await write(now).catch(() => {});
      return now;
    },
    unreadable() {
      recovery ??= newEpoch();
      last ??= { permissions: 'ask' };
      return inForce({ permissions: 'ask' });
    },
    meanwhile(settings) {
      if (settings.permissions === 'ask' || settings.permissions === 'plan') return undefined;
      const epoch = newEpoch();
      return { ...cautious(settings), grantsEpoch: epoch, permissionsRevision: epoch, seeOtherWindows: false, faberTrust: false };
    },
    // The person's own words: names, blocked sites. A copy for each time the file was damaged, by the time it was written.
    overDamage: async () => setAside(disk, path, `${path}.${Math.floor((await stat(path)).mtimeMs)}.damaged`),
    async write(settings) {
      await write(settings);
      last = settings;
      recovery = undefined;
    },
  });
};
