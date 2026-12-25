// Codex's question to the person (`item/tool/requestUserInput`) as the card Claude Code's `AskUserQuestion` makes.
import { at, list, str, text } from '../json.ts';
import { said } from './fields.ts';

/** One shown question: Codex's id for it and the text the card answers by. */
export interface Asked {
  readonly id: string;
  readonly text: string;
}
export interface Question {
  readonly question: string;
  readonly header: string;
  readonly multiSelect: boolean;
  readonly options: readonly { readonly label: string; readonly description: string }[];
}
export interface QuestionCard {
  readonly questions: readonly Question[];
  readonly asked: readonly Asked[];
}

/** The card answers by question text, so a text asked twice gets a number and each question keeps its own answer. */
const distinct = (words: string, asked: readonly Asked[]): string => {
  let shown = words;
  for (let n = 2; asked.some((one) => one.text === shown); n++) shown = `${words} (${n})`;
  return shown;
};

/**
 * The card for `params`. A secret question is left out: Faber takes no passwords or keys, so it goes back unanswered.
 * Undefined when nothing is left to show.
 */
export const questionCard = (params: unknown): QuestionCard | undefined => {
  const asked: Asked[] = [];
  const questions: Question[] = [];
  for (const one of list(at(params, 'questions'))) {
    const id = str(at(one, 'id'));
    const words = str(at(one, 'question'));
    if (id === undefined || words === undefined || at(one, 'isSecret') === true) continue;
    const question = distinct(words, asked);
    const options = list(at(one, 'options')).flatMap((option) => {
      const label = str(at(option, 'label'));
      return label === undefined ? [] : [{ label, description: text(at(option, 'description')) }];
    });
    questions.push({ question, header: text(at(one, 'header')), multiSelect: false, options });
    asked.push({ id, text: question });
  }
  return asked.length === 0 ? undefined : { questions, asked };
};

/**
 * The answer Codex reads for a card: each question id to what the person chose or wrote, from the card's reply (question
 * text to answer). Skip, or a question left empty, sends no answer for it, and Codex goes on.
 */
export const questionAnswers = (asked: readonly Asked[], reply: unknown): { readonly answers: Readonly<Record<string, unknown>> } => ({
  answers: Object.fromEntries(
    asked.flatMap((one) => {
      const answer = said(at(reply, one.text));
      return answer === undefined ? [] : [[one.id, { answers: [answer] }]];
    }),
  ),
});
