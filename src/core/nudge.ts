// One step up when the work shows it. A model that stops early looks like a turn that ended without checking itself, so
// two signs in the turn's own tools make an offer. Code that changed with nothing checking it first offers the cheapest
// step, the one the makers name first: the same model checks its own work. The next rung is offered when the last check
// failed, or when the answer after that offer is still unchecked. A rung is one step at a time (more effort first below
// high, then the cheaper sufficient improvement) and the person decides. Pure functions over a finished message; the
// engine feeds them. This file also holds the reader of command lines the guards and receipts share.
import type { Area, Effort, Message, Nudge, ToolUse, Vendor } from '../shared/model.ts';
import { TOOL_OUTPUT_CHARS } from '../contract/driver.ts';
import { PROFILES, type Profile } from './route/profiles.ts';
import type { Pick } from './router.ts';
import { asciiLower, byCodePoint, isSpace, trim } from '../lib/text.ts';

/** What a finished answer offers. */
export type Offer =
  /** Code changed and nothing checked it: the model that wrote it is asked to check it (`Message.selfCheck`). */
  | { kind: 'selfCheck' }
  /** Run the request again one rung up. */
  | { kind: 'rung'; nudge: Nudge };

/** What the conversation already offered, so the same step is not offered twice. */
export interface Before {
  /** The answer just before this one offered the self-check: one still unchecked offers the rung instead. */
  selfCheck: boolean;
  /** An earlier answer offered the stronger model Auto would use; that offer is made once. */
  modelBar: boolean;
}

const EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh'];

const rowOf = (now: Pick): Profile | undefined =>
  now.model === null ? undefined : PROFILES.find((p) => p.vendor === now.vendor && p.model === now.model && p.effort === now.effort);

const improves = (p: Profile, here: Profile): boolean =>
  p.vendor === here.vendor && p.model !== here.model && p.iq >= here.iq && p.agent >= here.agent && (p.iq > here.iq || p.agent > here.agent);

/** The first of the smallest, like Rust's `min_by`. */
function smallest<T>(items: readonly T[], compare: (a: T, b: T) => number): T | undefined {
  let best: T | undefined;
  for (const item of items) if (best === undefined || compare(item, best) < 0) best = item;
  return best;
}

const cheaper = (a: Profile, b: Profile): number => a.cost - b.cost || a.secs - b.secs;

const pickOf = (row: Profile): Pick => ({ vendor: row.vendor, model: row.model, effort: row.effort, reason: 'reason.chosen', pace: null });

/**
 * Below high, raise effort first. From high on, compare that row with the cheapest row of another model that improves at
 * least one score without lowering either; offer the cheaper (faster on a tie). Only account-allowed rows qualify.
 */
export function nextRung(now: Pick, allowed: readonly Profile[]): Pick | null {
  const here = rowOf(now);
  if (!here) return null;
  const at = EFFORTS.findIndex((e) => e === here.effort);
  if (at < 0) return null;
  const up = at + 1;
  const raised = EFFORTS[up];
  const same = raised === undefined ? undefined : allowed.find((p) => p.vendor === here.vendor && p.model === here.model && p.effort === raised);
  const stronger = smallest(allowed.filter((p) => improves(p, here)), cheaper);
  const next = up < 3 ? (same ?? stronger) : smallest([same, stronger].filter((p) => p !== undefined), cheaper);
  return next ? pickOf(next) : null;
}

const F32_EPSILON = 2 ** -23;

/**
 * The next stronger model of the same AI, for a piece that keeps ending with nothing changed (D7 step A): the cheapest
 * allowed row of another model at the current effort that beats the current one on one score and loses on neither, else
 * the cheapest such row at any effort. With it, how many times the current row's price a turn costs there (the table's
 * relative cost, in single precision as the Rust table keeps it).
 */
export function strongerModel(now: Pick, allowed: readonly Profile[]): [Pick, number] | null {
  const here = rowOf(now);
  if (!here) return null;
  const otherEffort = (p: Profile): number => (p.effort === here.effort ? 0 : 1);
  const next = smallest(allowed.filter((p) => improves(p, here)), (a, b) => otherEffort(a) - otherEffort(b) || a.cost - b.cost);
  if (!next) return null;
  return [pickOf(next), Math.fround(Math.fround(next.cost) / Math.max(Math.fround(here.cost), F32_EPSILON))];
}

