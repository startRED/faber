import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { testClock } from '../../../src/lib/clock.ts';
import type { Workers } from '../../../src/lib/workers.ts';
import { type Local, codexTool, failed, levelOf, mcpTool, NAME, ok, readLocal, type Request, type Seen, text, type VerifierOptions, verifier } from '../../../src/projects/verify.ts';
import { journal } from '../../../src/projects/verify/journal.ts';
import { ledger, proofKey } from '../../../src/projects/verify/ledger.ts';
import { notOfTheWork, result } from '../../../src/projects/verify/outcome.ts';
import { inputKey, LOCAL_FILE, localVars, resultVariable, toolchain } from '../../../src/projects/verify/plan.ts';
import { GUARD_EVERY, type Runner, type Started } from '../../../src/projects/verify/run.ts';
import { UNKNOWN_FOLDER_LIMIT } from '../../../src/projects/verify.ts';
import type { VerifyLevel, VerifyVerdict } from '../../../src/shared/projects.ts';
import { JOBS } from '../../../src/worker/jobs.ts';
import { temporaryFolder } from '../temp.ts';
import { checkOf, ended, fake, type Fake, pass, passing, printed, request, seenOf, silent, until, verdicts, verify } from './verify_support.ts';

const base = temporaryFolder('verify');
let made = 0;
const folder = (): string => {
  const path = join(base, `f${made++}`);
  mkdirSync(path);
  return path;
};
const made_ = (runner: Runner, more: Partial<VerifierOptions> = {}) => {
  const clock = testClock(1000);
  return { clock, v: verifier({ runner, clock, ...more, failed: (e) => assert.fail(String(e)) }) };
};
const ran = (output: string, exit: number | null) => ({ exit, output, millis: 10, timedOut: false });
const GB = 2 ** 30;

test('fast runs only what the changed files affect and full runs everything', async () => {
  const runner = passing();
  const { v } = made_(runner);
  const dir = folder();
  const fast = await verify(v, request(dir, 'fast', { 'engine/src/a.rs': 'h1' }));
  assert.deepEqual(verdicts(fast), ['npm run lint: leftOut', 'npm run docs: passed', 'cargo fmt --all --check: passed', 'cargo t --claims: passed']);
  assert.deepEqual(runner.started, ['npm run docs', 'cargo fmt --all --check', 'cargo t --claims']);
  assert.ok(ok(fast) && failed(fast) === 0);
  assert.match(fast.log ?? '', /^\.faber\/verify\/[0-9]+-fast\.log$/);
  assert.match(text(fast), /3 passed, 1 left out/);
  assert.match(readFileSync(join(dir, fast.log ?? ''), 'utf8'), /== npm run docs ==\ndocs ok== npm run docs: exit 0/);
  runner.started.length = 0;
  const full = await verify(v, request(dir, 'full', { 'engine/src/a.rs': 'h1' }));
  assert.ok(full.checks.every((c) => c.verdict === 'passed'));
  assert.equal(runner.started.length, 4, 'full never selects and never cuts off');
});

test('a successful node check exposes the tested behavior in its tool response', () => {
  const plain = { command: 'cargo test', verdict: 'passed', millis: 1, summary: 'passed: 10 passed' } as const;
  const node = result('node --test', ran('✔ opens an existing document (1.2ms)\n✔ reports a returned error (2ms)\nℹ tests 2\nℹ suites 0\nℹ pass 2\nℹ fail 0\n', 0), '');
  const said = text({ level: 'fast', checks: [plain, plain, node], millis: 10 });
  assert.ok(said.includes('2 of 2 tests passed') && said.includes('reports a returned error'), said);
  const starting = (words: string) => said.split('\n').filter((line) => line.startsWith(words)).length;
  assert.deepEqual([starting('passed: '), starting('Reporter for ')], [3, 1]);
});

test('a failing test run returns its failures and tally instead of its last lines', () => {
  const output = readFileSync(join(import.meta.dirname, '../../fixtures/check-output/pytest-fail.txt'), 'utf8');
  const check = result('python -m pytest -v', ran(output, 1), 'C:\\work\\demo');
  assert.equal(check.summary, 'failed (exit 1): 2 failed, 60 passed, 1 skipped in 0.24s');
  assert.deepEqual(check.failures, [
    'tests\\test_calc.py:71: test test_adds_wrong: AssertionError: two and two\n    assert 4 == 5\n    +  where 4 = add(2, 2)\n',
    "demo\\calc.py:6: test TestParse.test_words: ValueError: invalid literal for int() with base 10: 'seven'\n",
  ]);
  const said = text({ level: 'full', checks: [check], millis: 240, log: '.faber/verify/1-full.log' });
  assert.ok(!said.includes('test_keeps_20 PASSED') && !said.includes('short test summary'), said);
  assert.ok(said.endsWith('The whole output is in .faber/verify/1-full.log.'), said);
});

test('a check that was cut, never ended or never started is not a pass', () => {
  assert.equal(result('x', ran('all good', null), '').verdict, 'notFinished');
  assert.equal(result('x', { ...ran('all good', 0), timedOut: true }, '').verdict, 'notFinished');
  assert.equal(result('x', { ...ran('', 0), refused: 'x is not on the PATH' }, '').verdict, 'notFinished');
});

