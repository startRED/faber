// Where a conversation's copy lives and what its branch is called.
import type { WorkCopy } from '../../../shared/model.ts';
import { asciiLower, takeChars, words } from '../../../lib/text.ts';
import { join } from '../../../store/permissions/path.ts';
import { nativePath } from '../git.ts';

/** The folder that holds every conversation's copy, in its ordinary form: git does not take the `\\?\` one. */
export const home = (data: string): string => join(nativePath(data), 'copies');
/** A conversation id that can name a folder: a UUID's letters, digits and dashes. */
export const validConversation = (id: string): boolean => /^[A-Za-z0-9-]{1,64}$/.test(id);
/** What the copy of a conversation nobody began yet is on: its first message gives it the real name. */
export const readyBranch = (id: string): string => `faber/ready-${asciiLower(id)}`;
/** A branch Faber made for a conversation: `faber/` and lowercase letters, digits and dashes. */
export const ownBranch = (branch: string): boolean => /^faber\/[a-z0-9-]{1,64}$/.test(branch);

/** The project's folder inside the copy, where the agent starts. */
export const copyFolder = (copy: WorkCopy): string => (copy.sub ?? '').split('/').filter(Boolean).reduce(join, copy.path);

const PLAIN: readonly (readonly [string, string])[] = [
  ['áàâãäÁÀÂÃÄ', 'a'], ['éèêëÉÈÊË', 'e'], ['íìîïÍÌÎÏ', 'i'], ['óòôõöÓÒÔÕÖ', 'o'], ['úùûüÚÙÛÜ', 'u'], ['çÇ', 'c'], ['ñÑ', 'n'], ['ß', 's'],
];
const folded = new Map(PLAIN.flatMap(([letters, plain]) => Array.from(letters, (letter) => [letter, plain] as const)));
const fold = (char: string): string => folded.get(char) ?? (/^[A-Za-z0-9]$/.test(char) ? asciiLower(char) : ' ');

const LONGEST = 28;
/** `faber/` and up to four words of the conversation's first message in plain letters, then four characters of its id, so
 * two conversations about the same thing never share a branch. `apart` goes before the words: the test edition has the same
 * conversations as the installed Faber, and git lets a branch be in one copy only. */
export function branchFor(text: string, id: string, apart = ''): string {
  let name = '';
  for (const word of words(Array.from(text, fold).join('')).slice(0, 4)) {
    // A long first word is cut; a later one that does not fit ends the name.
    if (name === '') name = word.slice(0, LONGEST);
    else if (name.length + 1 + word.length <= LONGEST) name += `-${word}`;
    else break;
  }
  const tag = asciiLower(takeChars(id.replace(/[^A-Za-z0-9]/g, ''), 4));
  return `faber/${apart}${name || 'work'}-${tag}`;
}
