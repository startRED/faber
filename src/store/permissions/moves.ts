// The folders a command line moves to before it goes on (`cd a && rm b`, `git -C a rm b`). Best effort, as every reading of a
// command here: what a variable or a script moves to is not known.
import { commandLine, field, readings, trimEndOf } from './text.ts';

/** `cd a`, `cd/d a`, `cd..` and `\cd a` in any shell, `-C a` of git and others, `--chdir=a`, `-Path:a`, and `D:` alone, which is a
 * move in cmd and PowerShell. */
const MOVES = /(?<![\w$%.\\/:-])(?:\\?(?:cd|chdir|pushd|push-location|set-location|sl)(?:\.exe)?(?=[\s/\\."'~]|$)|([a-z]:)(?=$|[\s;&|)"'`]))|(?<=[\s"'])(-C(?=[\s"'])|--chdir=?|-(?:literal)?path:)/gi;
/** One piece of a word: between quotes, which a shell inside a shell writes as `\"`, or plain, with its escaped spaces. */
const PIECE = /[\\`]*"([^"]*)"|'([^']*)'|((?:[\\`]\s|[^\s"'`;&|<>(){}])+)|([\\`]*["'])/y;
/** More characters no folder's name has. */
const LONG = 4_096;
/** `wordAt` tells four ways to read a word, and cmd has one more. */
const WAYS = 5;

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
    const piece = found[1] === undefined ? (found[2] ?? found[3] ?? '') : trimEndOf(found[1], '\\`');
    first ??= piece;
    whole += piece;
  }
  if (first === undefined) return end > from ? { ways: [], end } : null;
  if (whole.length > LONG) return { ways: [first.slice(0, LONG)], end };
  // `a\ b` is a name with a space to Bash, and `a\` to the shells of Windows.
  return { ways: [whole, first, whole.replace(/[\\`](?=\s)/g, ''), whole.replace(/[\\`]\s.*$/s, '')], end };
}
const spaces = (text: string, from: number): number => {
  let at = from;
  while (/[^\S\r\n]/.test(text.charAt(at))) at++;
  return at;
};

/** Every way to read the command, each with what its moves name in their order: one shell reads all of them alike. */
export function moves(input: unknown): string[][] {
  const lines = new Map<string, string[]>();
  for (const text of readings(lineOf(input))) {
    const found: string[][] = [];
    for (const { 0: verb, 1: drive, 2: option, index } of text.matchAll(MOVES)) {
      if (drive !== undefined) {
        found.push([drive]);
        continue;
      }
      // `-c` hands a shell its command.
      if (option === '-c') continue;
      let at = spaces(text, index + verb.length);
      const start = at;
      if (/^\\?cd$/i.test(verb) && !wordAt(text, at)) found.push(['~']);
      for (let word = wordAt(text, at); word; word = wordAt(text, at)) {
        at = spaces(text, word.end);
        // `cd /d a`, `Set-Location -Path a`, `cd -- a`; `cd -` goes back to where it was.
        const flag = option === undefined && word.ways.some((way) => /^(?:\/d|-.*)$/i.test(way));
        if (flag) continue;
        // To cmd the spaces of `cd my notes` belong to the name.
        const line = option === undefined ? (/^[^"'`;&|<>(){}\r\n]*/.exec(text.slice(start, start + LONG))?.[0] ?? '').trim().replace(/^\/d\s+/i, '') : '';
        found.push(/\s/.test(line) ? [...word.ways, line] : word.ways);
        break;
      }
    }
    for (let way = 0; way < WAYS && found.length > 0; way++) {
      const line = found.map((ways) => ways[way] || (ways[0] ?? ''));
      lines.set(line.join('\0'), line);
    }
  }
  return [...lines.values()];
}
