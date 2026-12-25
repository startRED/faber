// The screen's checks (tests/ui) in hidden Electron windows, with no Rust compiled:
//
//   node scripts/ui-suite.mjs [part of a check's name] [options]
//
//   --filter <text>   only checks with this in their name (the same as the bare words)
//   --files <a,b>     only the checks of these tests/ui/<name>.check.ts files
//   --shards <n>      split the checks into n parts, each in its own window (default 2)
//   --shard <i/n>     run only part i of n (a CI job of its own)
//   --jobs <n>        windows open at once (default 2)
//   --app <file>      the Electron main file to start (default src/desktop/main.ts, the real shell and engine)
//   --no-build        use the test screen already in dist-test/
//   --out <folder>    where report.json and each window's log go (default .faber/verify/ui-suite)
//
// It exits 0 only when every check that ran passed or is in testkit/quarantine.txt under the rule `testkit` has: inside
// GitHub Actions and not on the nightly run.

import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { Sandbox } from '../tests/screen/driver/sandbox.ts';

const root = resolve(import.meta.dirname, '..');
/** A page that says nothing new for this long is stuck; a check itself is limited to 60 s (tests/ui/check.ts). */
const QUIET = 90_000;
const CEILING = 20 * 60_000;
const BEAT = ' · page alive ';

export function options(argv) {
  const { values, positionals } = parseArgs({
    args: argv, allowPositionals: true,
    options: {
      filter: { type: 'string' }, files: { type: 'string' }, shards: { type: 'string', default: '2' }, shard: { type: 'string' }, jobs: { type: 'string', default: '2' },
      app: { type: 'string', default: 'src/desktop/main.ts' }, 'no-build': { type: 'boolean', default: false }, out: { type: 'string', default: '.faber/verify/ui-suite' },
    },
  });
  const count = (text) => {
    const n = Number(text);
    if (!Number.isInteger(n) || n < 1) throw new Error(`not a count: ${text}`);
    return n;
  };
  let shards = count(values.shards);
  let parts = Array.from({ length: shards }, (_, i) => i + 1);
  if (values.shard !== undefined) {
    const [part, of] = values.shard.split('/').map(count);
    if (part > of) throw new Error(`no part ${values.shard}`);
    shards = of;
    parts = [part];
  }
  const filter = values.filter ?? (positionals.join(' ') || undefined);
  return { filter, files: values.files, shards, parts, jobs: count(values.jobs), app: values.app, build: !values['no-build'], out: resolve(root, values.out) };
}

/** What the page reads as its filter: the words, and the part of the checks this window runs. */
export const pageFilter = (filter, part, shards, files) => {
  const asked = files === undefined ? filter : `${filter ?? ''}@files ${files}`;
  return shards === 1 ? asked : `${asked ?? ''}@shard ${part}/${shards}`;
};

export function parseReport(text) {
  const list = JSON.parse(text);
  if (!Array.isArray(list)) throw new Error('the checks report is not a list');
  return list.map((item) => {
    if (typeof item?.name !== 'string' || typeof item.ok !== 'boolean') throw new Error('a check has no name or no verdict');
    return { name: item.name, ok: item.ok, message: String(item.message ?? ''), ms: Number(item.ms) || 0 };
  });
}

export function quarantine(text) {
  return new Set(text.split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('#')).map((line) => line.split(' #')[0].trim()));
}

export const tolerated = (env) => env.GITHUB_ACTIONS === 'true' && env.GITHUB_EVENT_NAME !== 'schedule';

/** Passed, failed and quarantined, with the lines to print. No check at all is a failure, and so is one outside the filter. */
export function judge(results, { filter, listed }) {
  const failed = [];
  const held = [];
  let passed = 0;
  let extra = 0;
  for (const result of results) {
    // A crash of the page before its checks start has no name to match.
    if (filter !== undefined && !result.name.includes(filter) && (result.ok || result.name !== 'page error')) extra++;
    else if (result.ok) passed++;
    else (listed.has(result.name) ? held : failed).push(result);
  }
  if (extra) failed.push({ name: 'check filter', ok: false, message: `the page ran ${extra} checks outside the requested filter`, ms: 0 });
  if (!results.length) failed.push({ name: 'report', ok: false, message: filter === undefined ? 'the page reported no checks' : 'no check has this in its name', ms: 0 });
  const lines = [
    ...held.map((r) => `QUARANTINED ${r.name}: ${r.message.split('\n')[0]}`),
    ...failed.map((r) => `FAIL  ui      ${r.name} (${Math.round(r.ms)} ms)\n          ${r.message.split('\n').join('\n          ')}`),
  ];
  return { code: failed.length ? 1 : 0, passed, failed, held, lines };
}

function node(script, args, env = process.env) {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [join(root, script), ...args], { cwd: root, env, stdio: 'inherit' });
    child.on('error', fail);
    child.on('exit', (code) => (code === 0 ? done() : fail(new Error(`${script} ended with ${code}`))));
  });
}

