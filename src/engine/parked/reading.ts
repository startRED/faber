// What a command would do, read from the program of each of its parts and the words that make it act (`git push`,
// `gh pr merge`, `npm install`). Nothing of the command itself is in the answer.
import { asText, field } from '../../lib/json.ts';
import { asciiLower, DEPTH, partsOf, program, SHELLS, type Syntax } from './split.ts';

const RANK = ['delete', 'history', 'publish', 'install', 'network'] as const;
/** What a command does, the most serious first. */
export type Does = (typeof RANK)[number];
const DELETE = 1;
const HISTORY = 2;
const PUBLISH = 4;
const INSTALL = 8;
const NETWORK = 16;
/** A part that was not read: an encoded script, or commands nested deeper than `DEPTH`. */
const UNREAD = 32;

/** Words that only lead to the program that runs: wrappers that run the program after them, and the shell's own keywords. */
const LEADS = new Set(['$', '!', 'sudo', 'env', 'exec', 'nohup', 'time', 'timeout', 'nice', 'command', 'xargs', 'then', 'do', 'else', 'if', 'while', 'until']);
const NUMBER = /^[+-]?((\d+(?:\.\d*)?|\.\d+)(e[+-]?\d+)?|inf|infinity|nan)$/i;
const RUNS_ON_EACH = new Set(['-exec', '-execdir', '-ok', '-okdir']);

const DELETES = new Set(['rm', 'rmdir', 'del', 'erase', 'rd', 'unlink', 'shred', 'remove-item', 'ri']);
const FETCHES = new Set(['curl', 'wget', 'invoke-webrequest', 'iwr', 'invoke-restmethod', 'irm', 'start-bitstransfer', 'ssh', 'scp', 'sftp', 'rsync']);
const JS_PACKAGES = new Set(['npm', 'pnpm', 'yarn', 'bun']);
const PACKAGES = new Set(['pip', 'pip3', 'cargo', 'go', 'gem', 'winget', 'choco', 'scoop', 'apt', 'apt-get', 'brew']);
const PUBLISHERS = new Set(['npm', 'pnpm', 'yarn', 'cargo']);
const HUB_WRITES = new Set(['create', 'merge', 'edit', 'close', 'comment', 'ready', 'reopen', 'delete', 'upload', 'review', 'fork', 'archive', 'rename']);

const gitEffect = (all: readonly string[]): number => {
  // git's own options come before its command: `-C <folder>` and `-c <key=value>` take a word each.
  let at = 0;
  for (let first = all[at]; first !== undefined; first = all[at]) {
    if (['-c', '--git-dir', '--work-tree'].includes(first)) at += 2;
    else if (first.startsWith('-')) at += 1;
    else break;
  }
  const rest = all.slice(at);
  const dry = rest.includes('-n') || rest.includes('--dry-run');
  switch (rest[0]) {
    case 'clean':
      return dry ? 0 : DELETE;
    case 'rm':
      return dry || rest.includes('--cached') ? 0 : DELETE;
    case 'reset':
      return rest.includes('--hard') ? HISTORY : 0;
    case 'push':
      if (dry) return 0;
      return rest.some((w) => w === '-f' || w.startsWith('--force')) ? HISTORY | PUBLISH : PUBLISH;
    case 'rebase':
    case 'filter-branch':
    case 'filter-repo':
      return HISTORY;
    case 'clone':
    case 'fetch':
    case 'pull':
      return NETWORK;
    default:
      return 0;
  }
};
/** What one program does with the words after it. */
const effect = (name: string, rest: readonly string[]): number => {
  const [sub = '', then = ''] = rest;
  if (DELETES.has(name) || (name === 'find' && rest.includes('-delete'))) return DELETE;
  if (name === 'git') return gitEffect(rest);
  if (PUBLISHERS.has(name) && sub === 'publish') return PUBLISH;
  if (name === 'gh') {
    if (['pr', 'issue', 'release', 'repo'].includes(sub) && HUB_WRITES.has(then)) return PUBLISH;
    return sub === 'api' || sub === 'run' ? NETWORK : 0;
  }
  if (JS_PACKAGES.has(name) && ['install', 'i', 'add', 'ci'].includes(sub)) return INSTALL;
  if (PACKAGES.has(name) && ['install', 'upgrade', 'add'].includes(sub)) return INSTALL;
  return FETCHES.has(name) ? NETWORK : 0;
};

