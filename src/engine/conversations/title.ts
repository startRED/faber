// A conversation's name, from its first request until something better names it.
import { takeChars, trim, visible, words } from '../../lib/text.ts';
import titles from '../../../ui/locales/conversation-titles.json' with { type: 'json' };

const LONGEST = 120;
const FROM_REQUEST = 60;

const hostOf = (text: string): string | undefined => {
  const link = trim(text);
  if (/\s/u.test(link) || !/^https?:/i.test(link) || !URL.canParse(link)) return undefined;
  return new URL(link).hostname || undefined;
};
/** Its first words, or the site when it is only a link. */
export const titleOf = (request: string, language = 'en'): string => {
  const host = hostOf(request);
  if (host === undefined) return takeChars(visible(words(request).join(' ')), FROM_REQUEST);
  const templates: Record<string, string> = titles;
  return takeChars((templates[language] ?? titles.en).replace('{host}', () => host), LONGEST);
};
/** What a person typed as a name; empty when nothing of it can be seen. */
export const typedTitle = (typed: string): string => takeChars(trim(visible(typed)), LONGEST);
