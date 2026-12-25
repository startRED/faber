// A conversation's name, from its first request until something better names it.
import { takeChars, trim, words } from '../../lib/text.ts';
import titles from '../../../ui/locales/conversation-titles.json' with { type: 'json' };

const LONGEST = 120;
const FROM_REQUEST = 60;
// Characters nobody sees, which could make one title look like another. The joiners U+200C and U+200D stay: Persian, Indic and
// emoji text is spelled with them.
const UNSEEN = /[\p{Cc}\u{AD}\u{61C}\u{180E}\u{200B}\u{200E}\u{200F}\u{2028}-\u{202E}\u{2060}-\u{206F}\u{FEFF}\u{FFF9}-\u{FFFB}]/gu;
const seen = (text: string): string => text.replace(UNSEEN, '');

const hostOf = (text: string): string | undefined => {
  const link = trim(text);
  if (/\s/u.test(link) || !/^https?:/i.test(link) || !URL.canParse(link)) return undefined;
  return new URL(link).hostname || undefined;
};
/** Its first words, or the site when it is only a link. */
export const titleOf = (request: string, language = 'en'): string => {
  const host = hostOf(request);
  if (host === undefined) return takeChars(seen(words(request).join(' ')), FROM_REQUEST);
  const templates: Record<string, string> = titles;
  return takeChars((templates[language] ?? titles.en).replace('{host}', () => host), LONGEST);
};
/** What a person typed as a name; empty when nothing of it can be seen. */
export const typedTitle = (typed: string): string => takeChars(trim(seen(typed)), LONGEST);
