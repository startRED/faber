// The commands of a line and their words, the way a shell splits them: quotes keep a word whole and are dropped, a redirect
// opens a word, and `;`, `&`, `|`, a new line, brackets and backticks end a part outside quotes. The lines of a heredoc or a
// PowerShell here-string and a comment are text, not commands, so they are left out.
import { trim, trimStart } from '../../lib/text.ts';

/** Whose quotes a command is written with: `\` escapes in a POSIX shell, a backtick does in PowerShell. */
export type Syntax = 'posix' | 'powershell';
/** How many `"$(…)"` or shells inside each other are read. */
export const DEPTH = 6;
/** Programs whose words are a command line of their own. */
export const SHELLS: readonly string[] = ['bash', 'sh', 'zsh', 'pwsh', 'powershell', 'cmd', 'eval', 'iex', 'invoke-expression'];

export interface Parts {
  /** Each command's words, with quotes dropped. */
  readonly parts: string[][];
  /** Command lines inside another one: a backtick pair in double quotes, a heredoc a shell reads. */
  readonly nested: string[];
  /** A quote or a bracket that never closes, or too many inside each other: words may have been taken for text. */
  unread: boolean;
}

export const asciiLower = (text: string): string => text.replace(/[A-Z]+/g, (part) => part.toLowerCase());
export const program = (word: string): string => asciiLower(word.slice(Math.max(word.lastIndexOf('/'), word.lastIndexOf('\\')) + 1)).replace(/(?<!\.exe)(\.exe)+$/, '');

const isSpace = (ch: string): boolean => /\p{White_Space}/u.test(ch);
const SEPARATORS = ';&|(){}`';

/** The characters of a line, read one after the other. */
class Reader {
  readonly chars: readonly string[];
  at = 0;
  constructor(text: string) {
    this.chars = Array.from(text);
  }
  peek(): string | undefined {
    return this.chars[this.at];
  }
  next(): string | undefined {
    return this.chars[this.at++];
  }
  /** What comes before the next `end`, which is taken too. */
  until(end: string): string {
    const found = this.chars.indexOf(end, this.at);
    const text = this.chars.slice(this.at, found < 0 ? undefined : found).join('');
    this.at = found < 0 ? this.chars.length : found + 1;
    return text;
  }
}

/** The word that ends a heredoc, from what follows its `<<`, and whether it is bare. A third `<` or a number (`1<<2`) opens none. */
const heredocEnd = (rest: string): readonly [end: string, bare: boolean] | null => {
  const word = trimStart(rest.replace(/^-+/, ''));
  const quote = word[0];
  if (quote === "'" || quote === '"') {
    const end = word.indexOf(quote, 1);
    return end < 0 ? null : [trim(word.slice(1, end)), false];
  }
  const bare = word.replace(/^\\+/, '');
  const end = /^[\p{Alphabetic}\p{N}_\-.]*/u.exec(bare)?.[0] ?? '';
  return /^[\p{Alphabetic}_]/u.test(end) ? [end, bare.length === word.length] : null;
};

/** Where one command line stands while it is read. */
interface Line {
  part: string[];
  word: string;
  quote: string | null;
  /** The open quote is `$'…'`, where `\` escapes. */
  ansi: boolean;
  heredocs: (readonly [end: string, bare: boolean])[];
  /** Index in `found.parts` of the first command of the present line. */
  from: number;
  brackets: number;
  /** Inside how many `${…}`. */
  expansion: number;
}
const endWord = (line: Line): void => {
  if (line.word !== '') line.part.push(line.word);
  line.word = '';
};

/** After an escape character: the text that joins the word, or null when the character stands for itself. */
const escaped = (chars: Reader, line: Line, syntax: Syntax): { readonly before: string } | 'again' | null => {
  const next = chars.peek();
  if (next === '\n' || next === '\r') {
    // The line goes on.
    chars.next();
    if (next === '\r' && chars.peek() === '\n') chars.next();
    if (line.quote === null) endWord(line);
    return { before: ' ' };
  }
  if (next !== undefined && `'"\`$`.includes(next)) {
    line.word += next;
    chars.next();
    return { before: next };
  }
  if (next === '}' && line.expansion > 0) {
    line.word += '}';
    chars.next();
    return 'again';
  }
  if (next === '\\') {
    // Kept as written: a Windows path may be told by it.
    line.word += '\\\\';
    chars.next();
    return 'again';
  }
  return syntax === 'powershell' ? 'again' : null;
};

/** PowerShell's `@'` that ends its line opens text up to a line starting with `'@`. */
const hereString = (chars: Reader, quote: string, found: Parts): void => {
  const { chars: all, at } = chars;
  // Only as far as its own end is read: a line can hold thousands of them.
  let end = all.indexOf('\n', at);
  while (end >= 0 && !(all[end + 1] === quote && all[end + 2] === '@')) end = all.indexOf('\n', end + 1);
  chars.at = end < 0 ? all.length : end + 3;
  if (quote !== '"') return;
  const text = all.slice(at, chars.at).join('');
  const inner = text.indexOf('$(');
  if (inner >= 0) found.nested.push(text.slice(inner + 2));
};