test('the fast report names complete coverage only for checks run in this call', () => {
  const report = (level: VerifyLevel, ...all: VerifyVerdict[]) => text({ level, checks: all.map((verdict) => ({ command: 'node --test', verdict, millis: 200 })), millis: 200 });
  const note = 'Fast ran every declared check.';
  assert.ok(report('fast', 'passed').startsWith('Faber ran the fast checks of this folder in 0.2 s: 1 passed.\n'));
  assert.ok(report('fast', 'passed').includes(note));
  assert.ok(!report('full', 'passed').includes(note) && !report('fast').includes(note));
  for (const verdict of ['unchanged', 'leftOut', 'failed', 'notFinished'] as const) assert.ok(!report('fast', 'passed', verdict).includes(note), verdict);
});

test("fast compiles the Rust package a change touches and names the error's place", async () => {
  const dir = folder();
  mkdirSync(join(dir, 'engine/src'), { recursive: true });
  mkdirSync(join(dir, '.git'));
  writeFileSync(join(dir, 'engine/Cargo.toml'), '[package]\nname = "faber-engine"\n');
  const clippy = 'cargo clippy --manifest-path engine/Cargo.toml --all-targets -- -D warnings';
  const error = 'error[E0308]: mismatched types\n --> engine/src/a.rs:3:7\n  |\n3 |     x\n  |     ^ expected `u32`, found `&str`\n\nerror: could not compile `faber-engine` (lib) due to 1 previous error\n';
  const broken = await verify(made_(passing({ [clippy]: [error, 101] })).v, request(dir, 'fast', { 'engine/src/a.rs': 'h1' }));
  assert.equal(verdicts(broken).at(-1), `${clippy}: failed`);
  assert.ok(checkOf(broken, clippy).failures?.join('').includes('engine/src/a.rs:3:7'));
  assert.ok(text(broken).includes(`FAILED ${clippy}`));
  // A package that depends on the touched one is compiled too: Cargo's own graph says which.
  mkdirSync(join(dir, 'app'));
  writeFileSync(join(dir, 'app/Cargo.toml'), '[package]\nname = "faber"\n');
  const packages = [
    { manifest_path: join(dir, 'engine/Cargo.toml'), dependencies: [] },
    { manifest_path: join(dir, 'app/Cargo.toml'), dependencies: [{ name: 'faber-engine', path: join(dir, 'engine') }] },
  ];
  const runner = passing({ 'cargo metadata --format-version 1 --no-deps --manifest-path engine/Cargo.toml': [JSON.stringify({ packages }), 0] });
  const { v } = made_(runner);
  const fast = await verify(v, request(dir, 'fast', { 'engine/src/a.rs': 'h3' }));
  assert.ok(checkOf(fast, clippy) && checkOf(fast, clippy.replace('engine', 'app')));
  const clipped = () => runner.started.some((line) => line.includes('clippy'));
  runner.started.length = 0;
  await verify(v, request(dir, 'full', { 'engine/src/a.rs': 'h1' }));
  assert.ok(!clipped(), "full runs only the project's list");
  await verify(v, request(dir, 'fast', { 'ui/App.tsx': 'h2' }));
  assert.ok(!clipped(), 'no Rust change, no Rust check added');
});

const DOCS = 'npm run docs';
const only = { commands: [DOCS] };
const past = (project: string, okay: boolean, more = {}) => ({ project, command: DOCS, key: 'k', ok: okay, millis: 5, at: 0, ...more });

test('what failed last time runs first and a flaky failure says so', async () => {
  const dir = folder();
  const kept = journal();
  const runner = fake({ 'npm run lint': ['', 0], [DOCS]: ['docs: a broken link\n', 1] });
  const { v } = made_(runner, { journal: kept });
  const run = (hash: string) => {
    runner.started.length = 0;
    return verify(v, request(dir, 'full', { 'docs/a.md': hash }, { commands: ['npm run lint', DOCS] }));
  };
  await run('h1');
  assert.deepEqual(runner.started, ['npm run lint', DOCS], 'the declared order at first');
  const second = await run('h2');
  assert.deepEqual(runner.started, [DOCS, 'npm run lint'], 'the check that failed goes first');
  assert.equal(second.checks[0]?.command, 'npm run lint', 'the screen still reads the declared order');
  // The same content passed once (an entry the fake cannot make): its next failure there reads as flaky.
  const { key } = (await kept.kept(dir, DOCS)).at(-1) ?? {};
  assert.ok(key, 'the failure was journaled with its content');
  await kept.add(past(dir, true, { key }));
  const third = await run('h2');
  assert.equal(checkOf(third, DOCS).verdict, 'failed');
  assert.match(checkOf(third, DOCS).summary ?? '', /failed again when run on its own/);
  assert.deepEqual(runner.started, ['npm run lint', DOCS, DOCS], 'a known flaky failure runs once more');
});

