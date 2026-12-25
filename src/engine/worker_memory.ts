// New work nobody is there for waits until the memory was measured and has room; what runs keeps its processes.
//
// `sessions` has one: it registers the tree of every process it starts and answers `room` with it. A caller asks for the
// turns that `unattended` says and for every helper, never for a model on this PC: that one fills the memory by itself, and
// would wait for what only it can free.
import type { Services } from '../contract/ports.ts';
import type { Read } from '../contract/state.ts';
import { type OwnedTree, Registry, type Snapshot, systemReading } from '../store/worker_memory.ts';
import { personsMessage } from './computer.ts';
import { installHold } from './install_gate.ts';
import { fits } from './worker_memory/policy.ts';

/** Between two readings while work waits. One reading lets in one, so the next one counts what that one takes. */
export const BETWEEN_READINGS = 2_000;

export interface WorkerMemory {
  /** A session Faber opened: its processes count until they end, also once the returned call let the session go. */
  owns(session: Owned): () => void;
  /**
   * `Sessions.room`: over when this work may start, first come first served. It throws when `stop` fires, the conversation
   * goes, the engine closes or the same `key` is asked for again (that one takes its place).
   */
  room(key: string, conversation: string, stop: AbortSignal): Promise<void>;
  /** Work waits for room: an install nobody asked for would cut it. */
  waiting(): boolean;
  close(): void;
}
/** Its processes, once it has some: a session is handed out before its CLI runs. */
export type Owned = { readonly tree?: OwnedTree };
export interface MemoryParts {
  /** Off where the app does not measure its processes: the limits of how many may run are the only ones there. */
  readonly measured: boolean;
  readonly snapshot?: () => Promise<Snapshot>;
}
// contract-request: `Sessions.workWaits`, which the install gate asks before an unattended install, and `Sessions.owns`, for
// who opens a session of its own (the helpers).
export interface WithWorkWaits {
  workWaits?(): boolean;
  owns?: WorkerMemory['owns'];
}

interface Waiting {
  key: string;
  conversation: string;
  enter: () => void;
  leave: (why: unknown) => void;
}
const over = (): DOMException => new DOMException('This work no longer waits for memory.', 'AbortError');

/** Whether nobody is there for this reply: Faber began it, or an agent did with its brief. */
export const unattended = (c: Pick<Read, 'messages' | 'startedBy'>, reply: string): boolean => {
  const at = c.messages.findIndex((m) => m.id === reply);
  return c.messages.slice(0, Math.max(0, at)).some((m) => m.role === 'user') && personsMessage(c, reply) === undefined;
};

export const workerMemory = (s: Pick<Services, 'clock' | 'native' | 'news'>, { measured, snapshot }: MemoryParts): WorkerMemory => {
  const registry = new Registry((members) => systemReading(s.native)(members));
  const sessions = new Set<Owned>();
  const read = snapshot ?? (async () => {
    for (const { tree } of sessions) registry.register(tree);
    return registry.snapshot();
  });
  const installing = installHold(s);
  let queue: Waiting[] = [];
  let reading = false;
  let closed = false;
  let cancel = (): void => {};

  /** Takes out what no longer waits, and with the last one the next reading. */
  const drop = (which: (one: Waiting) => boolean, why: unknown = over()): void => {
    const gone = queue.filter(which);
    queue = queue.filter((one) => !which(one));
    if (queue.length === 0) cancel();
    for (const one of gone) one.leave(why);
  };
  const look = async (): Promise<void> => {
    cancel();
    cancel = () => {};
    if (reading || queue.length === 0) return;
    reading = true;
    // A reading that failed says nothing about the memory, so nothing starts on it.
    const room = await read().then(fits, () => false);
    reading = false;
    if (room && !installing()) queue.shift()?.enter();
    if (queue.length > 0) cancel = s.clock.after(BETWEEN_READINGS, () => void look());
  };
  s.news.on('gone', ({ conversation }) => drop((one) => one.conversation === conversation));

  return {
    owns(session) {
      sessions.add(session);
      return () => {
        sessions.delete(session);
        registry.register(session.tree);
      };
    },
    async room(key, conversation, stop) {
      stop.throwIfAborted();
      if (closed) throw over();
      if (!measured) return;
      let onStop = (): void => {};
      const entered = new Promise<void>((enter, leave) => {
        const mine: Waiting = { key, conversation, enter, leave };
        onStop = () => drop((one) => one === mine, stop.reason);
        stop.addEventListener('abort', onStop, { once: true });
        const older = queue.findIndex((one) => one.key === key);
        if (older >= 0) queue.splice(older, 1, mine)[0]?.leave(over());
        else if (queue.push(mine) === 1) void look();
      });
      await entered.finally(() => stop.removeEventListener('abort', onStop));
    },
    waiting: () => queue.length > 0,
    close() {
      closed = true;
      drop(() => true);
    },
  };
};
