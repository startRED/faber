// Test runs (task 455): the tallies and failures of vitest, jest, pytest and `go test`, read beside Cargo's by `read` for
// Faber's checks, and `summary`, the fixed short form that stands in for a long test run an AI started itself. A run is
// shortened only when its command names the runner, the runner's own tally was read, every failure that tally counts was
// read and nothing crashed. Anything else passes through untouched: a summary that misreads a run is worse than none, and
// the whole output stays one read away.

import { lines as split, trim, trimEnd, words } from '../../../../lib/text.ts';
import {
  addTests,
  cargoTest,
  counted,
  countTests,
  type Failure,
  FAILURE_LINES,
  type Found,
  located,
  noTests,
  nothingFound,
  type Parser,
  place,
  plain,
  short,
  SHOWN,
  splitOnce,
  stripPrefix,
  type Tests,
} from '../output.ts';

/** A run of at most this many lines that are not blank passes through: it is already short. */
export const SHORT_LINES = 40;

/** The test runners a command can name: `cargo test`; Vitest or Jest; pytest; `go test`. */
export type Family = 'cargo' | 'node' | 'pytest' | 'go';

/** The parsers that may read a family's output, each with its runner's name. */
const parsers = (family: Family): readonly (readonly [string, Parser])[] => {
  if (family === 'cargo') return [['cargo test', cargoTest]];
  if (family === 'node')
    return [
      ['vitest', vitest],
      ['jest', jest],
    ];
  return family === 'pytest' ? [['pytest', pytest]] : [['go test', goTest]];
};

/**
 * The runner a shell command starts, when it starts exactly one that Faber reads: `cargo test`, `go test`, pytest (also as
 * `python -m pytest` or through a Python project tool's `run`), Vitest or Jest (directly, through `npx` and the like, or as
 * a package's `test` script). A pipe, a redirection other than `2>&1` or a substitution means the command shaped its own
 * output, so it names none; so does any other command beside the runner but one that only changes folder or sets a
 * variable, since its output and exit code would mix with the run's.
 */