test('a check is capped from its kept peak and a run stopped at the cap keeps none', async () => {
  const dir = folder();
  const kept = journal();
  const runner = Object.assign(fake({ [DOCS]: ['docs ok', 0] }), { peak: 3 * GB + 2 ** 20 });
  runner.once[DOCS] = ['out of memory', 1];
  const { v } = made_(runner, { journal: kept });
  await kept.add(past(dir, true, { peak: 2 * GB }));
  const asked = request(dir, 'full', { 'docs/a.md': 'h1' }, only);
  const report = await verify(v, asked);
  assert.deepEqual(runner.memories, [3 * GB], 'half again the 2 GB it held, with no free reading');
  assert.match(report.checks[0]?.summary ?? '', /memory cap of 3072 MB/);
  assert.equal((await kept.known(dir, DOCS)).peak, 2 * GB, "the capped run's peak is not kept");
  await verify(v, asked);
  assert.equal(runner.memories[1], 3 * GB, 'so the next cap stays where it was');
});

test('a known flaky check that fails once and then passes turns nothing red', async () => {
  const once = (runner: Fake): Fake => ((runner.once[DOCS] = ['docs: a broken link\n', 1]), runner);
  const dir = folder();
  const kept = journal();
  for (const okay of [true, false]) await kept.add(past(dir, okay));
  const flaky = once(passing());
  const report = await verify(made_(flaky, { journal: kept }).v, request(dir, 'full', { 'docs/a.md': 'h1' }, only));
  assert.deepEqual(flaky.started, [DOCS, DOCS]);
  assert.ok(ok(report));
  assert.match(report.checks[0]?.summary ?? '', /flaky: it failed once, then passed/);
  // Without the journal's word, the same single failure stands.
  const steady = once(passing());
  assert.ok(!ok(await verify(made_(steady).v, request(folder(), 'full', { 'docs/a.md': 'h1' }, only))));
  assert.equal(steady.started.length, 1);
});

test('a pass on the same content serves another copy of the project and a restarted engine', async () => {
  const store = join(base, 'ledger-a');
  const ask = (dir: string, hash: string, project = 'projects/app', level: VerifyLevel = 'fast') => request(dir, level, { 'docs/a.md': hash }, { project });
  const other = folder();
  await verify(made_(passing(), { ledger: ledger(store) }).v, ask(folder(), 'h1'));
  // Another engine (a restart) and another folder of the same project, on the same content: nothing runs.
  const runner = passing();
  const { v } = made_(runner, { ledger: ledger(store) });
  assert.equal(checkOf(await verify(v, ask(other, 'h1')), DOCS).verdict, 'unchanged');
  assert.ok(!runner.started.includes(DOCS));
  // Other content, or another project, runs.
  await verify(v, ask(other, 'h2'));
  await verify(v, ask(other, 'h1', 'projects/else'));
  assert.equal(runner.started.filter((line) => line === DOCS).length, 2);
  // A full verify runs every check, whatever passed before.
  assert.ok((await verify(v, ask(other, 'h1', 'projects/app', 'full'))).checks.every((c) => c.verdict === 'passed'));
});

test('a failing check is never recorded and takes back what passed on the same content', async () => {
  const store = join(base, 'ledger-b');
  const dir = folder();
  const held = () => (existsSync(store) ? readdirSync(store).length : 0);
  const ask = (level: VerifyLevel) => request(dir, level, { 'docs/a.md': 'h1' }, only);
  const failing = made_(fake({ [DOCS]: ['broken', 1] }), { ledger: ledger(store) }).v;
  await verify(failing, ask('fast'));
  assert.equal(held(), 0);
  await verify(made_(passing(), { ledger: ledger(store) }).v, ask('fast'));
  assert.equal(held(), 1);
  // A full verify that fails on the same content takes the pass back: the next fast verify runs the check again.
  await verify(failing, ask('full'));
  const runner = passing();
  await verify(made_(runner, { ledger: ledger(store) }).v, ask('fast'));
  assert.deepEqual(runner.started, [DOCS]);
});

const docsAt = (hash: string) => async (): Promise<Pick<Request, 'changed' | 'marks'>> => seenOf({ 'docs/a.md': hash });
test('a pass counts only for content that stayed as it was while the checks ran', async () => {
  const dir = folder();
  const runner = passing();
  const { v } = made_(runner);
  const asked = request(dir, 'fast', { 'docs/a.md': 'h1' }, only);
  await verify(v, { ...asked, again: async () => ({}) });
  await verify(v, { ...asked, again: docsAt('h1') });
  assert.equal(runner.started.length, 2, 'the first is not remembered');
  await verify(v, asked);
  assert.equal(runner.started.length, 2, 'the second is');
});

