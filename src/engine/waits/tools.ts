// The few things every kind of wait does the same way: time in seconds, a timer that can never take the engine down with it,
// one send for all of them, and what follows when a conversation is left with nothing going on.
import type { Services } from '../../contract/ports.ts';
import { Fail } from '../../shared/failure.ts';
import type { Wake } from '../../shared/model.ts';

const wordsOf = (e: unknown): string => (e instanceof Fail ? `${e.key} ${e.detail ?? ''}` : e instanceof Error ? (e.stack ?? e.message) : 'unknown');

export const tools = (s: Services) => {
  let closing = false;
  /** Turns whose end is being read now: what follows it is not over yet. */
  const reading = new Set<string>();
  const lost = (e: unknown): void => s.log(`a wait went wrong: ${wordsOf(e)}`);
  const goalOut = (id: string): boolean => s.conversations.get(id)?.goalFix !== undefined && s.goals.outOfMoney(id);
  return {
    lost,
    reading,
    goalOut,
    closing: (): boolean => closing,
    close: (): void => void (closing = true),
    secs: (): number => s.clock.now() / 1000,
    /** Runs `then` after so many seconds, unless Faber is closing. */
    later: (secs: number, then: () => unknown): (() => void) =>
      s.clock.after(Math.max(0, secs * 1000), () => {
        if (closing) return;
        Promise.resolve().then(then).catch(lost);
      }),
    /** Sends as Faber. A paused project, or a goal with no money left today, refuses with its reason. */
    async send(id: string, text: string, wake: Wake, receipt?: string): Promise<void> {
      // One already in memory is taken at once: what hears the end of the turn before must find this one begun.
      const c = s.conversations.get(id) ?? (await s.conversations.open(id));
      if (c.projectId !== undefined && s.projects.paused(c.projectId)) throw new Fail('reason.project.paused');
      if (goalOut(id)) throw new Fail('reason.goal.cap');
      await s.turns.sendByItself(id, text, wake, receipt);
    },
    /** Nothing goes on by itself now: what the person queued goes out, and the conversation that started this one hears. */
    settled(id: string): void {
      const last = s.conversations.get(id)?.messages.at(-1);
      if (closing || reading.has(id) || !last || s.turns.current(id) || last.status === 'streaming' || s.conversations.get(id)?.compacting) return;
      if (last.permissions?.some((p) => p.tool === 'ExitPlanMode')) return;
      s.turns.drain(id);
      try {
        s.siblings.report(id);
      } catch (e) {
        lost(e);
      }
    },
  };
};
export type Tools = ReturnType<typeof tools>;
