// The app server's process: any driver's process, and what is still running in the tree that every conversation shares.
import type { NativeChild } from '../../native/types.ts';
import type { Timers } from '../runner.ts';
import { driverProcess } from '../native_process.ts';
import { type DriverProcess, WriteError } from '../process.ts';

/** `torn`: some bytes may have gone out, so nothing written after them can be trusted. */
export type Written = 'ok' | 'failed' | 'torn';

/** The process tree the server owns: what tells whether a command it started is still running. */
export interface OwnedTree {
  /** Throws when the list cannot be trusted. */
  descendants(): readonly unknown[];
  /** Only where terminals leave the server's group (Unix): processes seen before outside it. */
  externalDescendants?(): readonly unknown[];
  /** Whether every process of a tree already told to end is gone. Asks only, never ends anything. */
  confirmStopped(): boolean;
}
export interface ServerProcess extends DriverProcess {
  /** Absent for a replayed recording: nothing stands behind the pipes. */
  readonly tree?: OwnedTree;
}

/** The server over a child of `src/native`. */
export const nativeServer = (child: NativeChild): ServerProcess => {
  const process = driverProcess(child);
  const tree: OwnedTree = {
    descendants: () => process.descendants?.() ?? [],
    confirmStopped: () => child.tree.retired || child.tree.activeCount() === 0,
  };
  return { ...process, tree };
};

const WRITE_LIMIT_MS = 30_000;
/** Writes one line. One that gave up leaves the stream untrustworthy, even if no progress was seen. */
export const writeLine = async (process: DriverProcess, line: string, timers: Pick<Timers, 'after'>): Promise<Written> => {
  let cancel = (): void => {};
  const late = new Promise<Written>((resolve) => (cancel = timers.after(WRITE_LIMIT_MS, () => resolve('torn'))));
  const written = process.stdin.write(line).then(
    (): Written => 'ok',
    (error: unknown): Written => (error instanceof WriteError && !error.torn ? 'failed' : 'torn'),
  );
  const result = await Promise.race([written, late]);
  cancel();
  return result;
};
