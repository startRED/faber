import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { nothingFound, read } from '../../../src/projects/project/proof/output.ts';
import { family, goTest, jest, pytest, SHORT_LINES, summary, vitest } from '../../../src/projects/project/proof/output/runs.ts';

const fixture = (name: string) => readFileSync(new URL(`../../fixtures/check-output/${name}`, import.meta.url), 'utf8');
const ROOT = 'C:\\work\\demo';
const LOG = '.faber/runs/1.log';
const short = (command: string, name: string, exit: number) => summary(command, fixture(name), exit, ROOT, LOG);
const tail = (lines: number) => `Faber shortened this test output from ${lines} lines; all of it is in ${LOG}.`;

test('a command names its runner only when it starts exactly one and leaves its output alone', () => {
  const cases: [string, string | null][] = [
    ["cargo test","cargo"],
    ["RUST_BACKTRACE=1 cargo +nightly test -p demo -- --nocapture","cargo"],
    ["cd engine && cargo test 2>&1","cargo"],
    ["go test ./...","go"],
    ["go test -v -run TestAdd ./calc/","go"],
    ["pytest -q tests/","pytest"],
    ["python -m pytest","pytest"],
    ["py -3 -m pytest -x","pytest"],
    ["uv run pytest","pytest"],
    [".venv\\Scripts\\pytest.exe -v","pytest"],
    ["npm test","node"],
    ["npm run test:unit -- --coverage","node"],
    ["pnpm vitest run","node"],
    ["npx jest --verbose","node"],
    ["yarn exec vitest","node"],
    ["node_modules/.bin/vitest run","node"],
    ["cargo build",null],
    ["cargo nextest run",null],
    ["bun test",null],
    ["npm run lint",null],
    ["python script.py",null],
    ["uv run ruff check",null],
    ["cargo test | tail -40",null],
    ["cargo test > out.txt",null],
    ["pytest $(cat targets)",null],
    ["cargo test && npm test",null],
    ["echo cargo test",null],
    ["export RUST_BACKTRACE=1; cargo test","cargo"],
    ["Set-Location engine; cargo test","cargo"],
    ["$env:CI=1; npx vitest run","node"],
    ["false; cargo test",null],
    ["cargo test; echo done",null],
    ["cargo test & npm run build",null],
    ["set -e; cargo test",null],
    ["python script.py -m pytest",null],
    ["python -c pass -m pytest",null],
  ];
  for (const [command, named] of cases) assert.equal(family(command) ?? null, named, command);
});

test('a short run, a run the command does not name and a disagreeing exit code pass through', () => {
  const failing = fixture('go-fail.txt');
  assert.ok(failing.split('\n').length <= SHORT_LINES);
  assert.equal(summary('go test ./...', failing, 1, ROOT, LOG), undefined);
  assert.equal(short('cargo build', 'cargo-run-fail.txt', 101), undefined);
  assert.equal(short('go test -v ./...', 'cargo-run-fail.txt', 101), undefined);
  assert.equal(short('cargo test', 'cargo-run-fail.txt', 0), undefined);
  assert.equal(short('cargo test', 'cargo-run-pass.txt', 1), undefined);
  for (const name of ['cargo-run-pass.txt', 'cargo-run-fail.txt'])
    assert.equal(summary('cargo test', fixture(name), undefined, ROOT, LOG), undefined);
});

test('a tally too big to count saturates, and a failure that cannot be found passes through', () => {
  const found = nothingFound();
  assert.ok(jest('Test Suites: 1 passed, 1 total\nTests:       18446744073709551615 passed, 1 passed, 63 total\n', found));
  assert.equal(found.tests?.passed, 18446744073709551615n);
  const lost = fixture('cargo-run-fail.txt')
    .split(/\r?\n/)
    .filter((l) => l !== 'test tests::parses_words ... FAILED' && l !== '    tests::parses_words')
    .join('\n');
  assert.equal(summary('cargo test', lost, 101, ROOT, LOG), undefined);
});

test('many failures show twenty and count the rest', () => {
  const names = Array.from({ length: 30 }, (_, n) => `storage::tests::keeps_case_number_${n}`);
  const output = `running 30 tests\n${names.map((n) => `test ${n} ... FAILED\n`).join('')}\nfailures:\n\nfailures:\n${names
    .map((n) => `    ${n}\n`)
    .join('')}\ntest result: FAILED. 0 passed; 30 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.01s\n`;
  const out = summary('cargo test', output, 101, '', LOG) ?? '';
  assert.ok(out.includes('keeps_case_number_19 failed\n') && !out.includes('keeps_case_number_20 failed'), out);
  assert.ok(out.includes('(10 more failures in the log)\n'), out);
});

