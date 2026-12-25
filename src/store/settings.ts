// `settings.json`, which says what an AI may do without asking. A missing file is the defaults (full access). One that cannot
// be read or understood (a hand edit, a number out of range, values a newer build wrote) is never read as that: Faber then asks
// before every change, and no earlier grant counts.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type Disk, missing, realDisk, replaceFile } from '../lib/files.ts';
import { newEpoch } from '../lib/ids.ts';
import { keyedMutex } from '../lib/mutex.ts';
import { cleanPrograms, cleanReplyStyleText } from '../core/model.ts';
import { type Codec, oneOf, orNull } from '../shared/codec/codec.ts';
import { decode, encodePretty } from '../shared/codec/json.ts';
import { settings as settingsCodec } from '../shared/codec/model.ts';
import type { ReplyStyle, Settings } from '../shared/model.ts';
import { utf8 } from './fault.ts';

/** A setting of older versions, read once and written back as the reply style. */
const verbosity = orNull(oneOf('default', 'low', 'medium', 'high'));
const STYLE: Record<'default' | 'low' | 'medium' | 'high', ReplyStyle> = { default: 'default', low: 'short', medium: 'default', high: 'explained' };
interface Read {
  settings: Settings;
  migrated: boolean;
}
const file: Codec<Read> = {
  read(value, at) {
    const settings = settingsCodec.read(value, at);
    const old = verbosity.read((value as Record<string, unknown>).verbosity, 'verbosity');
    if (old) settings.replyStyle ??= STYLE[old];
    return { settings, migrated: old !== null };
  },
  write: ({ settings }, to) => settingsCodec.write(settings, to),
};

/** Whether an object of this JSON text says one of its own fields twice. JavaScript believes the last; serde refused the file,
 * and `permissions` said twice must not be a way to full access. */
export function saysTwice(json: string): boolean {
  const names = new Set<string>();
  let depth = 0;
  for (const [token, name] of json.matchAll(/("[^"\\]*(?:\\.[^"\\]*)*")\s*:|"[^"\\]*(?:\\.[^"\\]*)*"|[{}[\]]/g)) {
    if (token === '{' || token === '[') depth++;
    else if (token === '}' || token === ']') depth--;
    else if (name !== undefined && depth === 1) {
      const read = JSON.parse(name) as string;
      if (names.has(read)) return true;
      names.add(read);
    }
  }
  return false;
}

/** The file as this version understands it, or null: whatever the reason, not knowing the answer is no permission. */
async function understood(path: string): Promise<Read | null> {
  try {
    const text = utf8(await readFile(path));
    return saysTwice(text) ? null : decode(file, text);
  } catch (error) {
    return missing(error) ? { settings: {}, migrated: false } : null;
  }
}

export interface SettingsFile {
  settings(): Promise<Settings>;
  saveSettings(settings: Settings): Promise<void>;
}

export function settingsFile(dataDir: string, disk: Disk = realDisk): SettingsFile {
  const path = join(dataDir, 'settings.json');
  const one = keyedMutex();
  /** The epoch in force since an unreadable file was found, until a save puts it on the disk. */
  let recovery: string | null = null;
  const write = (settings: Settings): Promise<void> => replaceFile(disk, path, encodePretty(settingsCodec, settings));
  return {
    settings: () =>
      one.run(path, async () => {
        const read = await understood(path);
        if (!read) {
          recovery ??= newEpoch();
          return { permissions: 'ask', grantsEpoch: recovery, permissionsRevision: recovery };
        }
        const { settings, migrated } = read;
        if (settings.replyStyleText !== undefined) settings.replyStyleText = cleanReplyStyleText(settings.replyStyleText);
        // A list restored or edited on the disk is read as the screen would have saved it.
        if (settings.programsOutOfReach) settings.programsOutOfReach = cleanPrograms(settings.programsOutOfReach);
        if (recovery !== null) Object.assign(settings, { grantsEpoch: recovery, permissionsRevision: recovery });
        // A read-only disk may leave the rewrite to the person's next save.
        if (migrated) await write(settings).catch(() => {});
        return settings;
      }),
    saveSettings: (settings) =>
      one.run(path, async () => {
        await write(settings);
        // The epoch in force is on the disk now.
        recovery = null;
      }),
  };
}
