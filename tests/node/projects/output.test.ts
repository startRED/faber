import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  cargoOutput,
  cargoTest,
  diagnostic,
  died,
  type Failure,
  failureSections,
  located,
  nothingFound,
  parseCargoTests,
  place,
  read,
  reportText,
  withheld,
} from '../../../src/projects/project/proof/output.ts';

const fixture = (name: string) => readFileSync(new URL(`../../fixtures/check-output/${name}`, import.meta.url), 'utf8');
const readFixture = (name: string, exit: number) => read(fixture(name), exit, 'C:\\work\\demo');
const text = (output: string, exit: number | undefined, root = '') => reportText(read(output, exit, root));

test('a failed cargo test keeps the place it panicked at and what it said', () => {
  const report = readFixture('cargo-test-fail.txt', 101);
  assert.deepEqual(report.failures, [
    { place: 'src\\lib.rs:14:9', message: 'test tests::adds: assertion `left == right` failed: two and two\n  left: 4\n right: 5' },
  ]);
  assert.equal(report.summary, 'failed (exit 101): 1 passed, 1 failed in 0.0 s');
  assert.ok(!reportText(report).includes('noise from the test'));
  const noFailFast = `${fixture('cargo-test-fail.txt')}error: 2 targets failed:\n    \`-p demo --lib\`\n`;
  assert.equal(read(noFailFast, 101, '').failures.length, 1);
  assert.equal(reportText(readFixture('cargo-test-pass.txt', 0)), 'passed: 2 passed, 0 failed in 0.0 s');
});

test('compiler and clippy errors keep their place, label and fix', () => {
  const rustc = readFixture('rustc-fail.txt', 101);
  assert.deepEqual(rustc.failures, [
    {
      place: 'src\\lib.rs:2:7',
      message: 'error[E0277]: cannot add `&str` to `u32` (no implementation for `u32 + &str`)',
      fix: 'the trait `Add<&str>` is not implemented for `u32`',
    },
  ]);
  assert.equal(rustc.summary, 'failed (exit 101): 1 compiler error');
  assert.deepEqual(readFixture('clippy-fail.txt', 101).failures, [
    {
      place: 'src\\lib.rs:5:17',
      message: 'error: writing `&Vec` instead of `&[_]` involves a new object where a slice will do',
      fix: 'change this to: `pub fn empty(v: &[u32]) -> bool {`',
    },
    {
      place: 'src\\lib.rs:6:5',
      message: 'error: length comparison to zero',
      fix: 'using `is_empty` is clearer and more explicit: `v.is_empty()`',
    },
  ]);
});

test('rustfmt, tsc and oxlint are read', () => {
  const fmt = readFixture('rustfmt-fail.txt', 1);
  assert.deepEqual(fmt.failures, [
    { place: 'src\\lib.rs:19', message: 'not formatted the way rustfmt formats it', fix: 'run `cargo fmt`' },
  ]);
  assert.equal(fmt.summary, 'failed (exit 1): 1 file not formatted');
  const plainTsc = readFixture('tsc-fail.txt', 2);
  assert.deepEqual(plainTsc.failures, [{ place: 'src/a.ts:4:3', message: "error TS2322: Type 'number' is not assignable to type 'string'." }]);
  assert.deepEqual(plainTsc.failures, readFixture('tsc-pretty-fail.txt', 2).failures);
  assert.equal(plainTsc.summary, 'failed (exit 2): 1 type error');
  const explained = read("src/b.ts(1,1): error TS2345: Argument is wrong.\n  Type 'a' is not 'b'.\n", 2, '');
  assert.equal(explained.failures[0]?.message, "error TS2345: Argument is wrong.\nType 'a' is not 'b'.");
  const lint = readFixture('oxlint-fail.txt', 1);
  assert.deepEqual(lint.failures, [
    { place: 'src/a.ts:3:17', message: 'error eslint(no-debugger): `debugger` statement is not allowed', fix: 'Remove the debugger statement' },
  ]);
  assert.equal(lint.summary, 'failed (exit 1): 1 lint error, 1 warning');
  assert.equal(reportText(readFixture('oxlint-pass.txt', 0)), 'passed');
});