test('a check whose files changed while it ran runs once more on what is there now', async () => {
  const dir = folder();
  const runner = passing({ [DOCS]: ['broken\n', 1] });
  runner.once[DOCS] = ['docs ok', 0];
  const { v } = made_(runner);
  const asked = request(dir, 'fast', { 'docs/a.md': 'h1' }, only);
  const out = await verify(v, { ...asked, again: docsAt('h2') });
  assert.deepEqual([verdicts(out), runner.started], [[`${DOCS}: failed`], [DOCS, DOCS]]);
  assert.ok(!ok(out));
  assert.match(readFileSync(join(dir, out.log ?? ''), 'utf8'), /docs ok[^]*broken/, 'both runs are in the log');
  // Good again on the new content: that is what is remembered.
  runner.script[DOCS] = ['docs ok', 0];
  const good = await verify(v, { ...asked, again: docsAt('h2') });
  assert.ok(ok(good) && !text(good).includes('changed while'));
  runner.started.length = 0;
  await verify(v, { ...asked, ...(await docsAt('h2')()) });
  assert.deepEqual(runner.started, []);
});

test('a check that writes the files it reads runs twice at most, and its pass proves nothing', async () => {
  const dir = folder();
  const runner = passing();
  const { v } = made_(runner);
  let hash = 1;
  const asked = request(dir, 'fast', { 'docs/a.md': 'h1' }, { ...only, again: () => docsAt(`h${++hash}`)() });
  const out = await verify(v, asked);
  assert.equal(runner.started.length, 2);
  assert.ok(!ok(out) && notOfTheWork(checkOf(out, DOCS)));
  assert.match(text(out), /files it reads changed while it ran, both times/);
  await verify(v, { ...asked, ...(await docsAt(`h${hash}`)()), again: docsAt(`h${hash}`) });
  assert.equal(runner.started.length, 3, 'nor is it remembered');
});

test('a file that changes while the checks run counts too when what changed is not known, was deleted or has no hash', async () => {
  for (const [before, after] of [
    [{ marks: [['docs/a.md', '1:1']] }, { marks: [['docs/a.md', '1:2']] }],
    [{ marks: [] }, { marks: [['docs/a.md', '1:1']] }],
    [seenOf({ 'docs/a.md': 'h1', 'gone.rs': null }), seenOf({ 'docs/a.md': 'h2', 'gone.rs': null })],
    [seenOf({ 'docs/a.md': 'h1' }), seenOf({ 'docs/a.md': 'h1', 'big.bin': null })],
  ] as const satisfies [Seen, Seen][]) {
    const dir = folder();
    const runner = passing({ [DOCS]: ['broken', 1] });
    runner.once[DOCS] = ['docs ok', 0];
    const { changed: _, marks: __, ...asked } = request(dir, 'fast', {}, only);
    const out = await verify(made_(runner).v, { ...asked, ...before, again: async () => after });
    assert.equal(checkOf(out, DOCS).verdict, 'failed', JSON.stringify(after));
  }
});

test('a check left out or passed before runs after all when a file it reads changes meanwhile', async () => {
  const dir = folder();
  const runner = passing();
  const { v } = made_(runner);
  const asked = request(dir, 'fast', { 'docs/a.md': 'h1' }, { again: docsAt('h1') });
  await verify(v, asked);
  runner.started.length = 0;
  // `lint` reads no `.md`; a full list of one more check that runs gives the time for the change.
  const out = await verify(v, { ...asked, commands: ['npm run lint', DOCS, 'node more.js'], again: async () => seenOf({ 'docs/a.md': 'h1', 'a.ts': 'x' }) });
  assert.equal(checkOf(out, 'npm run lint').verdict, 'passed');
  assert.deepEqual(runner.started.slice(0, 1), ['node more.js']);
  assert.ok(runner.started.includes(DOCS));
});

test('a question about a game that is never answered holds no check for long, and never a stop', async () => {
  const dir = folder();
  const runner = passing();
  const { v, clock } = made_(runner, { guard: () => new Promise(() => {}) });
  const stopped = verify(v, request(dir, 'fast', { 'docs/a.md': 'h1' }, only), 'me');
  await pass(clock, 1000);
  assert.deepEqual(runner.started, []);
  assert.ok(v.stop(dir, 'me'));
  assert.equal((await stopped).reason, 'reason.verify.stopped');
  assert.ok(ok(await ended(clock, verify(v, request(dir, 'fast', { 'docs/a.md': 'h1' }, only)))));
});

for (const program of ['node', 'node.exe', 'NODE', 'npm', 'pnpm', 'npx']) {
  test(`fast reuses a 2.0 ${program} pass`, async () => {
    const dir = folder();
    writeFileSync(join(dir, 'node'), 'v1');
    const tool = join(dir, program);
    writeFileSync(tool, 'v1');
    utimesSync(tool, 1700000000, 1700000000);
    const time = process.platform === 'win32' ? 'intervals: 133444736000000000' : 'tv_sec: 1700000000, tv_nsec: 0';
    const local = { env: [], path: [dir] };
    const command = `${program} check.js`;
    const asked = request(dir, 'fast', { 'a.js': 'h' }, { commands: [command], local });
    const content = inputKey({ command, tokens: [program, 'check.js'], watch: 'all', heavy: false }, local, asked.changed!)!;
    const variables = Object.entries(process.env).flatMap(([name, value]) => (value !== undefined && resultVariable(name) ? [[name, value] as const] : []));
    const passes = ledger(join(dir, 'passes'));
    await passes.record(proofKey({ content, command, toolchain: `${tool}:2:Some(SystemTime { ${time} })`, variables: [...variables, ['project', dir]] }));
    const { v } = made_(passing(), { ledger: passes });
    assert.equal(checkOf(await verify(v, asked), command).verdict, 'unchanged');
  });
}

