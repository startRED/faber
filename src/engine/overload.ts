// A busy service or a lost connection cut the turn: after a rest it goes on, in the same session and the same reply.
import type { Services } from '../contract/ports.ts';
import type { TurnRef } from '../contract/state.ts';
import { type Failure, overloadRetryDelay } from '../core/failure.ts';
import { resolveLanguage, systemLanguages } from '../projects/guide.ts';
import type { Message, Vendor } from '../shared/model.ts';
import { withLanguageNote } from './reply_language.ts';
import type { Accounts } from './routing/books.ts';

const CONTINUATION = 'Continue from where you stopped after the service error. Do not repeat completed work.';
const KINDS: Readonly<Record<string, Failure>> = { 'reason.fail.overloaded': 'overloaded', 'reason.fail.connection': 'connection' };
const ALONE = { userTurn: { byHand: false } } as const;

export interface Overload {
  /** True: the turn that ended for `why` rests and goes on by itself, so its caller does not end the reply. */
  again(turn: TurnRef, why: string | undefined): boolean;
  /** Nobody waits any more. True while it rested: no CLI is at work, so nothing else will end the reply. */
  stop(conversation: string): boolean;
  close(): void;
}
export interface OverloadParts {
  readonly accounts: Accounts;
  /** The person said yes to paid credits for this turn. */
  readonly approved: (turn: TurnRef, vendor: Vendor) => boolean;
  /** An answer is paid for again from here. */
  readonly paying: (conversation: string, vendor: Vendor) => void;
}

export const overloadOf = (s: Services, { accounts, approved, paying }: OverloadParts): Overload => {
  const retries = new Map<string, { reply: string; count: number }>();
  const rests = new Map<string, () => void>();
  const stop = (id: string): boolean => {
    rests.get(id)?.();
    return rests.delete(id);
  };
  /** An account that may not go on by itself (billed per use, or its plan used up) does not. */
  const whyNot = (turn: TurnRef, pick: { readonly vendor: Vendor; readonly model?: string }): string | null =>
    accounts.whyNot(pick.vendor, pick.model ?? null, ALONE, approved(turn, pick.vendor));

  const goOn = (turn: TurnRef, why: string): void => {
    const { conversation, reply, sid } = turn;
    rests.delete(conversation);
    const live = s.sessions.live(conversation);
    const c = s.conversations.get(conversation);
    if (!c || c.stopped || live?.sid !== sid || s.turns.current(conversation)?.reply !== reply) return;
    // Marked for replacement while it rested, it takes no new turn: the reply ends saying why.
    const refused = live.retiring ? why : whyNot(turn, live);
    if (refused !== null) return s.turns.fail({ conversation, reply }, refused);
    paying(conversation, live.vendor);
    const theirs = c.messages.findLast((m) => m.role === 'user' && !m.wake)?.text ?? '';
    live.session.send({ text: withLanguageNote(CONTINUATION, theirs, resolveLanguage(s.store.settings.now().language, systemLanguages())) });
  };

  const forget = ({ conversation }: { readonly conversation: string }): void => {
    stop(conversation);
    retries.delete(conversation);
  };
  s.news.on('turnEnded', forget);
  s.news.on('gone', forget);

  return {
    again(turn, why) {
      const { conversation, reply, sid } = turn;
      const kind = why === undefined ? undefined : KINDS[why];
      const live = s.sessions.live(conversation);
      // A process about to be replaced takes no new turn, and a model on this PC that went away does not come back by waiting.
      if (kind === undefined || why === undefined || live?.sid !== sid || live.retiring || live.vendor === 'local' || whyNot(turn, live) !== null) return false;
      const previous = retries.get(conversation);
      const before = previous?.reply === reply ? previous.count : 0;
      const rest = overloadRetryDelay(kind, before);
      if (rest === null) return false;
      retries.set(conversation, { reply, count: before + 1 });
      s.conversations.message(conversation, reply, (m: Message) => {
        m.overloadRetry = before + 1;
        m.status = 'streaming';
        for (const field of ['error', 'nudge', 'selfCheck', 'look', 'finishedAt'] as const) delete m[field];
      });
      s.turns.show(conversation, reply, true);
      stop(conversation);
      rests.set(conversation, s.clock.after(rest, () => goOn(turn, why)));
      return true;
    },
    stop,
    close() {
      for (const id of rests.keys()) stop(id);
    },
  };
};
