// The screen's checks (tests/ui) in hidden Electron windows, with no Rust compiled:
//
//   node scripts/ui-suite.mjs [part of a check's name] [options]
//
//   --filter <text>   only checks with this in their name (the same as the bare words)
//   --files <a,b>     only the checks of these tests/ui/<name>.check.ts files
//   --shards <n>      split the checks into n parts, each in its own window (default: 1 for a few checks, 2 to 4 for all of them,
//                     as the free memory allows)
//   --shard <i/n>     run only part i of n (a CI job of its own)
//   --jobs <n>        windows open at once (default: every part)
//   --app <file>      the Electron main file to start (default src/desktop/main.ts, the real shell and engine)
//   --no-build        use the test screen already in dist-test/, whatever it was built from. Without it the screen is built
//                     again only when a file it came from changed
//   --out <folder>    where report.json and each window's log go (default .faber/verify/ui-suite)
//
// It exits 0 only when every check that ran passed or is in tests/quarantine.txt under the rule `testkit` has: inside
// GitHub Actions and not on the nightly run.

import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, globSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism, freemem } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { Sandbox } from '../tests/screen/driver/sandbox.ts';

const root = resolve(import.meta.dirname, '..');
/** A page that says nothing new for this long is stuck; a check itself is limited to 60 s (tests/ui/check.ts). */
const QUIET = 90_000;
const CEILING = 20 * 60_000;
const BEAT = ' · page alive ';

/** What one window holds, its engine and its helpers, and what stays free for everything else on the PC. */
const WINDOW = 700 * 2 ** 20;
const SPARE = 2 * 2 ** 30;
/** A window takes some seconds to open, so a second one pays only past this many checks. */
const FEW = 60;
/** How many windows `checks` checks are split into: each needs memory and about three processors. */
export const windows = (checks, free, processors) =>
  (checks <= FEW ? 1 : Math.max(2, Math.min(4, Math.floor(processors / 3), Math.floor((free - SPARE) / WINDOW))));

/** The text of every check file by its name. */
const checkSources = () => new Map(globSync('tests/ui/*.check.ts', { cwd: root }).map((file) => [file.replaceAll('\\', '/').slice('tests/ui/'.length, -'.check.ts'.length), readFileSync(join(root, file), 'utf8')]));
/** About how many checks a run asks for. Words that only a made-up name holds count as few. */
function asked(filter, files, sources) {
  if (filter === undefined && files === undefined) return Infinity;
  const wanted = files?.split(',');
  return [...sources()].filter(([name]) => !wanted || wanted.includes(name))
    .reduce((sum, [, text]) => sum + [...text.matchAll(/\bcheck\(\s*(['"`])(.*)/g)].filter(([, , name]) => filter === undefined || name.includes(filter)).length, 0);
}

export function options(argv, { sources = checkSources, room = [freemem(), availableParallelism()] } = {}) {
  const { values, positionals } = parseArgs({
    args: argv, allowPositionals: true,
    options: {
      filter: { type: 'string' }, files: { type: 'string' }, shards: { type: 'string' }, shard: { type: 'string' }, jobs: { type: 'string' },
      app: { type: 'string', default: 'src/desktop/main.ts' }, 'no-build': { type: 'boolean', default: false }, out: { type: 'string', default: '.faber/verify/ui-suite' },
    },
  });
  const count = (text) => {
    const n = Number(text);
    if (!Number.isInteger(n) || n < 1) throw new Error(`not a count: ${text}`);
    return n;
  };
  const filter = values.filter ?? (positionals.join(' ') || undefined);
  let shards = values.shards === undefined ? windows(asked(filter, values.files, sources), ...room) : count(values.shards);
  let parts = Array.from({ length: shards }, (_, i) => i + 1);
  if (values.shard !== undefined) {
    const [part, of] = values.shard.split('/').map(count);
    if (part > of) throw new Error(`no part ${values.shard}`);
    shards = of;
    parts = [part];
  }
  return { filter, files: values.files, shards, parts, jobs: values.jobs === undefined ? parts.length : count(values.jobs), app: values.app, build: !values['no-build'], out: resolve(root, values.out) };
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

const BUILT = 'dist-test/built.json';
/**
 * Names what the test screen is built from: every file of the screen, its checks and the guides the Catalog lists by folder, what
 * they import from elsewhere in the repository, and the tools by their versions. Null when one is gone.
 */
export function sourcesOf(outside, at = root) {
  const files = [...globSync('{ui,tests/ui,tests/ux,src/projects/guide}/**/*', { cwd: at, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name)),
    ...['vite.config.ts', 'scripts/checks/woff2-only.mjs', 'scripts/checks/kept-transform.mjs', 'package.json', 'package-lock.json', 'tsconfig.json', ...outside].map((file) => join(at, file))];
  const hash = createHash('sha256');
  try {
    for (const file of [...new Set(files)].sort()) hash.update(`${relative(at, file)}\0`).update(createHash('sha256').update(readFileSync(file)).digest());
  } catch {
    return null;
  }
  return hash.digest('hex');
}
/** The repository's own files among the modules of a build, but for those under the folders read whole. */
export const outsideOf = (modules, at = root) => [...new Set(modules.map((id) => id.split('?')[0]).filter(isAbsolute).map((id) => relative(at, id).replaceAll('\\', '/')))]
  .filter((file) => !isAbsolute(file) && !/^(\.\.\/|ui\/|tests\/u[ix]\/|src\/projects\/guide\/)|(^|\/)node_modules\//.test(file)).sort();

/** Builds the test screen, unless the one there came from the same files. */
async function buildScreen() {
  const mark = join(root, BUILT);
  try {
    const { outside, sources } = JSON.parse(readFileSync(mark, 'utf8'));
    if (sources !== null && sources === sourcesOf(outside)) return console.log('The test screen stands: nothing it was built from changed.');
  } catch { /* Never built, or by an older script. */ }
  rmSync(mark, { force: true });
  const [before, began] = [sourcesOf([]), Date.now()];
  await node('node_modules/vite/bin/vite.js', ['build', '--mode', 'test', '--outDir', '../dist-test', '--logLevel', 'warn']);
  const outside = outsideOf(JSON.parse(readFileSync(join(root, 'dist-test/modules.json'), 'utf8')));
  // A file saved while it was being built may be in it or not: the next run builds again.
  if (before !== sourcesOf([]) || outside.some((file) => statSync(join(root, file)).mtimeMs >= began)) return;
  writeFileSync(mark, JSON.stringify({ outside, sources: sourcesOf(outside) }));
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
  if (run.build) await buildScreen();
  if (!existsSync(join(root, 'dist-test/index.html'))) throw new Error('dist-test/ has no test screen; run without --no-build.');
  const program = await electron();
  const results = [];
  const queue = [...run.parts];
  const worker = async () => {
    for (let part = queue.shift(); part !== undefined; part = queue.shift()) results.push(...await runPart(program, part, run));
  };
  await Promise.all(Array.from({ length: Math.min(run.jobs, queue.length) }, worker));
  const listed = tolerated(process.env) ? quarantine(readFileSync(join(root, 'tests/quarantine.txt'), 'utf8')) : new Set();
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