/** What the script handed to a shell does: `bash -lc "<script>"`, `cmd /c <line>`, `powershell -Command <script>`, `eval <line>`. */
const readShell = (name: string, rest: readonly string[], syntax: Syntax, depth: number, places: string[]): number => {
  const native = name === 'pwsh' || name === 'powershell';
  const low = rest.map(asciiLower);
  const short = (word: string, long: string): boolean => word.length > 1 && long.startsWith(word);
  if (native && low.some((w) => w === '-ec' || short(w, '-encodedcommand'))) return UNREAD;
  const flag = low.findIndex((w) => {
    if (name === 'cmd') return w === '/c' || w === '/k';
    return native ? short(w, '-command') : w.startsWith('-') && !w.startsWith('--') && w.endsWith('c');
  });
  const words = low.findIndex((w) => !w.startsWith('-'));
  const from = flag >= 0 ? flag + 1 : words < 0 ? low.length : words;
  const spoken: Syntax = ['bash', 'sh', 'zsh'].includes(name) ? 'posix' : native || name === 'cmd' ? 'powershell' : syntax;
  return read(rest.slice(from).join(' '), spoken, depth + 1, places);
};

/** The words of a part without its redirects, which name a place and never the program: `> a.txt git push`. */
const withoutRedirects = (all: readonly string[]): string[] => {
  const words: string[] = [];
  let target = false;
  for (const word of all) {
    if (/^[<>]/.test(word)) target = /^[<>]+$/.test(word);
    else {
      if (!target) words.push(word);
      target = false;
    }
  }
  return words;
};
/** What a command line does, one bit for each word of `RANK` and `UNREAD`. Every word it holds is added to `places`. */
function read(line: string, syntax: Syntax, depth: number, places: string[]): number {
  if (depth > DEPTH) return UNREAD;
  const { parts, nested, unread } = partsOf(line, syntax);
  let does = unread ? UNREAD : 0;
  for (const inner of nested) does |= read(inner, syntax, depth + 1, places);
  for (const all of parts) {
    const words = withoutRedirects(all);
    const low = words.map(asciiLower);
    // The command `find` runs on each file.
    const each = low.findIndex((w) => RUNS_ON_EACH.has(w));
    if (each >= 0) does |= read(words.slice(each + 1).join(' '), syntax, depth + 1, places);
    // Wrappers, `VAR=x`, flags and the numbers of `timeout 5` or `nice -n 5` lead to the program that runs.
    const at = low.findIndex((w) => !(w.includes('=') || w.startsWith('-') || LEADS.has(w) || NUMBER.test(w)));
    if (at >= 0) {
      const name = program(low[at] ?? '');
      does |= SHELLS.includes(name) ? readShell(name, words.slice(at + 1), syntax, depth, places) : effect(name, low.slice(at + 1));
    }
    for (const word of all) places.push(word);
  }
  return does;
}

const commandLine = (input: unknown): string => {
  const command = field(input, 'command');
  if (Array.isArray(command)) return command.filter((word) => typeof word === 'string').join(' ');
  return asText(command) ?? asText(field(input, 'cmd')) ?? '';
};
/** What a command tool's request does, and every word of it. Codex names its tool the same for either shell. */
const reading = (tool: string, input: unknown): { readonly does: number; readonly places: string[] } => {
  const line = commandLine(input);
  const places: string[] = [];
  const syntaxes: readonly Syntax[] = tool === 'Bash' ? ['posix'] : tool === 'PowerShell' ? ['powershell'] : ['posix', 'powershell'];
  return { does: syntaxes.reduce((does, syntax) => does | read(line, syntax, 0, places), 0), places };
};

export const isCommand = (tool: string): boolean => tool === 'Bash' || tool === 'PowerShell' || tool === 'command';
/** The most serious thing a command does, as one of Faber's own words; null when none fits. */
export const classify = (tool: string, input: unknown): Does | null => {
  const { does } = reading(tool, input);
  return RANK.find((_, bit) => (does & (1 << bit)) !== 0) ?? null;
};
/** Whether a command deletes, rewrites history, publishes, goes online or holds a part nobody read, and the places it names. */
export const reach = (tool: string, input: unknown): { readonly reaches: boolean; readonly places: readonly string[] } => {
  const { does, places } = reading(tool, input);
  return { reaches: (does & (DELETE | HISTORY | PUBLISH | NETWORK | UNREAD)) !== 0, places };
};
/** Whether it puts something in front of other people. What could not be read counts when its words may publish. */
export const publication = (tool: string, input: unknown): boolean => {
  if (!isCommand(tool)) return false;
  const { does } = reading(tool, input);
  return (does & PUBLISH) !== 0 || ((does & UNREAD) !== 0 && ['push', 'publish', 'gh '].some((word) => commandLine(input).includes(word)));
};