test("a tool's upgrade changes what names it", async () => {
  const bin = folder();
  const tool = join(bin, process.platform === 'win32' ? 'tool.exe' : 'tool');
  const vars = [['PATH', bin]] as const;
  writeFileSync(tool, 'v1');
  const before = await toolchain('tool', vars);
  writeFileSync(tool, 'v2 longer');
  assert.notEqual(await toolchain('tool', vars), before);
  assert.match(await toolchain('missing-tool', vars), /not found$/);
  for (const name of ['RUSTFLAGS', 'CARGO_BUILD_TARGET', 'Path']) assert.ok(resultVariable(name), name);
  for (const name of ['CARGO_HOME', 'CARGO_MAKEFLAGS', 'CARGO_INCREMENTAL', 'HOME']) assert.ok(!resultVariable(name), name);
});

test('a pass on tools that were upgraded since does not count, though Faber never closed', async () => {
  const dir = folder();
  const bin = folder();
  const tool = join(bin, process.platform === 'win32' ? 'tool.exe' : 'tool');
  writeFileSync(tool, 'v1');
  const runner = fake({ 'tool check': ['ok', 0] });
  const { v } = made_(runner);
  const asked = request(dir, 'fast', { 'docs/a.md': 'h1' }, { commands: ['tool check'], local: { env: [], path: [bin] } });
  await verify(v, asked);
  await verify(v, asked);
  assert.equal(runner.started.length, 1);
  writeFileSync(tool, 'v2 longer');
  await verify(v, asked);
  assert.equal(runner.started.length, 2);
});

test('a check that passed on the same content is not run again and a changed file runs it', async () => {
  const dir = folder();
  const runner = passing();
  const { v } = made_(runner);
  await verify(v, request(dir, 'fast', { 'docs/a.md': 'h1' }));
  runner.started.length = 0;
  const again = await verify(v, request(dir, 'fast', { 'docs/a.md': 'h1' }));
  assert.equal(checkOf(again, DOCS).verdict, 'unchanged');
  assert.deepEqual([runner.started, again.log], [[], undefined], 'an unchanged save triggers nothing and leaves no log');
  assert.equal(checkOf(await verify(v, request(dir, 'fast', { 'docs/a.md': 'h2' })), DOCS).verdict, 'passed');
  // A file with no hash (deleted, too big) is never trusted.
  runner.started.length = 0;
  await verify(v, request(dir, 'fast', { 'docs/a.md': null }));
  assert.ok(runner.started.includes(DOCS));
});

test('a failure reads as the short form and never holds more than it may', async () => {
  const dir = folder();
  const tsc = Array.from({ length: 30 }, (_, n) => `ui/App.tsx(${n},5): error TS2322: Type 'string' is not assignable to type 'number'.\n`).join('');
  const runner = passing({ 'npm run lint': [tsc, 2] });
  const { v } = made_(runner);
  const out = await verify(v, request(dir, 'fast', { 'ui/App.tsx': 'h' }));
  const lint = checkOf(out, 'npm run lint');
  assert.deepEqual([lint.verdict, lint.failures?.length, failed(out)], ['failed', 21, 1], '20 failures and one line saying how many more');
  assert.match(lint.failures?.[0] ?? '', /^ui\/App\.tsx:0:5: error TS2322/);
  for (const words of ['1 failed', 'FAILED npm run lint', '10 more failures']) assert.ok(text(out).includes(words), words);
  // A failing check is run again next time, even on the same content.
  runner.started.length = 0;
  await verify(v, request(dir, 'fast', { 'ui/App.tsx': 'h' }));
  assert.ok(runner.started.includes('npm run lint'));
});

test('a newer verify of the same folder stops the running one and ends its process', async () => {
  const dir = folder();
  const runner = passing({ 'cargo t --claims': ['', null] });
  const { v } = made_(runner);
  const first = verify(v, request(dir, 'full', { 'a.rs': 'h' }));
  await until(() => runner.started.includes('cargo t --claims'));
  assert.ok(v.busy(dir));
  const newer = await verify(v, request(dir, 'fast', { 'docs/a.md': 'h' }, only));
  assert.equal(newer.checks[0]?.verdict, 'passed');
  const older = await first;
  assert.equal(older.reason, 'reason.verify.stopped');
  assert.ok(!ok(older) && text(older).includes('stopped'));
  assert.equal(runner.ended, 5, 'every started process was let go');
  assert.ok(!v.busy(dir) && v.idle());
});

test('while a game is in front Cargo is not even asked for its graph', async () => {
  const dir = folder();
  mkdirSync(join(dir, 'engine'));
  mkdirSync(join(dir, '.git'));
  writeFileSync(join(dir, 'engine/Cargo.toml'), '[package]\nname = "e"\n');
  const runner = passing();
  const { v, clock } = made_(runner, { guard: async () => true });
  const run = verify(v, request(dir, 'fast', { 'engine/src/a.rs': 'h1' }), 'me');
  await pass(clock, 60_000);
  assert.deepEqual(runner.started, []);
  assert.ok(v.stop(dir, 'me'));
  assert.equal((await run).reason, 'reason.verify.stopped');
});

