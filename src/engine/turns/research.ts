import { isSpace, trimStart } from '../../lib/text.ts';

const ASKS = '/research';
/** The question of a message that asks for research; undefined for any other message. */
export const researchQuestion = (text: string): string | undefined => {
  if (!text.startsWith(ASKS)) return undefined;
  const rest = text.slice(ASKS.length);
  return rest === '' || isSpace(rest.charAt(0)) ? trimStart(rest) : undefined;
};
