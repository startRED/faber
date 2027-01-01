// `npm run proof`: the proofs of a change before it is committed, with no Rust compiled. What shares nothing runs side by
// side and says its seconds; then the tests of what changed, which name their slowest and what they left out.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { filesNow, remember } from './landing/proved.mjs';
import { proof, prove, QUICK } from './ship.mjs';
import { PARTIAL } from './test-changed.mjs';

const root = resolve(import.meta.dirname, '..');
const began = Date.now();
const files = filesNow(root);
const quick = [...QUICK, ['node', 'scripts/landing/lanes.mjs'], ['node', 'scripts/shown-texts.mjs']];
const passed = await prove(quick, (args) => proof(args, root, process.env));
// Read as well as shown: a run that left tests out must not end as "passed".
const tests = passed ? spawnSync(process.execPath, ['scripts/test-changed.mjs'], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20, windowsHide: true }) : null;
if (tests) process.stdout.write(`${tests.stdout}${tests.stderr}`);
const tested = tests?.status === 0;
const partial = tested && tests.stdout.includes(PARTIAL);
console.log(`Proof: ${!tested ? 'failed' : partial ? `passed in part, ${PARTIAL}` : 'passed'} in ${((Date.now() - began) / 1000).toFixed(0)} s`);
// A file changed meanwhile was not in every proof.
if (tested && filesNow(root).tree === files.tree) remember(root, files);
process.exitCode = tested ? 0 : 1;
