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
    // An engine may be several programs, one started by the other.
    const pids = new Set([served.child.pid, ...served.child.tree.members().map(({ pid }) => pid)]);
    const read = async () => {
      const processes = (await s.native.processes().catch(() => [])).filter(({ pid }) => pids.has(pid));
      return processes.length > 0 && { at: s.clock.steady(), cpu: processes.reduce((sum, { cpu }) => sum + cpu, 0) / TICKS_PER_MS, processes };
    };
    const card = async () => {
      const all = await Promise.all([...pids].map(async (pid) => ({ pid, use: await s.native.cardUse(pid, LOOK_MS).catch(() => null) })));
      const uses = all.flatMap(({ pid, use }) => (use ? [{ pid, ...use }] : []));
      return uses.length > 0 ? {
        percent: Math.min(uses.reduce((sum, { percent }) => sum + percent, 0), 100),
        memory: uses.reduce((sum, { memory }) => sum + memory, 0),
        shared: new Map(uses.map(({ pid, shared }) => [pid, shared])),
      } : null;
    };
    const before = await read();
    if (!before) return null;
    // Its wait is the time between the two readings of the processor.
    const [used] = await Promise.all([card(), wait(LOOK_MS)]);
    const after = await read();
    // A number may be given to another program once its process ended.
    const same = (list: { pid: number; created: bigint }[]): string => list.map(({ pid, created }) => `${pid} ${created}`).sort().join();
    if (!after || same(after.processes) !== same(before.processes)) return null;
    // Not the private bytes alone: the part of a model the card reads from memory is shared with it (14 of 15 GB, measured 2026-12-31).
    const memory = await s.native.heldBytes(after.processes).catch(() => after.processes.map(({ privateBytes }) => privateBytes));
    // Neither changes while Faber runs.
    cards ??= s.native.graphicsCards().then((all) => all.map((card) => card.totalMb * MB), () => []);
    const total = used ? cardTotal(used.memory, await cards) : 0;
    return {
      id: served.model.id,
      processor: share(before.cpu, after.cpu, after.at - before.at, os.availableParallelism()),
      // What is held for the card is inside the program's count until Windows trims that, and in memory all the same: the larger is true.
      memory: memory.reduce((sum, bytes, at) => sum + Math.max(bytes, used?.shared.get(after.processes[at]!.pid) ?? 0), 0),
      memoryTotal: os.totalmem(),
      ...(used && total > 0 && { card: { percent: used.percent, memory: Math.min(used.memory, total), memoryTotal: total } }),
    };
  };
};
