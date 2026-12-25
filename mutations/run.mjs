// Takes each fix out in turn and runs the tests that should notice. One part of `parts`; ends with an error when one goes unnoticed.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const [part, parts] = process.argv.slice(2).map(Number);
const all = JSON.parse(readFileSync('mutations/list.json', 'utf8')).filter((_, i) => i % parts === part - 1);
const run = (tests) => {
  const { status, stdout } = spawnSync(process.execPath, ['--test', '--test-timeout=60000', '--test-reporter=spec', ...tests.map((t) => `tests/node/${t}.test.ts`)], { encoding: 'utf8', maxBuffer: 1 << 28 });
  return { status, failed: [...new Set(stdout.split('\n').filter((l) => l.startsWith('✖') && !l.includes('failing tests')).map((l) => l.slice(2, 120)))] };
};
const base = run([...new Set(all.flatMap(({ tests }) => tests))]);
console.log(`BASE ${base.status} ${base.failed.join('; ')}`);
let bad = base.status === 0 ? 0 : 1;
for (const { name, file, tests, ...texts } of all) {
  const path = `src/${file}`;
  const was = readFileSync(path, 'utf8');
  // The hosted checkout may have Windows line ends.
  const [old, other] = [texts.old, texts.new].map((text) => (was.includes('\r\n') ? text.replaceAll('\n', '\r\n') : text));
  if (was.split(old).length !== 2) {
    bad += 1;
    console.log(`NOMATCH ${name}`);
    continue;
  }
  writeFileSync(path, was.split(old).join(other));
  const { status, failed } = run(tests);
  writeFileSync(path, was);
  if (status === 0) bad += 1;
  console.log(`${status === 0 ? 'SURVIVED' : 'caught'} ${name} | ${failed.join('; ').slice(0, 200)}`);
}
process.exitCode = bad > 0 ? 1 : 0;
