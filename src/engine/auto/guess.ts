// The router's one read of a request: started while the person types, used the moment the message is sent.
import type { Services } from '../../contract/ports.ts';
import { type Asked, ONE_READ_INSTRUCTIONS, ONE_READ_NO_CLARIFY_INSTRUCTIONS, oneRead, type OneRead, question, ROUTER } from '../../core/route.ts';
import type { Actor, Vendor } from '../../shared/model.ts';
import { trim } from '../../lib/text.ts';
import type { Auto } from '../auto.ts';

/**
 * How long a conversation's first message may wait for the router. Past it the answer starts on Faber's own reading, and the
 * verdict that comes later counts for the next message.
 */
export const ROUTE_BUDGET = 1000;
/** A read includes the start of its CLI, which is often longer than what a sent message waits. */
const ASK_LIMIT = 30_000;
/** How many times the draft of one message is read while the person types it. */
const DRAFT_ROUTES = 2;

/** `read` is null when the router was asked and gave no verdict. */
export interface Answer {
  readonly read: OneRead | null;
  readonly actor: Actor;
}
interface Guess {
  readonly request: string;
  readonly only: Vendor | undefined;
  readonly stop: AbortController;
  /** Settles with null when nobody was asked. Never rejects. */
  readonly answer: Promise<Answer | null>;
  /** Undefined while the read is under way. */
  result?: Answer | null;
  /** The conversation whose first answer started without this read. */
  late?: string;
  /** Sent messages that wait for it. */
  waiting: number;
}
export interface Sent {
  readonly conversation: string;
  readonly text: string;
  readonly attached: number;
  readonly only: Vendor | undefined;
  readonly guarded: boolean;
  /** Only a conversation's first message waits: a later one keeps its model. */
  readonly first: boolean;
}
export interface Guesses {
  /** The person types. `draft` names the message: a conversation, or the new one of an area. */
  typing(draft: string, text: string, only: Vendor | undefined): void;
  /** What a read that already ended says of this text; undefined when none did. */
  finished(text: string, attached: number, only: Vendor | undefined): Answer | null | undefined;
  /** The read for a sent message. `failed`: the router was asked and did not answer in time, or not at all. */
  sent(message: Sent, drafts: readonly string[]): Promise<{ readonly answer: Answer | null; readonly failed: boolean }>;
  /** A message left the composer for the queue: its drafts are read no more. */
  left(draft: string): void;
  /** The verdict that came after the first answer had started. It is given once. */
  late(conversation: string): Asked | null;
  forget(conversation: string): void;
  close(): void;
}

/** A read of a draft still holds when the text only grew a little past it. */
export const covers = (guessed: string, text: string): boolean => {
  const sent = trim(text);
  const chars = (words: string): number => Array.from(words).length;
  return guessed === sent || (guessed !== '' && sent.startsWith(guessed) && chars(guessed) * 10 >= chars(sent) * 7);
};

/** What the router is told, whoever starts its session. */
export const routerInstructions = (s: Pick<Services, 'switches'>): string => (s.switches.off('askJudge') ? ONE_READ_NO_CLARIFY_INSTRUCTIONS : ONE_READ_INSTRUCTIONS);

