// The reply's language, named on every turn: a long turn full of English code, tool output and reports drifts into English
// after a request in another language. The persona states the rule once; each turn that goes out ends with a short note
// naming the language of the person's latest own words. English needs none: the drift goes towards it.
import { languageName } from '../drivers/persona.ts';
import { byteLength, lines, trimStart, words as wordsOf } from '../lib/text.ts';

/** Letters and small words only one of the screen's other languages uses, with the words a short request is made of. */
const MARKS: readonly (readonly [code: string, letters: string, small: string])[] = [
  [
    'pt-BR',
    'ãõ',
    'de da das dos para pra com em na nos nas e ou o os um uma uns umas por pelo pela sem ao aos que não sobre entre até mais seu sua cada também tbm você vc isso esse essa está tá é como deveria eu meu minha quero preciso consegue pode faz fazer arruma arrumar corrige corrija conserta deu erro agora aqui ainda tudo muito obrigado',
  ],
  ['es', 'ñ¿¡', 'de del la el los las para y o un una por al que sobre entre hasta más su sus cada también usted está como yo mi quiero necesito puedes puede hacer arregla arreglar corrige esto aquí ahora todavía muy gracias'],
  ['fr', 'èëîïœùûÿ', 'de du des la les pour avec et ou un une par sans au aux sur dans que chaque aussi vous est comme ne pas je mon ma veux besoin peux peut faire corrige corriger ceci ici maintenant encore tout très merci'],
  ['de', 'äöüß', 'der das den dem des und oder für mit ein eine einen zu zum zur von vom auf aus bei nach über im ist nicht auch sie wie ich mein meine will brauche kannst kann machen behebe beheben dies hier jetzt noch alles sehr danke bitte'],
];
// Language codes ("es", "en") and words English text carries alone ("le parser") are left out of the lists above.
const ENGLISH = 'the and to of is you that it with for this on be are was have not what can please in at from by an into';

/** The person's own words of a message: no quoted lines, no code, no links or paths, no names. */
const ownWords = (text: string): string[] => {
  const unquoted = lines(text).filter((line) => !trimStart(line).startsWith('>')).join('\n');
  const outside = (pieces: string[]): string[] => pieces.filter((_, at) => at % 2 === 0);
  const own = outside(unquoted.split('```')).flatMap((part) => outside(part.split('`'))).join(' ');
  const tokens = wordsOf(own).filter((token) => !/[/\\]/.test(token)).join(' ').split(/\P{Alphabetic}/u).filter((word) => word !== '');
  const capital = (at: number): boolean => /^\p{Uppercase}/u.test(tokens[at] ?? '');
  // A capitalised word past the first, and a particle between two ("João da Silva").
  return tokens.filter((word, at) => at === 0 || !(capital(at) || (capital(at - 1) && capital(at + 1) && byteLength(word) <= 4))).map((word) => word.toLowerCase());
};

/**
 * The screen language a message reads in, when it is not English: the one with the most marks (a word, or one of its letters
 * once), a unique best, and more than half the English words, since a request may quote some. Two marks decide; one decides
 * for the language the person chose for the screen, so "Pode continuar?" on a Portuguese screen is Portuguese.
 */
// shortcut: a long English log pasted without a fence or `>` can outweigh a short request; the persona's own rule still holds.
export const languageOf = (text: string, screen?: string): string | undefined => {
  // Each word counts once: a request that repeats one shared word ("the todo list") is not a language.
  const said = new Set(ownWords(text));
  const count = (list: string): number => list.split(' ').filter((word) => said.has(word)).length;
  const scores = MARKS.map(([code, letters, small]) => ({ code, score: count(small) + ([...said].some((word) => [...word].some((c) => letters.includes(c))) ? 1 : 0) }));
  const english = count(ENGLISH);
  const best = Math.max(...scores.map(({ score }) => score));
  const [first, ...others] = scores.filter(({ score }) => score === best);
  const enough = best >= 2 || (best === 1 && english === 0 && screen === first?.code);
  return enough && best * 2 > english && others.length === 0 ? first?.code : undefined;
};

export const languageNote = (code: string): string | undefined => {
  const name = languageName(code);
  return name && `(From Faber, not the person: the person writes in ${name}. Write every message they read in ${name}, also late in long work, whatever language the code, files, tools or helpers use.)`;
};

/** `text` with the note naming the language `words` read in, if any. A slash command goes out as it is: the CLI reads its first word. */
export const withLanguageNote = (text: string, words: string, screen?: string): string => {
  const code = text.startsWith('/') ? undefined : languageOf(words, screen);
  const note = code === undefined ? undefined : languageNote(code);
  return note === undefined ? text : `${text}\n\n${note}`;
};