// shortcut: command-line phrases read in the program position of each command segment; a check hidden in a script
// (`make ci`) is not seen, and so is anything this small reader does not understand (substitution, subshells,
// heredocs, an open quote). Better than a nudge nobody can trust, and a list the router could own later.
const CHECKS: readonly (readonly string[])[] = [
  ['node', '--test'], ['cargo', 'test'], ['cargo', 't'], ['cargo', 'build'], ['cargo', 'check'], ['cargo', 'clippy'],
  ['go', 'test'], ['go', 'build'], ['dotnet', 'test'], ['pytest'], ['tsc'], ['mvn'], ['mvnw'], ['gradle'], ['gradlew'],
];

/** Scripts of the JavaScript package managers that verify the work. */
const SCRIPTS: readonly string[] = ['test', 'lint', 'typecheck', 'build'];

/**
 * Code the person's own tests, build or a look at the page can judge; notes, docs and configuration do not count. Pages,
 * styles and their component files count too: they are most of what people build here, and a look proves them.
 */
const SOURCE: ReadonlySet<string> = new Set(
  'rs ts tsx js jsx mjs cjs py go java kt cs c h cpp hpp swift html htm css scss sass less vue svelte astro php rb'.split(' '),
);

/** What separates a command from the next: `&&`, `||`, `;` or newline, `|`, `&`, or the end of the line. */
type Sep = 'and' | 'or' | 'then' | 'pipe' | 'background' | 'end';

type Seen = (words: readonly string[], redirects: readonly number[]) => void;

/** Where the words of each command start and end, read with shell quoting. */
function readParts(line: string, requireSuccess: boolean, seen: Seen = () => {}): { all: string[][]; seps: Sep[] } | null {
  const chars = Array.from(line);
  let at = 0;
  const all: string[][] = [];
  const seps: Sep[] = [];
  let words: string[] = [];
  let word = '';
  let started = false;
  let quoted = false;
  let quote = '';
  let redirects: number[] = [];
  // The heredocs opened on the current line: their end word, and whether `<<-` lets it be indented with tabs.
  let bodies: { tag: string; tabs: boolean }[] = [];
  const endWord = (): void => {
    if (!started) return;
    words.push(word);
    word = '';
    started = false;
  };
  while (at < chars.length) {
    const c = chars[at++] as string;
    const next = chars[at];
    if (c === '>' && !quote && !quoted && (!started || word === '1' || word === '2' || word === '&')) redirects.push(words.length);
    if (quote) {
      if (c === quote) quote = '';
      else if (quote === '"' && c === '\\' && (next === '"' || next === '\\')) word += chars[at++];
      else if (quote === '"' && (c === '`' || (c === '$' && next === '('))) return null;
      else word += c;
    } else if (c === "'" || c === '"') {
      quote = c;
      started = true;
      quoted = true;
    } else if (c === '`' || c === '(' || c === ')' || (c === '$' && next === '(')) {
      return null;
    } else if (c === '<' && next === '<') {
      at++;
      if (chars[at] === '<') return null;
      const tabs = chars[at] === '-';
      if (tabs) at++;
      while (chars[at] === ' ' || chars[at] === '\t') at++;
      let tag = '';
      const open = chars[at];
      if (open === "'" || open === '"') {
        at++;
        for (;;) {
          const t = chars[at++];
          if (t === open) break;
          if (t === undefined || t === '\n') return null;
          tag += t;
        }
      } else {
        for (let t = chars[at]; t !== undefined && !isSpace(t) && !'&|;<>()\'"`$'.includes(t); t = chars[++at]) tag += t;
      }
      // A tag glued to more quoted or bare text (`<<'E'OF`) is one word to the shell: too rare to read.
      const after = chars[at];
      if (!tag || (after !== undefined && !isSpace(after) && !'&|;<>()'.includes(after))) return null;
      bodies.push({ tag, tabs });
    } else if (c === '#' && requireSuccess) {
      return null;
    } else if (c === '#' && !started) {
      // A comment runs nothing: `echo ready # later && npm test` is one command.
      while (at < chars.length && chars[at] !== '\n') at++;
    } else if (c === '&' && word.endsWith('>')) {
      // `2>&1` redirects output; the `&` in it separates nothing.
      word += c;
    } else if (c === '&' && next === '>') {
      // `&>out.txt` redirects too, glued to the word before it or not (`npm test&>out.log`).
      endWord();
      word += c;
      started = true;
      quoted = false;
    } else if (c === '&' || c === '|' || c === ';' || c === '\n') {
      if (requireSuccess && !(c === '&' && next === '&')) return null;
      endWord();
      seen(words, redirects);
      redirects = [];
      quoted = false;
      all.push(words);
      words = [];
      if (c === '&') seps.push(next === '&' ? 'and' : 'background');
      else if (c === '|') seps.push(next === '|' ? 'or' : 'pipe');
      else seps.push('then');
      if ((c === '&' || c === '|') && next === c) at++;
      // The lines after a heredoc's line are its body, up to its end word.
      if (c !== '\n') continue;
      const opened = bodies;
      bodies = [];
      for (const { tag, tabs } of opened) {
        for (;;) {
          let end = at;
          while (end < chars.length && chars[end] !== '\n') end++;
          const ended = end >= chars.length;
          const body = chars.slice(at, end).join('').replace(/(?<!\r)\r+$/, '');
          at = ended ? end : end + 1;
          if ((tabs ? body.replace(/^\t+/, '') : body) === tag) break;
          if (ended) return null;
        }
      }
    } else if (isSpace(c)) {
      quoted = false;
      endWord();
    } else {
      word += c;
      started = true;
    }
  }
  if (quote || bodies.length) return null;
  if (started) words.push(word);
  seen(words, redirects);
  all.push(words);
  seps.push('end');
  return { all, seps };
}

