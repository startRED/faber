// The memory scenarios of the screen suite, one after the other, and the failure of any of them at the end.
//
//   node scripts/measure/limits.mjs [--times 3] [--title <words>] <part of a scenario's name> ...
//
// Each limit is in its own scenario. All of them run whatever the first ones say; the table goes to the job's summary too,
// and one passed limit, or a name that no longer finds a scenario, ends with 1, so a job is never green over a number that
// has to be read in its log.
import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

const { values: options, positionals: names } = parseArgs({ allowPositionals: true, options: { times: { type: 'string', default: '1' }, title: { type: 'string', default: 'Memory' } } });
if (!names.length) throw new Error('Which scenarios?');
const lines = [`### ${options.title}`, '', '| Scenario | Held | What it read |', '| --- | --- | --- |'];
let bad = 0;
for (let time = 1; time <= Number(options.times); time += 1) {
  for (const name of names) {
    const { status, stdout, stderr } = spawnSync(process.execPath, [path.join('tests', 'screen', 'run.ts'), name], { encoding: 'utf8', windowsHide: true, maxBuffer: 2 ** 26 });
    console.log(stdout, stderr);
    const held = status === 0 && /^ok /m.test(stdout);
    if (!held) bad += 1;
    const read = [/\[(.*MB.*)\]$/m.exec(stdout)?.[1], !held && (/^FAIL .*\n\s+(.*)$/m.exec(stdout)?.[1] ?? 'it did not run')].filter(Boolean).join('. ');
    lines.push(`| ${name} | ${held ? 'yes' : '**NO**'} | ${read.replaceAll('|', '/')} |`);
  }
}
const table = `${lines.join('\n')}\n\n${bad ? `${bad} did not hold.` : 'All held.'}\n`;
console.log(table);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, table);
process.exit(bad ? 1 : 0);