test('while a game is in front no check starts, and a running one is capped until it goes', async () => {
  const dir = folder();
  const long = 'cargo t --claims';
  const runner = fake({ [DOCS]: ['docs ok', 0], [long]: ['', null] });
  let game = true;
  const { v, clock } = made_(runner, { deadline: 3_600_000, guard: async () => game });
  const run = verify(v, request(dir, 'fast', { 'docs/a.md': 'h1' }, { commands: [DOCS, long] }), 'me');
  await pass(clock, 60_000);
  assert.deepEqual(runner.started, [], 'no check starts while the game is in front');
  game = false;
  await pass(clock, 2 * GUARD_EVERY);
  assert.deepEqual(runner.started, [DOCS, long]);
  // The game comes back while the long check runs: it is capped, then freed when the game goes.
  game = true;
  await pass(clock, 2 * GUARD_EVERY);
  game = false;
  await pass(clock, 2 * GUARD_EVERY);
  assert.deepEqual(runner.capped, [true, false]);
  v.stop(dir, 'me');
  await run;
});

test('the second run of a known flaky check waits for a game that came meanwhile', async () => {
  const dir = folder();
  const runner = passing();
  runner.once[DOCS] = ['docs: a broken link\n', 1];
  const kept = journal();
  for (const okay of [true, false]) await kept.add(past(dir, okay));
  let game = true;
  // The game comes to the front as soon as the first run starts.
  const { v, clock } = made_(runner, { deadline: 3_600_000, journal: kept, guard: async () => game && runner.started.length > 0 });
  const run = verify(v, request(dir, 'full', { 'docs/a.md': 'h1' }, only));
  await pass(clock, 60_000);
  assert.equal(runner.started.length, 1, 'it waits while the game is in front');
  game = false;
  assert.ok(ok(await ended(clock, run)));
  assert.equal(runner.started.length, 2);
});

test("time held for a game does not count against a check's deadline", async () => {
  const dir = folder();
  const long = 'cargo t --claims';
  let game = false;
  const { v, clock } = made_(fake({ [long]: ['', null] }), { deadline: 20_000, guard: async () => game });
  const run = verify(v, request(dir, 'full', { 'docs/a.md': 'h1' }, { commands: [long] }));
  await pass(clock, 1000);
  game = true;
  // Two minutes capped, six times the deadline: the check still runs.
  await pass(clock, 120_000);
  assert.ok(v.busy(dir), 'a check held for a game is not out of time');
  game = false;
  assert.equal((await ended(clock, run)).checks[0]?.verdict, 'notFinished', 'the deadline counts again once the game goes');
});

test('a check past its deadline is ended and said not to finish', async () => {
  const runner = passing({ 'cargo t --claims': ['all good so far', null] });
  const { v, clock } = made_(runner, { deadline: 5000 });
  const out = await ended(clock, verify(v, request(folder(), 'fast', { 'a.rs': 'h' })));
  assert.equal(checkOf(out, 'cargo t --claims').verdict, 'notFinished');
  assert.match(checkOf(out, 'cargo t --claims').summary ?? '', /did not finish in 15 minutes/);
  assert.deepEqual([failed(out), ok(out), runner.ended], [1, false, 3]);
});

/** A worker whose reading never ends by itself. */
const stuck = () => {
  const me = { asked: 0, closed: 0 };
  const run = async (name: string, ...args: Parameters<typeof JOBS.cleanPart>): Promise<unknown> => {
    if (name === 'cleanPart') return JOBS.cleanPart(...args);
    me.asked++;
    return new Promise(() => {});
  };
  return { me, worker: () => ({ run, close: async () => void me.closed++ }) as unknown as Workers };
};
const LONG = `${'a word\n'.repeat(2000)}`;

test('Stop ends a run whose output is still being read, and the worker with it', async () => {
  const dir = folder();
  const { me, worker } = stuck();
  const { v } = made_(passing({ [DOCS]: [LONG, 1] }), { worker });
  const run = verify(v, request(dir, 'fast', { 'docs/a.md': 'h' }, only), 'me');
  await until(() => me.asked === 1);
  v.stop(dir, 'me');
  assert.equal((await run).reason, 'reason.verify.stopped');
  assert.equal(me.closed, 1);
});

test('an output that takes too long to read ends its worker, and the check keeps how it ended', async () => {
  const dir = folder();
  const { me, worker } = stuck();
  const { v, clock } = made_(passing({ [DOCS]: [LONG, 1] }), { worker });
  const run = verify(v, request(dir, 'fast', { 'docs/a.md': 'h' }, only));
  const check = checkOf(await ended(clock, run), DOCS);
  assert.equal(check.verdict, 'failed');
  assert.match(check.failures?.join('') ?? '', /could not read the output/);
  assert.ok(me.closed >= 1);
});

