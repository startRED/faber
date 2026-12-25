// What the model on this PC uses of it now: processor, memory and graphics card. Nothing watches by itself; the screen asks
// while a person looks at the numbers, and each answer is a look of its own that keeps nothing.
// Cost: two readings of the process and its card's counters half a second apart.
import os from 'node:os';
import type { Services } from '../../contract/ports.ts';
import type { LocalUse } from '../../shared/engine.ts';
import type { LocalServer } from './server.ts';

/** How long each look lasts: a share of time needs two moments to compare. */
const LOOK_MS = 500;
const TICKS_PER_MS = 10_000;
const MB = 1024 * 1024;

/** The share of the whole processor a process had between two readings of its processor time, all in milliseconds. */
export const share = (before: number, after: number, between: number, threads: number): number => {
  const whole = between * threads;
  return whole <= 0 ? 0 : Math.min((Math.max(after - before, 0) / whole) * 100, 100);
};
/** The memory to hold a program's against: the largest card's, or all of them together when it holds more than fits in one. */
export const cardTotal = (held: number, cards: readonly number[]): number => {
  const largest = Math.max(0, ...cards);
  return held <= largest ? largest : cards.reduce((sum, card) => sum + card, 0);
};

/** What the loaded model uses of this PC now; null while none is loaded, or when its process ended meanwhile. */
export const localUse = (s: Services, server: LocalServer, wait: (ms: number) => Promise<unknown>) => {
  let cards: Promise<number[]> | undefined;
  return async (): Promise<LocalUse | null> => {
    const served = server.current();
    if (!served?.child) return null;
    const { pid } = served.child;
    const read = async () => {
      const found = (await s.native.processes().catch(() => [])).find((process) => process.pid === pid);
      return found && { at: s.clock.steady(), cpu: found.cpu / TICKS_PER_MS, process: found };
    };
    const before = await read();
    if (!before) return null;
    // Its wait is the time between the two readings of the processor.
    const [used] = await Promise.all([s.native.cardUse(pid, LOOK_MS).catch(() => null), wait(LOOK_MS)]);
    const after = await read();
    // A number may be given to another program once its process ended.
    if (after?.process.created !== before.process.created) return null;
    const [memory] = await s.native.residentBytes([after.process]).catch(() => [after.process.privateBytes]);
    // Neither changes while Faber runs.
    cards ??= s.native.graphicsCards().then((all) => all.map((card) => card.totalMb * MB), () => []);
    const total = used ? cardTotal(used.memory, await cards) : 0;
    return {
      id: served.model.id,
      processor: share(before.cpu, after.cpu, after.at - before.at, os.availableParallelism()),
      memory: memory ?? 0,
      memoryTotal: os.totalmem(),
      ...(used && total > 0 && { card: { percent: used.percent, memory: Math.min(used.memory, total), memoryTotal: total } }),
    };
  };
};
