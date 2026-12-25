// Differential fuzzing of the permission checks: the same requests to the Rust engine and to this one.
//
//   node tests/node/store/fuzz/run.mjs [full|ask|shell|files] [count | file of requests, one a line] [seed]
//
// Everything happens in FABER_FUZZ_WORLD (default F:/wt/ts-tmp/permissions/fz).
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { askRust, environment } from './engine.mjs';
import { maker } from './cases.mjs';

const [mode = 'full', count = '2000', seed = '1'] = process.argv.slice(2);
const world = path.resolve(process.env.FABER_FUZZ_WORLD ?? 'F:/wt/ts-tmp/permissions/fz');
mkdirSync(world, { recursive: true });
const fakeCli = process.env.FABER_FAKE_CLI ?? 'F:/wt/ts-refbin/fake-cli.exe';
const make = maker(world, Number(seed));
const TOOL = 'mcp__x__do';
// Half of a surrogate pair never reaches the Rust checks: its reader of messages refuses the line.
const whole = (value) => {
  if (typeof value === 'string') return value.toWellFormed();
  if (Array.isArray(value)) return value.map(whole);
  return value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key.toWellFormed(), whole(inner)])) : value;
};
const given = Number.isNaN(Number(count)) ? readFileSync(count, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : null;
const cases = given ?? Array.from({ length: Number(count) }, (_, i) => whole(mode === 'files' ? make.file() : mode === 'shell' ? make.shell(i % 2 ? 'Bash' : 'PowerShell') : { tool: TOOL, input: make.request() }));

for (const name of Object.keys(process.env)) delete process.env[name];
Object.assign(process.env, environment(world));
process.chdir(world);
const may = await import('../../../../src/store/permissions.ts');
const { judge, layOut } = await import('./world.ts');
const { stricter } = await import('./stricter.ts');
layOut(world);
const codex = path.join(world, 'bin/codex.exe');
if (!existsSync(codex)) copyFileSync(fakeCli, codex);
const { findCli } = await import('../../../../src/store/cli.ts');
const { realOr } = await import('../../../../src/store/permissions/disk.ts');
const data = realOr(path.join(world, 'data'));
may.connectStoreRoots({ dataRoots: () => [data], profileDataRoots: () => [data], externalDataRoots: () => [] });
const cwd = await may.checkedFolder(path.join(world, 'work'));
const variable = (name) => process.env[name] ?? null;

/** What this engine answers: `data`, `refused`, `allow`, `noSandbox` or the command it puts in the sandbox. */
async function ours({ tool, input }) {
  const answer = await judge(mode, tool, input, cwd, variable);
  if (mode !== 'shell' || answer !== 'allow') return answer;
  const updated = await may.guardedInput({ root: cwd, mode: 'ask', tool, input, sandbox: { command: codex, prefix: [] }, resolve: findCli });
  return updated ? sandboxed(updated) : 'noSandbox';
}
const sandboxed = (input) => JSON.stringify(input, Object.keys(input).sort()).replace(/faber-[0-9a-f]{32}/g, 'faber-id');
/** The same words for the engine's answer. */
function theirs(answer) {
  if (!answer) return 'none';
  if (answer.behavior === 'allow') return mode === 'shell' ? sandboxed(answer.updatedInput) : 'allow';
  if (/protected notes or data folder/.test(answer.message)) return 'data';
  return /data-folder sandbox is unavailable/.test(answer.message) ? 'noSandbox' : 'refused';
}

const from = Date.now();
const rust = (await askRust(world, mode === 'full' ? 'dontAsk' : 'ask', cwd, cases, { tools: [TOOL, 'Bash', 'PowerShell'], aside: mode === 'files' })).map(theirs);
const between = Date.now();
const tally = {};
const differ = [];
/** How many were refused only here, by the rule that does it (`stricter.ts`). */
const refused = {};
const explained = [];
for (const [i, one] of cases.entries()) {
  const mine = await ours(one);
  tally[rust[i]?.slice(0, 9)] = (tally[rust[i]?.slice(0, 9)] ?? 0) + 1;
  if (mine === rust[i]) continue;
  const why = stricter({ ...one, rust: rust[i], ours: mine });
  if (why === null) differ.push({ input: one.input, tool: one.tool, rust: rust[i], ours: mine });
  else {
    refused[why] = (refused[why] ?? 0) + 1;
    explained.push(JSON.stringify([why, rust[i].slice(0, 9), mine, one.tool, one.input]));
  }
}
console.log(JSON.stringify({ mode, count: cases.length, differ: differ.length, rustMs: between - from, oursMs: Date.now() - between, tally, stricter: refused }));
writeFileSync(path.join(world, `answers-${mode}.jsonl`), cases.map((one, i) => JSON.stringify([one.tool, one.input, rust[i]])).join('\n'));
writeFileSync(path.join(world, `differ-${mode}.json`), differ.map((one) => JSON.stringify(one)).join('\n'));
writeFileSync(path.join(world, `stricter-${mode}.jsonl`), explained.join('\n'));
