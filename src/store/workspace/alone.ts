// The chats' folder for one engine. Every Faber since 2.0 opens the folder's record at its start and lets nobody write there
// meanwhile, before it opens any data: while this engine has the record open for writing, no other gets that far, whoever has
// the window's place (src/desktop/older.ts), whatever the session and however the data folder was named.
import { join } from 'node:path';
import { retryBusy } from '../../lib/files.ts';
import { type Closable, lockFile, NativeError } from '../../native/index.ts';
import { IN_USE } from '../budget.ts';
import { fault, isFault } from '../fault.ts';
import { open, RECORD } from './relocation.ts';

/** ERROR_SHARING_VIOLATION: another has it open in a way that leaves us out. */
const refused = (e: unknown): boolean => e instanceof NativeError && e.osCode === 32;

/**
 * `open`, with the record held until `close` or the end of the process. A start writes the record at most once, before it is
 * held here, and no engine replaces it afterwards, so the file held stays the one in the folder. An engine that has the folder is
 * waited for `withinMs`, or until `quit`.
 */
export const openAlone = async (dataDir: string, destination: string, withinMs = 0, quit?: AbortSignal): Promise<{ path: string; held: { close(): void } }> => {
  const record = join(dataDir, RECORD);
  const alone = async (): Promise<Closable> => {
    const lock = await lockFile(record);
    if (!lock) throw fault('write', IN_USE);
    return lock;
  };
  // An engine that is just closing lets go in a moment.
  const once = () => retryBusy(async () => {
    const { path, held } = await open(dataDir, destination).catch(async (e: unknown) => {
      // Refused because another holds the record, or for a reason of its own?
      if (refused(e)) (await alone()).close();
      throw e;
    });
    try {
      const lock = await alone();
      return { path, held: { close: () => { lock.close(); held.close(); } } };
    } catch (e) {
      held.close();
      throw e;
    }
  }, { when: (e) => isFault(e, 'write') || refused(e) });
  for (const until = performance.now() + withinMs; ; ) {
    try {
      return await once();
    } catch (e) {
      if (!isFault(e, 'write') || performance.now() >= until || quit?.aborted) throw e;
    }
  }
};
