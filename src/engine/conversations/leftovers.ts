// The folders of deleted conversations: the one its AI worked in among the chats, and what was attached to it. One that is
// large or in use outlasts the deletion, so a note beside the attachments says it is going, and what is left goes later: in
// this run, or from the next start on.
import { existsSync } from 'node:fs';
import { lstat, mkdir, readdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Services } from '../../contract/ports.ts';
import { missing } from '../../lib/files.ts';
import { validId } from '../../lib/ids.ts';
import { removeFolder } from '../../store/removal.ts';

const NOTE = '.removing-';
/** How long a folder in use is tried for at a time: what the AI started there may take a moment to end. */
const LIMIT = 10_000;
/** How long after a try that left something the next one comes. Twice as long each time: a dev server may hold it for hours. */
const LATER = 10 * 60_000;

export interface Leftovers {
  /** The conversation was just deleted. */
  remove(id: string): void;
  /** Goes on with what an earlier run left. */
  resume(): Promise<void>;
  /** Faber closes, and the removals with it (src/store/removal.ts). */
  stop(): Promise<void>;
}
export const leftoversOf = ({ dataDir, chatDir, clock, log }: Pick<Services, 'dataDir' | 'chatDir' | 'clock' | 'log'>, limit = LIMIT): Leftovers => {
  const attached = join(dataDir, 'attachments');
  const going = new Set<Promise<void>>();
  const waiting = new Set<() => void>();
  let stopped = false;

  const go = async (id: string, wait: number): Promise<void> => {
    const note = join(attached, `${NOTE}${id}`);
    const folders = [join(chatDir, id), join(attached, id)];
    const done = (): Promise<void> => unlink(note).catch(() => {});
    // Its file may have come back since the note (a backup, a sync tool): the folders are its own again.
    if (existsSync(join(dataDir, 'conversations', `${id}.json`))) return done();
    const there = await Promise.all(folders.map((folder) => lstat(folder).then(() => true, (e: unknown) => !missing(e))));
    if (!there.includes(true)) return done();
    // Without room for it the folders go all the same, only not in a later run.
    await mkdir(attached, { recursive: true }).then(() => writeFile(note, '')).catch(() => {});
    const left = (await Promise.allSettled(folders.map((folder) => removeFolder(folder, limit)))).some(({ status }) => status === 'rejected');
    if (!left) return done();
    if (stopped) return;
    log('a folder of a deleted conversation stayed: it goes later');
    const cancel = clock.after(wait, () => {
      waiting.delete(cancel);
      begin(id, 2 * wait);
    });
    waiting.add(cancel);
  };
  const begin = (id: string, wait = LATER): void => {
    const work = go(id, wait).finally(() => going.delete(work));
    going.add(work);
  };
  return {
    remove: (id) => begin(id),
    async resume() {
      for (const name of await readdir(attached).catch(() => [])) {
        const id = name.startsWith(NOTE) ? name.slice(NOTE.length) : '';
        if (validId(id) && !stopped) begin(id);
      }
    },
    async stop() {
      stopped = true;
      for (const cancel of waiting) cancel();
      await Promise.all(going);
    },
  };
};
