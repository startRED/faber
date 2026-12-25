// The goals of a project on its record, and the day's money for their fixes. Nothing is kept between looks: the store's list
// is memory already. A list or a record that cannot be read has no money, so nothing Faber starts by itself goes on there.
import type { Services } from '../../contract/ports.ts';
import { keyedMutex } from '../../lib/mutex.ts';
import { DAILY_CAP_USD, dayOf, overCap, readGoals, withGoals } from '../../projects/project/goals.ts';
import type { Project } from '../../shared/model.ts';
import type { Goals } from '../../shared/projects.ts';
import { changeProject, readable } from '../projects/records.ts';

/** Less than this is the rounding of a sum, no money. */
const NOTHING = 1e-9;

export interface Owned {
  readonly project: Project;
  readonly goals: Goals;
}
export interface Purse {
  /** The PC's day number, for the day's cap. */
  today(): number;
  /** Every project whose goals can be read. Empty while the list cannot be. */
  all(): Owned[];
  of(project: string): Owned | undefined;
  /** Rewrites one project's goals, and pays with it what earlier writes could not. What `edit` throws leaves them as they were. */
  change<T>(project: string, edit: (goals: Goals) => T): Promise<T>;
  /** What fixes cost and no write kept yet. The gate counts it. */
  unpaid(project: string): number;
  spent(project: string, usd: number): void;
  outOfMoney(conversation: string): boolean;
  /** Every change asked so far has ended, also those behind another. */
  settled(): Promise<void>;
}

const owned = (project: Project): Owned[] => {
  try {
    return [{ project, goals: readGoals(project) }];
  } catch {
    // Nothing is watched or started for a record nobody can read.
    return [];
  }
};

export function purseOf(s: Services, offset: (ms: number) => number): Purse {
  const owed = new Map<string, number>();
  const one = keyedMutex();
  const changing = new Set<Promise<unknown>>();
  const unpaid = (project: string): number => owed.get(project) ?? 0;
  const today = (): number => Math.floor((s.clock.now() / 1000 + offset(s.clock.now())) / 86_400);

  const purse: Purse = {
    today,
    unpaid,
    all: () => (readable(s) ?? []).flatMap(owned),
    of: (id) => (readable(s) ?? []).filter((p) => p.id === id).flatMap(owned)[0],
    // One at a time: a cost paid by a write that is still on its way must not be paid by the next one too.
    change(id, edit) {
      const mine = one.run(id, async () => {
        let paid = 0;
        const answer: { value?: ReturnType<typeof edit> } = {};
        await changeProject(s, id, (project) => {
          const goals = readGoals(project);
          answer.value = edit(goals);
          paid = unpaid(id);
          if (paid > 0) dayOf(goals, today()).usd += paid;
          return withGoals(project, goals);
        });
        const left = unpaid(id) - paid;
        if (left > NOTHING) owed.set(id, left);
        else owed.delete(id);
        return answer.value as ReturnType<typeof edit>;
      });
      changing.add(mine);
      const over = (): void => void changing.delete(mine);
      mine.then(over, over);
      return mine;
    },
    async settled() {
      while (changing.size > 0) await Promise.allSettled(changing);
    },
    spent(id, usd) {
      owed.set(id, unpaid(id) + usd);
      purse.change(id, () => {}).catch(() => s.log("a fix's cost was not written: it still counts today and goes with the next write"));
    },
    outOfMoney(conversation) {
      const id = s.conversations.get(conversation)?.goalFix;
      if (id === undefined) return false;
      const list = readable(s);
      if (!list) return true;
      const project = list.find((p) => p.id === id);
      // No record: nothing was ever spent there but what is owed.
      if (!project) return unpaid(id) >= DAILY_CAP_USD;
      const [known] = owned(project);
      return !known || overCap(known.goals, today(), unpaid(id));
    },
  };
  return purse;
}
