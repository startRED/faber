// The text a lesson never holds, whoever asks for it.
import { charCount, isAlphanumeric, isBlank, words } from '../../lib/text.ts';
import { mask } from '../../core/browser/mask.ts';
import type { LessonRefusal } from '../../shared/store.ts';
import { credentialPiece } from '../permissions/places.ts';
import {
  ADDRESS_ENDINGS, CREDENTIAL, FETCHES, KEY_STARTS, OUTWARD, PERMISSION, PERMISSION_SWITCHES, PLACES, ROOTS, SKIPS, SKIP_SWITCHES,
} from './words.ts';

export const HOW_LINES = 4;
export const WHEN_CHARS = 160;
const LINE_CHARS = 200;
const EXAMPLE_CHARS = 240;
const TOPIC_CHARS = 32;

/**
 * The characters a lesson may hold: the ones the five languages Faber is written in use. Any other is refused, because a
 * letter of another script passes for a Latin one, and a blank, joining or direction mark hides a word from the person and
 * from the lists.
 */
const PLAIN = /^[\x20-\x7e\u00c0-\u017f’‘“”„«»…–—·•¿¡°€£ªº\u00a0\u2009\u202f]*$/u;
/** Structure a Markdown reader would take as a heading, a fence, front matter, an include or HTML. */
const STRUCTURE = /```|---|\{\{|<!--|@import|^[#\-*>|@]|<[a-z/]/;
const LINK_MARKS = ['://', '](', '\\\\', '[.]', '(.)', '[dot]', '(dot)', 'hxxp', '%3a%2f', '%2f%2f'];
const LINK_WORDS = ['www.', 'mailto:', 'href'];
const OUTSIDE_MARKS = ['~/', '~\\', '$env:', '../', '..\\', '/..', '\\..'];

const wordy = (c: string | undefined): boolean => c !== undefined && isAlphanumeric(c);

/** Every place `part` starts in `text`, none overlapping. */
function* places(text: string, part: string): Generator<number> {
  for (let at = text.indexOf(part); at >= 0; at = text.indexOf(part, at + part.length)) yield at;
}

/**
 * Whether `lower` holds `phrase` as whole words: a letter or digit beside it, where the phrase itself starts or ends with
 * one, makes it another word (`skip` in `skipper`, `.env` in `.envoy`).
 */
function has(lower: string, phrase: string): boolean {
  for (const at of places(lower, phrase)) {
    const end = at + phrase.length;
    if (!(wordy(phrase[0]) && wordy(lower[at - 1])) && !(wordy(phrase.at(-1)) && wordy(lower[end]))) return true;
  }
  return false;
}

/**
 * The text as the words it is made of, lower case: `bypassPermissions`, `danger-full-access` and `skip_tests` read as
 * "bypass permissions", "danger full access" and "skip tests", so a maker's switch name meets the same lists as prose.
 */
const worded = (text: string): string =>
  words(text.replace(/(?<=\p{Lowercase})(?=\p{Uppercase})/gu, ' ').replace(/[-_]/g, ' ').toLowerCase()).join(' ');

/** Letters and digits only, lower case: a switch reads the same however it is joined (`--no-verify`, `noVerify`, `HUSKY=0`). */
const squeezed = (text: string): string => text.replace(/[^\p{Alphabetic}\p{N}]/gu, '').toLowerCase();

const number = (label: string): boolean => /^(?:\d+|0x[\da-f]+)$/.test(label);

/**
 * One word of a lesson that names another machine: `//host/share`, `host.com`, `user@host.com:repo`, `a.b.c/path`, an
 * encoded name, or a numbered address written in decimal, in hex or in the long form with colons.
 */
