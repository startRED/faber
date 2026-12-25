// What Auto learns from the person: an answer they asked again was not good enough, and one they went on from was. Only the
// first answer of a conversation counts, as the later ones keep its model.
import type { Services } from '../../contract/ports.ts';
import { pinned } from '../../core/router.ts';
import { PROFILES } from '../../core/route.ts';
import { Fail } from '../../shared/failure.ts';
import type { Choice, Message, Vendor } from '../../shared/model.ts';
import { forget, kindOf, note, type Signal } from '../../store/auto_learned.ts';

export interface Learning {
  /** `again`: the first request of its conversation, word for word. An edited one is a new request and says nothing. */
  redone(answer: Readonly<Message>, again: boolean, choice: Choice): void;
  forget(): Promise<void>;
}
/** A model picked by hand that is weaker than the one that answered: asking again on it says nothing about the pick. */
const weaker = (answer: Readonly<Message>, choice: Choice): boolean => {
  const rank = (vendor: string, model: string, effort: string): readonly [number, number] | undefined => {
    const row = PROFILES.find((p) => p.vendor === vendor && p.model === model && p.effort === effort);
    return row && [row.iq, row.agent];
  };
  if (!choice.model || !answer.model || answer.vendor === undefined || choice.vendor === 'auto') return false;
  const asked = rank(choice.vendor, pinned(choice.vendor as Vendor, choice.model), choice.effort ?? 'medium');
  const had = rank(answer.vendor, answer.model, answer.effort ?? 'medium');
  return asked !== undefined && had !== undefined && (asked[0] < had[0] || (asked[0] === had[0] && asked[1] < had[1]));
};
export const learning = (s: Services): Learning => {
  /** A write that fails only loses a nudge. */
  const learn = (kind: string, signal: Signal): void =>
    void s.store.learned
      .change((held) => {
        const next = structuredClone(held);
        note(next, kind, signal, Math.floor(s.clock.now() / 1000));
        return next;
      })
      .catch((e: unknown) => s.log(`what an answer taught was not saved: ${e instanceof Error ? e.message : 'unknown'}`));
  const kind = (answer: Readonly<Message> | undefined): string | undefined => (answer?.status === 'done' ? kindOf(answer.reason ?? '') : undefined);

  s.news.on('turnStarted', ({ conversation }) => {
    const c = s.conversations.get(conversation);
    const [, first, next] = c?.messages ?? [];
    const kept = c?.messages.length === 4 && !c.temporary && next?.role === 'user' && next.wake === undefined ? kind(first) : undefined;
    if (kept !== undefined) learn(kept, 'kept');
  });
  return {
    redone(answer, again, choice) {
      const what = kind(answer);
      if (what === undefined || !again || weaker(answer, choice)) return;
      const { nudge } = answer;
      const stepUp = nudge !== undefined && choice.vendor === nudge.vendor && !!choice.model && pinned(nudge.vendor, choice.model) === nudge.model && choice.effort === nudge.effort;
      learn(what, stepUp ? 'stepUp' : 'redo');
    },
    async forget() {
      await s.store.learned
        .change((held) => {
          const next = structuredClone(held);
          forget(next);
          return next;
        })
        .catch(() => {
          throw new Fail('error.autoLearned.forget');
        });
    },
  };
};