/**
 * Splits a command line into the words of each command, breaking at `&&`, `||`, `;`, `|`, `&` and newlines outside
 * quotes. A heredoc's body is text, not commands, and is skipped. Null when the line uses syntax this does not read:
 * substitution, subshells, here-strings, a heredoc never closed, an open quote.
 */
export function segments(line: string): string[][] | null {
  return readParts(line, false)?.all ?? null;
}

/**
 * Commands whose successful shell result proves every segment succeeded: a single call or a chain joined by `&&`.
 * Alternatives, pipelines, background calls and unconditional separators cannot prove an individual commit succeeded.
 */
export function successfulSegments(line: string): string[][] | null {
  return readParts(trim(line), true)?.all ?? null;
}

/** Rust's `str::lines`, then the last one that is not blank. */
const lastLine = (output: string): string | undefined => output.split('\n').findLast((l) => trim(l) !== '');

/**
 * The commands a clean exit of the whole line proves: the last chain joined by `&&`, since `;`, `|`, `&` and newlines
 * leave the line's exit to the command after them (`npm test | tail` exits as `tail` does). The first command of a chain
 * that follows `||` may never have run (`true || npm test`), and a line that ends in `&` exits as soon as its last command
 * starts, so neither proves anything. A last `echo …$?` after `;` or a newline that printed a zero proves the chain before
 * it (`node test.js; echo exit=$?` with `exit=0` as the last line of a whole `output`, never a cut one).
 */
export function provenSegments(line: string, output: string | null = null): string[][] | null {
  const read = readParts(line, false);
  if (!read) return null;
  const { all, seps } = read;
  while (all.length > 1 && all.at(-1)?.length === 0) {
    all.pop();
    seps.pop();
    // The separator before a dropped empty command ended the line: a `&` there leaves the last command running.
    if (seps.length) {
      const sep = seps[seps.length - 1];
      seps[seps.length - 1] = 'end';
      if (sep === 'background') return [];
    }
  }
  const chain = (end: number): number => {
    let from = end;
    while (from > 0 && seps[from - 1] === 'and') from--;
    return from > 0 && seps[from - 1] === 'or' ? from + 1 : from;
  };
  const last = all.length - 1;
  let from = chain(last);
  if (from === last && last > 0 && seps[last - 1] === 'then') {
    const words = all[last] as string[];
    const printed = words.slice(1).join(' ');
    if (words[0] === 'echo' && printed.includes('$?') && output !== null && Array.from(output).length < TOOL_OUTPUT_CHARS) {
      const found = lastLine(output);
      if (found !== undefined && trim(found) === printed.replaceAll('$?', '0')) from = chain(last - 1);
    }
  }
  return all.slice(Math.min(from, last + 1)).filter((w) => w.length > 0);
}