export function family(command: string): Family | undefined {
  const plainly = command.replaceAll('2>&1', ' ');
  if (/[|><`]|\$\(/.test(plainly)) return undefined;
  let named: Family | undefined;
  for (const segment of plainly.split(/[\n;&]/)) {
    const said = words(segment).map((w) => w.replace(/^["']+|(?<!["'])["']+$/g, ''));
    if (said.length === 0 || setup(said)) continue;
    const found = runner(said);
    if (found === undefined || named !== undefined) return undefined;
    named = found;
  }
  return named;
}

/**
 * A command that prepares a run and prints nothing: `cd engine`, `Set-Location engine`, `export RUST_BACKTRACE=1`,
 * `set CI=1`, `$env:CI=1`.
 */
function setup(said: readonly string[]): boolean {
  const first = (said[0] as string).toLowerCase();
  if (['cd', 'chdir', 'pushd', 'set-location', 'sl'].includes(first)) return true;
  if (first === 'export' || first === 'set')
    return said.length > 1 && said.slice(1).every((w) => w.includes('=') && !w.startsWith('-'));
  return first.startsWith('$env:');
}

/** A program's name without its folder or its Windows extension, in lower case. */
function program(word: string): string {
  const name = (word.split(/[/\\]/).at(-1) as string).toLowerCase();
  return name.replace(/\.(?:exe|cmd|bat|ps1)$/, '');
}

const nodeRunner = (word: string): Family | undefined => {
  const name = program(word.split('@')[0] as string);
  return name === 'vitest' || name === 'jest' ? 'node' : undefined;
};

/** The runner one simple command starts. */
function runner(said: readonly string[]): Family | undefined {
  // Variables set for the command (`RUST_BACKTRACE=1 cargo test`) and `env` come before the program.
  const start = said.findIndex((w) => !w.includes('=') && program(w) !== 'env');
  if (start < 0) return undefined;
  const name = program(said[start] as string);
  const rest = said.slice(start + 1);
  const args = rest.filter((w) => !/^[-+]/.test(w));
  const [first, second] = args;
  if (name === 'cargo') return first === 'test' || first === 't' ? 'cargo' : undefined;
  if (name === 'go') return first === 'test' ? 'go' : undefined;
  if (name === 'pytest' || name === 'py.test') return 'pytest';
  if (name === 'python' || name === 'python3' || name === 'py') {
    // Only options (`py -3`) may come before `-m pytest`: a script there would run instead.
    const at = rest.findIndex((w) => !w.startsWith('-') || w === '-m');
    return at >= 0 && rest[at] === '-m' && rest[at + 1] === 'pytest' ? 'pytest' : undefined;
  }
  if (name === 'vitest' || name === 'jest') return 'node';
  if (name === 'npx' || name === 'bunx' || name === 'pnpx') return first === undefined ? undefined : nodeRunner(first);
  if (name === 'npm' || name === 'pnpm' || name === 'yarn' || name === 'bun') {
    if (first === undefined) return undefined;
    // `bun test` is Bun's own runner, whose output Faber does not read.
    if (['test', 't', 'tst'].includes(first) && name !== 'bun') return 'node';
    if ((first === 'run' || first === 'run-script') && second?.startsWith('test')) return 'node';
    return nodeRunner(['exec', 'x', 'dlx'].includes(first) && second !== undefined ? second : first);
  }
  if (['uv', 'poetry', 'pipenv', 'pdm', 'rye', 'hatch'].includes(name)) {
    const at = rest.indexOf('run');
    return at >= 0 && runner(rest.slice(at + 1)) === 'pytest' ? 'pytest' : undefined;
  }
  return undefined;
}

/**
 * The short form of a long test run: one line with the runner, its verdict and its own tally, each failure with its place
 * and message (at most `SHOWN`, of `FAILURE_LINES` each), and where the whole output is (`log`, which the caller saved
 * where the AI may read it). `exit` is the command's exit code, and `root` the folder it ran in, cut from the places.
 * Nothing when the run must pass through untouched: the command names no runner Faber reads, the run is short, its output
 * is not that runner's, something crashed, a failure its tally counts could not be read, the exit code is unknown or
 * disagrees with the tally, or the short form would not be half the size.
 */
export function summary(command: string, output: string, exit: number | undefined, root: string, log: string): string | undefined {
  const named = family(command);
  if (named === undefined) return undefined;
  const text = plain(output, root);
  const count = split(text).filter((l) => trim(l) !== '').length;
  if (count <= SHORT_LINES) return undefined;
  const read = parsers(named).flatMap(([name, parse]) => {
    const found = nothingFound();
    return parse(text, found) ? [{ name, found }] : [];
  });
  const [only] = read;
  if (read.length !== 1 || only === undefined || only.found.crashed || only.found.tests === undefined) return undefined;
  const { tests, tallies } = only.found;
  // A failure a runner prints twice (in its report and its summary) counts once.
  const seen = new Set<string>();
  const failures = only.found.failures.filter((f) => {
    const key = JSON.stringify([f.place ?? null, f.message]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (BigInt(failures.length) < tests.failed) return undefined;
  // A run whose end was not seen may have stopped anywhere: only a known exit code agreeing with the tally is told.
  if (exit === undefined) return undefined;
  if (exit === 0 ? tests.failed > 0n || failures.length > 0 : failures.length === 0) return undefined;
  const status = exit === 0 ? 'passed' : `failed (exit ${exit})`;
  let out = `${only.name} ${status}: ${tallies.join('; ')}.\n`;
  for (const failure of failures.slice(0, SHOWN)) out += short(failure, FAILURE_LINES);
  if (failures.length > SHOWN) out += `(${failures.length - SHOWN} more failures in the log)\n`;
  out += `Faber shortened this test output from ${count} lines; all of it is in ${log}.`;
  return Buffer.byteLength(out) * 2 <= Buffer.byteLength(output) ? out : undefined;
}

/** A tally's parts (`2 failed`, `60 passed`, `63 total`) as counts; nothing when a word is not one a test runner uses. */
function counts(parts: readonly string[]): Tests | undefined {
  const tests = noTests();
  for (const part of parts.map(trim).filter((p) => p !== '')) {
    const halves = splitOnce(part, ' ');
    const n = halves === undefined ? undefined : counted(halves[0]);
    if (halves === undefined || n === undefined) return undefined;
    const word = trim(halves[1]);
    const one = noTests();
    if (word === 'passed') one.passed = n;
    else if (word === 'failed') one.failed = n;
    else if (word === 'skipped' || word === 'todo') one.skipped = n;
    else if (word !== 'total') return undefined;
    addTests(tests, one);
  }
  return tests;
}

/** `60 passed, 2 failed, 1 skipped`. */
const said = (tests: Tests): string =>
  `${tests.passed} passed, ${tests.failed} failed${tests.skipped > 0n ? `, ${tests.skipped} skipped` : ''}`;

/** One failure: its title and the first thing it said on one line, the rest under it. */
function failure(title: string, told: readonly string[], at: string | undefined): Failure {
  const [first, ...rest] = told;
  const result: Failure = { message: first === undefined ? `${title} failed` : [`${title}: ${first}`, ...rest].join('\n') };
  if (at !== undefined) result.place = at;
  return result;
}

/** A line of the code a runner quotes under a failure: `> 48 |     expect(add(2, 2)).toBe(5);`, `|     ^`. */
const codeFrame = (line: string): boolean => /^\s*(?:\d+\s*)?\|/.test(line.startsWith('> ') ? line.slice(2) : line);

/** The place a JavaScript stack frame names (`Object.toBe (src/calc.test.js:48:23)`), when it is a file and not Node's own. */
function stackPlace(frame: string): string | undefined {
  const open = frame.lastIndexOf(' (');
  const at = open < 0 ? frame : frame.slice(open + 2).replace(/(?<!\))\)+$/, '');
  return at.startsWith('node:') || at.startsWith('file:') ? undefined : place(at);
}

/** The first place that is not inside an installed package. */
function ownPlace(candidates: readonly (string | undefined)[]): string | undefined {
  return candidates.find((c) => c !== undefined && !c.includes('node_modules'));
}

/** The index of the first line from `from` that `ends` accepts, or the length. */
function until(all: readonly string[], from: number, ends: (line: string) => boolean): number {
  let at = from;
  while (at < all.length && !ends(all[at] as string)) at += 1;
  return at;
}

// ----- Vitest -----

/**
 * Vitest: its `Tests  2 failed | 60 passed (62)` tally beside a `Test Files` one, and each `FAIL` block under its "Failed
 * Tests" or "Failed Suites" heading, placed at its first frame in the project.
 */
export function vitest(text: string, found: Found): boolean {
  const all = split(text).map(trim);
  const tally = (head: string) => {
    const line = all.findLast((l) => l.startsWith(head));
    return line === undefined ? undefined : trim(line.slice(head.length));
  };
  const last = tally('Tests ');
  if (tally('Test Files ') === undefined || last === undefined) return false;
  const open = last.lastIndexOf(' (');
  const tests = last === 'no tests' ? noTests() : counts((open < 0 ? last : last.slice(0, open)).split('|'));
  if (tests === undefined) return false;
  // An error no test owns (an unhandled rejection, an error thrown after a test ended) is in no tally: the run is not what
  // its tests say. So is a coverage threshold the run did not meet (`ERROR: Coverage for lines (50%) does not meet ...`).
  found.crashed ||= all.some(
    (l) =>
      (l.startsWith('⎯') && l.includes('Unhandled Error')) ||
      l.startsWith('Vitest caught ') ||
      l.startsWith('Errors ') ||
      (l.includes('Coverage for') && l.includes('does not meet')),
  );
  let failing = false;
  for (let at = 0; at < all.length; ) {
    const line = all[at++] as string;
    if (line.startsWith('⎯')) {
      // A heading names its part of the report; the rules between two failures name none.
      if (line.includes('Failed Tests') || line.includes('Failed Suites')) failing = true;
      else if (/\p{Alphabetic}/u.test(line)) failing = false;
      continue;
    }
    if (!failing || !line.startsWith('FAIL ')) continue;
    const name = trim(line.slice('FAIL '.length));
    const end = until(all, at, (l) => l.startsWith('⎯') || l.startsWith('FAIL ') || l.startsWith('Test Files '));
    const body = all.slice(at, end);
    at = end;
    const told = body.slice(0, until(body, 0, (l) => l.startsWith('❯ '))).filter((l) => l !== '');
    const spot = ownPlace(body.filter((l) => l.startsWith('❯ ')).map((l) => place(l.slice(2).split(' ').at(-1) as string)));
    // The place names the file, so the title keeps only the test's own names.
    const inner = splitOnce(name, ' > ');
    found.failures.push(failure(`test ${spot !== undefined && inner !== undefined ? inner[1] : name}`, told, spot));
  }
  countTests(found, tests);
  found.tallies.push(said(tests));
  return true;
}

// ----- Jest -----

/**
 * Jest: its `Tests:` tally beside a `Test Suites:` one, and each `●` block but the console's, placed at its first stack
 * frame in the project.
 */
export function jest(text: string, found: Found): boolean {
  const all = split(text);
  const last = all.findLast((l) => l.startsWith('Tests:'));
  if (last === undefined || !all.some((l) => l.startsWith('Test Suites:'))) return false;
  const tests = counts(last.slice('Tests:'.length).split(','));
  if (tests === undefined) return false;
  // A coverage threshold not met fails the run beside its tests: the tests do not say all that went wrong.
  found.crashed ||= all.some((l) => l.startsWith('Jest: ') && l.includes('coverage threshold'));
  for (let at = 0; at < all.length; ) {
    const line = all[at++] as string;
    if (!line.startsWith('  ● ')) continue;
    const title = trim(line.slice('  ● '.length));
    // A block runs to the next one or to the first line that is not indented (`FAIL src/a.test.js`, the tally).
    const end = until(all, at, (l) => l.startsWith('  ● ') || !(l === '' || l.startsWith(' ')));
    const body = all.slice(at, end).map(trim);
    at = end;
    if (title === 'Console') continue;
    const told = body.slice(0, until(body, 0, (l) => codeFrame(l) || l.startsWith('at '))).filter((l) => l !== '');
    const spot = ownPlace(body.filter((l) => l.startsWith('at ')).map((l) => stackPlace(l.slice(3))));
    found.failures.push(failure(title.startsWith('Test suite') ? title : `test ${title}`, told, spot));
  }
  countTests(found, tests);
  found.tallies.push(said(tests));
  return true;
}

// ----- pytest -----

/** A pytest banner (`===== FAILURES =====`, `_____ test_name _____`): the words between three `fill` or more on each side. */
function banner(line: string, fill: '=' | '_'): string | undefined {
  const three = fill.repeat(3);
  if (!line.startsWith(three) || !line.endsWith(three)) return undefined;
  let from = 0;
  let to = line.length;
  while (line[from] === fill) from += 1;
  while (to > from && line[to - 1] === fill) to -= 1;
  return trim(line.slice(from, to)) || undefined;
}

/** pytest's closing tally (`=== 2 failed, 60 passed, 1 skipped in 0.24s ===`, bare under `-q`): its words and counts. */
function pytestTally(line: string): [string, Tests] | undefined {
  const text = trim(trim(line).replace(/^=+|(?<!=)=+$/g, ''));
  const at = text.lastIndexOf(' in ');
  if (at < 0) return undefined;
  const parts = text.slice(0, at);
  const time = text.slice(at + 4).split(' ')[0] as string;
  if (!/^\+?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?s$/.test(time)) return undefined;
  const tests = noTests();
  if (parts !== 'no tests ran') {
    for (const part of parts.split(', ')) {
      const halves = splitOnce(part, ' ');
      const n = halves === undefined ? undefined : counted(halves[0]);
      if (halves === undefined || n === undefined) return undefined;
      const one = noTests();
      const word = halves[1];
      if (word === 'passed' || word === 'xpassed') one.passed = n;
      else if (word === 'failed' || word === 'error' || word === 'errors') one.failed = n;
      else if (word === 'skipped' || word === 'xfailed' || word === 'deselected') one.skipped = n;
      else if (!['warning', 'warnings', 'rerun'].includes(word)) return undefined;
      addTests(tests, one);
    }
  }
  return [text, tests];
}

/**
 * The place a traceback line starts with (`tests\test_calc.py:71: AssertionError`, `demo\calc.py:6: in parse`), when it is
 * a file of the project: not Python's own (`<frozen ...>`), not an installed package, not outside the folder.
 */
function framePlace(line: string): string | undefined {
  if (/^[ \t<]/.test(line)) return undefined;
  const text = trimEnd(line);
  const spot = place(splitOnce(text, ': ')?.[0] ?? text.replace(/(?<!:):+$/, ''));
  if (spot === undefined) return undefined;
  const absolute = /^[/\\]/.test(spot) || spot[1] === ':';
  return !absolute && !spot.includes('site-packages') ? spot : undefined;
}

/**
 * pytest: its closing tally, and each `FAILED` or `ERROR` line of its short summary with the `E` lines and the last frame
 * in the project from its section of the report. A collection it interrupted is a crash.
 */
export function pytest(text: string, found: Found): boolean {
  const all = split(text);
  let tally: [string, Tests] | undefined;
  for (let at = all.length - 1; at >= 0 && tally === undefined; at -= 1) tally = pytestTally(all[at] as string);
  if (tally === undefined) return false;
  // Each section by the report it is in: a test that failed and then broke its teardown has one in each.
  const sections: { report: string; title: string; body: string[] }[] = [];
  const shortLines: string[] = [];
  let report = '';
  for (const line of all) {
    const heading = banner(line, '=');
    if (heading !== undefined) {
      report = heading;
      continue;
    }
    if (report === 'FAILURES' || report === 'ERRORS') {
      const name = banner(line, '_');
      if (name !== undefined) sections.push({ report, title: name, body: [] });
      else sections.at(-1)?.body.push(line);
    } else if (report === 'short test summary info') shortLines.push(line);
  }
  found.crashed ||= all.some((l) => l.replace(/^[! ]+/, '').startsWith('Interrupted: '));
  // A failure's section is headed by the test's name past its file (`TestParse.test_words`); an error's by what broke
  // (`ERROR at teardown of test_x`, `ERROR collecting <file>`). Each is found by its report and that name, the first kept.
  const index = new Map<string, string[]>();
  for (const section of sections) {
    let name = section.title;
    for (const prefix of ['ERROR at setup of ', 'ERROR at teardown of ', 'ERROR collecting ']) {
      const rest = stripPrefix(section.title, prefix);
      if (rest !== undefined) {
        name = rest;
        break;
      }
    }
    const key = `${section.report}\n${name}`;
    if (!index.has(key)) index.set(key, section.body);
  }
  for (const line of shortLines) {
    const halves = splitOnce(line, ' ');
    if (halves === undefined || (halves[0] !== 'FAILED' && halves[0] !== 'ERROR')) continue;
    const [kind, rest] = halves;
    const told = splitOnce(rest, ' - ');
    const id = trim(told === undefined ? rest : told[0]);
    const inside = splitOnce(id, '::');
    const name = (inside === undefined ? id : inside[1]).replaceAll('::', '.');
    const body =
      (kind === 'FAILED' ? index.get(`FAILURES\n${name}`) : (index.get(`ERRORS\n${name}`) ?? index.get(`ERRORS\n${id}`))) ?? [];
    const errors = body.filter((l) => l.startsWith('E ')).map((l) => trim(l.slice(1)));
    let spot: string | undefined;
    for (let at = body.length - 1; at >= 0 && spot === undefined; at -= 1) spot = framePlace(body[at] as string);
    const message = errors.length > 0 ? errors : told === undefined ? [] : [trim(told[1])];
    found.failures.push(failure(kind === 'ERROR' ? `error in ${id}` : `test ${name}`, message, spot));
  }
  countTests(found, tally[1]);
  found.tallies.push(tally[0]);
  return true;
}

// ----- go test -----

/** The first frame of a panic's trace outside Go's own `testing` and `runtime` code (`calc/calc.go:5`). */
function goFrame(all: readonly string[], from: number): string | undefined {
  const end = until(all, from, (l) => l.startsWith('FAIL') || l.startsWith('ok '));
  for (let at = from; at + 1 < end; at += 1) {
    const called = all[at] as string;
    const where = all[at + 1] as string;
    const own = called === '' || ['testing.', 'runtime.', 'panic(', 'goroutine ', '\t'].some((p) => called.startsWith(p));
    if (own || !where.startsWith('\t')) continue;
    const spot = place(where.slice(1).split(' +0x')[0] as string);
    if (spot !== undefined) return spot;
  }
  return undefined;
}

/**
 * What one package's tests logged, by test name, and the names that failed in the order they failed. go test prints one
 * package at a time, closed by its `ok` or `FAIL` line, and two packages may each have a test of the same name.
 */
class GoPackage {
  readonly #said = new Map<string, { spot?: string; text: string }[]>();
  readonly #failed = new Set<string>();

  fail(name: string): void {
    this.#failed.add(name);
  }
  get lastFailed(): string | undefined {
    return [...this.#failed].at(-1);
  }
  logged(name: string): { spot?: string; text: string }[] {
    let kept = this.#said.get(name);
    if (kept === undefined) this.#said.set(name, (kept = []));
    return kept;
  }
  /** The package's failures, the deepest of nested ones only (`TestTable/case#01`, not `TestTable`); how many. */
  close(found: Found): number {
    const parents = new Set<string>();
    for (const name of this.#failed)
      for (let at = name.indexOf('/'); at >= 0; at = name.indexOf('/', at + 1)) parents.add(name.slice(0, at));
    let leaves = 0;
    for (const name of this.#failed) {
      if (parents.has(name)) continue;
      const logged = this.#said.get(name) ?? [];
      const spot = logged.findLast((entry) => entry.spot !== undefined)?.spot;
      found.failures.push(failure(`test ${name}`, logged.flatMap((entry) => split(entry.text)), spot));
      leaves += 1;
    }
    this.#said.clear();
    this.#failed.clear();
    return leaves;
  }
}

/**
 * `go test`: each failed test (the deepest of nested ones) with what it logged, placed at its last logged line, or its panic
 * placed at the first frame outside Go's own code; the passes and skips `-v` prints; and each package's verdict. A package
 * that did not build is a crash, and so is a panic or a fatal runtime error: it ends the test program, and the tests after
 * it never ran; so is a package that failed with no test failing.
 */
export function goTest(text: string, found: Found): boolean {
  const all = split(text);
  const group = new GoPackage();
  const tests = noTests();
  const packages = [0, 0];
  let failed = 0;
  let current: string | undefined;
  let known = false;
  // A panic outside any test, and whether a panic or a fatal runtime error was seen: told only once the output is known to
  // be go test's.
  const loose: Failure[] = [];
  let crashed = false;
  for (const [index, line] of all.entries()) {
    const running = ['=== RUN ', '=== CONT ', '=== NAME '].find((p) => line.startsWith(p));
    if (running !== undefined) {
      current = trim(line.slice(running.length));
      continue;
    }
    const verdict = /^--- (FAIL|PASS|SKIP): (.*)$/s.exec(line.replace(/^\p{White_Space}+/u, ''));
    if (verdict !== null) {
      known = true;
      const rest = verdict[2] as string;
      const open = rest.lastIndexOf(' (');
      const name = trim(open < 0 ? rest : rest.slice(0, open));
      if (verdict[1] === 'FAIL') group.fail(name);
      else if (verdict[1] === 'PASS') tests.passed += 1n;
      else tests.skipped += 1n;
      current = name;
      continue;
    }
    if (line.startsWith('ok  \t')) {
      [known, current] = [true, undefined];
      packages[0] = (packages[0] as number) + 1;
      failed += group.close(found);
      continue;
    }
    if (line.startsWith('FAIL\t')) {
      [known, current] = [true, undefined];
      packages[1] = (packages[1] as number) + 1;
      const leaves = group.close(found);
      failed += leaves;
      // A package that failed with no test failing ended some other way (`os.Exit`, `TestMain`): not its tests' verdict.
      found.crashed ||= line.includes('[build failed]') || line.includes('[setup failed]') || leaves === 0;
      continue;
    }
    const crash = /^(panic|fatal error): (.*)$/s.exec(line);
    if (crash !== null) {
      crashed = true;
      const [, kind, told] = crash as unknown as [string, string, string];
      const spot = goFrame(all, index + 1);
      const name: string | undefined = current ?? group.lastFailed;
      if (name === undefined) loose.push(failure(kind, [told], spot));
      else {
        group.fail(name);
        group.logged(name).push(spot === undefined ? { text: `${kind}: ${told}` } : { spot, text: `${kind}: ${told}` });
      }
      continue;
    }
    // What a test logged, indented under it: `    calc_test.go:33: message`, and the lines that continue it.
    if (current === undefined || !line.startsWith('    ')) continue;
    const logged = group.logged(current);
    const [spot, rest] = located(trim(line));
    const last = logged.at(-1);
    if (spot !== undefined) logged.push({ spot, text: rest ?? '' });
    else if (last !== undefined) last.text += `\n${trim(line)}`;
  }
  if (!known) return false;
  // Output cut before its package's closing line still has its failures.
  failed += group.close(found);
  found.failures.push(...loose);
  found.crashed ||= crashed;
  tests.failed = BigInt(failed);
  countTests(found, tests);
  const verdicts = `packages: ${packages[0]} passed, ${packages[1]} failed`;
  found.tallies.push(tests.passed > 0n ? `${said(tests)}; ${verdicts}` : `${tests.failed} failed; ${verdicts}`);
  return true;
}
