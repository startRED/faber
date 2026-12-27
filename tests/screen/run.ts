// The screen scenarios, driven over the DevTools port, one at a time (two of this PC's process trees is the limit, and the
// measured ones must run alone). Needs the test screen: `node scripts/ui-suite.mjs` or `vite build --mode test`.
//
//   node tests/screen/run.ts [part of a name] [--app <electron main>] [--exe <program>] [--shard <i/n>] [--list]
//
// `--app` defaults to src/desktop/main.ts; `--exe` drives a program instead (the Rust test build).
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { MOST, notice } from '../../scripts/second-try.mjs';
import { quarantine, tolerated } from '../../scripts/ui-suite.mjs';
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
const lenient = tolerated(process.env);
const listed = lenient ? quarantine(readFileSync(path.join(root, 'tests/quarantine.txt'), 'utf8')) : new Set<string>();
/** Seconds the slow ones took on a hosted machine (2026-12-27), by the start of their names; any other takes about 5. A name that
 * changed only makes the parts less even. */
const SLOW: [string, number][] = [
  ['reply media plays', 151], ['visual answers: one open frame', 110], ['terminal tab: a real shell', 72], ['homes: idle life', 56],
  ['projects waits: a closed deadline', 55], ['sentinel: the main screens keep', 51], ['sentinel: panels move', 51],
  ['sentinel: the native select', 46], ['a long answer streaming', 43], ['a new project session shows', 35], ['performance baseline', 32],
  ['reading: a real', 27], ['with no CLI running', 27], ['what opens over the top bar', 25], ['conversation changes: thirty', 24],
  ['draft attachments: committed', 22], ['thread: opening a step', 21], ['a chat thread with a tool card', 19], ['browser pane: native', 18],
  ['browser pane: every action', 17], ['C5.4', 16], ['local media plays', 15], ['show view: the drawings', 15], ['streaming: a long reply', 15],
];
// One in quarantine is not run here, so it takes no time from its part.
const seconds = (scenario: Scenario) => (listed.has(scenario.name) ? 0 : (SLOW.find(([start]) => scenario.name.startsWith(start))?.[1] ?? 5));
/** The scenarios of one of `parts` CI jobs, in their own order: the slowest first, each to the job with the least to do. */
function ofPart(list: Scenario[], part: number, parts: number): Scenario[] {
  const load = Array.from({ length: parts }, () => 0);
  const mine = new Set<Scenario>();
  for (const scenario of list.toSorted((a, b) => seconds(b) - seconds(a))) {
    const least = load.indexOf(Math.min(...load));
    load[least]! += seconds(scenario);
    if (least === part - 1) mine.add(scenario);
  }
  return list.filter((scenario) => mine.has(scenario));
}
const [part = 1, parts = 1] = (values.shard ?? '1/1').split('/').map(Number);
if (!(part >= 1 && part <= parts)) throw new Error(`no part ${values.shard}`);
const chosen = ofPart(all.filter((scenario) => scenario.name.includes(filter)), part, parts);
if (values.list) {
  console.log(chosen.map((scenario) => scenario.name).join('\n'));
  process.exit(0);
}
const main = values.app ?? 'src/desktop/main.ts';
const target: Target = values.exe ? { kind: 'program', file: path.resolve(values.exe) } : { kind: 'electron', main };
const shots = path.join(root, '.faber/verify/screen/shots');
let failed = 0;
let aside = 0;
let held = 0;
/** Scenarios run a second time so far, only in CI and never in the nightly run (docs/dev/testing.md#second-try). */
let tries = 0;
/** The frame a first look at a new layer may take on a slow or real graphics card; Faber 2.0 took 460 ms at the same point. */
const LONGEST_PAUSE_MS = 200;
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
  // Its verdict would count for nothing here; the nightly run takes it.
  if (listed.has(scenario.name)) {
    held++;
    console.log(`QUARANTINED ${scenario.name}: only the nightly run takes it`);
    continue;
  }
  const started = Date.now();
  let { error, notes } = await attempt(scenario);
  // A motion sentinel whose sampling lost frames measured nothing, so it runs again. After three times it is set aside, as
  // the Rust suite did after two (testkit/src/screen/mod.rs), but only for a pause a slow PC explains: a longer one fails.
  const lost: string[] = [];
  while (lost.length < 2 && scenario.name.startsWith('sentinel:') && error.startsWith('infrastructure:')) {
    lost.push(error);
    ({ error, notes } = await attempt(scenario));
  }
  notes.push(...lost.map((line) => `run again after: ${line.split('\n')[0]}`));
  if (lost.length === 2 && [...lost, error].every((line) => line.startsWith('infrastructure:') && !line.includes('\naudit: ') && Number(/"maxGap":\{"ms":([\d.]+)/.exec(line)?.[1]) <= LONGEST_PAUSE_MS)) {
    aside++;
    console.log(`ASIDE screen  ${scenario.name}: nothing was measured, three times\n        ${error.split('\n')[0]}`);
    continue;
  }
  if (error && lenient && tries < MOST) {
    tries++;
    const first = error;
    ({ error, notes } = await attempt(scenario));
    if (!error) console.log(notice(`${scenario.name}: ${first.split('\n')[0]}`));
  }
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
console.log(chosen.length ? `${chosen.length - failed - aside - held} passed, ${failed} failed${held ? `, ${held} quarantined` : ''}${aside ? `, ${aside} set aside` : ''}` : 'No scenario has this in its name. Nothing ran.');
process.exitCode = chosen.length && !failed ? 0 : 1;
