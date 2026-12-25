// Read-only memory samples for the CLI trees Faber owns.
import { freemem, totalmem } from 'node:os';
import type { ProcessApi, ProcessIdentity, ProcessTree } from '../native/index.ts';

export interface Snapshot {
  /**
   * Windows private working set, or macOS/Linux resident bytes (shared pages may count once per process); not committed
   * bytes or a prediction of future growth.
   */
  used: number;
  total: number;
  available: number;
}

/** The memory of exact processes, and the machine's. */
export interface Reading {
  processes: readonly (readonly [ProcessIdentity, number])[];
  total: number;
  available: number;
}
export type Read = (members: readonly ProcessIdentity[]) => Promise<Reading>;

const keyOf = ({ pid, created }: ProcessIdentity): string => `${pid}:${created}`;

/** The system's own counters, for `Registry`. */
export const systemReading =
  (native: Pick<ProcessApi, 'residentBytes' | 'processes'>): Read =>
  async (members) => {
    const unique = [...new Map(members.map((m) => [keyOf(m), m])).values()];
    let processes: [ProcessIdentity, number][];
    try {
      const bytes = unique.length ? await native.residentBytes(unique) : [];
      processes = unique.map((m, i) => [m, bytes[i]!]);
    } catch (e) {
      // Older Windows builds lack per-process private resident counters.
      if (process.platform !== 'win32') throw e;
      processes = (await native.processes()).map((p) => [p, p.privateBytes]);
    }
    return { processes, total: totalmem(), available: freemem() };
  };

/** Joins a reading only to exact identities: a missing or reused process, or a sum out of range, is no sample at all. */
export const sampleMembers = (members: readonly ProcessIdentity[], { processes, total, available }: Reading): Snapshot => {
  if (total === 0 || available > total) throw new Error('system memory reading is unavailable');
  const memory = new Map(processes.map(([identity, bytes]) => [keyOf(identity), bytes]));
  let used = 0;
  for (const key of new Set(members.map(keyOf))) {
    const bytes = memory.get(key);
    if (bytes === undefined) throw new Error('owned process memory reading is unavailable');
    used += bytes;
    if (!Number.isSafeInteger(used)) throw new Error('owned process memory total overflowed');
  }
  return { used, total, available };
};

/** What a sample needs of a tree: it never ends one. */
export type OwnedTree = Pick<ProcessTree, 'root' | 'retired' | 'members' | 'activeCount'>;

/** The trees Faber owns, kept independently of any conversation's life. */
export class Registry {
  readonly #read: Read;
  #trees: OwnedTree[] = [];

  constructor(read: Read) {
    this.#read = read;
  }

  get size(): number {
    return this.#trees.length;
  }

  register(tree: OwnedTree | undefined): void {
    if (!tree) return;
    this.#trees = this.#trees.filter((t) => !t.retired);
    if (!this.#trees.some((t) => t === tree || keyOf(t.root) === keyOf(tree.root))) this.#trees.push(tree);
  }

  /** One system sample, joined only to exact identities from owned containers. */
  async snapshot(): Promise<Snapshot> {
    this.#trees = this.#trees.filter((t) => !t.retired);
    const members: ProcessIdentity[] = [];
    const gone = new Set<OwnedTree>();
    for (const tree of this.#trees) {
      const sample = tree.members();
      members.push(...sample);
      if (sample.length) continue;
      // Asked again of the whole container: only a confirmed empty one no longer needs its handle.
      if (tree.activeCount() !== 0) throw new Error('owned container changed during memory sampling');
      gone.add(tree);
    }
    this.#trees = this.#trees.filter((t) => !t.retired && !gone.has(t));
    return sampleMembers(members, await this.#read(members));
  }
}
