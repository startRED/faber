// What never reaches the agent, its replies or the step log from a page: card numbers, private keys and the tokens services
// hand out. The page's own fields are judged by what they are (a password field's value never leaves the page, `act.js`);
// this reads the words themselves, so a number or a key written in a paragraph, a title or a field's value is hidden too.
//
// Shapes, not guesses: a card number is 13 to 19 digits that pass the Luhn sum, a key is a word with a prefix a service uses,
// a JWT, a private-key block, or a long word that mixes upper case, lower case and digits (a hex hash is none of those:
// commit ids and checksums stay readable).

const CARD = '[card number hidden]';
const SECRET = '[secret hidden]';
const KEY_BLOCK = '[private key hidden]';

/** The prefixes services give their tokens, with the fewest characters a whole token has. */
export const PREFIXES: readonly (readonly [string, number])[] = [
  ['sk-', 20], ['sk_live_', 20], ['sk_test_', 20], ['pk_live_', 20], ['rk_live_', 20], ['ghp_', 20], ['gho_', 20], ['ghu_', 20],
  ['ghs_', 20], ['ghr_', 20], ['github_pat_', 30], ['glpat-', 20], ['xox', 20], ['xapp-', 20], ['npm_', 30], ['hf_', 30],
  ['shpat_', 30], ['SG.', 30], ['whsec_', 20], ['rk_test_', 20], ['ya29.', 20], ['dop_v1_', 30], ['pypi-', 30], ['ntn_', 30],
  ['lin_api_', 30],
];

/** `text` with every card number, private key and token in it replaced by a short note saying what was there. */
export function mask(text: string): string {
  // Invisible characters would split a number or a token into harmless pieces; odd spaces would split a card number.
  const plain = text
    .replace(/[\u{200b}-\u{200f}\u{ad}\u{2060}\u{feff}\u{202a}-\u{202e}\u{e0000}-\u{e007f}]/gu, '')
    .replace(/[\u00a0\u2009\u202f]/g, ' ');
  return tokens(cards(keyBlocks(plain)));
}

function keyBlocks(text: string): string {
  const BEGIN = '-----BEGIN ';
  let out = '';
  let rest = text;
  for (let start = rest.indexOf(BEGIN); start >= 0; start = rest.indexOf(BEGIN)) {
    const after = rest.slice(start);
    const labelEnd = after.indexOf('-----', BEGIN.length);
    if (labelEnd < 0) break;
    if (!after.slice(BEGIN.length, labelEnd).includes('PRIVATE KEY')) {
      out += rest.slice(0, start + BEGIN.length);
      rest = rest.slice(start + BEGIN.length);
      continue;
    }
    out += rest.slice(0, start) + KEY_BLOCK;
    // To the end line of the block, or to the end of the text when it was cut before it.
    const end = after.indexOf('-----END ', labelEnd);
    const close = end < 0 ? -1 : after.indexOf('-----', end + '-----END '.length);
    rest = close < 0 ? '' : after.slice(close + 5);
  }
  return out + rest;
}

function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    const d = digits.charCodeAt(digits.length - 1 - i) - 48;
    sum += i % 2 === 1 ? (d * 2 > 9 ? d * 2 - 9 : d * 2) : d;
  }
  return sum % 10 === 0;
}

const isDigit = (c: string | undefined): boolean => c !== undefined && c >= '0' && c <= '9';
const isAlnum = (c: string | undefined): boolean => c !== undefined && /^[A-Za-z0-9]$/.test(c);
const isGap = (c: string | undefined): boolean => c === ' ' || c === '-' || c === '.' || c === '\n';

function cards(text: string): string {
  let out = '';
  let i = 0;
  let copied = 0;
  while (i < text.length) {
    // A run starts at a digit that is not the tail of a longer word (`abc123`, `v2.4`).
    if (!isDigit(text[i]) || (i > 0 && (isAlnum(text[i - 1]) || text[i - 1] === '_'))) {
      i++;
      continue;
    }
    // Groups of digits joined by one or two spaces, dashes, dots or line breaks: a card is some whole groups of the run (a
    // quantity or a security code beside it must not hide it).
    const groups: [number, number][] = [];
    let end = i;
    for (;;) {
      const start = end;
      while (isDigit(text[end])) end++;
      groups.push([start, end]);
      let gap = 0;
      while (gap < 3 && isGap(text[end + gap])) gap++;
      if (gap >= 1 && gap <= 2 && isDigit(text[end + gap])) end += gap;
      else break;
    }
    const glued = isAlnum(text[end]);
    for (let a = 0; a < groups.length; ) {
      let digits = '';
      let hit: [number, number] | null = null;
      for (let b = a; b < groups.length; b++) {
        const [start, stop] = groups[b] as [number, number];
        if (digits.length + (stop - start) > 19) break;
        digits += text.slice(start, stop);
        // Keep the longest matching prefix for the first start that has one.
        if (digits.length >= 13 && !(glued && b + 1 === groups.length) && luhn(digits)) hit = [b + 1, stop];
      }
      if (hit) {
        out += text.slice(copied, (groups[a] as [number, number])[0]) + CARD;
        [a, copied] = hit;
      } else {
        a++;
      }
    }
    i = end;
  }
  return out + text.slice(copied);
}

/** A word with the shape a service gives its tokens. */
function shaped(word: string): boolean {
  const n = word.length;
  if (n >= 20 && word.startsWith('eyJ') && word.split('.').length === 3) return true;
  if ((word.startsWith('AKIA') || word.startsWith('ASIA')) && n === 20 && /^[A-Z0-9]+$/.test(word)) return true;
  if (word.startsWith('AIza') && n === 39) return true;
  return PREFIXES.some(([prefix, least]) => word.startsWith(prefix) && n >= least);
}

/** Shaped, or long and mixing upper case, lower case and digits. */
const secret = (word: string): boolean => shaped(word) || (word.length >= 40 && /[a-z]/.test(word) && /[A-Z]/.test(word) && /[0-9]/.test(word));

/** Where a token starts inside the word, or null when none does. */
function tokenAt(word: string): number | null {
  if (word.length > 2000) return secret(word) ? 0 : null;
  // The whole word, or the tail after a joiner, when it has a token's shape; else a long mixed word as a whole. The token may
  // follow a path, a key name or a joiner inside the word (`/reset/ghp_...`, `key_sk-...`).
  if (shaped(word)) return 0;
  for (const joiner of word.matchAll(/[/=_\-.:]/g)) if (shaped(word.slice(joiner.index + 1))) return joiner.index + 1;
  return secret(word) ? 0 : null;
}

function tokens(text: string): string {
  return text.replace(/[A-Za-z0-9_\-.+/]+/g, (word) => {
    // A sentence's full stop is not part of the token.
    let end = word.length;
    while (end > 0 && (word[end - 1] === '.' || word[end - 1] === '/')) end--;
    const at = tokenAt(word.slice(0, end));
    return at === null ? word : word.slice(0, at) + SECRET + word.slice(end);
  });
}
