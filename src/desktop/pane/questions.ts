// The questions pages of the browser raise, one at a time, over the page the person looks at. A page nobody sees gets no
// answer from the person: it is refused at once, never kept waiting. What moves the page away takes its questions along.
import type { Card, FindBar, Question, Said } from './card.ts';
import type { Box } from './question-rules.ts';

export interface Questions {
  /** What the person answers; null when there is nobody to ask, or the page went meanwhile. */
  ask(question: Question): Promise<Said | null>;
  /** The page's box; null while nobody sees it. */
  place(over: Box | null): void;
  /** The page moved on: nothing it asked matters any more. */
  drop(): void;
}

export function createQuestions(open: (over: Box, drawn: { question: Question } | { find: FindBar }) => Promise<Card>, after: () => void): Questions {
  let box: Box | null = null;
  let shown: Card | null = null;
  /** Changes when every question asked so far is dropped. */
  let turn = 0;
  let line: Promise<unknown> = Promise.resolve();

  const drop = (): void => {
    turn += 1;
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
    const said = await card.next();
    shown = null;
    card.close();
    after();
    return mine === turn ? said : null;
  }

  return {
    ask(question) {
      if (!box) return Promise.resolve(null);
      const mine = turn;
      const answer = line.then(() => show(question, mine)).catch((error: unknown) => {
        console.error('faber: a question was not shown:', error);
        return null;
      });
      line = answer;
      return answer;
    },
    place(over) {
      box = over;
      if (over) shown?.place(over);
      else drop();
    },
    drop,
  };
}
