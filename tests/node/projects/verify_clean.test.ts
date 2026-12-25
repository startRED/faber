// What a check prints on its way to the log and to the agent: no secret passes, whatever the size of the pieces it comes in,
// and what is no secret passes unchanged.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { testClock } from '../../../src/lib/clock.ts';
import { hasSecret } from '../../../src/projects/project/proof.ts';
import { clean, Cleaner, type RunJobs } from '../../../src/projects/verify/clean.ts';
import { noLog, openLog } from '../../../src/projects/verify/log.ts';
import { check } from '../../../src/projects/verify/run.ts';
import { shorten } from '../../../src/projects/verify/shorten.ts';
import { JOBS } from '../../../src/worker/jobs.ts';
import { temporaryFolder } from '../temp.ts';
import { ended, printed, silent } from './verify_support.ts';

const base = temporaryFolder('verify-clean');
let made = 0;
const folder = (): string => {
  const path = join(base, `f${made++}`);
  mkdirSync(path);
  return path;
};
const TOKEN = `ghp_${'a1'.repeat(18)}`;
const KEY = `-----BEGIN PRIVATE KEY-----\n${`${'k'.repeat(64)}\n`.repeat(30)}-----END PRIVATE KEY-----\n`;
const never = new AbortController().signal;

/** The text cleaned in pieces of `size` bytes, each scan answered a moment later, as a worker does. */
const inPieces = async (text: string, size: number, run?: () => void): Promise<string> => {
  const out: Uint8Array[] = [];
  const jobs = { run: async (name: 'cleanPart', ...args: Parameters<(typeof JOBS)['cleanPart']>) => (run?.(), await new Promise((go) => setImmediate(go)), JOBS[name](...args)) } as unknown as RunJobs;
  const cleaner = new Cleaner(async (bytes) => void out.push(Uint8Array.from(bytes)), jobs);
  const bytes = Buffer.from(text);
  for (let at = 0; at < bytes.length; at += size) await cleaner.push(bytes.subarray(at, at + size));
  await cleaner.end();
  return Buffer.concat(out).toString();
};

test('a secret is withheld with its line and the rest stays as printed, in pieces of any size', async () => {
  const text = `café ok\r\n\x1b[32mtoken\x1b[0m gh\x1b[1mp_${'a1'.repeat(18)}\nnext\n${KEY}after\nlast ${TOKEN}`;
  const want = 'café ok\r\n[line withheld: it looks like a secret]\nnext\n' + '[line withheld: it looks like a secret]\n'.repeat(32) + 'after\n[line withheld: it looks like a secret]';
  for (const size of [1, 7, 100, 1 << 20]) assert.equal(await inPieces(text, size), want, String(size));
  const plain = `${'a line of a build\n'.repeat(20_000)}no end`;
  assert.equal(await inPieces(plain, 65_536), plain);
  assert.equal(await clean(text), want);
});

test('a line too long for one scan is never cut inside a secret', async () => {
  for (const before of [65_536 - 20, 65_536 - 1024 - 10, 200_000]) {
    const said = await inPieces(`${'x'.repeat(before)} ${TOKEN} ${'y'.repeat(100_000)}\nnext\n`, 30_000);
    for (const half of [TOKEN, TOKEN.slice(0, 20), TOKEN.slice(20)]) assert.ok(!said.includes(half), `${before}`);
    assert.ok(said.endsWith('[line withheld: it looks like a secret]\nnext\n'));
  }
  const long = `${'z'.repeat(300_000)}\nnext\n`;
  assert.equal(await inPieces(long, 50_000), long);
  // A key on one long line begins in a part that is left out: what follows it is still inside.
  const key = await inPieces(`${TOKEN}${'x'.repeat(70_000)}-----BEGIN PRIVATE KEY-----\nkkkk\n-----END PRIVATE KEY-----\nafter\n`, 70_000);
  assert.ok(!key.includes('kkkk') && key.endsWith('\nafter\n'), key.slice(-200));
});

