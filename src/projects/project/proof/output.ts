// Short check output (R155): what a project's check printed, read into its failures with `file:line`, the tool's suggested
// fix, the measurements and one summary line. The roles get only that; the whole output stays in the mission's private log.
// A format no parser knows falls back to its first lines that name an error and its last lines.

import { lines, trim, trimStart, words } from '../../../lib/text.ts';
import { nodeTest } from './output/node.ts';
import { goTest, jest, pytest, vitest } from './output/runs.ts';

export { family, SHORT_LINES, type Family, summary } from './output/runs.ts';

/** One problem a check found. */
export interface Failure {
  /** `file:line` or `file:line:col` when the tool names one, relative to the folder the check ran in. */
  place?: string;
  /** What is wrong, in a few lines. */
  message: string;
  /** The tool's own suggested fix, when it gives one. */
  fix?: string;
}

/** What the roles read of one check. */
export interface Report {
  failures: Failure[];
  measurements: string[];
  /** One line: passed or failed, and the tool's own tally when it prints one. */
  summary: string;
  /** The command ended well though the test runner's own tally has failures (`vitest run || true`). */
  disagrees: boolean;
  /** The only failure is the output's own words: its lines that name an error and its last lines, shown whole. */
  fallback: boolean;
}

/** The most failures a role reads, the most lines of each, and the longest line; the log keeps everything. */
export const SHOWN = 20;
export const FAILURE_LINES = 8;
const LINE_CHARS = 300;
/** How many lines an output in an unknown format leaves. */
export const LAST_LINES = 20;
/** How many places before the last lines are shown for naming an error, each with the line under it. */
const ERRORS = 4;
const NAMES_ERROR = /(?:^|[\s[(:])(?:error|fatal|panic|exception|failed|failure)\b|\w(?:Error|Exception)\b/i;
const NAMES_NONE = /\b(?:0|no|without) (?:errors?|failures?|failed)\b/i;

/** A test runner's own tally, summed over its programs or packages. */
export interface Tests {
  passed: bigint;
  failed: bigint;
  skipped: bigint;
}

const MOST = (1n << 64n) - 1n;
/** A count as the output prints it; nothing for what is no whole number or does not fit 64 bits. */
export const counted = (text: string): bigint | undefined => {
  if (!/^\+?\d+$/.test(text)) return undefined;
  const n = BigInt(text);
  return n > MOST ? undefined : n;
};
/** The counts come from the output, so one too big to hold stays at the largest instead of wrapping. */
const sum = (a: bigint, b: bigint): bigint => (a + b > MOST ? MOST : a + b);
export const noTests = (): Tests => ({ passed: 0n, failed: 0n, skipped: 0n });
export function addTests(into: Tests, other: Tests): void {
  into.passed = sum(into.passed, other.passed);
  into.failed = sum(into.failed, other.failed);
  into.skipped = sum(into.skipped, other.skipped);
}

/** What the parsers found in one output. */
export interface Found {
  failures: Failure[];
  measurements: string[];
  tallies: string[];
  /** What a test runner's own tally says, when one printed it. */
  tests?: Tests;
  /** A test program or package ended without its verdict (it crashed, or did not build), so the tally is not the run. */
  crashed: boolean;
}

export const nothingFound = (): Found => ({ failures: [], measurements: [], tallies: [], crashed: false });
export function countTests(found: Found, tests: Tests): void {
  found.tests ??= noTests();
  addTests(found.tests, tests);
}

/** A parser reads the lines it knows, adds what it found, and says whether it recognised anything. */
export type Parser = (text: string, found: Found) => boolean;

export interface ReadDeps {
  /** The names a Node test run passed (`output/node.ts`). */
  passingTests?(text: string): string | undefined;
}

/**
 * Reads a check's whole output. `exit` is its exit code (absent when it did not finish) and `root` the folder it ran in,
 * which is cut from every path so places read as the project's own.
 */
export function read(output: string, exit: number | undefined, root: string, deps: ReadDeps = {}): Report {
  const text = plain(output, root);
  const found = nothingFound();
  // Every parser runs: a check may print more than one format.
  const known = faberTest(text, found) || PARSERS.map((parse) => parse(text, found)).includes(true);
  const seen = new Set<string>();
  const failures = found.failures.filter((failure) => {
    const key = JSON.stringify([failure.place ?? null, failure.message, failure.fix ?? null]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const disagrees = exit === 0 && (found.tests?.failed ?? 0n) > 0n;
  const status = disagrees ? 'ended with exit 0, but its own tally has failed tests' : exit === 0 ? 'passed' : exit === undefined ? 'did not finish' : `failed (exit ${exit})`;
  const fallback = exit !== 0 && failures.length === 0;
  let named = false;
  if (fallback) {
    const said = lines(text).filter((l) => trim(l) !== '');
    const early = errorLines(said.slice(0, -LAST_LINES));
    named = early.length > 0;
    const last = said.slice(named ? early.length + 1 - LAST_LINES : -LAST_LINES);
    if (last.length > 0) failures.push({ message: [...early, ...(named ? ['...'] : []), ...last].join('\n') });
  }
  if (exit === 0) {
    const tally = deps.passingTests?.(text);
    if (tally !== undefined) found.tallies.push(tally);
  }
  let line = found.tallies.length === 0 ? status : `${status}: ${found.tallies.join('; ')}`;
  if (!known && exit !== 0) line += ` (output not recognised; ${named ? 'its first lines that name an error and its last lines' : 'its last lines'} are shown)`;
  return { disagrees, fallback: fallback && failures.length > 0, failures, measurements: found.measurements, summary: line };
}

/** The first lines that name an error, each with the line under it: a long ending (a list, a tally) hides them otherwise. */
function errorLines(said: readonly string[]): string[] {
  const at = said.flatMap((line, n) => (NAMES_ERROR.test(line) && !NAMES_NONE.test(line) ? [n] : [])).slice(0, ERRORS);
  return [...new Set(at.flatMap((n) => [n, n + 1]))].flatMap((n) => said[n] ?? []);
}

/** Where a private key begins and ends: PEM, PGP and PuTTY, whose last line is its checksum. */
export const KEY_BEGINS = /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----|PuTTY-User-Key-File-\d/;
const KEY_ENDS = /-----END [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----|Private-(?:MAC|Hash):/;
/** A line as a person sees it: no colour codes, and none of the zero bytes that stand between the letters in UTF-16. */
export const bare = (text: string): string => plain(text.includes('\0') ? text.replaceAll('\0', '') : text, '');

/**
 * The output with every line the secret scanner flags replaced, so neither the log nor a role ever holds a printed secret.
 * A line is scanned as printed and without its colour codes (which could split a token), and a private key is withheld
 * from its header to its footer, or to the end when the footer never comes. The scanner is `scan_secrets` of the proof.
 * `state` carries an open key from one part of an output to the next.
 */
export function withheld(output: string, hasSecret: (text: string) => boolean, state = { inKey: false }): string {
  let text = '';
  let { inKey } = state;
  for (const line of output.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    const said = bare(line);
    inKey ||= KEY_BEGINS.test(said);
    if (inKey || hasSecret(line) || (said !== line && hasSecret(said)))
      text += `[line withheld: it looks like a secret]${line.endsWith('\n') ? '\n' : ''}`;
    else text += line;
    inKey &&= !KEY_ENDS.test(said);
  }
  state.inKey = inKey;
  return text;
}

/**
 * One failure as a role reads it: its place and first line, at most `most` lines in all (each cut to a readable length),
 * and the tool's fix under them. Every line ends with a newline.
 */
export function short(failure: Failure, most: number): string {
  const said = lines(failure.message).map(cut);
  const first = said[0] ?? '';
  let out = failure.place === undefined ? `${first}\n` : `${failure.place}: ${first}\n`;
  const shown = said.slice(1, Math.max(most, 1));
  for (const line of shown) out += `    ${line}\n`;
  const more = said.length - 1 - shown.length;
  if (more > 0) out += `    (${more} more lines in the log)\n`;
  if (failure.fix !== undefined) out += `    fix: ${cut(failure.fix)}\n`;
  return out;
}

/** The text a role reads: each failure with its place and the fix under it, then the measurements, then the summary. */
export function reportText(report: Report): string {
  let out = '';
  for (const failure of report.failures.slice(0, SHOWN)) out += short(failure, report.fallback ? LAST_LINES : FAILURE_LINES);
  if (report.failures.length > SHOWN) out += `(${report.failures.length - SHOWN} more failures in the log)\n`;
  for (const measurement of report.measurements) out += `${cut(measurement)}\n`;
  return out + report.summary;
}

function cut(line: string): string {
  if (line.length <= LINE_CHARS) return line;
  const chars = Array.from(line);
  return chars.length > LINE_CHARS ? `${chars.slice(0, LINE_CHARS).join('')}...` : line;
}

/** The output without colour codes or carriage returns, and with the folder it ran in cut from its paths. */
export function plain(output: string, root: string): string {
  // A CSI sequence ends at its first letter.
  const text = output.replace(/\u001b(?:\[[^A-Za-z]*(?:[A-Za-z]|$))?|\r/g, '').replaceAll('\\\\?\\', '');
  const folder = root.replace(/(?<![/\\])[/\\]+$/, '');
  if (folder === '') return text;
  const prefixes = [`${folder}\\`, `${folder}/`, `${folder.replaceAll('\\', '/')}/`];
  return prefixes.reduce((said, prefix) => said.replaceAll(prefix, ''), text);
}

/** `1 error`, `2 errors`. */
const count = (n: number, word: string): string => (n === 1 ? `1 ${word}` : `${n} ${word}s`);

const digits = (s: string): boolean => /^\d+$/.test(s);

/** `path:line` or `path:line:col`, when `text` is one. Only its last two colons are looked for: `located` asks this of a line
 * once for each colon in it. */
export function place(text: string): string | undefined {
  const end = text.lastIndexOf(':');
  if (end < 0 || !digits(text.slice(end + 1))) return undefined;
  const before = end === 0 ? -1 : text.lastIndexOf(':', end - 1);
  let path = text.slice(before + 1, end);
  if (digits(path)) {
    if (before < 0) return undefined;
    path = text.slice(0, before);
  }
  // A drive letter alone (`C:5`) is not a path.
  return Buffer.byteLength(trim(path)) > 1 ? text : undefined;
}

/** `splitn(2)`: what is before and after the first `mark`. */
export function splitOnce(text: string, mark: string): [string, string] | undefined {
  const at = text.indexOf(mark);
  return at < 0 ? undefined : [text.slice(0, at), text.slice(at + mark.length)];
}
export const stripPrefix = (text: string, prefix: string): string | undefined =>
  text.startsWith(prefix) ? text.slice(prefix.length) : undefined;

// ----- `cargo t`, Faber's own runner -----

/**
 * `cargo t` prints only failures, measurements and one summary already (R154): each `FAIL` or not-run block becomes a
 * failure, each pass it printed is a measurement, and its summary is the tally.
 */
function faberTest(text: string, found: Found): boolean {
  const all = lines(text);
  const total = all.findLast((l) => {
    const parts = splitOnce(l, ' passed, ');
    return parts !== undefined && /^\d*$/.test(parts[0]) && parts[1].includes(' not run, ');
  });
  if (total === undefined) return false;
  found.tallies.push(total.split('. Every line')[0] as string);
  for (let at = 0; at < all.length; ) {
    const line = all[at++] as string;
    if (line.startsWith('pass  ') || line.startsWith('Build folder:')) {
      found.measurements.push(line);
      continue;
    }
    const name = stripPrefix(line, 'FAIL  ') ?? stripPrefix(line, '----  ');
    if (name === undefined) continue;
    const body: string[] = [];
    while (at < all.length && (all[at] as string).startsWith('          ')) body.push(trim(all[at++] as string));
    const failure: Failure = { message: squeeze(name) };
    const [first, ...rest] = body;
    if (first !== undefined) {
      const [spot, after] = located(first);
      if (spot !== undefined) failure.place = spot;
      const message = [failure.message];
      if (after !== undefined) message.push(after);
      for (const said of rest) {
        const help = stripPrefix(said, 'help: ');
        if (help !== undefined && failure.fix === undefined) failure.fix = help;
        else message.push(said);
      }
      failure.message = message.join('\n');
    }
    found.failures.push(failure);
  }
  return true;
}

/** The suite padding of a `cargo t` line squeezed: `lint    cargo clippy` reads `lint: cargo clippy`. */
function squeeze(name: string): string {
  const parts = splitOnce(name, '  ');
  return parts === undefined ? name : `${parts[0]}: ${trimStart(parts[1])}`;
}

/**
 * A line that starts with a place (`file:line:col: text`, or a panic `at file:line:col:`), split into the place and the rest
 * of the line.
 */
export function located(line: string): [string | undefined, string | undefined] {
  const panic = splitOnce(line, ' panicked at ');
  if (panic !== undefined) return [place(panic[1].replace(/(?<!:):+$/, '')), undefined];
  for (let at = line.indexOf(': '); at >= 0; at = line.indexOf(': ', at + 2)) {
    const spot = place(line.slice(0, at));
    if (spot !== undefined) return [spot, line.slice(at + 2)];
  }
  return [undefined, line];
}

// ----- Cargo and rustc -----

/** The result lines of `cargo test`: `test some::name ... ok`. Anything that is not a test line is ignored. */
export function parseCargoTests(output: string): [name: string, ok: boolean][] {
  return lines(output).flatMap((line): [string, boolean][] => {
    const rest = stripPrefix(line, 'test ');
    const at = rest?.lastIndexOf(' ... ') ?? -1;
    if (rest === undefined || at < 0) return [];
    const verdict = trim(rest.slice(at + 5));
    return verdict === 'ok' || verdict === 'FAILED' ? [[rest.slice(0, at), verdict === 'ok']] : [];
  });
}

/**
 * What each failed test printed, from libtest's `---- name stdout ----` sections: from the panic on (its first line names
 * the file and line), without the backtrace note.
 */
export function failureSections(output: string): Map<string, string> {
  const sections = new Map<string, string[]>();
  let current: string[] | undefined;
  for (const line of lines(output)) {
    const name = line.startsWith('---- ') && line.endsWith(' stdout ----') ? line.slice(5, -' stdout ----'.length) : undefined;
    if (name !== undefined) {
      current = [];
      sections.set(name, current);
    } else if (line === 'failures:' || line.startsWith('test result:')) current = undefined;
    else current?.push(line);
  }
  return new Map(
    [...sections].map(([name, said]) => {
      const from = Math.max(said.findIndex((l) => l.startsWith("thread '")), 0);
      const kept = said.slice(from).filter((l) => trim(l) !== '' && !l.startsWith('note: run with `RUST_BACKTRACE'));
      return [name, kept.join('\n')];
    }),
  );
}

/** Cargo's lines for test programs that ended without a verdict (a crash); libtest's own exit code for failed tests is 101. */
export function died(stderr: string): string[] {
  return lines(stderr)
    .map(trim)
    .filter((l) => l.startsWith("process didn't exit successfully") && !l.endsWith('(exit code: 101)'));
}

type Json = Record<string, unknown>;
const object = (v: unknown): Json => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Json) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const string = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

/**
 * One compiler error from Cargo's JSON: its place, `error[code]: message (label)`, and the compiler's fix. Warnings and the
 * closing "aborting due to" give nothing.
 */
export function compilerError(message: unknown): Failure | undefined {
  const said = object(message);
  const text = string(said['message']);
  if (text === undefined || said['level'] !== 'error' || text.startsWith('aborting due to')) return undefined;
  const code = string(object(said['code'])['code']);
  const primary = list(said['spans']).map(object).find((span) => span['is_primary'] === true);
  // An error inside a macro of the standard library is placed where the project's code called the macro.
  let called = primary;
  while (called !== undefined && (string(called['file_name'])?.startsWith('/rustc/') ?? false)) {
    const next = object(called['expansion'])['span'];
    called = typeof next === 'object' && next !== null && !Array.isArray(next) ? object(next) : undefined;
  }
  const span = called ?? primary;
  const label = string(primary?.['label']);
  const failure: Failure = {
    message: `error${code === undefined ? '' : `[${code}]`}: ${text}${label === undefined ? '' : ` (${label})`}`,
  };
  if (span !== undefined)
    failure.place = `${string(span['file_name']) ?? ''}:${String(span['line_start'] ?? null)}:${String(span['column_start'] ?? null)}`;
  const fix = jsonFix(said);
  if (fix !== undefined) failure.fix = fix;
  return failure;
}

/**
 * One compiler error from Cargo's JSON as `file:line:col: error[code]: message (label)`, with the compiler's fix on a `help:`
 * line under it when it has one.
 */
export function diagnostic(message: unknown): string | undefined {
  const failure = compilerError(message);
  if (failure === undefined) return undefined;
  const spot = failure.place === undefined ? '' : `${failure.place}: `;
  const fix = failure.fix === undefined ? '' : `\n    help: ${failure.fix}`;
  return `${spot}${failure.message}${fix}`;
}

/** Help that is only a link or the way to silence the lint is no fix. */
const advice = (text: string): boolean => !text.startsWith('for further information') && !text.startsWith('to override');

/** The compiler's fix: a help that carries an edit first, else the first help that is advice. */
function jsonFix(message: Json): string | undefined {
  const helps = list(message['children']).map(object).filter((c) => c['level'] === 'help');
  for (const help of helps) {
    const replacement = list(help['spans'])
      .map((s) => string(object(s)['suggested_replacement']))
      .find((s) => s !== undefined);
    const text = string(help['message']);
    if (replacement === undefined || text === undefined) continue;
    const first = trim(lines(replacement)[0] ?? '');
    return first === '' ? text : `${text}: \`${first}\``;
  }
  return helps.map((h) => string(h['message'])).find((t) => t !== undefined && advice(t));
}

/** The messages Cargo prints with `--message-format=json`. Any other line, JSON or not, is what the tests printed. */
const CARGO_REASONS = ['compiler-message', 'compiler-artifact', 'build-script-executed', 'build-finished'];

function cargoMessage(line: string): Json | undefined {
  if (!line.startsWith('{')) return undefined;
  try {
    const value = object(JSON.parse(line));
    return CARGO_REASONS.includes(string(value['reason']) ?? '') ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Cargo's output for the screen and the log: its compiler errors as `diagnostic` lines, each once, and the text a person
 * would have read, with every JSON message rendered and the build artifacts left out.
 */
export function cargoOutput(stdout: string, stderr: string): { errors: string[]; text: string } {
  const errors = new Set<string>();
  let text = '';
  for (const line of lines(stdout)) {
    const message = cargoMessage(line);
    if (message === undefined) text += `${line}\n`;
    else if (message['reason'] === 'compiler-message') {
      text += string(object(message['message'])['rendered']) ?? '';
      const error = diagnostic(message['message']);
      if (error !== undefined) errors.add(error);
    }
  }
  return { errors: [...errors], text: text + stderr };
}

/** Compiler errors in Cargo's JSON messages, when the check asked for them. */
function cargoJson(text: string, found: Found): boolean {
  const messages = lines(text).map(cargoMessage).filter((message) => message !== undefined);
  for (const message of messages) {
    if (message['reason'] !== 'compiler-message') continue;
    const failure = compilerError(message['message']);
    if (failure !== undefined) found.failures.push(failure);
  }
  return messages.length > 0;
}

/** Cargo's own closing lines, which repeat what the compiler or the tests already said. */
const cargoNote = (message: string): boolean =>
  ['could not compile', 'test failed', 'build failed', 'aborting due to'].some((start) => message.startsWith(start)) ||
  message.endsWith(' target failed:') ||
  message.endsWith(' targets failed:');

/**
 * The compiler's errors as a person reads them: `error[E0277]: message`, its ` --> file:line:col`, the label under the
 * carets, and its fix (an inline `help:` label or a suggested line first, else its first advice).
 */
function rustc(text: string, found: Found): boolean {
  const all = lines(text);
  let errors = 0;
  for (let at = 0; at < all.length; ) {
    const rest = stripPrefix(all[at++] as string, 'error');
    if (rest === undefined) continue;
    const coded = rest.startsWith('[') ? splitOnce(rest.slice(1), ']: ') : undefined;
    const code = coded === undefined ? '' : `[${coded[0]}]`;
    const message = coded === undefined ? stripPrefix(rest, ': ') : coded[1];
    if (message === undefined || cargoNote(message)) continue;
    const block: string[] = [];
    while (at < all.length && trim(all[at] as string) !== '') block.push(all[at++] as string);
    // An error of Cargo itself (a build script, a missing package) has no place; its cause follows in sections.
    if (!block.some((l) => trimStart(l).startsWith('--> '))) {
      const said = block.map(trim);
      while (at < all.length && !(all[at] as string).startsWith('error') && !(all[at] as string).startsWith('warning:'))
        said.push(trim(all[at++] as string));
      found.failures.push({ message: [`error${code}: ${message}`, ...said.filter((l) => l !== '')].join('\n') });
      errors += 1;
      continue;
    }
    const arrow = block.map((l) => stripPrefix(trimStart(l), '--> ')).find((l) => l !== undefined);
    const spot = arrow === undefined ? undefined : place(arrow);
    let label: string | undefined;
    let edit: string | undefined;
    let firstAdvice: string | undefined;
    for (const [index, line] of block.entries()) {
      const under = carets(line);
      const help = stripPrefix(line, 'help: ');
      if (under !== undefined) {
        const inline = stripPrefix(under, 'help: ');
        if (inline !== undefined) edit ??= inline;
        else label ??= under;
      } else if (help !== undefined) {
        let suggested: string | undefined;
        for (const next of block.slice(index + 1)) {
          if (next.startsWith('help: ')) break;
          suggested = added(next);
          if (suggested !== undefined) break;
        }
        if (suggested !== undefined) edit ??= `${help}: \`${suggested}\``;
        else if (advice(help)) firstAdvice ??= help;
      } else {
        const noted = stripPrefix(trimStart(line), '= help: ');
        if (noted !== undefined && advice(noted)) firstAdvice ??= noted;
      }
    }
    const failure: Failure = { message: `error${code}: ${message}${label === undefined ? '' : ` (${label})`}` };
    if (spot !== undefined) failure.place = spot;
    const fix = edit ?? firstAdvice;
    if (fix !== undefined) failure.fix = fix;
    found.failures.push(failure);
    errors += 1;
  }
  if (errors > 0) found.tallies.push(count(errors, 'compiler error'));
  return errors > 0;
}

/** The text after the primary carets of a snippet line (`  |     ^^^ label`), when there is any. */
function carets(line: string): string | undefined {
  const parts = splitOnce(line, '|');
  if (parts === undefined || !/^\d*$/.test(trim(parts[0]))) return undefined;
  const rest = trimStart(parts[1]);
  if (!rest.startsWith('^')) return undefined;
  return trim(rest.replace(/^\^+/, '')) || undefined;
}

/** The new text of a suggested line (`5 + pub fn empty(v: &[u32]) -> bool {`). */
function added(line: string): string | undefined {
  const parts = splitOnce(trimStart(line), ' ');
  if (parts === undefined || !digits(parts[0])) return undefined;
  const code = stripPrefix(parts[1], '+ ');
  return code === undefined ? undefined : trim(code) || undefined;
}

/**
 * The names libtest lists under its closing `failures:` heading, one per line indented by four spaces. A test's own prints
 * can break its `test name ... FAILED` line (with `--nocapture` they share the output), never this list.
 */
function failureList(text: string): string[] {
  const all = lines(text);
  const names = new Set<string>();
  for (const [index, heading] of all.entries()) {
    if (heading !== 'failures:') continue;
    for (let at = index + 1; at < all.length; at += 1) {
      const name = stripPrefix(all[at] as string, '    ');
      if (name === undefined || name === '' || name.startsWith(' ')) break;
      names.add(name);
    }
  }
  return [...names];
}

/**
 * Each test's panic printed outside its section (with `--nocapture` libtest captures nothing), by the test's name: from its
 * `thread 'name' panicked at` line to the first blank line or the backtrace note. Read in one pass; a test's first panic is
 * kept.
 */
function panics(text: string): Map<string, string> {
  const all = lines(text);
  const found = new Map<string, string>();
  for (let at = 0; at < all.length; ) {
    const rest = stripPrefix(all[at++] as string, "thread '");
    const parts = rest === undefined ? undefined : splitOnce(rest, "' ");
    if (parts === undefined || !parts[1].includes('panicked at ')) continue;
    let end = at;
    while (end < all.length && trim(all[end] as string) !== '' && !(all[end] as string).startsWith('note: run with `RUST_BACKTRACE'))
      end += 1;
    if (!found.has(parts[0])) found.set(parts[0], all.slice(at - 1, end).join('\n'));
    at = end;
  }
  return found;
}

/** One decimal as the first engine printed it: an exact half goes to the even digit. */
function tenth(seconds: number): string {
  const tie = Number.isInteger(seconds * 4) && !Number.isInteger(seconds * 2);
  if (!tie) return seconds.toFixed(1);
  const down = Math.floor(seconds * 10);
  return ((down % 2 === 0 ? down : down + 1) / 10).toFixed(1);
}

/**
 * `cargo test`: each failed test with the place it panicked at and what it said, test programs that crashed, and the totals
 * of every `test result:` line.
 */
export function cargoTest(text: string, found: Found): boolean {
  const all = lines(text);
  const results = all.flatMap((l) => stripPrefix(l, 'test result: ') ?? []);
  const tests = parseCargoTests(text);
  if (results.length === 0 && tests.length === 0) return false;
  const sections = failureSections(text);
  const failed = new Set([...tests.filter(([, ok]) => !ok).map(([name]) => name), ...failureList(text)]);
  let apart: Map<string, string> | undefined;
  for (const name of failed) {
    const said = sections.get(name) || (apart ??= panics(text)).get(name) || '';
    const rows = lines(said);
    const first = rows[0] === undefined ? undefined : located(rows[0]);
    const headed = first !== undefined && first[0] !== undefined && first[1] === undefined;
    const message = headed ? rows.slice(1).join('\n') : said;
    const failure: Failure = { message: message === '' ? `test ${name} failed` : `test ${name}: ${message}` };
    if (headed) failure.place = first[0] as string;
    found.failures.push(failure);
  }
  for (const crash of died(text)) {
    found.crashed = true;
    found.failures.push({ message: crash });
  }
  // A test program that panicked outside libtest (`harness = false`) exits 101 like one whose tests failed, but prints
  // no tally: more programs started than tallies printed means one did not finish its run.
  const started = all.map(trimStart).filter((l) => (l.startsWith('Running ') && l.endsWith(')')) || l.startsWith('Doc-tests ')).length;
  found.crashed ||= started > results.length;
  const total = noTests();
  let seconds = 0;
  for (const result of results) {
    for (const part of result.split(';')) {
      const said = words(part);
      const last = said.at(-1);
      if (last === 'passed' && said.length >= 2) total.passed = sum(total.passed, counted(said.at(-2) as string) ?? 0n);
      else if (said.length === 2 && last === 'failed') total.failed = sum(total.failed, counted(said[0] as string) ?? 0n);
      else if (said.length === 2 && last === 'ignored') total.skipped = sum(total.skipped, counted(said[0] as string) ?? 0n);
      else if (said.length === 3 && said[0] === 'finished' && said[1] === 'in') {
        const time = (last as string).replace(/(?<!s)s+$/, '');
        if (/^\d+(\.\d*)?$|^\.\d+$/.test(time)) seconds += Number(time);
      }
    }
  }
  const ignored = total.skipped > 0n ? `, ${total.skipped} ignored` : '';
  found.tallies.push(`${total.passed} passed, ${total.failed} failed${ignored} in ${tenth(seconds)} s`);
  if (results.length > 0) countTests(found, total);
  return true;
}

/** `cargo fmt --check`: one failure per file it would change, at the first place it differs. */
function rustfmt(text: string, found: Found): boolean {
  const files = new Map<string, string[]>();
  for (const line of lines(text)) {
    if (!line.startsWith('Diff in ') || !line.endsWith(':')) continue;
    const spot = place(line.slice('Diff in '.length, -1));
    if (spot === undefined) continue;
    const at = spot.lastIndexOf(':');
    const file = spot.slice(0, at);
    const numbers = files.get(file) ?? [];
    numbers.push(spot.slice(at + 1));
    files.set(file, numbers);
  }
  for (const [file, [first, ...rest]] of files) {
    const also = rest.length === 0 ? '' : `, also at lines ${rest.join(', ')}`;
    found.failures.push({
      place: `${file}:${first as string}`,
      message: `not formatted the way rustfmt formats it${also}`,
      fix: 'run `cargo fmt`',
    });
  }
  if (files.size > 0) found.tallies.push(`${count(files.size, 'file')} not formatted`);
  return files.size > 0;
}

// ----- TypeScript and JavaScript -----

/**
 * TypeScript's errors, plain (`src/a.ts(4,3): error TS2322: ...`, with its indented explanation) or pretty
 * (`src/a.ts:4:3 - error TS2322: ...`).
 */
function tsc(text: string, found: Found): boolean {
  const all = lines(text);
  let errors = 0;
  for (const [index, line] of all.entries()) {
    const plainForm = splitOnce(line, '): error TS');
    const pretty = plainForm === undefined ? splitOnce(line, ' - error TS') : undefined;
    let spot: string | undefined;
    let code: string | undefined;
    if (plainForm !== undefined) {
      const open = plainForm[0].lastIndexOf('(');
      const at = open < 0 ? undefined : splitOnce(plainForm[0].slice(open + 1), ',');
      if (at !== undefined) [spot, code] = [`${plainForm[0].slice(0, open)}:${at[0]}:${at[1]}`, plainForm[1]];
    } else if (pretty !== undefined) [spot, code] = pretty;
    const at = spot === undefined ? undefined : place(spot);
    if (at === undefined || code === undefined) continue;
    let message = `error TS${code}`;
    // The pretty form follows with the code it points at, not an explanation.
    if (plainForm !== undefined) {
      const explained: string[] = [];
      for (const next of all.slice(index + 1, index + 4)) {
        if (!next.startsWith('  ') || trim(next) === '') break;
        explained.push(trim(next));
      }
      if (explained.length > 0) message = `${message}\n${explained.join('\n')}`;
    }
    found.failures.push({ place: at, message });
    errors += 1;
  }
  if (errors > 0) found.tallies.push(count(errors, 'type error'));
  return errors > 0;
}

/** oxlint's lines (`src/a.ts:3:17: error eslint(no-debugger): message help: fix`). Warnings are counted, not failures. */
function oxlint(text: string, found: Found): boolean {
  let errors = 0;
  let warnings = 0;
  for (const line of lines(text)) {
    const level = [': error ', ': warning '].find((mark) => line.includes(mark));
    if (level === undefined) continue;
    const index = line.indexOf(level);
    const spot = place(line.slice(0, index));
    const rest = line.slice(index + level.length);
    if (spot === undefined || !rest.includes('): ')) continue;
    if (level === ': warning ') {
      warnings += 1;
      continue;
    }
    const helped = splitOnce(rest, ' help: ');
    const failure: Failure = { place: spot, message: `error ${helped === undefined ? rest : helped[0]}` };
    if (helped !== undefined) failure.fix = helped[1];
    found.failures.push(failure);
    errors += 1;
  }
  if (errors + warnings > 0) found.tallies.push(`${count(errors, 'lint error')}, ${count(warnings, 'warning')}`);
  return errors + warnings > 0;
}

/**
 * Every known format but `cargo t`, whose output is already short and is read alone. A new format is one more function here.
 */
const PARSERS: readonly Parser[] = [cargoJson, rustc, cargoTest, rustfmt, tsc, oxlint, vitest, jest, pytest, goTest, nodeTest];