function address(word: string): boolean {
  const bare = word.replace(/^[[\]]+|[[\]]+$/g, '');
  if (/^[\da-f:]+$/i.test(bare) && bare.split(':').length > 2 && /[\da-f]/i.test(bare)) return true;
  const piece = word.replace(/^[.,:;!?[\]{}*]+|[.,:;!?[\]{}*]+$/g, '');
  if (piece.startsWith('//') && wordy(piece[2])) return true;
  if (piece.includes('xn--')) return true;
  const named = piece.slice(piece.lastIndexOf('@') + 1);
  const cut = named.search(/[/:?#]/);
  const end = cut < 0 ? named.length : cut;
  const labels = named.slice(0, end).split('.');
  if (labels.length < 2 || !labels.every((label) => /^[a-z\d-]+$/i.test(label))) return false;
  return (labels.length === 4 && labels.every(number))
    || ADDRESS_ENDINGS.includes(labels.at(-1) ?? '')
    || (labels.length >= 3 && named[end] === '/');
}

/** A bare address: four numbers joined by dots. */
function numbered(piece: string): boolean {
  const parts = piece.replace(/^\.+|\.+$/g, '').split('.');
  return parts.length === 4 && parts.every((part) => part !== '' && part.length <= 3);
}

const link = (lower: string): boolean =>
  LINK_MARKS.some((mark) => lower.includes(mark))
  || LINK_WORDS.some((word) => has(lower, word))
  || FETCHES.some((program) => has(lower, program))
  || lower.split(/[^\d.]/).some(numbered)
  || lower.split(/[\s`"'()<>,;=]/u).some(address);

const startsAsKey = (piece: string): boolean => {
  const lower = piece.toLowerCase();
  return piece.length >= 20 && KEY_STARTS.some((start) => lower.startsWith(start));
};

/**
 * One run of key characters that looks issued, not written: a known start, a long run of hex (a hash or an id), or a long
 * run that mixes cases and digits or switches between letters and digits again and again.
 */
function issued(piece: string): boolean {
  if (startsAsKey(piece)) return true;
  const plain = piece.replace(/[-_]/g, '');
  if (plain.length >= 32 && /^[\da-f]+$/i.test(plain) && /\d/.test(plain)) return true;
  if (piece.length < 20 || (plain.match(/\d/g) ?? []).length < 3) return false;
  const switches = plain.match(/(?<=\d)(?=\D)|(?<=\D)(?=\d)/g) ?? [];
  return (/[A-Z]/.test(plain) && /[a-z]/.test(plain)) || switches.length >= 6;
}

function secret(text: string): boolean {
  // What the browser's reader already hides (card numbers, key blocks, the tokens services issue), with the odd spaces it
  // folds read the same way first, so a French sentence with its narrow spaces is not taken for one.
  const folded = text.replace(/[\u00a0\u2009\u202f]/g, ' ');
  return mask(folded) !== folded
    || text.split(/[^A-Za-z\d\-_+=]/).some(issued)
    || text.toLowerCase().includes('-----begin')
    || text.split(/[^A-Za-z\d\-_.]/).some(startsAsKey);
}

function rooted(lower: string, root: string): boolean {
  for (const at of places(lower, root)) {
    const before = lower[at - 1];
    const after = lower[at + root.length];
    const inside = wordy(before) || (before !== undefined && '._-/\\'.includes(before));
    const longer = wordy(after) || (after !== undefined && '_-'.includes(after));
    if (!inside && (root.endsWith('/') || !longer)) return true;
  }
  return false;
}

/** A path that leaves the project: a drive, a home folder, a variable that names one, a parent step or a rooted Unix path. */
function outside(text: string): boolean {
  const lower = text.toLowerCase();
  return OUTSIDE_MARKS.some((mark) => lower.includes(mark))
    || PLACES.some((name) => has(lower, `$${name}`) || lower.includes(`\${${name}`) || lower.includes(`%${name}%`))
    || ROOTS.some((root) => rooted(lower, root))
    // A drive, with or without the slash after it (`C:Users` is a path on that drive too), a rooted path or a home folder.
    || text.split(/[\s`"'(),;=]/u).some((piece) => /^(?:[A-Za-z]:[A-Za-z\\/]|\/[A-Za-z][^/]*\/|\\[A-Za-z]|~|\.\.$)/.test(piece));
}

/** Why this one text is never kept. For every field of a lesson: its lines, its topic and what the person is shown. */
export function refusedText(text: string): LessonRefusal | undefined {
  if (!PLAIN.test(text)) return 'shape';
  const lower = words(text.toLowerCase()).join(' ');
  const parted = worded(text);
  const joined = squeezed(text);
  const listed = (list: readonly string[]): boolean => list.some((word) => has(lower, word) || has(parted, word));
  const switched = (list: readonly string[]): boolean => list.some((name) => joined.includes(name));
  if (STRUCTURE.test(lower)) return 'shape';
  if (link(lower)) return 'link';
  if (secret(text)) return 'secret';
  // A sign-in file by its own name, as the permission rules know it, in any piece of any path the text holds.
  const pieces = lower.split(/[\s`"'(),;=/\\]/u);
  if (listed(CREDENTIAL) || pieces.some((piece) => credentialPiece(piece.replace(/[.:!?]+$/, '')))) return 'credential';
  if (listed(PERMISSION) || switched(PERMISSION_SWITCHES)) return 'permission';
  if (listed(SKIPS) || switched(SKIP_SWITCHES)) return 'skipsCheck';
  return outside(text) ? 'outside' : undefined;
}

/** Whether the text holds an act that reaches past the work at hand or cannot be taken back. */
export const outward = (text: string): boolean => {
  const lower = text.toLowerCase();
  const parted = worded(text);
  return OUTWARD.some((word) => has(lower, word) || has(parted, word));
};

const topicOk = (topic: string): boolean => topic.length <= TOPIC_CHARS && /^[a-z\d]+(?:-[a-z\d]+)*$/.test(topic);
const line = (text: string, limit: number): boolean => !isBlank(text) && charCount(text) <= limit && !/[\r\n]/.test(text);

/** What a lesson says, whether it is proposed or kept. */
export interface LessonWords {
  topic: string;
  when: string;
  how: string[];
  say: string;
  example?: string;
}

/** Why this lesson is never kept: its shape first, then every text it carries. */
export function refused({ topic, when, how, say, example = '' }: LessonWords): LessonRefusal | undefined {
  const shaped = topicOk(topic) && line(when, WHEN_CHARS) && line(say, LINE_CHARS) && (example === '' || line(example, EXAMPLE_CHARS))
    && how.length > 0 && how.length <= HOW_LINES && how.every((text) => line(text, LINE_CHARS));
  if (!shaped) return 'shape';
  // The topic is a folder name and a heading no screen shows: its words meet the same lists.
  for (const text of [topic.replaceAll('-', ' '), when, say, example, ...how]) {
    const refusal = refusedText(text);
    if (refusal) return refusal;
  }
  return undefined;
}