test('a long line is read once, not again from each of its letters', () => {
  const began = performance.now();
  for (const line of ['x', 'x-', 'key', 'a.b:', '://a:', 'bearer ']) assert.ok(!hasSecret(line.repeat(65_536 / line.length)), line);
  for (const line of ['password=', 'password: ab ', 'eyJ', 'sk-', 'npm_a', 'cookie: a', 'AKIA', '://a:b', '://', 'authorization: bearer ', '-----BEGIN ', 'xox', 'token:"', '=a.'])
    hasSecret(line.repeat(65_536 / line.length));
  // Milliseconds; from every letter it took more than 15 seconds.
  assert.ok(performance.now() - began < 5000);
});

test('a part that could not be scanned is kept by nobody', async () => {
  const out: string[] = [];
  const jobs = { run: () => Promise.reject(new Error('the worker ended')) } as unknown as RunJobs;
  const cleaner = new Cleaner(async (bytes) => void out.push(Buffer.from(bytes).toString()), jobs);
  await cleaner.push(Buffer.from(`${TOKEN}\n`.repeat(1000)));
  await cleaner.end();
  assert.match(out.join(''), /^\[\d+ bytes withheld: they could not be scanned for secrets\]\n$/);
});

test('large parts are scanned in the worker and small ones on the spot', async () => {
  let asked = 0;
  await inPieces('small\n', 10, () => (asked += 1));
  assert.equal(asked, 0);
  await inPieces('a line\n'.repeat(10_000), 65_536, () => (asked += 1));
  assert.ok(asked > 0);
});

test('a password in an address and what a request signs in with are secrets, and an ordinary address is not', () => {
  for (const said of [
    'DATABASE_URL=postgres://u:password@host', 'redis://:hunter2@localhost:6379/0', 'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.e30.x', "curl -H 'authorization: Basic dXNlcjpwYXNz'",
    'bearer abc123def456',
  ])
    assert.ok(hasSecret(said), said);
  for (const said of ['http://localhost:5173/@vite/client', 'https://user@host/path', 'git@github.com:a/b.git', 'Bearer authentication is on', 'https://example.org:8080/a?b=c@d', 'Authorization: missing'])
    assert.ok(!hasSecret(said), said);
});

test('the tokens of services, and a value whose name says it is a secret, are withheld', () => {
  const x = (n: number): string => 'aB3dE5fG7h'.repeat(9).slice(0, n);
  for (const said of [
    `sk-ant-api03-${x(40)}`, `sk-${x(40)}`, `sk_live_${x(24)}`, `AIza${x(35)}`, `xoxb-1234567890-${x(20)}`, `npm_${x(36)}`, `pypi-${x(40)}`, `hf_${x(34)}`, `ghu_${x(36)}`,
    `ghr_${x(36)}`, `got eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.${x(20)}`, `x-api-key: ${x(20)}`, `Set-Cookie: sid=${x(20)}; Path=/`, `https://${x(30)}@example.org/a.git`,
    `GET /a?access_token=${x(20)}`, 'DB_PASSWORD=correcthorse', `aws_secret_access_key=${x(40)}`, 'postgres://user:pa/ss@host/db', `Authorization: Bearer ${'abcdefgh'.repeat(3)}`,
    '-----BEGIN PGP PRIVATE KEY BLOCK-----', '-----BEGIN EC PRIVATE KEY-----', 'PuTTY-User-Key-File-3: ssh-ed25519', `AKIA is the prefix of AKIA${'A1B2'.repeat(4)}`, '{"password": "hunter22"}',
    'secret = "s3cr3t-value"',
  ])
    assert.ok(hasSecret(said), said);
  for (const said of [
    "src/a.ts(3,5): error TS2322: Type 'string' is not assignable to type 'Token'.", 'const password = req.body.password;', 'password: string', 'token=$TOKEN', 'GITHUB_TOKEN=${{ secrets.TOKEN }}',
    'error: unexpected token: Identifier', 'Unexpected token (12:34)', 'tokens: 123456789', 'npm_config_registry_and_a_long_name_here', 'sk-learn-something-long-enough-here', 'a task-3f2a9c81d0e4b7a6f5c2 ran',
    'http://localhost:5173/@vite/client', 'https://registry.npmjs.org:443/@scope/pkg', 'password=****************', 'test secret rotation ... ok', 'missing api key: set OPENAI_API_KEY', 'key: 12345678',
    'commit 3f2a9c81d0e4b7a6f5c23f2a9c81d0e4b7a6f5c2', 'ssh://git@github.com/a/b.git',
  ])
    assert.ok(!hasSecret(said), said);
});