async function electron() {
  const at = () => createRequire(import.meta.url)('electron');
  // Electron 45 downloads its program on first use; asking here keeps that out of a check's time.
  if (!existsSync(join(root, 'node_modules/electron/path.txt'))) await node('node_modules/electron/install.js', []);
  return at();
}

/** Ends the app and every process it started. */
function end(child) {
  if (child.exitCode !== null) return;
  if (process.platform === 'win32') execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => {});
  else child.kill('SIGKILL');
}

const read = (file) => (existsSync(file) ? readFileSync(file, 'utf8').trim() : '');

/** One window: its results, or one failed result that says why none came. */
async function runPart(program, part, { filter, files, shards, app, out }) {
  // A world of its own for each window: the app never sees the person's files, keys or CLIs.
  const sandbox = new Sandbox();
  const report = join(sandbox.data, '..', 'checks.json');
  const wanted = pageFilter(filter, part, shards, files);
  const env = { ...sandbox.env({}), FABER_CHECKS_OUT: report, FABER_TEST_DIST: join(root, 'dist-test'), ...(wanted === undefined ? {} : { FABER_CHECKS_FILTER: wanted }) };
  const child = spawn(program, [resolve(root, app)], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  const keep = (text) => { output = (output + text).slice(-20_000); };
  child.stdout.on('data', keep);
  child.stderr.on('data', keep);
  const ended = new Promise((done) => {
    child.once('error', (error) => done(error.message));
    child.once('exit', (code) => done(`exit ${code}`));
  });
  const started = Date.now();
  let last = '';
  let note = '';
  let moved = Date.now();
  let why;
  for (let status; !why;) {
    status = await Promise.race([ended, new Promise((done) => setTimeout(done, 200))]);
    if (read(report)) break;
    last = read(report.replace(/\.json$/, '.progress')) || last;
    // The heartbeat of a check that stands still is no progress.
    if (last.split(BEAT)[0] !== note) [note, moved] = [last.split(BEAT)[0], Date.now()];
    const at = last ? `at check ${last}` : 'before its first check';
    if (status !== undefined) why = `the app ended without a checks report (${status}), ${at}`;
    else if (Date.now() - moved >= QUIET) why = `no checks report and no progress for ${QUIET / 1000} s, stopped ${at}`;
    else if (Date.now() - started >= CEILING) why = `the checks did not finish within ${CEILING / 1000} s, ${at}`;
  }
  // The report is written just before the app ends itself; one that stays is ended.
  if (!why) await Promise.race([ended, new Promise((done) => setTimeout(done, 5000))]);
  end(child);
  await ended;
  writeFileSync(join(out, `part-${part}.log`), output);
  const text = why ? '' : read(report);
  try {
    sandbox.dispose();
  } catch (error) {
    console.error(`Left at ${sandbox.root}: ${error.message}`);
  }
  if (why) return [{ name: `launch of part ${part}`, ok: false, message: `${why}. ${output.slice(-2000)}`, ms: Date.now() - started }];
  try {
    return parseReport(text);
  } catch (error) {
    return [{ name: `report of part ${part}`, ok: false, message: error.message, ms: 0 }];
  }
}

async function main(argv) {
  const run = options(argv);
  const started = Date.now();
  mkdirSync(run.out, { recursive: true });
  if (run.build) await node('node_modules/vite/bin/vite.js', ['build', '--mode', 'test', '--outDir', '../dist-test', '--logLevel', 'warn']);
  if (!existsSync(join(root, 'dist-test/index.html'))) throw new Error('dist-test/ has no test screen; run without --no-build.');
  const program = await electron();
  const results = [];
  const queue = [...run.parts];
  const worker = async () => {
    for (let part = queue.shift(); part !== undefined; part = queue.shift()) results.push(...await runPart(program, part, run));
  };
  await Promise.all(Array.from({ length: Math.min(run.jobs, queue.length) }, worker));
  const listed = tolerated(process.env) ? quarantine(readFileSync(join(root, 'testkit/quarantine.txt'), 'utf8')) : new Set();
  // A part with no check of its own (a narrow filter) is no failure; the whole run having none is.
  const verdict = judge(results, { filter: run.filter, listed });
  writeFileSync(join(run.out, 'report.json'), JSON.stringify(results, null, 1));
  if (verdict.lines.length) console.log(verdict.lines.join('\n'));
  const slow = results.length ? `, slowest ${[...results].sort((a, b) => b.ms - a.ms).slice(0, 3).map((r) => `${Math.round(r.ms / 1000)} s ${r.name}`).join('; ')}` : '';
  console.log(`${verdict.passed} passed, ${verdict.failed.length} failed, ${verdict.held.length} quarantined, in ${Math.round((Date.now() - started) / 1000)} s${slow}`);
  return verdict.code;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (error) => { console.error(error.message); process.exit(1); });
}
