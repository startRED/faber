// The retirement of the Rust engine must change nothing of the app: the last comparisons of the two engines run on the
// commit before it, and stand for the one after it only while src/, ui/ and native/ are byte for byte the same.
//
//   node scripts/retire-check.mjs <the last commit with the Rust> [the commit without it, HEAD]
//
// Exit 1 and the files when something there differs.
import { execFileSync } from 'node:child_process';

const [before, after = 'HEAD'] = process.argv.slice(2);
if (!before) {
  console.error('usage: node scripts/retire-check.mjs <before> [after]');
  process.exit(64);
}
const changed = execFileSync('git', ['diff', '--name-status', '--no-renames', before, after, '--', 'src', 'ui', 'native'], { encoding: 'utf8', windowsHide: true }).trim();
if (changed) {
  console.error(`The retirement changes the app:\n${changed}`);
  process.exit(1);
}
console.log(`src/, ui/ and native/ are the same in ${before} and ${after}.`);