test('cargo: passing, failing, broken and interleaved runs', () => {
  assert.equal(short('cargo test', 'cargo-run-pass.txt', 0), `cargo test passed: 62 passed, 0 failed, 1 ignored in 0.0 s.\n${tail(71)}`);
  assert.equal(
    short('cargo test', 'cargo-run-fail.txt', 101),
    'cargo test failed (exit 101): 60 passed, 2 failed, 1 ignored in 0.0 s.\n' +
      'src\\lib.rs:66:31: test tests::adds_wrong: assertion `left == right` failed: two and two\n      left: 4\n     right: 5\n' +
      'src\\lib.rs:2:49: test tests::parses_words: called `Result::unwrap()` on an `Err` value: ParseIntError { kind: InvalidDigit }\n' +
      tail(83),
  );
  assert.equal(short('cargo test', 'cargo-run-crash.txt', 101), undefined);
  const padded = `${fixture('cargo-run-crash.txt')}${'   Compiling more v0.1.0\n'.repeat(50)}`;
  assert.equal(summary('cargo test', padded, 101, ROOT, LOG), undefined);
  const crashed = `${fixture('cargo-run-fail.txt')}error: test failed, to rerun pass \`--lib\`\n\nCaused by:\n  process didn't exit successfully: \`deps\\demo.exe\` (exit code: 0xc00000fd, STATUS_STACK_OVERFLOW)\n`;
  assert.equal(summary('cargo test', crashed, 101, ROOT, LOG), undefined);
  const unharnessed =
    `${fixture('cargo-run-fail.txt')}     Running tests\\smoke.rs (target\\debug\\deps\\smoke-1a2b3c.exe)\nthread 'main' panicked at tests\\smoke.rs:3:5:\nboom\n` +
    "error: test failed, to rerun pass `--test smoke`\n\nCaused by:\n  process didn't exit successfully: `smoke.exe` (exit code: 101)\n";
  assert.equal(summary('cargo test --no-fail-fast', unharnessed, 101, ROOT, LOG), undefined);
  const out = short('cargo test -- --nocapture --test-threads 4', 'cargo-run-interleaved.txt', 101) ?? '';
  assert.ok(out.startsWith('cargo test failed (exit 101): 61 passed, 1 failed, 1 ignored in 0.0 s.\n'), out);
  assert.ok(out.includes('src\\lib.rs:14:54: test tests::adds_9: assertion `left == right` failed\n      left: 10\n     right: 11\n'), out);
  assert.ok(!out.includes('stdout line from adds_7'));
});

test('vitest', () => {
  assert.equal(short('npm test', 'vitest-pass.txt', 0), `vitest passed: 62 passed, 0 failed, 1 skipped.\n${tail(70)}`);
  assert.equal(
    short('npx vitest run --reporter=verbose', 'vitest-fail.txt', 1),
    'vitest failed (exit 1): 60 passed, 2 failed, 1 skipped.\n' +
      'src/calc.test.ts:48:37: test calc > adds wrong: AssertionError: two and two: expected 4 to be 5 // Object.is equality\n    ' +
      '- Expected\n    + Received\n    - 5\n    + 4\n' +
      'src/calc.test.ts:54:12: test parse > reads words: AssertionError: expected NaN to be 7 // Object.is equality\n    ' +
      `- Expected\n    + Received\n    - 7\n    + NaN\n${tail(101)}`,
  );
  assert.equal(short('npm test', 'vitest-crash.txt', 1), undefined);
  assert.equal(vitest(fixture('vitest-crash.txt'), nothingFound()), false);
  const mixed = short('npm test', 'vitest-interleaved.txt', 1) ?? '';
  assert.ok(mixed.startsWith('vitest failed (exit 1): 61 passed, 1 failed, 1 skipped.\nsrc/calc.test.ts:54:12: test parse > reads words: '), mixed);
  assert.ok(!mixed.includes('computing') && !mixed.includes('warning: input'), mixed);
  const unhandled =
    '⎯⎯⎯⎯⎯⎯⎯ Unhandled Errors ⎯⎯⎯⎯⎯⎯⎯\n\nVitest caught 1 unhandled error during the test run.\n\n⎯⎯⎯⎯ Unhandled Rejection ⎯⎯⎯⎯\nError: socket closed\n ❯ src/net.ts:3:9\n\n';
  for (const name of ['vitest-pass.txt', 'vitest-fail.txt']) {
    const output = fixture(name);
    const at = output.indexOf(' Test Files ');
    assert.equal(summary('npm test', output.slice(0, at) + unhandled + output.slice(at), 1, ROOT, LOG), undefined, name);
  }
});

