// The verifier with real programs, which the unit tests never start: node tests/node/projects/verify_proof.ts <empty folder>.
// It runs small Node checks in a throwaway folder under it: a pass, a failure, a secret, what a check leaves running, a
// deadline, a stop, a memory cap, and command lines that would need a shell.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { systemClock } from '../../../src/lib/clock.ts';
import { processes } from '../../../src/native/index.ts';
import { ok, onDisk, realRunner, text, type Verifier, verifier } from '../../../src/projects/verify.ts';
import type { VerifyOutcome } from '../../../src/shared/projects.ts';

const under = process.argv[2] ?? assert.fail('name an empty folder');
mkdirSync(under, { recursive: true });
const root = mkdtempSync(join(under, 'verify-'));
const runner = realRunner(systemClock);
let made = 0;
const folder = (files: Record<string, string>): string => {
  const dir = join(root, `f${(made += 1)}`);
  mkdirSync(dir);
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);
  return dir;
};
const verify = (v: Verifier, dir: string, ...commands: string[]): Promise<VerifyOutcome> =>
  v.start({ folder: dir, owner: 'proof', level: 'full', request: async () => ({ folder: dir, level: 'full', commands }) });
const verdicts = (o: VerifyOutcome): string[] => o.checks.map((c) => c.verdict);
/** The process whose number a check wrote is gone. Its job was empty when the verify answered; Windows still lists a process
 * that ended for some tens of milliseconds, so it has one second, far less than the minute the child would live. */
const gone = async (dir: string): Promise<void> => {
  const pid = Number(readFileSync(join(dir, 'child.pid'), 'utf8'));
  assert.ok(pid > 0);
  for (const end = Date.now() + 1_000; ; await wait(10)) {
    if (!(await processes()).some((p) => p.pid === pid)) return;
    assert.ok(Date.now() < end, `process ${pid} still runs`);
  }
};
const written = async (path: string): Promise<void> => {
  for (let i = 0; i < 200 && !existsSync(path); i += 1) await wait(50);
  assert.ok(existsSync(path), `${path} never came`);
};
const CHILD = "require('fs').writeFileSync('child.pid', String(process.pid));setTimeout(() => {}, 60000);";
const SPAWN = "const c = require('child_process').spawn(process.execPath, ['child.cjs'], { stdio: 'inherit', windowsHide: true });";

const cases: [string, () => Promise<void>][] = [
  ['a check that passes and one that fails, with its log', async () => {
    const dir = folder({ 'good.cjs': "console.log('fine')", 'bad.cjs': "console.log('expected 30, got 29'); process.exit(3)" });
    const out = await verify(verifier({ runner, clock: systemClock, ...onDisk(join(root, 'data', 'journal.jsonl')) }), dir, 'node good.cjs', 'node bad.cjs');
    assert.deepEqual(verdicts(out), ['passed', 'failed']);
    assert.ok(!ok(out));
    assert.match(text(out), /1 failed, 1 passed[^]*FAILED node bad\.cjs[^]*expected 30, got 29/);
    assert.match(readFileSync(join(dir, out.log ?? ''), 'utf8'), /== node good\.cjs: exit 0/);
  }],
  ['a printed secret never reaches the answer', async () => {
    const secret = `ghp_${'a1B2c3D4e5'.repeat(4).slice(0, 36)}`;
    const dir = folder({ 'leak.cjs': `console.log('token ' + ${JSON.stringify(secret)}); process.exit(1)` });
    const said = text(await verify(verifier({ runner, clock: systemClock }), dir, 'node leak.cjs'));
    assert.ok(!said.includes(secret) && /withheld/.test(said), said);
  }],
  ['what a check left running is gone when the verify returns', async () => {
    const dir = folder({ 'child.cjs': CHILD, 'check.cjs': `${SPAWN} c.unref(); const t = setInterval(() => { if (require('fs').existsSync('child.pid')) process.exit(0); }, 20);` });
    const v = verifier({ runner, clock: systemClock });
    const start = Date.now();
    const out = await verify(v, dir, 'node check.cjs');
    assert.deepEqual(verdicts(out), ['passed']);
    assert.ok(Date.now() - start < 30_000);
    await gone(dir);
    assert.ok(!v.busy(dir) && !v.activeIn(dir));
  }],
  ['a check past its deadline is ended with everything it started, and is not a pass', async () => {
    const dir = folder({ 'child.cjs': CHILD, 'check.cjs': `${SPAWN} setTimeout(() => {}, 60000);` });
    const out = await verify(verifier({ runner, clock: systemClock, deadline: 4_000 }), dir, 'node check.cjs');
    assert.deepEqual(verdicts(out), ['notFinished']);
    assert.ok(!ok(out));
    await gone(dir);
  }],
  ['a stop ends the check and everything it started', async () => {
    const dir = folder({ 'child.cjs': CHILD, 'check.cjs': `${SPAWN} setTimeout(() => {}, 60000);` });
    const v = verifier({ runner, clock: systemClock });
    const run = verify(v, dir, 'node check.cjs', 'node check.cjs');
    await written(join(dir, 'child.pid'));
    assert.ok(!v.stop(dir, 'another') && v.stop(dir, 'proof'));
    const out = await run;
    assert.equal(out.reason, 'reason.verify.stopped');
    assert.ok(!ok(out));
    await gone(dir);
  }],
  ['a check past its memory cap fails, and tells its peak', async () => {
    const dir = folder({ 'eat.cjs': 'Buffer.alloc(600 * 1024 * 1024, 1)' });
    const eat = async (memory?: number) => {
      const started = await runner.start({ program: 'node', args: ['eat.cjs'], cwd: dir, env: [], memory });
      const code = await started.exit;
      return { code, peak: started.peak?.() ?? 0 };
    };
    const free = await eat();
    assert.equal(free.code, 0);
    assert.ok(free.peak >= 600 << 20, String(free.peak));
    const capped = await eat(300 << 20);
    assert.notEqual(capped.code, 0);
    assert.ok(capped.peak >= 300 << 20, String(capped.peak));
  }],
  ['no command line reaches a shell', async () => {
    const dir = folder({ 'good.cjs': "console.log('fine')" });
    const lines = ['node good.cjs && node -e process.exit(0) > made.txt', 'cmd /c echo hi', 'node good.cjs | node good.cjs'];
    const out = await verify(verifier({ runner, clock: systemClock }), dir, ...lines);
    assert.ok(out.checks.every((c) => c.verdict !== 'passed'), JSON.stringify(out));
    assert.ok(!ok(out) && !existsSync(join(dir, 'made.txt')));
  }],
];

let broken = 0;
for (const [name, run] of cases) {
  try {
    await run();
    console.log(`ok   ${name}`);
  } catch (e) {
    broken += 1;
    console.log(`FAIL ${name}\n${e instanceof Error ? e.stack : String(e)}`);
  }
}
rmSync(root, { recursive: true, force: true, maxRetries: 10 });
process.exitCode = broken ? 1 : 0;
