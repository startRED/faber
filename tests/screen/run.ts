// The screen scenarios, driven over the DevTools port, one at a time (two of this PC's process trees is the limit, and the
// measured ones must run alone). Needs the test screen: `node scripts/ui-suite.mjs` or `vite build --mode test`.
//
//   node tests/screen/run.ts [part of a name] [--app <electron main>] [--exe <program>] [--list]
//
// `--app` defaults to src/desktop/main.ts once its engine exists; `--exe` drives a program instead (the Rust test build).
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { Ctx, root, type Target } from './driver/app.ts';
import type { Scenario } from './driver/helpers.ts';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { app: { type: 'string' }, exe: { type: 'string' }, list: { type: 'boolean' } } });
const filter = positionals.join(' ');
const folder = path.join(import.meta.dirname, 'scenarios');
const all: Scenario[] = [];
for (const file of readdirSync(folder).filter((name) => name.endsWith('.ts')).sort()) {
  all.push(...((await import(pathToFileURL(path.join(folder, file)).href)) as { scenarios: Scenario[] }).scenarios);
}
const chosen = all.filter((scenario) => scenario.name.includes(filter));
if (values.list) {
  console.log(chosen.map((scenario) => scenario.name).join('\n'));
  process.exit(0);
}
// The real shell starts the engine from src/host/main.ts; until that exists the stand-in draws the screen.
const main = values.app ?? (existsSync(path.join(root, 'src/host/main.ts')) ? 'src/desktop/main.ts' : 'tests/runner/host.ts');
const target: Target = values.exe ? { kind: 'program', file: path.resolve(values.exe) } : { kind: 'electron', main };
const shots = path.join(root, '.faber/verify/screen/shots');
let failed = 0;
for (const scenario of chosen) {
  const started = Date.now();
  const ctx = new Ctx(target, shots);
  const name = scenario.name.replace(/[^\w-]+/g, '-').slice(0, 80);
  let error = '';
  try {
    await scenario.run(ctx);
  } catch (thrown) {
    error = (thrown as Error).message;
    await ctx.failureShot(name);
  }
  const audit = await ctx.finish();
  if (audit.length) error = [error, `audit: ${audit.join('; ')}`].filter(Boolean).join('\n');
  if (error) failed++;
  const seconds = Math.round((Date.now() - started) / 1000);
  console.log(`${error ? 'FAIL' : 'ok  '}  screen  ${scenario.name} (${seconds} s)${ctx.notes.length ? ` [${ctx.notes.join(', ')}]` : ''}${error ? `\n        ${error}` : ''}`);
}
console.log(chosen.length ? `${chosen.length - failed} passed, ${failed} failed` : 'No scenario has this in its name. Nothing ran.');
process.exitCode = chosen.length && !failed ? 0 : 1;