test("Faber's own runner is read alone", () => {
  const report = readFixture('faber-test-fail.txt', 1);
  assert.deepEqual(
    report.failures.map((f) => f.place),
    ['engine/src/project/run.rs:460:13', 'engine\\src\\project\\proof\\output.rs:512:9'],
  );
  assert.equal(
    report.failures[0]?.message,
    'lint: cargo clippy --workspace --all-targets -- -D warnings (48.3 s)\nerror: length comparison to zero',
  );
  assert.equal(report.failures[0]?.fix, 'using `is_empty` is clearer and more explicit: `log.is_empty()`');
  assert.equal(report.measurements.length, 2);
  assert.equal(report.summary, 'failed (exit 1): 484 passed, 2 failed, 0 not run, 0 skipped');
  assert.ok(reportText(readFixture('faber-test-pass.txt', 0)).endsWith('[0.4%]\npassed: 486 passed, 0 failed, 0 not run, 0 skipped'));
});

test('an unknown format falls back to its last lines and says so', () => {
  const output = Array.from({ length: 30 }, (_, n) => `step ${n + 1}`).join('\n');
  const report = read(output, 3, '');
  assert.ok(report.fallback && report.failures[0]?.message.startsWith('step 11\n'));
  assert.equal(report.summary, 'failed (exit 3) (output not recognised; its last lines are shown)');
  assert.equal(text('all good\n', 0), 'passed');
  assert.equal(text('', undefined), 'did not finish (output not recognised; its last lines are shown)');
  const all = [...Array.from({ length: 19 }, (_, n) => `step ${n + 1}`), 'fatal: missing config.toml'].join('\n');
  assert.ok(text(all, 1).includes('step 1\n') && text(all, 1).includes('fatal: missing config.toml'));
});

test('an error far above a long ending is shown with it', () => {
  const list = Array.from({ length: 60 }, (_, n) => `  tests/ui/step_failed_${n}.check.ts`);
  const report = read(['Tests: 78 files, 0 failed.', 'error during build:', 'Error: two folders are needed', '    at resolve (x.js:1:2)', ...list, 'Proof: failed'].join('\n'), 1, '');
  const said = report.failures[0]?.message.split('\n') ?? [];
  assert.deepEqual(said.slice(0, 4), ['error during build:', 'Error: two folders are needed', '    at resolve (x.js:1:2)', '...']);
  assert.ok(said.length === 20 && said.at(-1) === 'Proof: failed');
  assert.ok(report.summary.includes('name an error'));
});

test("the Node test runner's failures come with their place, once, and never turn a good exit into a bad one", () => {
  const run = (ms: string) => ['✖ adds (3ms)', 'ℹ tests 1', 'ℹ fail 1', '', '✖ failing tests:', '', 'test at tests\\a.test.ts:30:1', `✖ adds (${ms}ms)`,
    '  AssertionError [ERR_ASSERTION]: 1 is not 2', '  + actual', '  ', '      at Test.run (node:internal:1:2)', '    code: 1', ''];
  const output = [...run('3.5'), ...run('4'), ...Array.from({ length: 40 }, (_, n) => `left out ${n}`)].join('\n');
  const report = read(output, 1, '');
  assert.deepEqual(report.failures, [{ place: 'tests\\a.test.ts:30:1', message: 'adds\nAssertionError [ERR_ASSERTION]: 1 is not 2\n+ actual' }]);
  assert.ok(!report.fallback && report.summary === 'failed (exit 1)');
  assert.ok(!read(output, 0, '').disagrees);
});

test('long reports and long lines are cut', () => {
  const output = Array.from({ length: 25 }, (_, n) => `src/a.ts(${n + 1},1): error TS1: bad ${n + 1}`).join('\n');
  const long = text(output, 2);
  assert.ok(long.includes('src/a.ts:20:1: error TS1: bad 20') && !long.includes('bad 21'));
  assert.ok(long.endsWith('(5 more failures in the log)\nfailed (exit 2): 25 type errors'), long);
  assert.ok(text(`src/a.ts(1,1): error TS1: ${'x'.repeat(1000)}`, 2).split('\n')[0]?.endsWith('x...'));
  assert.ok(text(`src/a.ts(1,1): error TS1: ${'😀'.repeat(250)}`, 2).split('\n')[0]?.endsWith('😀'));
  const message = Array.from({ length: 12 }, (_, n) => `line ${n}`).join('\n');
  const report = { disagrees: false, failures: [{ message } as Failure], measurements: [], summary: '', fallback: false };
  assert.ok(reportText(report).includes('    line 7\n    (4 more lines in the log)'));
});

