// One check as a process, its log, the ledger of passes, the build budget and the short form of the AI's own test runs. No
// process starts here; verify_proof.ts runs real ones.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { testClock } from '../../../src/lib/clock.ts';
import { budgetTokens, onBudget, wantsBudget } from '../../../src/projects/verify/budget.ts';
import { KEEP, KEEP_FOR, ledger, proofKey } from '../../../src/projects/verify/ledger.ts';
import { createLog, KEPT_LOGS, logKind, noLog, openLog } from '../../../src/projects/verify/log.ts';
import { Capture, check, checkEnv, confirmTree, programFor, realRunner, type Runner, type Started } from '../../../src/projects/verify/run.ts';
import { shorten } from '../../../src/projects/verify/shorten.ts';
import { Stopped } from '../../../src/projects/verify/waiting.ts';
import { temporaryFolder } from '../temp.ts';
import { ended, pass, printed, silent } from './verify_support.ts';

const base = temporaryFolder('verify-run');
let made = 0;
const folder = (): string => {
  const path = join(base, `f${made++}`);
  mkdirSync(path);
  return path;
};
const logs = (dir: string): string => join(dir, '.faber', 'verify');
const read = (dir: string, name: string): string => readFileSync(join(logs(dir), name), 'utf8');
const fixture = (name: string): string => readFileSync(join(import.meta.dirname, '../../fixtures/check-output', name), 'utf8');
/** Windows without the right to make links: nothing could have left one either. A folder's link is a junction there. */
const link = (target: string, path: string, kind: 'file' | 'junction'): boolean => {
  try {
    symlinkSync(target, path, kind);
    return true;
  } catch {
    return false;
  }
};
const started = (more: Partial<Started>): Runner => ({ start: async () => ({ stdout: printed(), stderr: printed(), exit: Promise.resolve(0), stop: () => {}, ...more }) });
const SPEC = { program: 'x', args: [], cwd: '.', env: [] };
const never = new AbortController().signal;

// ----- One check -----

test('a check that exited ends with its code even when something holds its pipes', async () => {
  const clock = testClock();
  const ran = await ended(clock, check(started({ stdout: silent(), exit: Promise.resolve(3) }), SPEC, noLog, { deadline: 900_000, clock, stop: never }));
  assert.deepEqual([ran.exit, ran.timedOut], [3, false]);
  assert.ok(ran.millis < 10_000, String(ran.millis));
});

test('a stop ends the check at once and lets its process go, and one that cannot start says why', async () => {
  const stop = new AbortController();
  let let_go = 0;
  const running = check(started({ stdout: silent(), exit: new Promise(() => {}), stop: () => void let_go++ }), SPEC, noLog, { deadline: 900_000, clock: testClock(), stop: stop.signal });
  setImmediate(() => stop.abort());
  await assert.rejects(running, Stopped);
  assert.equal(let_go, 1);
  const absent = await check({ start: () => Promise.reject(new Error('x is not on the PATH')) }, SPEC, noLog, { deadline: 1, clock: testClock(), stop: never });
  assert.deepEqual([absent.refused, absent.exit], ['x is not on the PATH', null]);
});

test('a deadline stops the check before a slow log drains', async () => {
  const clock = testClock();
  const drain = Promise.withResolvers<void>();
  let stopped = false;
  const runner = started({ stdout: printed('output\n'), exit: new Promise(() => {}), stop: () => void (stopped = true) });
  const running = check(runner, SPEC, { ...noLog, write: () => drain.promise }, { deadline: 1000, clock, stop: never });
  await pass(clock, 1000);
  drain.resolve();
  assert.equal(stopped, true);
  assert.equal((await running).timedOut, true);
});

test('a check retains its tree after a failed query and asks again without spinning', async () => {
  const clock = testClock();
  let empty = false;
  let asked = 0;
  let over = false;
  const work = confirmTree({ finish: async () => (asked++, empty) }, clock).then(() => (over = true));
  await pass(clock, 900, 900);
  assert.deepEqual([asked, over], [1, false]);
  empty = true;
  await pass(clock, 100, 100);
  await work;
  assert.equal(asked, 2);
});

test('only the head and the tail of a long output stay in memory', () => {
  const capture = new Capture();
  capture.push(Buffer.from('error[E0308]: first\n'));
  for (let i = 0; i < 400; i++) capture.push(Buffer.alloc(8192, 'x'));
  capture.push(Buffer.from('\ntest result: FAILED\n'));
  assert.equal(capture.held, 1024 * 1024);
  const text = capture.text();
  assert.ok(text.startsWith('error[E0308]: first') && text.endsWith('test result: FAILED\n'));
  const cut = 20 + 400 * 8192 + 21 - 1024 * 1024;
  assert.ok(text.includes(`\n... (${cut} bytes left out here; the log has them)\n`));
  const short = new Capture();
  for (const byte of Buffer.from('café')) short.push(Uint8Array.of(byte));
  assert.equal(short.text(), 'café', 'a character cut between two chunks is whole');
});