const sameWords = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((w, i) => w === b[i]);

/** A redirect that stands alone also consumes the following word (the destination). */
const STANDALONE: ReadonlySet<string> = new Set(['>', '>>', '1>', '1>>', '2>', '2>>', '&>', '&>>']);

/**
 * Remove only output redirects recognized outside quotes by the same parser that produced the receipt.
 * If identical word lists have different redirect syntax, keep the arguments and require an unambiguous receipt.
 */
export function commandScope(words: readonly string[], source: string): string {
  const whole = words.join(' ');
  if (!words.some((w) => w.includes('>'))) return whole;
  let scope: string | undefined;
  let ambiguous = false;
  const parsed = readParts(source, false, (segment, redirects) => {
    if (!sameWords(segment, words)) return;
    const args = [...segment];
    for (const i of redirects.toReversed()) {
      const end = i + 1 + (STANDALONE.has(segment[i] as string) ? 1 : 0);
      if (end > args.length) {
        ambiguous = true;
        return;
      }
      args.splice(i, end - i);
    }
    const command = args.join(' ');
    ambiguous ||= scope !== undefined && scope !== command;
    scope = command;
  });
  return parsed && !ambiguous && scope !== undefined ? scope : whole;
}

/** A program name without its folder or extension: `C:\bin\Cargo.EXE` is `cargo`. */
export function program(word: string): string {
  const name = (word.split(/[/\\]/).at(-1) as string).toLowerCase();
  const extension = ['.exe', '.cmd', '.bat', '.ps1'].find((e) => name.endsWith(e));
  return extension ? name.slice(0, -extension.length) : name;
}

const ASSIGNMENT = /^[\p{Alphabetic}\p{N}_]+=/u;

/**
 * True when one command (already split into words) runs a verification: the program position holds the check, after
 * leading `NAME=value` words and the usual launchers. Shell launchers (`bash -lc "..."`, `powershell -Command "..."`)
 * hold a whole command line in one word, which is read again.
 */
export function runsCheck(words: readonly string[], depth: number): boolean {
  return checkWords(words, depth, false);
}

/**
 * `runsCheck` for a command whose clean exit is already proven: a shell launcher's line counts only through the commands
 * its own exit proves (`bash -lc "npm test | tail"` proves no test).
 */
export function runsProvenCheck(words: readonly string[], depth: number): boolean {
  return checkWords(words, depth, true);
}

function checkWords(all: readonly string[], depth: number, proven: boolean): boolean {
  let skip = 0;
  while (skip < all.length && ASSIGNMENT.test(all[skip] as string)) skip++;
  const [first, ...rest] = all.slice(skip).map((w) => w.toLowerCase());
  if (first === undefined) return false;
  const prog = program(first);
  const after = (from: number): boolean => checkWords(rest.slice(from), depth, proven);
  switch (prog) {
    case 'time':
    case 'exec':
      return after(0);
    case 'npx':
    case 'pnpx':
    case 'bunx': {
      const flags = rest.findIndex((w) => !w.startsWith('-'));
      return after(flags < 0 ? rest.length : flags);
    }
    case 'uv':
      return rest[0] === 'run' && after(1);
    case 'python':
    case 'python3':
    case 'py':
      return rest[0] === '-m' && after(1);
    case 'npm':
    case 'pnpm':
    case 'yarn':
    case 'bun': {
      const script = rest[rest[0] === 'run' ? 1 : 0];
      return (script !== undefined && SCRIPTS.includes(script)) || (prog !== 'npm' && after(0));
    }
    case 'bash':
    case 'sh':
    case 'zsh':
    case 'dash':
    case 'pwsh':
    case 'powershell':
    case 'cmd':
      if (depth < 2) {
        const flag = rest.findIndex((w) => ['-c', '-lc', '-ic', '-command', '/c'].includes(w));
        const line = flag < 0 ? undefined : rest[flag + 1];
        if (line === undefined) return false;
        return proven ? (provenSegments(line)?.some((w) => checkWords(w, depth + 1, true)) ?? false) : isCheckLine(line, depth + 1);
      }
      break;
  }
  const spoken = [prog, ...rest];
  return CHECKS.some((phrase) => phrase.every((w, i) => spoken[i] === w));
}