test('the folder and the colours are cut, paths with spaces stay, the same error is told once', () => {
  const output =
    '\u001b[31mDiff in \\\\?\\C:\\work\\demo\\src\\x.rs:3:\u001b[0m\nsrc/a.ts(1,2): error TS1: x\nC:/work/demo/b.ts(2,3): error TS2: y\n';
  assert.deepEqual(
    read(output, 1, 'C:\\work\\demo\\').failures.map((f) => f.place),
    ['src\\x.rs:3', 'src/a.ts:1:2', 'b.ts:2:3'],
  );
  assert.deepEqual(
    read('src/my folder/a.ts(1,7): error TS2322: x\nsrc/b.ts(2,7): error TS2322: y\n', 2, '').failures.map((f) => f.place),
    ['src/my folder/a.ts:1:7', 'src/b.ts:2:7'],
  );
  assert.equal(read('error: e\n --> src/a.rs:1:1\n\nerror: e\n --> src/a.rs:1:1\n', 101, '').failures.length, 1);
  assert.equal(place('C:5'), undefined);
  assert.equal(place('C:\\a.rs:5'), 'C:\\a.rs:5');
  const cargoItself =
    'error: failed to run custom build command for `demo v0.1.0`\n\nCaused by:\n  process didn\'t exit successfully: `b` (exit code: 1)\n' +
    '  --- stderr\n  pkg-config could not find openssl\n';
  assert.ok(read(cargoItself, 101, '').failures[0]?.message.endsWith('pkg-config could not find openssl'));
});

test('a line that looks like a secret is withheld, colour codes included', () => {
  const token = `ghp_${'a'.repeat(36)}`;
  const secret = (line: string) => line.includes(token) || line.includes('-----BEGIN PRIVATE KEY-----');
  const output = `src/a.ts(1,1): error TS1: leaked ${token}\r\nok line\nlast`;
  assert.equal(withheld(output, secret), '[line withheld: it looks like a secret]\nok line\nlast');
  assert.equal(withheld(`error TS1: gh\u001b[0mp_${'a'.repeat(36)}\n`, secret), '[line withheld: it looks like a secret]\n');
  const key = 'a\n-----BEGIN PRIVATE KEY-----\nMC4C\n-----END PRIVATE KEY-----\nb\n-----BEGIN RSA PRIVATE KEY-----\nMIIE\n';
  assert.deepEqual(
    withheld(key, secret).split('\n').filter((l) => l !== '' && !l.startsWith('[line withheld')),
    ['a', 'b'],
  );
});

test("libtest's lines and failure sections", () => {
  const output =
    'running 3 tests\ntest plan::tests::a ... ok\ntest plan::tests::b ... FAILED\ntest plan::tests::c ... ignored\n' +
    'test result: FAILED. 1 passed; 1 failed; 1 ignored\n';
  assert.deepEqual(parseCargoTests(output), [
    ['plan::tests::a', true],
    ['plan::tests::b', false],
  ]);
  const sections = failureSections(
    "failures:\n\n---- a stdout ----\nlots\n\nthread 'a' panicked at x.rs:1:2:\nboom\nnote: run with `RUST_BACKTRACE=1`\n\n" +
      '---- b stdout ----\nError: "no"\n\nfailures:\n    a\n    b\n',
  );
  assert.equal(sections.get('a'), "thread 'a' panicked at x.rs:1:2:\nboom");
  assert.equal(sections.get('b'), 'Error: "no"');
  const stderr =
    "Caused by:\n  process didn't exit successfully: `a.exe` (exit code: 101)\n  process didn't exit successfully: `e.exe` (exit code: 0xc00000fd)\n";
  assert.deepEqual(died(stderr), ["process didn't exit successfully: `e.exe` (exit code: 0xc00000fd)"]);
  // An exact half of a tenth of a second goes to the even digit.
  for (const [time, shown] of [
    ['0.25', '0.2'],
    ['0.75', '0.8'],
    ['1.05', '1.1'],
  ]) {
    const found = nothingFound();
    cargoTest(`test result: ok. 1 passed; 0 failed; 0 ignored; finished in ${time}s\n`, found);
    assert.equal(found.tallies[0], `1 passed, 0 failed in ${shown} s`);
  }
});

