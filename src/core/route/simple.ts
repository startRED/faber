// What a project request plainly is, read by Faber alone when the router did not answer in time.
//
// It knows one thing: a small, well-defined piece of work, which the table starts on a lighter model than the area's usual
// one. Heavy work read as simple is the error to avoid, and no list of heavy words is ever complete, so the lists are the
// other way round: a request is small only when Faber knows every word of it. A word is added only when no request made of
// the whole list becomes heavy with it.
import { at } from '../at.ts';
import { clauses, type Asked } from './words.ts';
import { EDIT, FILING, SPELLING, TRANSLATION } from './simple_words.ts';

const CHARS = 400;
const EDIT_CHARS = 100;
/** How far after its verb a thing may be: "change the title color", "sort the files". */
const REACH = 5;
/** What stands for a text in quotes: it is what the person wants written, not words of the request. */
const LITERAL = 'literaltext';

const ACCENTS: Record<string, string> = { ç: 'c', ñ: 'n', ß: 'ss', "'": ' ', '’': ' ' };
const MARKED: Record<string, string> = { a: 'àáâãä', e: 'èéêë', i: 'ìíîï', o: 'òóôõö', u: 'ùúûü' };
for (const [plain, marked] of Object.entries(MARKED)) {
  for (const c of marked) ACCENTS[c] = plain;
}

/** Lowercase without the accents of the five languages, which people often leave out. */
const fold = (text: string): string => Array.from(text.toLowerCase(), (c) => ACCENTS[c] ?? c).join('');

const CLOSERS: Record<string, string> = { '"': '"', "'": "'", '“': '”', '‘': '’', '„': '“”', '«': '»' };
const alphanumeric = (c: string): boolean => /[\p{Alphabetic}\p{N}]/u.test(c);

/** The text with each quoted part as one `LITERAL`. A quote that never closes stays, and its words are read like any other. */
function unquoted(text: string): string {
  const chars = Array.from(text);
  let out = '';
  for (let i = 0; i < chars.length; ) {
    const closers = CLOSERS[at(chars, i)] ?? '';
    // The apostrophe of "it's" opens nothing, and the one inside 'Lu's bakery' closes nothing.
    const opens = closers !== '' && (i === 0 || !alphanumeric(at(chars, i - 1)));
    let end = -1;
    for (let j = i + 1; opens && j < chars.length && end < 0; j++) {
      if (closers.includes(at(chars, j)) && (j + 1 === chars.length || !alphanumeric(at(chars, j + 1)))) end = j;
    }
    if (end >= 0) {
      out += ` ${LITERAL} `;
      i = end + 1;
    } else {
      out += chars[i++];
    }
  }
  return out;
}

const known = new Map<string, Set<string>>();
function among(word: string, lists: readonly string[]): boolean {
  return lists.some((list) => {
    let set = known.get(list);
    if (!set) known.set(list, (set = new Set(list.split(/[\t\n\f\r ]+/).filter(Boolean))));
    return set.has(word);
  });
}

const number = (word: string): boolean => /^[0-9]*$/.test(word);

function namesFile(word: string, ends: readonly string[]): boolean {
  const dot = word.lastIndexOf('.');
  return dot > 0 && ends.includes(word.slice(dot + 1));
}

const DOCUMENTS = ['md', 'txt', 'docx'];
const PAGES = ['html', 'css'];

/** The reading of a request that is plainly small and well defined, or null when Faber is not sure. */
export function simple(text: string, attached: number): Asked | null {
  const chars = Array.from(text).length;
  // Nobody here can see an attachment, and a question may be about anything.
  if (attached > 0 || chars > CHARS || text.includes('?')) return null;
  const words = clauses(fold(unquoted(text))).flat();
  const says = (list: string) => words.some((w) => among(w, [list]));
  // A verb of `verbs` with a thing of `things` close after it.
  const does = (verbs: string, things: string) =>
    words.some((w, i) => among(w, [verbs]) && words.slice(i + 1, i + 1 + REACH).some((t) => among(t, [things])));
  const files = (ends: readonly string[]) => words.filter((w) => namesFile(w, ends)).length;
  const document = files(DOCUMENTS);
  const page = files(PAGES);
  // Every word is on one of the shape's lists, a number, or the one file it is about.
  const only = (lists: string[]) =>
    document + page <= 1 && words.every((w) => among(w, lists) || number(w) || namesFile(w, DOCUMENTS) || namesFile(w, PAGES));
  const small = (kind: string): Asked => ({ kind, difficulty: 'medium', check: 'glance', scope: 'tight', confidence: 1 });

  // An English "a" brings something new ("make a blue title"); in the others it is "the" or "to".
  const adds = says('a') && says('the make set turn replace to with');
  if (chars <= EDIT_CHARS && !adds && only([EDIT.VERBS, EDIT.RESIZE, EDIT.THINGS, EDIT.PLACES, EDIT.LOOKS, EDIT.GLUE, LITERAL])) {
    const result = says(EDIT.LOOKS) || says(LITERAL) || words.some(number);
    if ((does(EDIT.VERBS, EDIT.THINGS) && result) || does(EDIT.RESIZE, EDIT.LETTERS)) return small('code');
  }
  const misspelt = says(SPELLING.THINGS) || words.join(' ').includes('erros de portugues');
  const placed = document + page === 1 || says('readme') || says(EDIT.THINGS) || says(EDIT.PLACES);
  if (
    chars <= EDIT_CHARS &&
    misspelt &&
    placed &&
    says(SPELLING.VERBS) &&
    only([SPELLING.VERBS, SPELLING.THINGS, SPELLING.GLUE, EDIT.THINGS, EDIT.PLACES, EDIT.GLUE, 'portugues', LITERAL])
  ) {
    return small(document === 1 || says('readme') ? 'writing' : 'code');
  }
  const harmless = (w: string) => {
    const dot = w.lastIndexOf('.');
    const parts = (dot >= 0 ? w.slice(0, dot) : w).split(/[^\p{Alphabetic}\p{N}]/u);
    const name = (part: string) => among(part, [TRANSLATION.NAMES]);
    return parts.some(name) && parts.every((part) => name(part) || number(part));
  };
  if (
    says(TRANSLATION.VERBS) &&
    (document === 1 || says('readme')) &&
    page === 0 &&
    words.filter((w) => namesFile(w, DOCUMENTS)).every(harmless) &&
    only([TRANSLATION.VERBS, TRANSLATION.WORDS])
  ) {
    return small('writing');
  }
  let request = words.join(' ');
  for (const care of FILING.CARE) request = request.replaceAll(care, '');
  const filed = (w: string) =>
    among(w, [FILING.VERBS, FILING.TIDY, FILING.FILES, FILING.FOLDERS, FILING.ORDER, FILING.GLUE]) || number(w) || namesFile(w, DOCUMENTS);
  const sorted = (does(FILING.VERBS, FILING.FILES) && does(FILING.BY, FILING.ORDER)) || (says(FILING.TIDY) && says(FILING.FILES));
  const copied = words.some((w, i) => {
    if (!among(w, [FILING.FILES])) return false;
    const before = words.slice(0, i).findLast((b) => !among(b, [FILING.ARTICLES]));
    return before !== undefined && among(before, [FILING.INTO]);
  });
  const all = request.split(/[\t\n\f\r ]+/).filter(Boolean);
  if (sorted && !copied && says(FILING.FOLDERS) && document <= 1 && all.every(filed)) return small('other');
  return null;
}
