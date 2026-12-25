// When new automatic work may start. What already runs is never capped or stopped here.
import type { Snapshot } from '../../store/worker_memory.ts';

/** What stays free for the person. */
const KEPT_FREE = 2 * 1024 ** 3;

/** Faber's processes use less than half of the memory, and enough of it is free. A reading that cannot be true has no room. */
export const fits = ({ used, total, available }: Snapshot): boolean => total > 0 && available <= total && available >= KEPT_FREE && used < total / 2;