test('a long output in tiny pieces costs no list of them', () => {
  const capture = new Capture();
  const text = Array.from({ length: 40_000 }, (_, n) => `line ${n} of a long output, in pieces\n`).join('');
  const bytes = Buffer.from(text);
  for (let at = 0; at < bytes.length; at += 3) capture.push(bytes.subarray(at, at + 3));
  const [head, tail] = [256 * 1024, 768 * 1024];
  assert.equal(capture.text(), `${bytes.subarray(0, head).toString()}\n... (${bytes.length - head - tail} bytes left out here; the log has them)\n${bytes.subarray(-tail).toString()}`);
  const one = new Capture();
  one.push(bytes);
  assert.equal(one.text(), capture.text(), 'and one large piece reads the same');
  // A list of a million pieces, copied at each new one, would take minutes.
  const start = performance.now();
  for (let n = 0; n < 2_000_000; n++) capture.push(bytes.subarray(n % 1000, (n % 1000) + 1));
  assert.ok(performance.now() - start < 10_000);
});

test('a check resolves its program on the worker with its own PATH', async () => {
  const cwd = folder();
  const clock = testClock();
  const jobs = {
    async run(...args: unknown[]): Promise<never> {
      assert.deepEqual(args, ['programFor', 'x', cwd]);
      throw new Error('worker refused lookup');
    },
  };
  const ran = await check(realRunner(clock), { ...SPEC, cwd, env: [['Path', cwd]] }, noLog, { deadline: 1000, clock, stop: never, jobs });
  assert.equal(ran.refused, 'worker refused lookup');
});

test('a program is found by name on the PATH, and a shell or a script of one never runs', () => {
  const on = (...files: string[]) => ({ windows: true, exists: (p: string) => files.includes(p), read: () => '' });
  assert.deepEqual(programFor('cargo', 'C:\\bin', on('C:\\bin\\cargo.exe')), { command: 'C:\\bin\\cargo.exe', prefix: [] });
  const npm = ['C:\\Node\\npm.cmd', 'C:\\Node\\node.exe', 'C:\\Node\\node_modules\\npm\\bin\\npm-cli.js'];
  assert.deepEqual(programFor('npm', 'C:\\Node', on(...npm)), { command: npm[1], prefix: [npm[2]] });
  assert.throws(() => programFor('missing', 'C:\\bin', on()), /^Error: missing is not on the PATH$/);
  for (const shell of ['cmd', 'powershell', 'PWSH', 'bash', 'sh', 'wscript', 'cscript'])
    assert.throws(() => programFor(shell, 'C:\\bin', on(`C:\\bin\\${shell}.exe`)), /never runs a shell/, shell);
  assert.throws(() => programFor('tool', 'C:\\bin', on('C:\\bin\\tool.cmd')), /not on the PATH/, 'a batch file is no program');
});

// ----- The log -----

test('a log stops at its limit', async () => {
  const dir = folder();
  const { log, at } = await openLog(dir, '1-fast.log', 1000);
  assert.equal(at, '.faber/verify/1-fast.log');
  for (let i = 0; i < 5; i++) void log.write(Buffer.alloc(400, 'x'));
  assert.equal(await log.close(), false);
  const text = read(dir, '1-fast.log');
  assert.equal(text.replace(/[^x]/g, '').length, 1000);
  assert.ok(text.endsWith('the log stops here: it reached its 64 MiB.\n'));
});

test("only Faber's own logs are removed, and a linked folder gets none", async () => {
  const dir = folder();
  mkdirSync(logs(dir), { recursive: true });
  writeFileSync(join(logs(dir), 'notes.log'), 'mine');
  for (let n = 0; n < 25; n++) await (await openLog(dir, `${n}-full.log`)).log.close();
  assert.equal(read(dir, 'notes.log'), 'mine', 'a file Faber did not write stays');
  assert.deepEqual(['17-fast.log', '3-full.log', '17-run.log', 'x-fast.log', '-fast.log', '1-fast.txt', 'a1-run.log'].map(logKind), ['check', 'check', 'run', undefined, undefined, undefined, undefined]);
  // A `.faber` or a `verify` that points somewhere else is never written to.
  for (const name of ['.faber', join('.faber', 'verify')]) {
    const [elsewhere, project] = [folder(), folder()];
    mkdirSync(dirname(join(project, name)), { recursive: true });
    if (!link(elsewhere, join(project, name), 'junction')) continue;
    assert.equal((await openLog(project, '1-fast.log')).at, undefined);
    assert.deepEqual(readdirSync(elsewhere), []);
  }
});

