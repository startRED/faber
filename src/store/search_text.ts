// What of a message can be found, how its words are compared, and the piece of it a hit shows.
import { type Codec, bool, def, json, opt, req, str, struct, u64 } from '../shared/codec/codec.ts';
import { area, role, status, vendor } from '../shared/codec/model.ts';
import type { Area, Message } from '../shared/model.ts';
import type { MessageHighlight } from '../shared/store.ts';
import { charCount, takeChars } from '../lib/text.ts';

// ---- Words ----

const LETTERS: readonly (readonly [RegExp, string])[] = [
  [/[\u0300-\u036f]+/g, ''],
  [/[àáâãäå]/g, 'a'],
  [/ç/g, 'c'],
  [/[èéêë]/g, 'e'],
  [/[ìíîï]/g, 'i'],
  [/ñ/g, 'n'],
  [/[òóôõö]/g, 'o'],
  [/[ùúûü]/g, 'u'],
  [/[ýÿ]/g, 'y'],
];
/** Small letters without the accents of the screen's five languages, whether an accent is part of the letter or beside it. */
export const normalize = (text: string): string => {
  // JavaScript writes a last sigma another way, and a word would then not begin with what was typed of it.
  const small = text.replaceAll('Σ', 'σ').toLowerCase();
  return /[^\0-\x7f]/.test(small) ? LETTERS.reduce((t, [from, to]) => t.replace(from, to), small) : small;
};

const TOKEN = /[\p{Alphabetic}\p{N}]+/gu;
/** The words of a normalized text with where each begins. One letter alone or more than 32 is no word. */
export function* wordSpans(text: string): Generator<readonly [at: number, word: string]> {
  for (const { 0: word, index } of text.matchAll(TOKEN)) {
    // No character takes more than two units, so a very long run is not counted.
    const count = word.length > 64 ? word.length : charCount(word);
    if (count >= 2 && count <= 32) yield [index, word];
  }
}
/** The words asked for: of the first 256 characters. */
export const queryWords = (query: string): string[] => [...wordSpans(normalize(takeChars(query, 256)))].map(([, word]) => word);

/** Whether every word of `query` begins some word of `text`: how a note is matched like a message. */
export const matches = (text: string, query: string): boolean => {
  const wanted = queryWords(query);
  const has = [...wordSpans(normalize(text))].map(([, word]) => word);
  return wanted.length > 0 && wanted.every((w) => has.some((h) => h.startsWith(w)));
};

// ---- What is close, for an agent whose words are nowhere together ----

/** A word without the ending that gender, number and tense change. A number, or a short word, stays whole. */
const stem = (word: string): string => (word.length < 5 || /^\p{N}/u.test(word) ? word : word.slice(0, word.length < 7 ? -1 : -2));
/** The words asked for without their endings. The short ones (`de`, `the`) tell nothing about what is close. */
export const stemsOf = (query: string): string[] => [...new Set(queryWords(query).filter((word) => word.length > 3 || /\p{N}/u.test(word)).map(stem))];
/** What each word is worth when `counts` of `places` have it: the rarer the more, and nothing when none has. */
export const worthOf = (counts: readonly number[], places: number): number[] => counts.map((n) => (n === 0 ? 0 : Math.log(1 + places / n)));
export const sum = (numbers: readonly number[]): number => numbers.reduce((all, n) => all + n, 0);
/** What each of `stems` is worth in this text: its weight when some word begins with it, else nothing. */
export const heldIn = (text: string, stems: readonly string[], weights: readonly number[]): number[] => {
  const held = stems.map(() => 0);
  for (const [, word] of wordSpans(normalize(text))) for (let i = 0; i < stems.length; i++) if (held[i] === 0 && word.startsWith(stems[i]!)) held[i] = weights[i]!;
  return held;
};

/** Whether one of the sorted words, a line each, begins with `prefix`. Nothing is kept beside the words themselves. */
export const hasPrefix = (sorted: string, prefix: string): boolean => {
  let [low, high] = [0, sorted.length];
  while (low < high) {
    const middle = low + ((high - low) >> 1);
    const start = middle === low ? low : Math.max(low, sorted.lastIndexOf('\n', middle - 1) + 1);
    const next = sorted.indexOf('\n', middle);
    const end = next < 0 || next > high ? high : next;
    const word = sorted.slice(start, end);
    if (word.startsWith(prefix)) return true;
    if (word < prefix) low = end + 1;
    else high = start - 1;
  }
  return false;
};

/** No document keeps more words than this, whatever is in it. */
export const WORD_LIMIT = 20_000;
/** Gathers the distinct words of a conversation. Of too many, the first in order stay and the answer says so. */
export const vocabulary = (): { add(text: string): void; done(): { words: string; complete: boolean } } => {
  let words = new Set<string>();
  let complete = true;
  const cut = (): string[] => {
    const sorted = [...words].sort();
    if (sorted.length <= WORD_LIMIT) return sorted;
    complete = false;
    return sorted.slice(0, WORD_LIMIT);
  };
  return {
    add(text) {
      for (const [, word] of wordSpans(normalize(text))) words.add(word);
      if (words.size > 4 * WORD_LIMIT) words = new Set(cut());
    },
    done: () => ({ words: cut().join('\n'), complete }),
  };
};

