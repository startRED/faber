// The lock a move and its recovery need: a file lock the first engine's `File::try_lock` also meets (start.lock).
import * as native from '../../native/index.ts';
import type { Hold } from './storage_move.ts';

/** contract-request: `lockFile` of the native addon (lane native): the lock, or null while another process holds it. */
type Locks = { lockFile?: (path: string) => Promise<{ close(): void } | null> };
const RETRY = 100;

/** Until the addon has the lock nothing is moved or recovered: the data stays where it is. */
export const storageHold: Hold = async (lockFile, withinMs) => {
  const lock = (native as Locks).lockFile;
  if (!lock) return undefined;
  for (const until = performance.now() + withinMs; ; ) {
    const held = await lock(lockFile);
    if (held) return held;
    if (performance.now() >= until) return undefined;
    await new Promise((next) => setTimeout(next, RETRY));
  }
};
