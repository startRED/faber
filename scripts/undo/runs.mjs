// node runs.mjs <times> <idle|busy>: runs the copy again and again and counts what failed.
import { spawn, spawnSync } from 'node:child_process';
import os from 'node:os';
const [times, load] = [Number(process.argv[2]), process.argv[3]];
const burners = load === 'busy' ? Array.from({ length: os.cpus().length * 2 }, () => spawn(process.execPath, ['-e', 'for(;;);'], { stdio: 'ignore' })) : [];
const tally = {};
for (let i = 1; i <= times; i += 1) {
  const { stdout } = spawnSync(process.execPath, ['--test', '--test-timeout=480000', 'tests/node/engine/zz_undo.test.ts'], { encoding: 'utf8', maxBuffer: 1 << 28 });
  for (const vendor of ['claude', 'codex']) {
    const failed = new RegExp(`✖ what a turn changed.*\\(${vendor}\\)`).test(stdout);
    const passed = new RegExp(`✔ what a turn changed.*\\(${vendor}\\)`).test(stdout);
    const where = failed ? /zz_undo\.test\.ts:(\d+)/.exec(stdout.split(`WRONG ${vendor}`)[1] ?? '')?.[1] ?? 'time' : passed ? 'pass' : 'none';
    (tally[vendor] ??= {})[where] = (tally[vendor][where] ?? 0) + 1;
    console.log(`run ${i} ${vendor} ${where}`);
  }
  if (/✖/.test(stdout)) console.log(stdout.split('\n').filter((l) => /WRONG|^ {2}|✖/.test(l)).join('\n').slice(0, 14000));
}
for (const one of burners) one.kill();
console.log(`TALLY ${process.env.TREE} ${load} ${JSON.stringify(tally)}`);