test('no checks, nothing changed and a command that needs a shell', async () => {
  const dir = folder();
  const { v } = made_(passing());
  const none = await verify(v, request(dir, 'fast', { a: 'h' }, { commands: [] }));
  assert.equal(none.reason, 'reason.verify.noChecks');
  assert.ok(!ok(none) && text(none).includes('Proof commands'));
  const same = await verify(v, request(dir, 'fast', {}));
  assert.deepEqual([same.reason, ok(same)], ['reason.verify.nothingChanged', true]);
  const out = await verify(v, request(dir, 'full', {}, { commands: ['npm test | tee out.txt'] }));
  assert.deepEqual([out.checks[0]?.verdict, ok(out)], ['notFinished', false]);
  assert.match(out.checks[0]?.failures?.[0] ?? '', /needs a shell/);
  // Outside git there is nothing to select from: fast runs every check.
  const all = await verify(v, request(dir, 'fast', {}, { changed: undefined }));
  assert.deepEqual(all.checks.map((c) => c.verdict), ['passed', 'passed', 'passed', 'passed']);
});

test('a check leaves Cargo incremental state off unless the person turned it on', () => {
  const incremental = (local: Local, set: boolean) => localVars(local, set).find(([k]) => k === 'CARGO_INCREMENTAL')?.[1];
  const none = { env: [], path: [] };
  assert.equal(incremental(none, false), '0', 'a one-time build keeps no incremental state');
  assert.equal(incremental(none, true), undefined, "the person's own setting reaches the check as it is");
  assert.equal(incremental({ env: [['cargo_incremental', '1']], path: [] }, false), undefined, "the project's local file wins");
});

test('null invalidates the whole local verification file', async () => {
  const dir = folder();
  mkdirSync(join(dir, '.faber'));
  for (const value of [{ env: null, path: ['tools'] }, { env: { A: '1' }, path: null }]) {
    writeFileSync(join(dir, LOCAL_FILE), JSON.stringify(value));
    assert.deepEqual(await readLocal(dir), { env: [], path: [] });
  }
});

test('a fresh copy installs its dependencies first and the PC adds its own environment', async () => {
  const dir = folder();
  mkdirSync(join(dir, '.faber'));
  writeFileSync(join(dir, LOCAL_FILE), '{"env":{"RUSTUP_HOME":"E:\\\\rust","PATH":"no","A=B":"x"},"path":["E:\\\\Apps\\\\zig","bad;one"]}');
  const local = await readLocal(dir);
  assert.deepEqual(local, { env: [['RUSTUP_HOME', 'E:\\rust']], path: ['E:\\Apps\\zig'] });
  assert.match(localVars(local).find(([k]) => k === 'PATH')?.[1] ?? '', /^E:\\Apps\\zig./);
  const install = 'npm ci --no-audit --no-fund';
  const runner = passing({ [install]: ['', 0] });
  const { v } = made_(runner);
  const setup = ['npm ci'];
  await verify(v, request(dir, 'fast', { 'ui/a.ts': 'h' }, { setup, local }));
  assert.equal(runner.started[0], install);
  writeFileSync(join(dir, LOCAL_FILE), '{"env":{},"more":1}');
  for (const where of [dir, join(dir, 'missing')]) assert.deepEqual(await readLocal(where), { env: [], path: [] });
  // Only a check that runs on Node needs the install: a Rust change that only `cargo fmt` reads installs nothing.
  runner.started.length = 0;
  await verify(v, request(dir, 'fast', { 'a.rs': 'h2' }, { setup, commands: ['cargo fmt --all --check'] }));
  assert.deepEqual(runner.started, ['cargo fmt --all --check']);
  // An install that fails is told, never hidden behind the checks.
  const broken = await verify(made_(passing({ [install]: ['no network', 1] })).v, request(dir, 'full', {}, { setup, commands: [DOCS] }));
  assert.ok(!ok(broken) && checkOf(broken, 'npm ci').verdict === 'failed');
});

test('an install that was cut is made again, and never through a link', async () => {
  const install = 'npm ci --no-audit --no-fund';
  const [dir, linked, whole] = [folder(), folder(), folder()];
  mkdirSync(join(dir, 'node_modules/half'), { recursive: true });
  mkdirSync(join(whole, 'node_modules'));
  writeFileSync(join(whole, 'node_modules/.package-lock.json'), '{}');
  symlinkSync(join(dir, 'node_modules'), join(linked, 'node_modules'), 'junction');
  for (const [where, want] of [[dir, [install, DOCS]], [linked, [DOCS]], [whole, [DOCS]]] as const) {
    const runner = passing({ [install]: ['', 0] });
    await verify(made_(runner).v, request(where, 'full', {}, { setup: ['npm ci'], commands: [DOCS] }));
    assert.deepEqual(runner.started, want);
  }
});

test('a command that ends well over failed tests is no pass', () => {
  const said = result('npm test', ran(' Test Files  1 failed (1)\n      Tests  3 failed (3)\n', 0), '');
  assert.equal(said.verdict, 'notFinished');
  assert.match(said.summary ?? '', /exit 0, but its own tally has failed tests/);
  assert.equal(result('npm test', ran(' Test Files  1 passed (1)\n      Tests  3 passed (3)\n', 0), '').verdict, 'passed');
});