export const guesses = (s: Services, auto: Auto, mayAsk: (vendor: Vendor, model: string) => boolean): Guesses => {
  let guess: Guess | undefined;
  let next: { readonly draft: string; readonly text: string; readonly only: Vendor | undefined } | undefined;
  const reads = new Map<string, number>();
  const lateReads = new Map<string, Asked>();

  /** Asks the fastest cheap model that may be asked, once, in a session that reads and runs nothing. */
  const ask = async (request: string, attached: number, only: Vendor | undefined, stop: AbortSignal): Promise<Answer | null> => {
    // One model left is the answer, whatever the request is.
    if (s.switches.off('router') || auto.profiles(only, false).length <= 1) return null;
    const row = ROUTER.find(([vendor, model]) => mayAsk(vendor, model));
    if (!row) return { read: null, actor: { who: 'faber' } };
    const [vendor, model, effort] = row;
    const said = await s.sessions.ask({ vendor, model, effort, instructions: routerInstructions(s), text: question(request, attached), part: 'router', withinMs: ASK_LIMIT, stop });
    return { read: said === null ? null : oneRead(said), actor: { who: 'ai', vendor, model, role: 'router' } };
  };
  const start = (request: string, attached: number, only: Vendor | undefined): Guess => {
    guess?.stop.abort();
    const stop = new AbortController();
    const answer = ask(request, attached, only, stop.signal).catch((e: unknown) => {
      s.log(`a request was not read: ${e instanceof Error ? e.message : 'unknown'}`);
      return { read: null, actor: { who: 'faber' } } satisfies Answer;
    });
    const mine: Guess = { request, only, stop, answer, waiting: 0 };
    guess = mine;
    void answer.then((result) => {
      mine.result = result;
      if (mine.late !== undefined && result?.read && s.conversations.get(mine.late)) lateReads.set(mine.late, result.read.asked);
      if (guess !== mine) return;
      const waits = next;
      next = undefined;
      if (waits && (waits.text !== request || waits.only !== only)) start(waits.text, 0, waits.only);
    });
    return mine;
  };
  const holding = (text: string, attached: number, only: Vendor | undefined): Guess | undefined =>
    guess && attached === 0 && guess.only === only && covers(guess.request, text) ? guess : undefined;

  const left = (draft: string): void => {
    reads.delete(draft);
    if (next?.draft === draft) next = undefined;
  };

  return {
    left,
    typing(draft, typed, only) {
      const text = trim(typed);
      if (text === '') return;
      const replaces = next?.draft === draft;
      const spent = reads.get(draft) ?? 0;
      if (guess?.request === text && guess.only === only) return;
      if (spent >= DRAFT_ROUTES && !replaces) return;
      if (!replaces) reads.set(draft, spent + 1);
      // One read at a time; a verdict kept for a later message never holds back what is being typed.
      if (guess && guess.result === undefined && guess.late === undefined) next = { draft, text, only };
      else start(text, 0, only);
    },
    finished: (text, attached, only) => holding(text, attached, only)?.result,
    async sent({ conversation, text, attached, only, guarded, first }, drafts) {
      // Work that began can still end; a draft that waits must not start after its message went out.
      for (const draft of drafts) left(draft);
      if (s.switches.off('router') || auto.profiles(only, guarded).length <= 1) return { answer: null, failed: false };
      const ready = holding(text, attached, only);
      if (!first && ready?.result === undefined) {
        // Nobody waits for it any more.
        if (ready && ready.late === undefined && ready.waiting === 0) ready.stop.abort();
        return { answer: null, failed: false };
      }
      const mine = ready ?? start(trim(text), attached, only);
      mine.waiting += 1;
      const budget = Promise.withResolvers<undefined>();
      const cancel = s.clock.after(ROUTE_BUDGET, () => budget.resolve(undefined));
      const answer = await Promise.race([mine.answer, budget.promise]);
      cancel();
      mine.waiting -= 1;
      if (answer === undefined) {
        // It goes on without anyone waiting, and its verdict is for the next message.
        if (mine.result === undefined) mine.late = conversation;
        else if (mine.result?.read) lateReads.set(conversation, mine.result.read.asked);
        return { answer: null, failed: true };
      }
      return { answer, failed: answer !== null && answer.read === null };
    },
    late(conversation) {
      const asked = lateReads.get(conversation) ?? null;
      lateReads.delete(conversation);
      return asked;
    },
    forget(conversation) {
      left(conversation);
      lateReads.delete(conversation);
    },
    close() {
      next = undefined;
      guess?.stop.abort();
    },
  };
};