/** True when some command of the line is a check or a build: something that ends (`command_wait.rs`). */
export function endsByItself(line: string): boolean {
  return isCheckLine(line, 0);
}

function isCheckLine(line: string, depth: number): boolean {
  return segments(line)?.some((words) => runsCheck(words, depth)) ?? false;
}

/** The parts of a tool call this file reads. */
export type Called = Readonly<{ name: string; input: unknown }>;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const field = (value: unknown, key: string): unknown => (isRecord(value) && Object.hasOwn(value, key) ? value[key] : undefined);
const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/**
 * The command line a shell tool ran: Claude's `Bash` and `PowerShell` carry `{command}`, Codex's `commandExecution` the
 * bare string.
 */
export function command(tool: Called): string | null {
  if (tool.name === 'Bash' || tool.name === 'PowerShell') return text(field(tool.input, 'command'));
  if (tool.name === 'commandExecution') return text(tool.input) ?? text(field(tool.input, 'command'));
  return null;
}

/**
 * The app-server may also write the argument as a POSIX shell would: quoted runs side by side (`'$env:A='"'x'; "'npm test'`).
 * Null when it is anything else.
 */
function quotedRuns(argument: string): string | null {
  const run = /'([^']*)'|"((?:[^"\\]|\\[^])*)"/y;
  let script = '';
  while (run.lastIndex < argument.length) {
    const found = run.exec(argument);
    if (!found) return null;
    // A piece goes in double quotes only for the quote or the backslash it holds: any other line is not joined this way.
    if (found[1] === '' || (found[2] !== undefined && !/['\\]/.test(found[2]))) return null;
    script += found[1] ?? (found[2] as string).replace(/\\(["\\$`])/g, '$1');
  }
  return script;
}

/** Native Windows command receipts can log the PowerShell launcher around the script it ran. */
export function nativePowershell(tool: Called): string | null {
  if (tool.name !== 'commandExecution') return null;
  const found = command(tool);
  if (found === null) return null;
  const line = trim(found);
  const argument = / -(?:command|c) (?=['"])/i.exec(line);
  const joined = argument && quotedRuns(line.slice(argument.index + argument[0].length));
  // The app-server displays the entire native argument inside single quotes, even when its script has quotes.
  const split = joined != null ? (argument as RegExpExecArray).index + (argument as RegExpExecArray)[0].length - 1 : line.endsWith("'") ? line.slice(0, -1).indexOf(" '") : -1;
  const outer = successfulSegments(split >= 0 ? line.slice(0, split) : line);
  if (outer?.length !== 1) return null;
  const words = outer[0] as string[];
  const script = joined ?? (split >= 0 ? line.slice(split + 2, -1) : words.pop());
  if (script === undefined || words.length < 2) return null;
  const [shell, ...options] = words as [string, ...string[]];
  const flag = asciiLower(options.pop() as string);
  if (!['pwsh', 'powershell'].includes(program(shell)) || (flag !== '-command' && flag !== '-c')) return null;
  for (let i = 0; i < options.length; i++) {
    const option = asciiLower(options[i] as string);
    if (option === '-executionpolicy' && i + 1 < options.length) i++;
    else if (!['-noprofile', '-nologo', '-noninteractive'].includes(option)) return null;
  }
  return script;
}

export function isCheck(tool: Called): boolean {
  const line = command(tool);
  return line !== null && isCheckLine(line, 0);
}

/** True when the call's clean exit proves a check passed: a check among the commands `provenSegments` keeps. */
export function provesCheck(tool: Called & { output?: string }): boolean {
  const line = command(tool);
  if (line === null) return false;
  return provenSegments(line, tool.output ?? null)?.some((words) => runsProvenCheck(words, 0)) ?? false;
}

/** Where Claude Code writes the plan its card shows. Its own place, in `~/.claude`, is closed to it with the sign-ins there. */
export const PLAN_DRAFTS = '.faber/verify/plans';

/** The paths a file-editing tool touched, but a draft of a plan, which changes nothing of the person's: Claude's `file_path`, Codex's `changes` (a list of `{path}`, or keyed by path). */
export function edited(tool: Called): string[] {
  if (tool.name === 'Edit' || tool.name === 'Write' || tool.name === 'MultiEdit') {
    const path = text(field(tool.input, 'file_path'));
    return path === null || path.replaceAll('\\', '/').split(`/${PLAN_DRAFTS}/`)[1]?.includes('/') === false ? [] : [path];
  }
  if (tool.name !== 'fileChange') return [];
  if (Array.isArray(tool.input)) return tool.input.flatMap((change: unknown) => text(field(change, 'path')) ?? []);
  return isRecord(tool.input) ? Object.keys(tool.input).sort(byCodePoint) : [];
}

export function isSource(path: string): boolean {
  const dot = path.lastIndexOf('.');
  return dot >= 0 && SOURCE.has(asciiLower(path.slice(dot + 1)));
}

/**
 * Whether a call checked the work, and how it ended: a command this reader knows, or Faber's own verify when it ran its
 * checks. A declined check never ran, so it neither failed nor verified anything.
 */
function checked(tool: ToolUse): boolean | null {
  if (!isCheck(tool)) return judged(tool);
  return tool.declined ? null : tool.ok !== false;
}

/**
 * What a finished turn offers, if anything, and only when it ended done. A rung needs a model the table knows with a rung
 * above that `allowed` (the profiles the account can run) holds; the self-check needs neither.
 */
export function of(m: Message, area: Area, allowed: readonly Profile[], before: Before): Offer | null {
  if (m.status !== 'done') return null;
  const tools = m.tools ?? [];
  let last: { at: number; passed: boolean } | undefined;
  for (let at = tools.length - 1; at >= 0 && !last; at--) {
    const passed = checked(tools[at] as ToolUse);
    if (passed !== null) last = { at, passed };
  }
  let reason: string;
  if (last && !last.passed) {
    reason = 'nudge.failedCheck';
  } else if (!before.modelBar && m.movedFrom === undefined && m.acts?.some((a) => a.params?.['modelBar'] === 'unmet')) {
    reason = 'nudge.modelBar';
  } else if (area === 'project') {
    // A refused edit (ok = false) changed nothing; only the last edit to source decides.
    const edit = tools.findLastIndex((t) => t.ok !== false && edited(t).some(isSource));
    if (edit < 0 || (last && last.at >= edit)) return null;
    if (!before.selfCheck) return { kind: 'selfCheck' };
    reason = 'nudge.noCheck';
  } else {
    return null;
  }
  const vendor: Vendor | undefined = m.vendor;
  if (vendor === undefined || m.effort === undefined) return null;
  const next = nextRung({ vendor, model: m.model ?? null, effort: m.effort, reason: '', pace: null }, allowed);
  const effort = EFFORTS.find((e) => e === next?.effort);
  if (!next || next.model === null || effort === undefined) return null;
  return { kind: 'rung', nudge: { reason, vendor: next.vendor, model: next.model, effort } };
}

/** The name both drivers give the call, whatever the CLI calls it, so the screen and the engine know one name. */
export const TOOL = 'Verify';

/**
 * How the text of a verify that ran its checks begins (`verify::Outcome::text`), which is how a saved call is told from one
 * that ran nothing.
 */
export const RAN = 'Faber ran the ';

/**
 * What a finished verify call says about the work, read from the call an answer keeps: whether its checks passed, or
 * null when none ran (no checks declared, nothing changed, refused, stopped) or the call was declined or never ended.
 */
export function judged(tool: ToolUse): boolean | null {
  const ran = tool.name === TOOL && !tool.declined && (tool.output?.startsWith(RAN) ?? false);
  return ran ? (tool.ok ?? null) : null;
}
