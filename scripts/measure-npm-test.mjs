// Times `npm test` as each of six real commits would ask for it: a line is added to the files each one changed.
// Only on the measurement branch.
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync } from 'node:fs';
import { availableParallelism, totalmem } from 'node:os';

const COMMITS = { ordinary: ['599004208', '6bbd418a6', '9cf5cefb7'], central: ['0c8d7d1a8', '5f4390610', '850f8dc5c'] };
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const lines = [`Machine: ${availableParallelism()} cores, ${(totalmem() / 2 ** 30).toFixed(0)} GB.`, '', '| kind | commit | files run | left out | failed | seconds (3 runs) | median |', '|---|---|---|---|---|---|---|'];
const medians = {};
for (const [kind, commits] of Object.entries(COMMITS)) {
  for (const commit of commits) {
    const files = git('show', '--name-only', '--format=', commit).split('\n').filter((f) => /^(src|tests\/node)\/.*\.ts$/.test(f) && existsSync(f));
    const runs = [];
    for (let round = 0; round < 3; round++) {
      for (const file of files) appendFileSync(file, '\n// measured\n');
      const began = Date.now();
      const done = spawnSync(process.execPath, ['scripts/test-changed.mjs', '--base', 'HEAD'], { encoding: 'utf8', maxBuffer: 1 << 28 });
      runs.push((Date.now() - began) / 1000);
      git('checkout', '--', ...files);
      const out = `${done.stdout}${done.stderr}`;
      const ran = /Node tests: (\d+) files ran in \d+ s, (\d+) failed/.exec(out);
      const left = /NOT ALL TESTS RAN: (\d+) of/.exec(out);
      runs.last = { ran: ran?.[1], failed: ran?.[2], left: left?.[1] ?? '0' };
      console.log(`== ${kind} ${commit} run ${round + 1}: ${runs.at(-1).toFixed(1)} s\n${out.split('\n').filter((l) => /^(Chosen|Node tests|Slowest|FAILED|Tests|Every|Only|✖)/.test(l)).join('\n')}`);
    }
    (medians[kind] ??= []).push(median(runs));
    lines.push(`| ${kind} | ${commit} | ${runs.last.ran} | ${runs.last.left} | ${runs.last.failed} | ${runs.map((s) => s.toFixed(0)).join(', ')} | ${median(runs).toFixed(0)} |`);
  }
}
for (const [kind, values] of Object.entries(medians)) lines.push('', `Median of the ${kind} commits: ${median(values).toFixed(0)} s.`);
console.log(`RESULT\n${lines.join('\n')}`);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
