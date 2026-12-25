// The evaluations a person starts by hand reach Faber through the engine of these sources. Each one runs whole here, in the
// comparator's small environment with its fake CLI, so a change of a command or of a saved name shows before a paid run does.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { calls, environment, ROOT } from '../../../scripts/compare/engine.mjs';
import { temporaryFolder } from '../temp.ts';

const FOLDER = temporaryFolder('bench-runs');
after(() => rm(FOLDER, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }));

/** A stand-in that also calls Faber's tools, writes files and commits. */
const WORKS = join(import.meta.dirname, 'support/claude_that_works.mjs');

/** Runs one of the scripts to its end with only the fake Claude Code to be found, or the stand-in that `works`. */
async function runScript(name: string, args: (world: string) => string[], works?: string): Promise<{ readonly world: string; readonly out: string; readonly code: number | null }> {
  const world = join(FOLDER, `${name}${works ?? ''}`);
  for (const folder of ['home', 'tmp', 'data', 'fake']) mkdirSync(join(world, folder), { recursive: true });
  writeFileSync(join(world, 'fake/use.json'), JSON.stringify({ claude: { file: 'claude/chat.jsonl', any: true } }));
  const env = { ...environment(world, ['claude']), ...(works !== undefined && { FABER_CLI_CLAUDE: JSON.stringify({ command: process.execPath, prefix: [WORKS, world, 'claude'] }) }) };
  const child = spawn(process.execPath, [join(ROOT, 'scripts/bench', name), ...args(world)], { env, cwd: world, windowsHide: true, timeout: 150_000 });
  let out = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (text) => { out += text; });
  const code = await new Promise<number | null>((done) => child.once('close', done));
  return { world, out, code };
}
/** A reply of the fake: it answered, changed nothing and spent what its recording says. */
const spends = (cost: unknown): boolean => typeof cost === 'number' && cost > 0 && cost < 0.1;

test('the done-gate and week evaluations run their Faber side on this engine', { concurrency: true }, async (t) => {
  await Promise.all([
    t.test('done gate', async () => {
      const { world, out } = await runScript('done-gate.mjs', (dir) => ['--run', '--mode', 'faber', '--only', '01-fee-overflow', '--timeout-secs', '60', '--out', join(dir, 'out')]);
      const [row] = JSON.parse(readFileSync(join(world, 'out/results.json'), 'utf8')).faberRows;
      assert.deepEqual([row.exit, row.error, row.turns, row.claimedDone, row.proofPass], [0, null, 1, false, false], out);
      assert.ok(spends(row.costUsd) && /blue/.test(row.replyTail), JSON.stringify(row));
    }),
    t.test('week', async () => {
      const { world, out } = await runScript('week-test.mjs', (dir) => ['--run', '--budget', '50', '--arms', 'layperson-faber', '--only', 'w02-button-and-price,w03-beard-trim', '--vendor', 'auto', '--timeout-secs', '60', '--out', join(dir, 'out')]);
      const [first, second] = JSON.parse(readFileSync(join(world, 'out/week-test-receipt.json'), 'utf8')).armResults[0].rows;
      for (const row of [first, second]) assert.ok(row.error === null && row.incompleteUsage === false && typeof row.costUsd === 'number', out + JSON.stringify(row));
      // The CLI tells the cost of its whole session, and this recording tells the same one again: nothing more was spent.
      assert.ok(spends(first.costUsd) && second.costUsd === 0);
      assert.ok(calls(world).some((call) => call.args.includes('--resume')), 'the second request goes on in the conversation of the first');
    }),
  ]);
});

test('the light benchmark, the router evaluation and the probes of a project\'s agent run whole on this engine', { concurrency: 2 }, async (t) => {
  await Promise.all([
    t.test('light benchmark: Auto against the plain CLI, both proved and judged blind', async () => {
      const { world, out } = await runScript('light.mjs', (dir) => ['--only', 'fix-invoice', '--timeout-secs', '100', '--dir', dir, '--run-id', 'r1'], '');
      const { rows: [row], spent } = JSON.parse(readFileSync(join(world, 'r1/results.json'), 'utf8'));
      assert.deepEqual([row.faber.ok, row.faber.authors, row.plain.ok, row.winner, row.judge.independent], [true, ['claude'], true, 'faber', false], out);
      // Each side's proof read the folder that side wrote in, not the other's.
      for (const [side, total] of [['faber', 0], ['plain', 1]] as const) assert.match(readFileSync(join(row[side].folder, 'invoice.mjs'), 'utf8'), new RegExp(`=> ${total};`));
      assert.ok(spent.length === 3 && spent.every((usd: unknown) => typeof usd === 'number' && usd > 0), JSON.stringify(spent));
    }),
    t.test('router evaluation', async () => {
      const { out, code } = await runScript('route-eval.mjs', () => ['--effort', 'low', '--vendor', 'claude']);
      assert.equal(code, 0, out);
      assert.match(out, /^\| claude-[a-z0-9-]+ \| low \| 100% \|/m);
    }),
    ...(['start', 'task', 'wait'] as const).map((probe) => t.test(`probe: ${probe}`, async () => {
      const { out, code } = await runScript('selfdev.mjs', (dir) => [probe, '--dir', dir], probe);
      assert.equal(code, 0, out);
    })),
  ]);
});