test('the logs of a folder keep the last twenty and ignore themselves in git', async () => {
  const dir = folder();
  for (let n = 0; n < 25; n++) {
    const { log } = await openLog(dir, `${String(n).padStart(3, '0')}-fast.log`);
    await log.line('x');
    assert.ok(await log.close());
  }
  const names = readdirSync(logs(dir)).filter((name) => name.endsWith('.log'));
  assert.deepEqual([names.length, names[0], names.at(-1)], [KEPT_LOGS, '005-fast.log', '024-fast.log']);
  assert.equal(read(dir, '.gitignore'), '*\n');
});

test("a link left as the folder's git ignore is never written through", async () => {
  const [outside, project] = [folder(), folder()];
  mkdirSync(logs(project), { recursive: true });
  const target = join(outside, 'absent.txt');
  if (!link(target, join(logs(project), '.gitignore'), 'file')) return;
  const { log, at } = await openLog(project, '1-full.log');
  await log.close();
  assert.ok(at !== undefined && !existsSync(target), "the link's target was not created");
  assert.ok(link(target, join(logs(project), '7-run.log'), 'file'));
  assert.equal(await createLog(project, '7-run.log'), 'taken');
  assert.ok(!existsSync(target), 'nor by a log under a link to nothing');
});

// ----- The short form -----

const PASS = fixture('cargo-run-pass.txt');
const FAIL = fixture('cargo-run-fail.txt');
const run = (stdout: string, exit: number, more = {}) => ({ command: 'cargo test', stdout, exit, ...more });
/** How the short form names run log `n`: by its whole path. */
const named = (dir: string, n: number): string => `${join(logs(dir), `${n}-run.log`)}.`;

test('a long test run is saved whole and the AI reads its short form', async () => {
  const dir = folder();
  // Cargo prints its build lines on stderr and the tests on stdout.
  const at = FAIL.indexOf('running 63 tests');
  const [stderr, stdout] = [FAIL.slice(0, at), FAIL.slice(at)];
  const text = (await shorten(run(stdout, 101, { stderr }), dir, 7)) ?? '';
  assert.ok(text.startsWith('cargo test failed (exit 101): 60 passed, 2 failed, 1 ignored'), text);
  assert.ok(text.endsWith(`all of it is in ${named(dir, 7)}`), text);
  assert.equal(read(dir, '7-run.log'), `${stdout.replace(/\n+$/, '')}\n${stderr}`, 'both streams are kept whole');
});

test('two runs ending in the same millisecond keep two logs', async () => {
  const dir = folder();
  const texts = [await shorten(run(PASS, 0), dir, 7), await shorten(run(FAIL, 101), dir, 7)];
  assert.ok(texts[0]?.endsWith(named(dir, 7)) && texts[1]?.endsWith(named(dir, 8)));
  assert.deepEqual([read(dir, '7-run.log'), read(dir, '8-run.log')], [PASS, FAIL]);
});

test("a link or another writer's log under the same name is left alone", async () => {
  const dir = folder();
  mkdirSync(logs(dir), { recursive: true });
  writeFileSync(join(logs(dir), '7-run.log'), 'another run');
  assert.equal(await createLog(dir, '7-run.log'), 'taken');
  assert.ok((await shorten(run(PASS, 0), dir, 7))?.endsWith(named(dir, 8)));
  assert.equal(read(dir, '7-run.log'), 'another run');
  const [outside, project] = [folder(), folder()];
  const target = join(outside, 'kept.txt');
  writeFileSync(target, "the person's file");
  mkdirSync(logs(project), { recursive: true });
  if (!link(target, join(logs(project), '7-run.log'), 'file')) return;
  assert.equal((await openLog(project, '7-run.log')).at, undefined, "a check's log is not opened through a link");
  assert.ok((await shorten(run(PASS, 0), project, 7))?.endsWith(named(project, 8)));
  assert.equal(readFileSync(target, 'utf8'), "the person's file");
});

test('a log cut at its limit, or none at all, gives no short form', async () => {
  const dir = folder();
  assert.equal(await shorten(run(PASS, 0), dir, 7, 100), undefined);
  assert.match(read(dir, '7-run.log'), /the log stops here/);
  assert.ok(await shorten(run(PASS, 0), dir, 9, Buffer.byteLength(PASS)), 'exactly its size is whole');
  const [elsewhere, project] = [folder(), folder()];
  if (!link(elsewhere, join(project, '.faber'), 'junction')) return;
  assert.equal(await shorten(run(PASS, 0), project, 7), undefined);
  assert.deepEqual(readdirSync(elsewhere), []);
});

test('a run that passes through writes nothing', async () => {
  const dir = folder();
  assert.equal(await shorten({ command: 'go test ./...', stdout: fixture('go-fail.txt'), exit: 1 }, dir, 7), undefined, 'short');
  assert.equal(await shorten({ command: 'cargo build', stdout: FAIL, exit: 101 }, dir, 8), undefined, 'not a test command');
  assert.ok(!existsSync(join(dir, '.faber')));
});

