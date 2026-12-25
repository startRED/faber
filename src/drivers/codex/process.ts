// The app server's process: any driver's process, whose tree every conversation shares.
import type { Timers } from '../runner.ts';
import { type DriverProcess, WriteError } from '../process.ts';

/** `torn`: some bytes may have gone out, so nothing written after them can be trusted. */
export type Written = 'ok' | 'failed' | 'torn';

export interface ServerProcess extends DriverProcess {
  /** Only where terminals leave the server's group (Unix): processes seen before outside it. */
  readonly externalDescendants?: () => readonly unknown[];
}
/** Whether every process of a tree already told to end is gone. Asks only, never ends anything. */
export const treeGone = ({ tree }: ServerProcess): boolean => tree !== undefined && (tree.retired || tree.activeCount() === 0);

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
