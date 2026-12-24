// What `route.ts` and `route/simple.ts` both need, apart so that neither imports the other.

/** What the small model said about a request: the only thing kept from the router while the user types. */
export interface Asked {
  kind: string;
  difficulty: string;
  /** How easily the person can tell a wrong answer from a right one (`CHECKS`); missing or unknown reads as `glance`. */
  check: string;
  scope: string;
  confidence: number;
}

/** The message's clauses (split at , ; . ! ? :), each a list of lowercase words without edge punctuation. */
export function clauses(text: string): string[][] {
  const all: string[][] = [[]];
  for (const raw of text.toLowerCase().replaceAll('’', "'").split(/\p{White_Space}+/u)) {
    if (raw === '') continue;
    const word = raw.replace(/^[^\p{Alphabetic}\p{N}]+|(?<![^\p{Alphabetic}\p{N}])[^\p{Alphabetic}\p{N}]+$/gu, '');
    if (word !== '') all[all.length - 1].push(word);
    if (/[,;.!?:]$/.test(raw)) all.push([]);
  }
  return all;
}
