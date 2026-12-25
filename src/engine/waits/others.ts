// What the waits ask of other modules, in one place.
import type { BackgroundWork, Services } from '../../contract/ports.ts';
import type { QueuedTurn } from '../../shared/model.ts';
import { correct } from '../conclude.ts';
import { dryRuns } from '../dry_run.ts';
import { needsSend } from '../wait/rules.ts';

export const others = (s: Services) => ({
  work: (id: string): BackgroundWork | null => s.sessions.background(id),
  async sendQueued(id: string, turn: string): Promise<void> {
    await s.turns.sendQueued(id, turn);
  },
  retryLimits: (): void => s.routing.retry(),
  dry: dryRuns(s),
  correctConclusion(id: string): string | null {
    const c = s.conversations.get(id);
    return c ? correct(c) : null;
  },

  /** A continuation Faber queued never goes out once "Keep going" is off. */
  dropOwnTurns(id: string): void {
    const own = (q: QueuedTurn): boolean => !q.sending && (q.wake?.why === 'wake.keepGoing' || q.wake?.why === 'wake.stuck');
    if (s.conversations.get(id)?.queued?.some(own)) s.conversations.edit(id, 'turns', (c) => void (c.queued = (c.queued ?? []).filter((q) => !own(q))));
  },
  /** This return takes the place of the turn that would pick up after a restart. */
  markResumed(id: string, turn: string, on: boolean): void {
    s.conversations.edit(id, 'turns', (c) => {
      c.queued = (c.queued ?? []).map((q) => {
        if (q.id !== turn || !q.wake || needsSend(q)) return q;
        const { waitRestart: _before, ...wake } = q.wake;
        return { ...q, wake: on ? { ...wake, waitRestart: 'resumed' } : wake };
      });
    });
  },
});
export type Others = ReturnType<typeof others>;
