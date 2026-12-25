// The person's settings, in `settings.json`.
import { join } from 'node:path';
import { cleanPrograms, cleanReplyStyleText } from '../core/model.ts';
import type { Disk } from '../lib/files.ts';
import { newEpoch } from '../lib/ids.ts';
import type { KeyedMutex } from '../lib/mutex.ts';
import { type Codec, oneOf, opt, struct } from '../shared/codec/codec.ts';
import { settings as settingsCodec } from '../shared/codec/model.ts';
import type { ReplyStyle, Settings } from '../shared/model.ts';
import { type KeptFile, keptFile, readKept, writeKept } from './kept.ts';

/** How an older Faber said how long an answer should be. */
type Verbosity = 'default' | 'low' | 'medium' | 'high';
const STYLES: Readonly<Record<Verbosity, ReplyStyle>> = { low: 'short', high: 'explained', default: 'default', medium: 'default' };
const older = struct<{ verbosity?: Verbosity }>({ verbosity: opt(oneOf<Verbosity>('default', 'low', 'medium', 'high')) });
const file: Codec<{ settings: Settings; verbosity?: Verbosity }> = {
  read: (v, at) => ({ settings: settingsCodec.read(v, at), ...older.read(v, at) }),
  write: ({ settings }, to) => settingsCodec.write(settings, to),
};

/**
 * No file means the defaults, which give full access. A file that cannot be read or understood (a hand edit, or values a newer
 * Faber wrote) is never taken for that: Faber then asks before every change.
 */
export const settingsFile = (dataDir: string, disk: Disk, locks: KeyedMutex): Promise<KeptFile<Settings>> => {
  const path = join(dataDir, 'settings.json');
  /**
   * The epoch of the grants from when the file could not be read. It is the one in force until a save writes it: a file that
   * reads again later never brings back the grants given under its own.
   */
  let recovery: string | undefined;
  const inForce = (settings: Settings): Settings => (recovery === undefined ? settings : { ...settings, grantsEpoch: recovery, permissionsRevision: recovery });
  const write = (settings: Settings): Promise<void> => writeKept(disk, path, settingsCodec, settings);
  return keptFile<Settings>({
    path,
    locks,
    none: () => inForce({}),
    async read() {
      const found = await readKept(path, file);
      if (!found) return undefined;
      const { settings, verbosity } = found;
      if (verbosity) settings.replyStyle ??= STYLES[verbosity];
      if (settings.replyStyleText !== undefined) settings.replyStyleText = cleanReplyStyleText(settings.replyStyleText);
      // A list restored or edited on the disk is read as the screen would have saved it.
      if (settings.programsOutOfReach) settings.programsOutOfReach = cleanPrograms(settings.programsOutOfReach);
      const now = inForce(settings);
      // A disk that takes no writes leaves the older words there until the person's next save.
      if (verbosity) await write(now).catch(() => {});
      return now;
    },
    unreadable() {
      recovery ??= newEpoch();
      return inForce({ permissions: 'ask' });
    },
    overDamage: true,
    async write(settings) {
      await write(settings);
      recovery = undefined;
    },
  });
};
