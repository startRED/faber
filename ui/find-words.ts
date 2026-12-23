import { fold } from './sidebar.ts';

// Finding rows by what a person wants, in their own words: "testar meu site" finds what tests sites.

/** Words that say nothing about what is wanted, in the five languages of the screen, without accents. */
const FILLER = new Set((
  'a ao aos as com como da das de do dos e em eu fazer isso me meu meus minha minhas na nas no nos o os ou para por pra pro quero que se um uma umas uns '
  + 'an and any do for from how i in is it make my of on or some that the this to want with your '
  + 'al con del el en es esta este hacer la las lo los mi mis mis por quiero su sus una unas unos y '
  + 'au aux avec ce ces cette des dans du et faire je le les ma mes mon notre pour sur un une votre veux '
  + 'am auf aus das dem den der die ein eine einen einer fur ich im ist machen mein meine meinen mit oder und von will zu zum zur'
).split(' '));

/** The start of a word, short enough that its other forms begin the same way ("testar", "testes", "testing"). */
const stem = (word: string) => (word.length > 4 ? word.slice(0, Math.max(4, word.length - 2)) : word);

/** The rows a search holds. Case and accents never matter. What holds the whole phrase comes alone; when nothing does, the
 * rows that hold its words, the ones with the most and rarest first. */
export function findWords<T>(rows: readonly T[], query: string, textOf: (row: T) => string): T[] {
  const phrase = fold(query.trim());
  if (!phrase) return [...rows];
  const texts = rows.map((row) => fold(textOf(row)));
  const whole = rows.filter((_, i) => texts[i]!.includes(phrase));
  if (whole.length) return whole;
  const words = [...new Set(phrase.split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 1 && !FILLER.has(word)).map(stem))];
  const spaced = texts.map((text) => ` ${text.replace(/[^\p{L}\p{N}]+/gu, ' ')}`);
  const score = rows.map(() => 0);
  for (const word of words) {
    const held = spaced.map((text) => text.includes(` ${word}`));
    const weight = Math.log(1 + rows.length / Math.max(1, held.filter(Boolean).length));
    held.forEach((has, i) => { if (has) score[i]! += weight; });
  }
  const best = Math.max(0, ...score);
  if (!best) return [];
  return rows.map((row, i) => ({ row, score: score[i]! })).filter((it) => it.score >= best * 0.6).sort((a, b) => b.score - a.score).map((it) => it.row);
}
