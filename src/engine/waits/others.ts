// What the waits need from other modules and their ports do not offer yet, in one place. Each one is a contract request: when
// the owner has it, the call moves there and this file goes.
import type { Services } from '../../contract/ports.ts';
import type { BackgroundWait, QueuedTurn } from '../../shared/model.ts';
import { needsSend } from '../wait/rules.ts';

// contract-request: `Sessions.background` with the commands themselves, and whether its CLI goes on by itself when one ends.
export interface Running {
  readonly command: string;
  /** Milliseconds since the epoch. */
  readonly started: number;
}
export interface Work extends BackgroundWait {
  readonly running?: readonly Running[];
  /** The CLI tracks some of them as tasks of its own. */
  readonly tracked?: boolean;
}
// contract-request: `Turns.sendQueued`, which `turns` already has inside. It starts this queued message now, whatever the
// last reply ended as, and refuses with the key of why.
type Sender = { sendQueued?(conversation: string, turn: string): Promise<void> };
// contract-request: `Routing.retry()`. A limit its CLI told without a reset is only known to be over by trying: the mark goes,
// and the accounts are read again.
type Retrier = { retry?(): void };
/** What a run with no result calls for: go on, ask its agent once with this text, or stop. */
export type DryGate = 'go' | 'halt' | { readonly ask: string };
// contract-request: `Plans.dryGate` and `Plans.unask` (dry_run.rs), and `correctConclusion` (ended.rs).
type Judge = { dryGate?(conversation: string): DryGate; unask?(conversation: string): void; correctConclusion?(conversation: string): string | null };

export const others = (s: Services) => ({
  work: (id: string): Work | null => s.sessions.background(id),
  async sendQueued(id: string, turn: string): Promise<void> {
    await (s.turns as Sender).sendQueued?.(id, turn);
  },
  retryLimits: (): void => (s.routing as Retrier).retry?.(),
  dryGate: (id: string): DryGate => (s.plans as Judge).dryGate?.(id) ?? 'go',
  unask: (id: string): void => (s.plans as Judge).unask?.(id),
  correctConclusion: (id: string): string | null => (s.plans as Judge).correctConclusion?.(id) ?? null,

  // contract-request: these two as `Turns.unqueue(conversation, which)` and `Turns.resumed(conversation, turn)`.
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
