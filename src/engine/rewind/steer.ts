// A line handed to a turn under way has a baseline of its own, saved before the CLI gets the line. Only that line waits.
import type { Services } from '../../contract/ports.ts';
import { newId } from '../../lib/ids.ts';
import type { RewindPoint } from '../../shared/model.ts';
import { unsavedPoint } from '../rewind.ts';

export interface Steers {
  // contract-request: `turns` waits for this before `session.steer`, with the queued message marked as being sent; then it looks
  // again whether the turn still stands and nothing is `blocked`. Null: the conversation keeps no history.
  steer(conversation: string, queued: string): Promise<RewindPoint | null>;
  // contract-request: the question that comes of the line carries this point, and its reply the id in `turnId`, whether the CLI
  // took the line in or it goes out as a turn of its own.
  steered(queued: string): RewindPoint | undefined;
  /** The line was sent, refused or taken back. */
  forgetSteer(queued: string): void;
}
type Baseline = (conversation: string, message: string, turn: string) => Promise<{ readonly point: RewindPoint | null; over(): void }>;

export const steering = (s: Services, baseline: Baseline, observe: (conversation: string) => void) => {
  const points = new Map<string, { readonly conversation: string; readonly point: RewindPoint }>();
  /** Lines being prepared, by conversation, in their order. */
  const under = new Map<string, Map<string, Promise<RewindPoint>>>();

  const prepare = async (conversation: string, queued: string, before: Promise<unknown> | undefined): Promise<RewindPoint> => {
    const [turn, at] = [newId(), s.clock.now()];
    // A line behind another one never waits for a second reading, and never goes out before the first.
    const saved = before ? await before.then(() => null) : await baseline(conversation, queued, turn);
    const point = saved?.point ?? unsavedPoint(queued, turn, at);
    const own = under.get(conversation);
    own?.delete(queued);
    if (own?.size === 0) under.delete(conversation);
    if (s.conversations.get(conversation)) points.set(queued, { conversation, point });
    observe(conversation);
    saved?.over();
    return point;
  };
  return {
    preparing: (conversation: string): boolean => under.has(conversation),
    async steer(conversation: string, queued: string): Promise<RewindPoint | null> {
      const c = s.conversations.get(conversation);
      if (!c || c.temporary) return null;
      const own = under.get(conversation) ?? new Map<string, Promise<RewindPoint>>();
      const known = points.get(queued)?.point ?? own.get(queued);
      if (known) return known;
      const work = prepare(conversation, queued, [...own.values()].at(-1));
      under.set(conversation, own.set(queued, work));
      observe(conversation);
      return work;
    },
    steered: (queued: string): RewindPoint | undefined => points.get(queued)?.point,
    forgetSteer: (queued: string): void => void points.delete(queued),
    gone(conversation: string): void {
      for (const [queued, one] of points) if (one.conversation === conversation) points.delete(queued);
    },
  };
};