test('output in UTF-16 holds no secret either, in both byte orders', async () => {
  const text = `ok 1\n${TOKEN}\nok 2\n${KEY}ok 3\n`;
  for (const bytes of [Buffer.from(text, 'utf16le'), Buffer.from(text, 'utf16le').swap16()]) {
    for (const size of [1, 700, 1 << 20]) {
      const out: Uint8Array[] = [];
      const cleaner = new Cleaner(async (part) => void out.push(Uint8Array.from(part)));
      for (let at = 0; at < bytes.length; at += size) await cleaner.push(bytes.subarray(at, at + size));
      await cleaner.end();
      const said = Buffer.concat(out).toString('latin1').replaceAll('\0', '');
      assert.ok(!said.includes(TOKEN) && !said.includes('kkkk'), said);
      for (const line of ['ok 1', 'ok 2', 'ok 3']) assert.ok(said.includes(line), line);
    }
  }
});

test("neither the log of a check nor what the agent reads holds a printed secret, nor the log of the agent's own test run", async () => {
  const dir = folder();
  const { log, at = '' } = await openLog(dir, '1-full.log');
  const secret = `postgres://u:password@host and ${TOKEN}`;
  const runner = { start: async () => ({ stdout: printed('ok 1\nDATABASE_URL=post', `gres://u:password@host ${TOKEN}`, `\n${KEY}`, 'end'), stderr: printed(`Authorization: Bearer eyJ0.${'a'.repeat(30)}\n`), exit: Promise.resolve(1), stop: () => {} }) };
  const ran = await ended(testClock(), check(runner, { program: 'x', args: [], cwd: dir, env: [] }, log, { deadline: 1000, clock: testClock(), stop: never }));
  await log.close();
  for (const text of [ran.output, readFileSync(join(dir, at), 'utf8')]) {
    assert.ok(!/password|ghp_|kkk|eyJ0/.test(text), text);
    assert.ok(text.includes('ok 1\n') && text.includes('end'));
  }
  const many = Array.from({ length: 60 }, (_, n) => `test case_${n} ... ok\n`).join('');
  const short = await shorten({ command: 'cargo test', stdout: `running 60 tests\n${secret}\n${many}\ntest result: ok. 60 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out\n`, exit: 0 }, dir, 7);
  assert.ok(short !== undefined);
  const whole = readFileSync(join(dir, '.faber/verify/7-run.log'), 'utf8');
  assert.ok(!/password|ghp_/.test(whole) && whole.includes('case_59'));
});

test('a check out of time still tells the words of its last, unfinished line', async () => {
  const clock = testClock();
  const stdout = (async function* () {
    yield Buffer.from('waiting for the port');
    yield* { [Symbol.asyncIterator]: () => silent()[Symbol.asyncIterator]() };
  })();
  const runner = { start: async () => ({ stdout, stderr: printed(), exit: new Promise<null>(() => {}), stop: () => {} }) };
  const ran = await ended(clock, check(runner, { program: 'x', args: [], cwd: '.', env: [] }, noLog, { deadline: 1000, clock, stop: never }));
  assert.deepEqual([ran.timedOut, ran.output], [true, 'waiting for the port']);
});