test('run logs and check logs each keep their own last twenty', async () => {
  const dir = folder();
  await (await openLog(dir, '1-full.log')).log.close();
  for (let n = 100; n < 125; n++) assert.ok(await shorten(run(PASS, 0), dir, n));
  const names = readdirSync(logs(dir));
  assert.equal(names.filter((name) => name.endsWith('-run.log')).length, KEPT_LOGS);
  assert.ok(names.includes('1-full.log') && !names.includes('100-run.log') && names.includes('124-run.log'));
});

// ----- The ledger and the budget -----

const PROOF = { content: 'tree1', command: 'cargo test', toolchain: 'rustc 1.99', variables: [['RUSTFLAGS', '-Dwarnings'], ['CI', '']] as const };

test('a key changes with every part and not with the order of the variables', () => {
  const key = proofKey(PROOF);
  assert.match(key, /^[0-9a-f]{40}$/);
  assert.equal(proofKey({ ...PROOF, variables: PROOF.variables.toReversed() }), key);
  const others = [{ content: 'tree2' }, { toolchain: 'rustc 2.0' }, { command: 'cargo clippy' }, { variables: [] }, { content: 'tree1r', toolchain: 'ustc 1.99' }];
  for (const other of others) assert.notEqual(proofKey({ ...PROOF, ...other }), key, JSON.stringify(other));
});

test('a recorded pass is found, a failure takes it back and old ones go', async () => {
  const dir = join(folder(), 'ledger');
  let now = Date.now();
  const kept = ledger(dir, () => now);
  const key = proofKey(PROOF);
  assert.equal(await kept.has(key), false);
  await kept.record(key);
  assert.match(readFileSync(join(dir, `${key}.pass`), 'utf8'), /^[0-9]{10}\n$/);
  assert.ok(await kept.has(key));
  now += KEEP_FOR;
  assert.equal(await kept.has(key), false, 'too old');
  now -= KEEP_FOR;
  await kept.forget(key);
  await kept.forget(key);
  assert.equal(await kept.has(key), false);
  for (const work of [kept.has, kept.record, kept.forget]) await assert.rejects(work('../escape'), /not a ledger key/);
  for (let i = 0; i < 5; i++) await kept.record(String(i).padStart(40, '0'));
  await kept.prune(3, KEEP_FOR);
  assert.equal(readdirSync(dir).length, 3);
  now += 60_000;
  await kept.prune(KEEP, 0);
  assert.equal(readdirSync(dir).length, 0);
});

test('the build budget is about half the processor, never none, and never where another holds', () => {
  assert.deepEqual([16, 8, 4, 1].map((logical) => budgetTokens(logical)), [6, 2, 1, 1]);
  assert.deepEqual(['3', '9999', '0', '-2', 'many', ''].map((set) => budgetTokens(16, set)), [3, 256, 6, 6, 6, 6]);
  assert.ok(wantsBudget({}) && wantsBudget({ CI: 'false' }));
  for (const env of [{ CARGO_MAKEFLAGS: '-j' }, { MAKEFLAGS: '-j4' }, { CI: 'true' }]) assert.ok(!wantsBudget(env), JSON.stringify(env));
});

test('a check sets its own variables and gets none a conversation speaks to Faber with', () => {
  const env = checkEnv({ CARGO_MAKEFLAGS: '-j2', CI: null }, [['CI', '1']]);
  assert.deepEqual([env['CARGO_MAKEFLAGS'], env['CI'], env['CLAUDECODE']], ['-j2', '1', null]);
  for (const name of ['FABER_AGENT_TOKEN', 'FABER_AGENT_AUTH', 'FABER_CONVERSATION']) assert.equal(env[name], null, name);
});

test('an agent holds the budget from its start to its end, and what one start sets itself wins', async () => {
  let held = 0;
  const hold = () => (held++, { env: { CARGO_MAKEFLAGS: 'shared' }, release: () => void held-- });
  const ended = Promise.withResolvers<number>();
  const seen: unknown[] = [];
  const spawn = onBudget(async ({ env }) => (seen.push(env), { exited: ended.promise }) as never, hold);
  await spawn({ file: 'x', env: { MINE: '1' } });
  await spawn({ file: 'x', env: { CARGO_MAKEFLAGS: null } });
  assert.deepEqual([seen, held], [[{ CARGO_MAKEFLAGS: 'shared', MINE: '1' }, { CARGO_MAKEFLAGS: null }], 2]);
  ended.resolve(0);
  await new Promise(setImmediate);
  assert.equal(held, 0);
  await assert.rejects(onBudget(() => Promise.reject(new Error('no')), hold)({ file: 'x' }));
  assert.equal(held, 0);
});
