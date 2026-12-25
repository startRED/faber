// The preferences the person keeps across projects (R602), for Settings. The file is read for each call and changed by one at
// a time, so two changes never lose one another.
import type { HandlersOf } from '../contract/handlers.ts';
import type { Services } from '../contract/ports.ts';
import { keyedMutex } from '../lib/mutex.ts';
import { Fail } from '../shared/failure.ts';
import type { GlobalMemory, GlobalMemoryCategory, GlobalMemoryView } from '../shared/store.ts';
import { add, categoryOf, dismissCandidate, load, promote, recordProjectPattern, remove, save, view } from '../store/global_memory.ts';

type Commands = 'global_memory_list' | 'global_memory_add' | 'global_memory_remove' | 'global_memory_promote' | 'global_memory_dismiss';
export interface GlobalMemoryPart {
  readonly handlers: Required<Pick<HandlersOf<'memory'>, Commands>>;
  /** Counts a pattern seen in a project, for the offer to keep it everywhere. */
  recordPattern(project: string, category: string, text: string): Promise<GlobalMemoryView>;
}

function named(category: string): GlobalMemoryCategory {
  const found = categoryOf(category);
  if (!found) throw new Fail('error.globalMemory.invalid');
  return found;
}

export function globalMemoryPart({ dataDir, clock }: Services): GlobalMemoryPart {
  const turns = keyedMutex();
  const alone = <T>(work: () => Promise<T>): Promise<T> => turns.run('global memory', work);
  /** Changes the file; a change that answers false changed nothing, and nothing is written. */
  const change = (apply: (memory: GlobalMemory, now: number) => unknown): Promise<GlobalMemoryView> =>
    alone(async () => {
      const memory = await load(dataDir);
      if (apply(memory, clock.now()) !== false) await save(dataDir, memory);
      return view(memory);
    });
  return {
    handlers: {
      global_memory_list: () => alone(async () => view(await load(dataDir))),
      global_memory_add: ({ category, text }) => {
        const kind = named(category);
        return change((memory, now) => add(memory, kind, text, now));
      },
      global_memory_remove: ({ id }) => change((memory) => remove(memory, id)),
      global_memory_promote: ({ id }) => change((memory, now) => promote(memory, id, now)),
      global_memory_dismiss: ({ id }) => change((memory) => dismissCandidate(memory, id)),
    },
    recordPattern: async (project, category, text) => {
      const kind = named(category);
      return change((memory, now) => void recordProjectPattern(memory, project, kind, text, now));
    },
  };
}
