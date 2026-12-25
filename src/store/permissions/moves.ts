// The folders a command line moves to before it goes on (`cd a && rm b`, `git -C a rm b`). Best effort, as every reading of a
// command here: what a variable or a script moves to is not known.
import { commandLine, field, readings } from './text.ts';

/** `cd a`, `cd/d a` and `cd..` in any shell, `-C a` of git and others, and `D:` alone, which is a move in cmd and PowerShell. */
const MOVES = /(?<![\w$%.\\/:-])(?:(?:cd|chdir|pushd|push-location|set-location|sl)(?:\.exe)?(?=[\s/\\."'~]|$)|([a-z]:)(?=$|[\s;&|)"'`]))|(?<=[\s"'])(-C)(?=[\s"'])/gi;
/** One piece of a word: between quotes, which a shell inside a shell writes as `\"`, or plain, with its escaped spaces. */
const PIECE = /[\\`]*"([^"]*?)[\\`]*"|'([^']*)'|((?:[\\`]\s|[^\s"'`;&|<>(){}])+)|([\\`]*["'])/y;
/** More characters no folder's name has. */
const LONG = 4_096;

/** The command of a request: its own text, or the words of a list. */
const lineOf = (input: unknown): string => {
  const words = Array.isArray(input) ? input : field(input, 'command');
  return Array.isArray(words) ? words.filter((word) => typeof word === 'string').join(' ') : (commandLine(input) ?? '');
};
/** The next word at `from`, in each way it may be meant, and where it ends. Null when the command ends there. */
function wordAt(text: string, from: number): { ways: string[]; end: number } | null {
  let end = from;
  let whole = '';
  let first: string | undefined;
  for (PIECE.lastIndex = end; end - from < LONG; PIECE.lastIndex = end) {
    const found = PIECE.exec(text);
    if (!found) break;
    end = PIECE.lastIndex;
    // A quote that does not end belongs to the shell around this one.
    if (found[4] !== undefined) break;
    const piece = found[1] ?? found[2] ?? found[3] ?? '';
    first ??= piece;
    whole += piece;
  }
  if (first === undefined) return end > from ? { ways: [], end } : null;
  // `a\ b` is a name with a space to Bash, and `a\` to the shells of Windows.
  return { ways: [...new Set([whole, first, whole.replace(/[\\`](?=\s)/g, ''), whole.replace(/[\\`]\s.*$/s, '')])].filter(Boolean), end };
}
const spaces = (text: string, from: number): number => {
  let at = from;
  while (/[^\S\r\n]/.test(text.charAt(at))) at++;
  return at;
};

/** How many moves a request's command may hold: cheap, and never too few. */
export const countMoves = (input: unknown): number => [...lineOf(input).slice(0, 65_536).matchAll(MOVES)].length;
/** What each move names, in their order, as the ways it may be read. */
export function moves(input: unknown): string[][] {
  const found: string[][] = [];
  for (const text of readings(lineOf(input))) {
    for (const { 0: verb, 1: drive, 2: option, index } of text.matchAll(MOVES)) {
      if (drive !== undefined) {
        found.push([drive]);
        continue;
      }
      // `-c` hands a shell its command.
      if (option === '-c') continue;
      let at = spaces(text, index + verb.length);
      const start = at;
      if (/^cd$/i.test(verb) && !wordAt(text, at)) found.push(['~']);
      for (let word = wordAt(text, at); word; word = wordAt(text, at)) {
        at = spaces(text, word.end);
        // `cd /d a`, `Set-Location -Path a`, `cd -- a`; `cd -` goes back to where it was.
        const flag = option === undefined && word.ways.some((way) => /^(?:\/d|-.*)$/i.test(way));
        if (flag) continue;
        // To cmd the spaces of `cd my notes` belong to the name.
        const line = option === undefined ? (/^[^"'`;&|<>(){}\r\n]*/.exec(text.slice(start, start + LONG))?.[0] ?? '').trim().replace(/^\/d\s+/i, '') : '';
        found.push([...new Set([...word.ways, ...(/\s/.test(line) ? [line] : [])])]);
        break;
      }
    }
  }
  return found;
}