test('jest', () => {
  assert.equal(short('npm test', 'jest-pass.txt', 0), `jest passed: 62 passed, 0 failed, 1 skipped.\n${tail(75)}`);
  assert.equal(
    short('npx jest --verbose', 'jest-fail.txt', 1),
    'jest failed (exit 1): 60 passed, 2 failed, 1 skipped.\n' +
      'src/calc.test.js:48:23: test calc › adds wrong: expect(received).toBe(expected) // Object.is equality\n    ' +
      'Expected: 5\n    Received: 4\n' +
      'src/calc.test.js:54:28: test parse › reads words: expect(received).toBe(expected) // Object.is equality\n    ' +
      `Expected: 7\n    Received: NaN\n${tail(99)}`,
  );
  assert.equal(short('npm test', 'jest-crash.txt', 1), undefined);
  assert.equal(jest(fixture('jest-crash.txt'), nothingFound()), false);
  const covered = `${fixture('jest-fail.txt')}Jest: "global" coverage threshold for statements (80%) not met: 50%\n`;
  assert.equal(summary('npx jest --coverage', covered, 1, ROOT, LOG), undefined);
  const threshold = `${fixture('vitest-fail.txt')}ERROR: Coverage for lines (50%) does not meet global threshold (80%)\n`;
  assert.equal(summary('npx vitest run --coverage', threshold, 1, ROOT, LOG), undefined);
  const mixed = short('npm test', 'jest-interleaved.txt', 1) ?? '';
  assert.ok(mixed.startsWith('jest failed (exit 1): 61 passed, 1 failed, 1 skipped.\nsrc/calc.test.js:54:28: test parse › reads words: '), mixed);
  assert.equal(mixed.split('test ').length - 1, 2, mixed);
});

test('pytest', () => {
  assert.equal(short('pytest -v', 'pytest-pass.txt', 0), `pytest passed: 64 passed in 0.18s.\n${tail(71)}`);
  assert.equal(
    short('python -m pytest -v', 'pytest-fail.txt', 1),
    'pytest failed (exit 1): 2 failed, 60 passed, 1 skipped in 0.24s.\n' +
      'tests\\test_calc.py:71: test test_adds_wrong: AssertionError: two and two\n    assert 4 == 5\n    +  where 4 = add(2, 2)\n' +
      `demo\\calc.py:6: test TestParse.test_words: ValueError: invalid literal for int() with base 10: 'seven'\n${tail(97)}`,
  );
  assert.equal(short('pytest', 'pytest-crash.txt', 2), undefined);
  const conftest = "ImportError while loading conftest 'x'.\ntests\\conftest.py:3: in <module>\nE   ModuleNotFoundError: No module\n";
  assert.equal(pytest(conftest.repeat(12), nothingFound()), false);
  assert.equal(
    short('pytest -s', 'pytest-interleaved.txt', 1),
    'pytest failed (exit 1): 1 failed, 61 passed, 1 skipped in 0.27s.\n' +
      `tests\\test_calc.py:71: test test_adds_wrong: AssertionError: two and two\n    assert 4 == 5\n    +  where 4 = add(2, 2)\n${tail(49)}`,
  );
  const passed = Array.from({ length: 40 }, (_, n) => `tests/test_a.py::test_ok_${n} PASSED\n`).join('');
  const twice =
    `== test session starts ==\n${passed}===== ERRORS =====\n___ ERROR at teardown of test_x ___\nE       RuntimeError: cleanup broke\n\ntests\\test_a.py:5: RuntimeError\n` +
    '===== FAILURES =====\n___ test_x ___\nE       assert 1 == 2\n\ntests\\test_a.py:9: AssertionError\n=== short test summary info ===\n' +
    'FAILED tests/test_a.py::test_x - assert 1 == 2\nERROR tests/test_a.py::test_x - RuntimeError: cleanup broke\n=== 1 failed, 40 passed, 1 error in 0.10s ===\n';
  const out = summary('pytest -v', twice, 1, ROOT, LOG) ?? '';
  assert.ok(out.includes('tests\\test_a.py:9: test test_x: assert 1 == 2\n'), out);
  assert.ok(out.includes('tests\\test_a.py:5: error in tests/test_a.py::test_x: RuntimeError: cleanup broke\n'), out);
});