test('a guard that stops answering while a check is held back lets it go', async () => {
  const dir = folder();
  const runner = passing({ [DOCS]: ['', null] });
  let asked = 0;
  const { v, clock } = made_(runner, { guard: () => (asked++, asked < 3 ? Promise.resolve(false) : asked === 3 ? Promise.resolve(true) : new Promise(() => {})) });
  const run = verify(v, request(dir, 'full', {}, { commands: [DOCS] }), 'me');
  await until(() => runner.started.length === 1);
  await pass(clock, 4 * GUARD_EVERY);
  assert.deepEqual(runner.capped, [true, false]);
  v.stop(dir, 'me');
  await run;
});

test('a check that names a sign-in file never starts', async () => {
  const runner = passing();
  const commands = ['python -m json.tool C:\\Users\\Alice\\.codex\\auth.json', 'node ~/.claude/x.js'];
  const out = await verify(made_(runner).v, request(folder(), 'full', {}, { commands }));
  assert.deepEqual(runner.started, []);
  assert.ok(out.checks.length === 2 && out.checks.every((c) => c.verdict === 'notFinished' && c.failures?.[0]?.includes('sign-in')));
  assert.ok(!ok(out));
});

test('a stop while git is still asked starts no check', async () => {
  const dir = folder();
  const runner = passing();
  const { v } = made_(runner);
  const git = Promise.withResolvers<void>();
  const asked = request(dir, 'full', { 'a.rs': 'h' });
  const pending = v.start({ folder: dir, owner: 'a', level: 'full', request: async () => (await git.promise, asked) });
  assert.ok(v.busy(dir), 'it counts as running while its request is made');
  assert.ok(!v.stop(dir, 'b') && v.busy(dir), "another's stop leaves it running");
  assert.ok(v.stop(dir, 'a'));
  const out = await pending;
  git.resolve();
  assert.deepEqual([out.reason, ok(out), runner.started], ['reason.verify.stopped', false, []]);
});

test('stopped and superseded checks wait for each process to be confirmed gone', async () => {
  const dir = folder();
  const gone = [0, 1, 2].map(() => Promise.withResolvers<boolean>());
  let started = 0;
  const { v } = made_({
    async start(): Promise<Started> {
      return { stdout: silent(), stderr: printed(), exit: new Promise(() => {}), stop: () => {}, confirmed: (gone[started++] ?? assert.fail()).promise };
    },
  });
  let firstEnded = false;
  const run = async (owner: string, nth: number) => {
    const asked = { folder: dir, level: 'full' as const, commands: ['node check.js'] };
    const outcome = v.start({ folder: dir, owner, level: 'full', request: async () => asked });
    await until(() => started === nth);
    assert.ok(v.stop(dir, owner));
    return { outcome };
  };
  const first = await run('a', 1);
  void first.outcome.then(() => (firstEnded = true));
  assert.ok(v.activeIn(join(dir, 'nested')), 'a stop cannot report idle before completion');
  const second = await run('b', 2);
  gone[1]?.resolve(true);
  await second.outcome;
  assert.ok(v.activeIn(dir), 'a newer completed check cannot hide an older draining one');
  assert.ok(!firstEnded);
  gone[0]?.resolve(true);
  await first.outcome;
  assert.ok(v.idle() && !v.activeIn(dir));
  const third = await run('c', 3);
  gone[2]?.reject(new Error('query unavailable'));
  await third.outcome;
  assert.ok(v.idle(), "unknown tree ownership does not hang the check's outcome");
  assert.ok(v.activeIn(dir) && v.unknownIn(join(dir, 'nested')), 'a failed confirmation never opens a restore');
  assert.ok(!v.activeIn(join(base, 'unrelated')));
  if (process.platform !== 'win32') return;
  assert.ok(v.unknownIn(`\\\\?\\${dir.toUpperCase()}`) && v.unknownIn(dir.replaceAll('\\', '/')), 'spelled another way');
});

test('too many folders with an unknown check block every one instead of forgetting a writer', async () => {
  const { v } = made_({ start: async () => ({ stdout: printed(), stderr: printed(), exit: Promise.resolve(0), stop: () => {}, confirmed: Promise.resolve(false) }) });
  for (let at = 0; at <= UNKNOWN_FOLDER_LIMIT; at += 128) {
    const some = Array.from({ length: Math.min(128, UNKNOWN_FOLDER_LIMIT + 1 - at) }, (_, i) => {
      const path = join(base, `unknown-${at + i}`);
      return v.start({ folder: path, owner: '', level: 'full', request: async () => ({ folder: path, level: 'full', commands: ['go test'] }) });
    });
    await Promise.all(some);
    if (at === 0) assert.ok(!v.activeIn('elsewhere'));
  }
  assert.ok(v.activeIn('elsewhere'));
});

test('the agent asks for fast or full', () => {
  assert.deepEqual([{}, { level: ' ' }, { level: 'full' }, { level: 'everything' }].map(levelOf), ['fast', 'fast', 'full', undefined]);
  assert.equal(mcpTool().name, NAME);
  assert.deepEqual(codexTool().inputSchema.properties.level.enum, ['fast', 'full']);
});
