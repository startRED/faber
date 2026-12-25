// Text as the checks read it, where JavaScript differs from Rust: the cuts of a command line, ASCII case, JSON fields. Each
// of these runs once over its input: an AI chooses how long a command is, so none may take more than linear time (`/[. ]+$/`
// would).

/** `char::is_whitespace`. JavaScript's `\s` lacks U+0085 and has U+FEFF. */
const SPACE = '\\t-\\r \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
const SPACE_CHAR = new RegExp(`[${SPACE}]`);
export const hasSpace = (text: string): boolean => SPACE_CHAR.test(text);
/** Where a word of a command line may end: white space, quotes, separators, brackets, `=` and `,`. */
export const CUT = new RegExp(`[${SPACE}"'\`;|&<>()=,]`);
/** No character counts as a cut: the start and the end of a text do. */
export const isCut = (char: string | undefined): boolean => char === undefined || char === '' || CUT.test(char);
/** `CUT` and `/`: the pieces of the paths in a text. */
export const CUT_PIECES = new RegExp(`[${SPACE}"'\`;|&<>()=,/]`);
/** The same with `:`, for a name with a stream after it. */
export const CUT_NAMES = new RegExp(`[${SPACE}"'\`;|&<>()=,/:]`);
export const QUOTES = /["']/;
/** The curly quotes, which PowerShell takes for the straight ones. */
export const CURLY = /[\u2018-\u201f]/;
/** A text as it is written and, when it holds one, with the curly quotes and the mark of byte order as a shell or a program
 * may take them: for quotes and for white space. */
export function readings(text: string): string[] {
  const other = text.replace(/[\u2018-\u201f]/g, '"').replaceAll('\ufeff', ' ');
  return other === text ? [text] : [text, other];
}
/** Finds one of `names` as a whole piece between two of `cuts`, with the dots Windows drops from its end. */
export const pieceIn = (cuts: RegExp, names: readonly string[]): RegExp =>
  new RegExp(`(?<=^|${cuts.source})(?:${names.map((name) => name.replace(/[.\\-]/g, '\\$&')).join('|')})\\.*(?=$|${cuts.source})`);

/** `str::trim_end_matches` for single characters. */
export function trimEndOf(text: string, chars: string): string {
  let end = text.length;
  while (end > 0 && chars.includes(text.charAt(end - 1))) end--;
  return end === text.length ? text : text.slice(0, end);
}
export function trimStartOf(text: string, chars: string): string {
  let at = 0;
  while (at < text.length && chars.includes(text.charAt(at))) at++;
  return at === 0 ? text : text.slice(at);
}
/** Without the white space around it, whichever program does the trimming: `trim` of Rust knows U+0085, JavaScript's U+FEFF. */
export function unspaced(text: string): string {
  const space = (char: string): boolean => /[\s\x85]/.test(char);
  let [start, end] = [0, text.length];
  while (start < end && space(text.charAt(start))) start++;
  while (end > start && space(text.charAt(end - 1))) end--;
  return text.slice(start, end);
}
/** What Windows drops from the end of a name. */
export const bare = (name: string): string => trimEndOf(name, '. ');

/** `to_ascii_lowercase`: `toLowerCase` would also turn the Kelvin sign into a `k`. */
export const asciiLower = (text: string): string => text.replace(/[A-Z]+/g, (part) => part.toLowerCase());
export const sameAscii = (a: string, b: string): boolean => a.length === b.length && asciiLower(a) === asciiLower(b);

/** `split_once`: the text around the first `mark`, or null without one. */
export function splitOnce(text: string, mark: string): [string, string] | null {
  const at = text.indexOf(mark);
  return at < 0 ? null : [text.slice(0, at), text.slice(at + mark.length)];
}

/** A JSON object, and nothing else. */
export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
/** `value[key]` as serde reads it: null for what is not there, and never a property every JavaScript object has. */
export const field = (value: unknown, key: string): unknown => (isObject(value) && Object.hasOwn(value, key) ? (value[key] ?? null) : null);
export const has = (value: unknown, key: string): boolean => isObject(value) && Object.hasOwn(value, key) && value[key] !== undefined;
export const textField = (value: unknown, key: string): string | null => {
  const inner = field(value, key);
  return typeof inner === 'string' ? inner : null;
};
/** The command line of a request: the request itself, or its `command`. */
export const commandLine = (input: unknown): string | null => (typeof input === 'string' ? input : textField(input, 'command'));