/** The texts of the heredocs a line opened, which follow it. */
const heredocBodies = (chars: Reader, line: Line, found: Parts): void => {
  const shell = found.parts.slice(line.from).some((words) => words.some((word) => SHELLS.includes(program(word))));
  for (const [end, plain] of line.heredocs) {
    let body = '';
    while (chars.peek() !== undefined) {
      const text = chars.until('\n');
      if (trim(text) === end) break;
      body += `${text}\n`;
    }
    if (shell) {
      found.nested.push(body);
      continue;
    }
    // With a bare end word the shell runs what the text substitutes.
    const inner = body.includes('$(') ? body.indexOf('$(') + 2 : body.indexOf('`') + 1;
    if (plain && inner > 0) found.nested.push(body.slice(inner));
  }
  line.heredocs = [];
};

/** A blank, a separator or a bracket outside quotes. */
const boundary = (chars: Reader, line: Line, ch: string, last: string, found: Parts): void => {
  // `${a// #/_}`: no comment starts inside.
  if (ch === '{' && (last === '$' || line.expansion > 0)) line.expansion++;
  if (ch === '}' && line.expansion > 0) line.expansion--;
  endWord(line);
  if (ch === ' ' || ch === '\t') return;
  if (ch === '(') line.brackets++;
  if (ch === ')' && line.brackets > 0) line.brackets--;
  if (line.part.length > 0) found.parts.push(line.part);
  line.part = [];
  if (ch !== '\n') return;
  heredocBodies(chars, line, found);
  line.from = found.parts.length;
};

/** Reads one command line into `found`; `inside` counts the `"$(…)"` it lies in, whose own `)` ends it. */
const split = (chars: Reader, syntax: Syntax, inside: number, found: Parts): void => {
  const line: Line = { part: [], word: '', quote: null, ansi: false, heredocs: [], from: found.parts.length, brackets: 0, expansion: 0 };
  const escape = syntax === 'posix' ? '\\' : '`';
  let closed = inside === 0;
  let before = ' ';
  const quoted = (ch: string): void => {
    if (line.quote === '"' && ch === '$' && chars.peek() === '(') {
      line.word += '$()';
      if (inside < DEPTH) {
        chars.next();
        split(chars, syntax, inside + 1, found);
      } else found.unread = true;
    } else if (line.quote === '"' && ch === '`') {
      const inner = chars.until('`');
      line.word += inner;
      found.nested.push(inner);
    } else line.word += ch;
  };
  const plain = (ch: string, last: string): void => {
    // A shell that ends `${a:-{}` sooner than this count reads a comment here.
    if (ch === '#' && line.word === '' && isSpace(last)) found.unread = true;
    if ((ch === '<' || ch === '>') && !/^[<>]{0,15}$/.test(line.word)) {
      // No shell takes so many in a row. Read again whole for each one, a long run would hold everything else up.
      if (/^[<>]{16}/.test(line.word)) found.unread = true;
      endWord(line);
    }
    if (ch === '<' && chars.peek() === '<' && line.word === '') {
      const ahead = chars.chars.slice(chars.at + 1, chars.at + 257);
      const cut = ahead.indexOf('\n');
      const opened = heredocEnd(ahead.slice(0, cut < 0 ? undefined : cut).join(''));
      if (opened) line.heredocs.push(opened);
    }
    line.word += ch;
  };
  for (let ch = chars.next(); ch !== undefined; ch = chars.next()) {
    const last = before;
    before = ch;
    if (ch === escape && (line.quote !== "'" || line.ansi)) {
      const taken = escaped(chars, line, syntax);
      if (taken !== null) {
        if (taken !== 'again') before = taken.before;
        continue;
      }
    }
    if (line.quote !== null) {
      if (ch === line.quote) line.quote = null;
      else quoted(ch);
    } else if (ch === '"' || ch === "'") {
      if (line.word === '@' && (chars.peek() === '\n' || chars.peek() === '\r')) {
        hereString(chars, ch, found);
        continue;
      }
      line.quote = ch;
      line.ansi = ch === "'" && syntax === 'posix' && last === '$';
    } else if (ch === ')' && inside > 0 && line.brackets === 0) {
      closed = true;
      break;
    } else if (isSpace(ch) || SEPARATORS.includes(ch)) boundary(chars, line, ch, last, found);
    else if (ch === '#' && line.word === '' && line.expansion === 0 && (isSpace(last) || ';&|('.includes(last))) {
      while (chars.peek() !== undefined && chars.peek() !== '\n') chars.next();
    } else plain(ch, last);
  }
  endWord(line);
  if (line.part.length > 0) found.parts.push(line.part);
  if (line.quote !== null || !closed) found.unread = true;
};

export const partsOf = (command: string, syntax: Syntax): Parts => {
  const found: Parts = { parts: [], nested: [], unread: false };
  // PowerShell takes the curly quotes for the straight ones, whichever opened the text.
  const straight = syntax === 'powershell' ? command.replace(/[\u2018-\u201b]/g, "'").replace(/[\u201c-\u201e]/g, '"') : command;
  split(new Reader(straight), syntax, 0, found);
  return found;
};
