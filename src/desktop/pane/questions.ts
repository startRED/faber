// The questions pages of the browser raise, one at a time, over the page the person looks at. A page nobody sees gets no
// answer from the person: it is refused at once, or after the moment a page that just opened takes to come into view. What
// moves the page away takes its questions along.
import type { Card, FindBar, Question, Said } from './card.ts';
import type { Box } from './question-rules.ts';

export interface Questions {
  /** What the person answers, with no id when they closed it; null when nobody saw it, or the page went meanwhile.
   * `patience`: how long, in milliseconds, a page out of sight may take to come into view. */
  ask(question: Question, patience?: number, unseen?: () => void): Promise<Said | null>;
  /** The page's box; null while nobody sees it. */
  place(over: Box | null): void;
  /** The page moved on: nothing it asked matters any more. */
  drop(): void;
}

/** The moment, in milliseconds, a page just opened may take to come into view. */
export const SOON = 1500;

export interface Patience {
  ask(question: Question, unseen?: () => void): Promise<Said | null>;
  /** The page went elsewhere: it may ask again. */
  again(): void;
}

/** Asks for what a page may go on asking for: closed by the person three times in a row, it is no until the page goes elsewhere.
 * A page just opened may ask before it is in view, and for a certificate a no lasts as long as the profile: it gets a moment. */
export function createPatience(questions: Questions): Patience {
  let mine = { closed: 0 };
  return {
    async ask(question, unseen) {
      const asked = mine;
      if (asked.closed >= 3) return null;
      const said = await questions.ask(question, SOON, unseen);
      // One nobody saw, or that went with its page, is no answer of theirs.
      if (said) asked.closed = said.id ? 0 : asked.closed + 1;
      return said;
    },
    again() {
      mine = { closed: 0 };
    },
  };
}

export function createQuestions(open: (over: Box, drawn: { question: Question } | { find: FindBar }) => Promise<Card>, after: () => void): Questions {
  let box: Box | null = null;
  let shown: Card | null = null;
  /** Changes when every question asked so far is dropped. */
  let turn = 0;
  let line: Promise<unknown> = Promise.resolve();
  const waiting = new Set<(seen: boolean) => void>();
  const tellWaiting = (seen: boolean): void => {
    for (const tell of waiting) tell(seen);
    waiting.clear();
  };
  const inView = async (patience: number): Promise<boolean> => {
    if (box || !patience) return !!box;
    const { promise, resolve } = Promise.withResolvers<boolean>();
    waiting.add(resolve);
    const late = setTimeout(() => resolve(false), patience);
    const seen = await promise;
    clearTimeout(late);
    waiting.delete(resolve);
    return seen;
  };

  const drop = (): void => {
    turn += 1;
    tellWaiting(false);
    shown?.close();
  };

  async function show(question: Question, mine: number): Promise<Said | null> {
    if (!box || mine !== turn) return null;
    const card = await open(box, { question });
    // The page may have gone while the card was being drawn.
    if (mine !== turn || !box) {
      card.close();
      return null;
    }
    shown = card;
    card.place(box);
    const timer = question.timeout ? setTimeout(() => card.close(), question.timeout) : undefined;
    const said = await card.next().finally(() => clearTimeout(timer));
    shown = null;
    card.close();
    after();
    return mine === turn ? said : null;
  }

  return {
    async ask(question, patience = 0, unseen) {
      const mine = turn;
      if (!(await inView(patience))) {
        if (mine === turn) unseen?.();
        return null;
      }
      const answer = line.then(() => show(question, mine)).catch((error: unknown) => {
        console.error('faber: a question was not shown:', error);
        return null;
      });
      line = answer;
      return answer;
    },
    place(over) {
      box = over;
      if (!over) return drop();
      shown?.place(over);
      tellWaiting(true);
    },
    drop,
  };
}
