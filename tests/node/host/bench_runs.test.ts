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

/** Runs one of the scripts to its end with only the fake Claude Code to be found. */
async function runScript(name: string, args: (world: string) => string[]): Promise<{ readonly world: string; readonly out: string }> {
  const world = join(FOLDER, name);
  for (const folder of ['home', 'tmp', 'data', 'fake']) mkdirSync(join(world, folder), { recursive: true });
  writeFileSync(join(world, 'fake/use.json'), JSON.stringify({ claude: { file: 'claude/chat.jsonl', any: true } }));
  const child = spawn(process.execPath, [join(ROOT, 'scripts/bench', name), ...args(world)], { env: environment(world, ['claude']), cwd: world, windowsHide: true, timeout: 150_000 });
  let out = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (text) => { out += text; });
  await new Promise((done) => child.once('close', done));
  return { world, out };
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
      const { world, out } = await runScript('week-test.mjs', (dir) => ['--run', '--budget', '50', '--arms', 'layperson-faber', '--only', 'w02-button-and-price,w03-beard-trim', '--vendor', 'claude', '--timeout-secs', '60', '--out', join(dir, 'out')]);
      const [first, second] = JSON.parse(readFileSync(join(world, 'out/week-test-receipt.json'), 'utf8')).armResults[0].rows;
      for (const row of [first, second]) assert.ok(row.error === null && row.incompleteUsage === false && typeof row.costUsd === 'number', out + JSON.stringify(row));
      // The CLI tells the cost of its whole session, and this recording tells the same one again: nothing more was spent.
      assert.ok(spends(first.costUsd) && second.costUsd === 0);
      assert.ok(calls(world).some((call) => call.args.includes('--resume')), 'the second request goes on in the conversation of the first');
    }),
  ]);
});