// ---- What of a conversation is read ----

export interface SearchHead {
  id: string;
  title: string;
  area: Area;
  projectId?: string;
  temporary: boolean;
  updatedAt: number;
  archivedAt?: number;
  startedBy?: string;
}
export const searchHead: Codec<SearchHead> = struct<SearchHead>({
  id: req(str),
  title: req(str),
  area: req(area),
  projectId: opt(str),
  temporary: def(bool, () => false),
  updatedAt: req(u64),
  archivedAt: opt(u64),
  startedBy: opt(str),
});

export type SearchMessage = Pick<Message, 'id' | 'at' | 'role' | 'vendor' | 'text' | 'status' | 'finishedAt' | 'activityEnd'> & { wake?: unknown };
export const searchMessage: Codec<SearchMessage> = struct<SearchMessage>({
  id: def(str, () => ''),
  at: def(u64, () => 0),
  role: req(role),
  vendor: opt(vendor),
  text: req(str),
  wake: opt(json),
  status: opt(status),
  finishedAt: opt(u64),
  activityEnd: opt(u64),
});

/** The person's words, or the final answer without what the model said while it worked. */
export const visible = (m: SearchMessage): string => {
  if (m.wake !== undefined || (m.role === 'assistant' && m.status === 'streaming' && m.finishedAt === undefined)) return '';
  const start = m.role === 'assistant' ? (m.activityEnd ?? 0) : 0;
  // A place inside a character counts from the next one.
  const inside = start > 0 && start < m.text.length && m.text.codePointAt(start - 1)! > 0xffff;
  return m.text.slice(inside ? start + 1 : start);
};

// ---- The piece a hit shows ----

const lengthOf = (c: string): number => (c < '\x80' ? 1 : normalize(c).length);
/** The place `count` characters before `at`. */
const back = (text: string, at: number, count: number): number => {
  for (let left = count; left > 0 && at > 0; left--) at -= at > 1 && text.codePointAt(at - 2)! > 0xffff ? 2 : 1;
  return at;
};

/** The surroundings of the first word found, `span` characters, and every match in them; undefined when a word is missing. */
export const snippet = (text: string, words: readonly string[], span = 80): { snippet: string; highlights: MessageHighlight[] } | undefined => {
  const normalized = normalize(text);
  const found: (readonly [number, string])[] = [];
  let first = Infinity;
  for (const word of words) {
    const at = firstOf(normalized, word);
    if (at === undefined) return undefined;
    first = Math.min(first, at);
  }
  // The place in the text of the character that holds the first match, and how much of the normalized text comes before the piece.
  let at = 0;
  for (let passed = 0; at < text.length; ) {
    const c = String.fromCodePoint(text.codePointAt(at)!);
    passed += lengthOf(c);
    if (passed > first) break;
    at += c.length;
  }
  const start = back(text, at, 36);
  const end = start + takeChars(text.slice(start, start + 2 * span), span).length;
  const base = normalize(text.slice(0, start)).length;
  // Only this small window needs a map from normalized places to its own, even in an enormous answer.
  const places = new Map<number, number>();
  let place = base;
  for (let i = start; i < end; ) {
    const c = String.fromCodePoint(text.codePointAt(i)!);
    const length = lengthOf(c);
    for (let k = 0; k < length; k++) places.set(place + k, i);
    place += length;
    i += c.length;
  }
  places.set(place, end);
  const [before, after] = [start > 0 ? '…' : '', end < text.length ? '…' : ''];
  const shown = (i: number): number => before.length + i - start;
  const near = normalized.slice(base, place + 70);
  // A word cut by the edge of the piece began before it.
  const whole = base === 0 || !/[\p{Alphabetic}\p{N}]$/u.test(normalized.slice(Math.max(0, base - 2), base));
  for (const [offset, token] of wordSpans(near)) if (offset > 0 || whole) for (const word of words) if (token.startsWith(word)) found.push([base + offset, word]);
  const ranges = found
    .filter(([from]) => places.has(from) && places.get(from)! < end)
    .map(([from, word]) => ({ start: shown(places.get(from)!), end: shown(places.get(from + word.length) ?? end) }))
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const highlights: MessageHighlight[] = [];
  for (const range of ranges) {
    const last = highlights.at(-1);
    if (last && last.end >= range.start) last.end = Math.max(last.end, range.end);
    else highlights.push(range);
  }
  return { snippet: before + text.slice(start, end) + after, highlights };
};
const firstOf = (normalized: string, word: string): number | undefined => {
  for (const [at, token] of wordSpans(normalized)) if (token.startsWith(word)) return at;
  return undefined;
};
