// The screen scenarios, driven over the DevTools port, one at a time (two of this PC's process trees is the limit, and the
// measured ones must run alone). Needs the test screen: `node scripts/ui-suite.mjs` or `vite build --mode test`.
//
//   node tests/screen/run.ts [part of a name] [--app <electron main>] [--exe <program>] [--shard <i/n>] [--list]
//
// `--app` defaults to src/desktop/main.ts; `--exe` drives a program instead (the Rust test build).
import { appendFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { Ctx, root, type Target } from './driver/app.ts';
import type { Scenario } from './driver/helpers.ts';
import { naming } from './driver/processes.ts';
import { Sandbox } from './driver/sandbox.ts';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { app: { type: 'string' }, exe: { type: 'string' }, list: { type: 'boolean' }, shard: { type: 'string' } } });
const filter = positionals.join(' ');
const folder = path.join(import.meta.dirname, 'scenarios');
const all: Scenario[] = [];
for (const file of readdirSync(folder).filter((name) => name.endsWith('.ts')).sort()) {
  all.push(...((await import(pathToFileURL(path.join(folder, file)).href)) as { scenarios: Scenario[] }).scenarios);
}
// A CI job takes every n-th scenario, so the slow ones of one file spread over the jobs.
const [part = 1, parts = 1] = (values.shard ?? '1/1').split('/').map(Number);
if (!(part >= 1 && part <= parts)) throw new Error(`no part ${values.shard}`);
const chosen = all.filter((scenario) => scenario.name.includes(filter)).filter((_, i) => i % parts === part - 1);
if (values.list) {
  console.log(chosen.map((scenario) => scenario.name).join('\n'));
  process.exit(0);
}
const main = values.app ?? 'src/desktop/main.ts';
const target: Target = values.exe ? { kind: 'program', file: path.resolve(values.exe) } : { kind: 'electron', main };
const shots = path.join(root, '.faber/verify/screen/shots');
let failed = 0;
async function attempt(scenario: Scenario): Promise<{ error: string; notes: string[] }> {
  const ctx = new Ctx(target, shots);
  const name = scenario.name.replace(/[^\w-]+/g, '-').slice(0, 80);
  let error = '';
  try {
    await scenario.run(ctx);
  } catch (thrown) {
    error = [(thrown as Error).message, ctx.diagnosis()].filter(Boolean).join('\n');
    await ctx.failureShot(name);
  }
  const audit = await ctx.finish();
  if (audit.length) error = [error, `audit: ${audit.join('; ')}`].filter(Boolean).join('\n');
  return { error, notes: ctx.notes };
}

for (const scenario of chosen) {
  const started = Date.now();
  if (process.env.FABER_ASKED) appendFileSync(process.env.FABER_ASKED, `# ${scenario.name}\n`);
  let { error, notes } = await attempt(scenario);
  // A motion sentinel whose sampling lost frames runs once more, as the Rust suite ran it (testkit/src/screen/mod.rs).
  // Twice is a failure here; the Rust suite set it aside instead.
  if (scenario.name.startsWith('sentinel:') && error.startsWith('infrastructure:')) {
    const first = error.split('\n')[0]!;
    ({ error, notes } = await attempt(scenario));
    notes.push(`run again after: ${first}`);
  }
  if (process.env.FABER_ASKED) appendFileSync(process.env.FABER_ASKED, `= ${error ? 'FAIL' : 'ok'}\n`);
  if (error) failed++;
  const seconds = Math.round((Date.now() - started) / 1000);
  console.log(`${error ? 'FAIL' : 'ok  '}  screen  ${scenario.name} (${seconds} s)${notes.length ? ` [${notes.join(', ')}]` : ''}${error ? `\n        ${error}` : ''}`);
}
// Each scenario's audit follows the processes it saw start. This looks once more, when the run is over, at every process
// of the PC: none may still name a sandbox of this run or the app's entry. A window belongs to a process, so none is left
// either.
const traces = [...Sandbox.roots, ...(target.kind === 'electron' ? [path.resolve(root, target.main)] : [target.file])];
let left = await naming(traces);
for (const deadline = Date.now() + 15_000; left.length && Date.now() < deadline; left = await naming(traces)) await sleep(500);
if (left.length) {
  failed++;
  console.log(`FAIL  screen  after the run nothing of it is left on the PC\n        still running: ${left.map((p) => `${p.name}#${p.pid}`).join(', ')}`);
}
console.log(chosen.length ? `${chosen.length - failed} passed, ${failed} failed` : 'No scenario has this in its name. Nothing ran.');
process.exitCode = chosen.length && !failed ? 0 : 1;
