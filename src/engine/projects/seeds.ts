// The build folders of new copies (src/projects/project/seed.ts), filled in a thread of their own so an answer never waits for
// the copying. The thread reads and writes files only, starts no process and ends when the folders are in place.
import type { Services } from '../../contract/ports.ts';
import { keyedMutex } from '../../lib/mutex.ts';
import { type Workers, workers } from '../../lib/workers.ts';
import { type Limits, LIMITS, sweepLeftovers } from '../../projects/project/seed.ts';
import type { WorkCopy } from '../../shared/model.ts';
import { realOr } from '../../store/permissions/disk.ts';
import { samePath } from '../../store/permissions/path.ts';

export interface Seeds {
  /** From this call until the folders are in place the copy counts as being seeded. */
  begin(data: string, conversation: string, copy: WorkCopy): void;
  /** Whether the copy at `folder` is being seeded or waits its turn, so the sweep leaves it in place. */
  seeding(folder: string): boolean;
  /** Removes what a seeding cut by a crash or a quit left beside the copies. */
  sweepLeftovers(data: string, erase?: (path: string) => Promise<void>): Promise<void>;
  /** Everything begun so far has ended. */
  idle(): Promise<void>;
  /** Cuts what runs: the next sweep removes what it leaves. */
  close(): Promise<void>;
}

export function seedsOf(s: Pick<Services, 'log'>, limits: Limits = LIMITS, thread: () => Workers = workers): Seeds {
  const marked = new Set<{ readonly copy: string }>();
  const one = keyedMutex();
  let running: Workers | undefined;
  let last: Promise<unknown> = Promise.resolve();
  let closed = false;

  const seed = async (data: string, id: string, { root = '', path }: WorkCopy): Promise<void> => {
    if (closed) return;
    const own = (running = thread());
    try {
      for (const [folder, outcome] of await own.run('seedCopy', data, id, root, path, limits)) s.log(`a copy's ${folder}: ${typeof outcome === 'number' ? `seeded, ${outcome} bytes` : outcome}`);
    } finally {
      running = undefined;
      await own.close();
    }
  };
  return {
    begin(data, conversation, copy) {
      // By its real place: a short Windows name on the way still names the same copy.
      const mark = { copy: realOr(copy.path) };
      marked.add(mark);
      last = one
        .run('seed', () => seed(data, conversation, copy))
        .catch(() => void (closed || s.log("a copy's build folders were not seeded")))
        .finally(() => marked.delete(mark));
    },
    seeding(folder) {
      const real = realOr(folder);
      return [...marked].some(({ copy }) => samePath(copy, real));
    },
    sweepLeftovers,
    idle: async () => void (await last),
    async close() {
      closed = true;
      await running?.close();
      await last;
    },
  };
}
