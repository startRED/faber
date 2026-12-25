// The one card on which an agent offers a larger version of a small request.
import { trimEnd } from '../../lib/text.ts';
import { asText, field } from '../../lib/json.ts';

export const BIGGER_NOT_HERE = "Faber offers a larger version only for a project's own agent.";
export const BIGGER_ONCE = 'Already offered once in this conversation. Do the request as asked.';
export const BIGGER_AWAY = 'The person is away. Do the request as asked.';
export const BIGGER_WAITING = "Another question is waiting for the person's answer. Do the request as asked.";
export const BIGGER_INPUT = 'Nothing was offered: give a question, the request as asked and the larger version, each in a few words.';
const AS_ASKED = 'The person chose the request as asked. Do exactly that.';
const LONGEST = 200;
const BADGE = '(recommended)';

/** Without a trailing "(Recommended)", which the screen would draw as a badge: neither choice is Faber's to recommend. */
const unbadged = (text: string): string => {
  let kept = text.trimEnd();
  while (kept.slice(-BADGE.length).toLowerCase() === BADGE) kept = kept.slice(0, -BADGE.length).trimEnd();
  return kept;
};

export interface BiggerCard {
  /** Faber's own mark: the screen may take the first choice for the person without trusting a word of the model. */
  readonly bigger: true;
  readonly questions: readonly [{ readonly question: string; readonly options: readonly [{ readonly label: string }, { readonly label: string }] }];
}
/** The request as asked first, the larger version second. Undefined when a part is missing. */
export function biggerCard(input: unknown): BiggerCard | undefined {
  const text = (key: string): string => {
    const value = field(input, key);
    return typeof value === 'string' ? [...value.trim()].slice(0, LONGEST).join('') : '';
  };
  const [question, asked, bigger] = [text('question'), unbadged(text('asked')), unbadged(text('bigger'))];
  if (question === '' || asked === '' || bigger === '') return undefined;
  return { bigger: true, questions: [{ question, options: [{ label: asked }, { label: bigger }] }] };
}
/** What the person picked or typed: the screen sends the answers by the question's words. */
export const pickedOf = ({ questions: [{ question }] }: BiggerCard, answers: unknown): string | undefined => asText(field(answers, question)) ?? undefined;
/** What the agent reads once the card is answered. Skipped, denied and the first choice all mean the request as asked. */
export function biggerReply({ questions: [{ options }] }: BiggerCard, answer: string | undefined): string {
  const said = trimEnd(answer ?? '').trimStart();
  if (said === '' || said === options[0].label) return AS_ASKED;
  return said === options[1].label ? `The person wants the larger version: ${said}. Do that.` : `The person answered: ${said}.`;
}
