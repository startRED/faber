// `npm run proof`: the proofs of a change before it is committed, with no Rust compiled. What shares nothing runs side by
// side and says its seconds; then the tests of what changed, which name their slowest.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { proof, prove, QUICK } from './ship.mjs';

const root = resolve(import.meta.dirname, '..');
const began = Date.now();
const quick = [...QUICK, ['node', 'scripts/lanes.mjs'], ['node', 'scripts/shown-texts.mjs']];
const passed = await prove(quick, (args) => proof(args, root, process.env));
const tested = passed && spawnSync(process.execPath, ['scripts/test-changed.mjs'], { cwd: root, stdio: 'inherit', windowsHide: true }).status === 0;
console.log(`Proof: ${tested ? 'passed' : 'failed'} in ${((Date.now() - began) / 1000).toFixed(0)} s`);
process.exitCode = tested ? 0 : 1;