test('go', () => {
  assert.equal(
    short('go test -v ./...', 'go-pass.txt', 0),
    `go test passed: 54 passed, 0 failed; packages: 2 passed, 0 failed.\n${tail(112)}`,
  );
  assert.equal(
    short('go test -v ./...', 'go-fail-verbose.txt', 1),
    'go test failed (exit 1): 51 passed, 2 failed; packages: 1 passed, 1 failed.\n' +
      'calc_test.go:33: test TestAddWrong: checking two and two\n    Add(2, 2) = 4, want 5\n' +
      `calc_test.go:34: test TestTable/case#01: Add(2, 3) = 5, want 6\n${tail(116)}`,
  );
  const found = nothingFound();
  assert.ok(goTest(fixture('go-crash.txt'), found) && found.crashed);
  const more = 'ok  \texample.com/demo/more\t0.1s\n'.repeat(50);
  assert.equal(summary('go test ./...', more + fixture('go-crash.txt'), 1, ROOT, LOG), undefined);
  assert.equal(summary('go test ./...', more + fixture('go-panic.txt'), 1, ROOT, LOG), undefined);
  const fatal = fixture('go-fail-verbose.txt') + 'fatal error: concurrent map writes\n\ngoroutine 7 [running]:\nexample.com/demo/store.Put(...)\n\tC:/work/demo/store/store.go:9\nFAIL\texample.com/demo/store\t0.01s\nFAIL\n';
  assert.equal(summary('go test -v ./...', fatal, 1, ROOT, LOG), undefined);
  const passes = Array.from({ length: 40 }, (_, n) => `=== RUN   TestOk${n}\n--- PASS: TestOk${n} (0.00s)\n`).join('');
  const same =
    `${passes}=== RUN   TestAdd\n    calc_test.go:10: first package\n--- FAIL: TestAdd (0.00s)\nFAIL\nFAIL\texample.com/demo/a\t0.01s\n` +
    '=== RUN   TestAdd\n    calc_test.go:12: second package\n--- FAIL: TestAdd (0.00s)\nFAIL\nFAIL\texample.com/demo/b\t0.01s\nFAIL\n';
  const out = summary('go test -v ./...', same, 1, ROOT, LOG) ?? '';
  assert.ok(out.startsWith('go test failed (exit 1): 40 passed, 2 failed; packages: 0 passed, 2 failed.\n'), out);
  assert.ok(out.includes('calc_test.go:10: test TestAdd: first package\ncalc_test.go:12: test TestAdd: second package\n'), out);
  const elsewhere =
    `${more}--- FAIL: TestAdd (0.00s)\n    calc_test.go:10: wrong\npanic: send on closed channel\n\ngoroutine 9 [running]:\n` +
    'example.com/demo/calc.worker()\n\tC:/work/demo/calc/worker.go:7 +0x1d\nFAIL\texample.com/demo/calc\t0.02s\n';
  assert.equal(summary('go test ./...', elsewhere, 2, ROOT, LOG), undefined);
  assert.ok(read(elsewhere, 2, ROOT).failures.some((f) => f.message.includes('panic: send on closed channel')));
  const exited = `${fixture('go-fail-verbose.txt')}FAIL\texample.com/demo/store\t0.01s\nFAIL\n`;
  assert.equal(summary('go test -v ./...', exited, 1, ROOT, LOG), undefined);
  const parallel = short('go test -v ./calc/', 'go-interleaved.txt', 1) ?? '';
  assert.ok(parallel.startsWith('go test failed (exit 1): 35 passed, 1 failed; packages: 0 passed, 1 failed.\n'), parallel);
  assert.ok(parallel.includes('par_test.go:15: test TestSlowA: SlowA still running\n    Add(1, 1) = 2, want 3\n'), parallel);
  assert.ok(!parallel.includes('printed by') && !parallel.includes('SlowB done'), parallel);
});

test("Faber's checks read each runner's failures", () => {
  for (const [name, exit, places] of [
    ['pytest-fail.txt', 1, ['tests\\test_calc.py:71', 'demo\\calc.py:6']],
    ['vitest-fail.txt', 1, ['src/calc.test.ts:48:37', 'src/calc.test.ts:54:12']],
    ['jest-fail.txt', 1, ['src/calc.test.js:48:23', 'src/calc.test.js:54:28']],
    ['go-fail.txt', 1, ['calc_test.go:33', 'calc_test.go:34']],
    ['go-panic.txt', 1, ['calc/calc.go:5']],
    ['cargo-run-interleaved.txt', 101, ['src\\lib.rs:14:54']],
  ] as const) {
    const report = read(fixture(name), exit, ROOT);
    assert.ok(!report.fallback && !report.summary.includes('not recognised'), name);
    assert.deepEqual(report.failures.flatMap((f) => f.place ?? []), places, name);
  }
  assert.equal(
    read(fixture('go-panic.txt'), 1, ROOT).failures[0]?.message,
    'test TestDivZero: panic: runtime error: integer divide by zero [recovered, repanicked]',
  );
  assert.equal(read(fixture('pytest-pass.txt'), 0, ROOT).summary, 'passed: 64 passed in 0.18s');
  const collection = read(fixture('pytest-crash.txt'), 2, ROOT);
  assert.equal(collection.failures[0]?.place, 'tests\\test_text.py:2');
  assert.ok(collection.failures[0]?.message.startsWith("error in tests/test_text.py: ImportError: cannot import name 'upper'"));
});