const span = (line: number, primary: boolean, label: string) => ({
  file_name: 'engine/src/nudge.rs',
  line_start: line,
  column_start: 23,
  is_primary: primary,
  label,
});
const message = (level: string, said: string, children: unknown[]) => ({
  level,
  message: said,
  code: { code: 'E0308' },
  rendered: `${level}: ${said}\n --> engine/src/nudge.rs:126:23\n`,
  spans: [span(120, false, 'expected due to this'), span(126, true, 'expected `u32`, found `&str`')],
  children,
});

test('a compiler error of Cargo JSON is one line with its place and the fix under it', () => {
  const lint = [
    { level: 'note', message: '`-D` implied', spans: [] },
    { level: 'help', message: 'for further information visit x', spans: [] },
    { level: 'help', message: 'using `is_empty` is clearer', spans: [{ suggested_replacement: 'word.is_empty()' }] },
  ];
  assert.equal(
    diagnostic(message('error', 'length comparison to zero', lint)),
    'engine/src/nudge.rs:126:23: error[E0308]: length comparison to zero (expected `u32`, found `&str`)\n    help: using `is_empty` is clearer: `word.is_empty()`',
  );
  const advice = [
    { level: 'help', message: 'to override `-D warnings` add x', spans: [] },
    { level: 'help', message: 'consider removing the borrow', spans: [{ suggested_replacement: '' }] },
  ];
  assert.ok(diagnostic(message('error', 'x', advice))?.endsWith('\n    help: consider removing the borrow'));
  assert.equal(diagnostic(message('warning', 'unused', [])), undefined);
  assert.equal(diagnostic(message('error', 'aborting due to 1 previous error', [])), undefined);
  const inMacro = {
    level: 'error',
    message: 'unnecessary use of `clone`',
    children: [],
    spans: [
      {
        file_name: '/rustc/b94/library\\core\\src\\macros\\mod.rs',
        line_start: 45,
        column_start: 24,
        is_primary: true,
        expansion: { span: { file_name: 'engine\\src\\a.rs', line_start: 692, column_start: 9, is_primary: false } },
      },
    ],
  };
  assert.equal(diagnostic(inMacro), 'engine\\src\\a.rs:692:9: error: unnecessary use of `clone`');
  assert.equal(diagnostic({ level: 'error', message: 'linking failed', spans: [], children: [] }), 'error: linking failed');
});

test('Cargo JSON keeps each error once and drops artifacts', () => {
  const error = JSON.stringify({ reason: 'compiler-message', message: message('error', 'mismatched types', []) });
  const warning = JSON.stringify({ reason: 'compiler-message', message: message('warning', 'unused', []) });
  const artifact = JSON.stringify({ reason: 'compiler-artifact', filenames: ['x.rlib'] });
  const printed = '{"reason":"mismatch","expected":1}';
  const stdout = `${artifact}\n${error}\n${warning}\n${error}\ntest a ... ok\n{not json\n${printed}\n`;
  const out = cargoOutput(stdout, '   Compiling faber-engine\n');
  assert.deepEqual(out.errors, ['engine/src/nudge.rs:126:23: error[E0308]: mismatched types (expected `u32`, found `&str`)']);
  assert.ok(out.text.includes(`test a ... ok\n{not json\n${printed}\n   Compiling faber-engine`));
  assert.ok(out.text.includes('warning: unused') && !out.text.includes('x.rlib'));
  const report = read(stdout, 101, '');
  assert.equal(report.failures.length, 1);
  assert.equal(report.failures[0]?.place, 'engine/src/nudge.rs:126:23');
});

test('a long line full of colons is read once, not again from each of them', () => {
  const line = `Error: Parse { ${'field: "v", '.repeat(60_000)}`;
  const began = performance.now();
  assert.deepEqual(located(line), [undefined, line]);
  assert.deepEqual(located(`${line}src/a.rs:3:7: too long`)[1], 'too long');
  // Milliseconds; splitting the line at each colon took minutes.
  assert.ok(performance.now() - began < 5000);
});
