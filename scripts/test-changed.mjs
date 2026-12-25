// The tests of a developer without Rust (docs/dev/testing.md). Nothing is compiled.
//
//   npm test                      only what changed since `origin/dev`, uncommitted files included
//   npm test -- --base <ref>      only what changed since <ref>
//   npm test -- --list            says what would run and runs nothing
//   npm test -- --no-budget       every test the change asks for, however long they take
//   npm run test:all              every Node test, every script test and the screen checks
//
// A test is picked when it imports a changed file, directly or through other files. A changed file that tests may read
// by path (data beside the code, fixtures, manifests) picks every test, since no import says who reads it.
//
// A file at the center of the code picks most of the suite, more than a proof can wait for. Then the Node tests nearest to
// the change run first, the fastest first, for about 50 s, and the run says which files it left out: never as "passed".

import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, globSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism, freemem } from 'node:os';
import { dirname, join, posix, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const NODE_TESTS = 'tests/node/**/*.test.ts';
const SCRIPT_TESTS = 'scripts/**/*.test.mjs';
const IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\(\s*|\bnew URL\(\s*)(['"])(\.{1,2}\/[^'"\n]+)\1/g;
/** The words a run that left tests out says, which `ship.mjs` and `proof.mjs` look for. */
export const PARTIAL = 'NOT ALL TESTS RAN';
/** How long the Node tests of a central file may take. */
const BUDGET_S = 50;
/** What a file nobody measured yet is taken to need. */
const UNKNOWN_S = 3;
/** The tests about what survives a cut or a failing disk: they keep the real flush to disk. */
export const DURABILITY = new Set([
  'tests/node/lib.test.ts', 'tests/node/store/conversations.test.ts', 'tests/node/store/workspace.test.ts',
  'tests/node/store/transcript.test.ts', 'tests/node/store/install.test.ts', 'tests/node/projects/rewind/recovery.test.ts',
  'tests/node/projects/tools_moving.test.ts', 'tests/node/projects/tools_replacement.test.ts', 'tests/node/leaves/move_cut.test.ts',
  'tests/node/engine/resume_cut.test.ts', 'tests/node/native/files.test.ts',
]);

/** Tests that open files by path and import none of them: the graph cannot see what they read, so each names it here. */
export const READERS = {
  'tests/node/slow_patterns.test.ts': /^src\//,
  'tests/node/desktop/package.test.ts': /^(src|installer)\//,
  'tests/node/build.test.ts': /^src\/engine\//,
  'tests/node/engine/act_why.test.ts': /^(src\/|ui\/locales\/)/,
  'tests/node/engine/look.test.ts': /^ui\/locales\//,
  'tests/node/store/look_log.test.ts': /^ui\/locales\//,
  'tests/node/store/permissions-isolated.test.ts': /^ui\/locales\//,
  'tests/node/cli/cli.test.ts': /^ui\/locales\//,
  'tests/node/projects/tool_catalog.test.ts': /^(ui\/locales\/|src\/projects\/tools\/tools\.json$)/,
  'tests/node/projects/product_map.test.ts': /^(ui\/[^/]+$|docs\/product-map\.md$)/,
  'tests/node/style_rules.test.ts': /^ui\/.*\.css$/,
  'tests/node/core/router.test.ts': /^ui\/api\.ts$/,
  'tests/node/host/running_host.test.ts': /^ui\/api\.ts$/,
  'tests/node/desktop/rules.test.ts': /^ui\/shell\.ts$/,
  'tests/node/desktop/visual_loader.test.ts': /^ui\/visual-page-runtime\.js$/,
};

/** The files of this repository that `text`, at `file`, names in an import or in `new URL`. */
export function importsOf(file, text) {
  return [...text.matchAll(IMPORT)].map((found) => posix.join(posix.dirname(file), found[2]));
}

/** `test` and everything it imports, each with how many imports away it is. `read` answers null for what cannot be read. */
export function closure(test, read) {
  const found = new Map();
  let level = [test];
  for (let distance = 0; level.length; distance++) {
    const next = [];
    for (const file of level) {
      if (found.has(file)) continue;
      const text = read(file);
      if (text === null) continue;
      found.set(file, distance);
      if (/\.(ts|tsx|mjs|cjs|js)$/.test(file)) next.push(...importsOf(file, text));
    }
    level = next;
  }
  return found;
}

/**
 * What the changed files ask for: the Node test files, the script test files and whether the screen checks run, plus how
 * far each Node test is from the change. `graph` maps each test file to the files it imports with their distance.
 */
export function select(changed, graph) {
  const node = new Set();
  const scripts = new Set();
  const distance = new Map();
  let screen = false;
  const tests = [...graph.keys()];
  const all = (set, prefix) => tests.filter((test) => test.startsWith(prefix)).forEach((test) => set.add(test));
  for (const file of changed) {
    if (file.startsWith('ui/') || file.startsWith('tests/ui/') || file === 'vite.config.ts' || file === 'tsconfig.json') screen = true;
    if (file.startsWith('.github/')) all(scripts, 'scripts/');
    if (/^package(-lock)?\.json$/.test(file)) {
      all(node, 'tests/');
      all(scripts, 'scripts/');
      screen = true;
    }
    let imported = false;
    for (const [test, files] of graph) {
      if (!files.has(file)) continue;
      imported = true;
      (test.startsWith('scripts/') ? scripts : node).add(test);
      distance.set(test, Math.min(files.get(file), distance.get(test) ?? Infinity));
    }
    const readByPath = !imported && !file.startsWith('tests/ui/') && /^(src|tests|assets|native)\/|^tsconfig\.node\.json$/.test(file);
    if (readByPath) all(node, 'tests/');
    for (const [test, reads] of Object.entries(READERS)) {
      if (!graph.has(test) || !reads.test(file)) continue;
      node.add(test);
      distance.set(test, Math.min(1, distance.get(test) ?? Infinity));
    }
  }
  return { node: [...node].sort(), scripts: [...scripts].sort(), screen, distance };
}

/** The nearest to the change first, and among those the fastest. */
export function ordered(files, distance, times) {
  const rank = (file) => [distance.get(file) ?? Number.MAX_SAFE_INTEGER, times[file] ?? UNKNOWN_S];
  return [...files].sort((a, b) => rank(a)[0] - rank(b)[0] || rank(a)[1] - rank(b)[1] || a.localeCompare(b));
}

/** How many test files run at once: as many as the free memory holds, at most one per processor but one, at least two. */
export const atOnce = (free, processors) => Math.max(2, Math.min(processors - 1, Math.floor(free / (300 * 2 ** 20))));

/**
 * Runs `files` in order, `width` at a time. With a `budget` in seconds, a file that would end after it is not started.
 * `run` answers whether a file passed; `clock` answers seconds.
 */
export async function pool(files, { width, budget = Infinity, times = {}, run, clock = () => Date.now() / 1000 }) {
  const began = clock();
  const queue = [...files];
  const done = { ran: [], failed: [], left: [] };
  const worker = async () => {
    for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
      const start = clock();
      if (start - began + (budget === Infinity ? 0 : times[file] ?? UNKNOWN_S) > budget) {
        done.left.push(file);
        continue;
      }
      const passed = await run(file);
      times[file] = Math.round((clock() - start) * 10) / 10;
      done.ran.push(file);
      if (!passed) done.failed.push(file);
    }
  };
  await Promise.all(Array.from({ length: width }, worker));
  done.left.sort();
  return done;
}

/** What a run says about what it left out; nothing when it ran all. */
export function leftOut(left, total) {
  if (!left.length) return '';
  return `${PARTIAL}: ${left.length} of ${total} Node test files were left out by the ${BUDGET_S} s budget. The hosted suite runs them; \`npm test -- --no-budget\` runs them here.\n${left.map((file) => `  ${file}`).join('\n')}`;
}

const root = resolve(import.meta.dirname, '..');
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: 64 << 20 });
const names = (text) => text.split('\0').filter(Boolean);

function changedSince(base) {
  const ancestor = git('merge-base', base, 'HEAD').trim();
  // Without renames both the old and the new path are listed, so a test of the old place runs too.
  const tracked = names(git('diff', '--name-only', '--no-renames', '-z', ancestor));
  return [...new Set([...tracked, ...names(git('ls-files', '--others', '--exclude-standard', '-z'))])];
}

function readOrNull(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

function graphOf() {
  const texts = new Map();
  const read = (file) => {
    if (!texts.has(file)) texts.set(file, existsSync(join(root, file)) && dirname(file) !== file ? readOrNull(join(root, file)) : null);
    return texts.get(file);
  };
  const tests = [NODE_TESTS, SCRIPT_TESTS].flatMap((pattern) => globSync(pattern, { cwd: root })).map((file) => file.replaceAll('\\', '/'));
  return new Map(tests.map((test) => [test, closure(test, read)]));
}

const cache = (...parts) => join(root, 'node_modules', '.cache', ...parts);
// Node keeps what it compiled of each file for the next process, the test files' and the ones they start.
const environment = () => ({ ...process.env, NODE_COMPILE_CACHE: cache('node-compile') });

async function nodeTests(files, distance, budget) {
  const stored = cache('faber-test-times.json');
  const times = JSON.parse(readOrNull(stored) ?? '{}');
  const noFsync = pathToFileURL(join(root, 'scripts', 'test-no-fsync.mjs')).href;
  const run = (file) => new Promise((done) => {
    const args = [...(DURABILITY.has(file) ? [] : ['--import', noFsync]), file];
    const child = spawn(process.execPath, args, { cwd: root, env: environment(), windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (text) => (output = (output + text).slice(-8000)));
    child.on('error', () => done(false));
    child.on('close', (code) => {
      if (code !== 0) console.log(`FAILED ${file}\n${output}`);
      done(code === 0);
    });
  });
  const began = Date.now();
  const done = await pool(ordered(files, distance, times), { width: atOnce(freemem(), availableParallelism()), budget, times, run });
  mkdirSync(cache(), { recursive: true });
  writeFileSync(stored, JSON.stringify(times));
  console.log(`Node tests: ${done.ran.length} files ran in ${((Date.now() - began) / 1000).toFixed(0)} s, ${done.failed.length} failed.`);
  const slowest = [...done.ran].sort((a, b) => times[b] - times[a]).slice(0, 5);
  if (slowest.length) console.log(`Slowest test files: ${slowest.map((file) => `${file} ${times[file]} s`).join(', ')}`);
  return done;
}

/** Runs one Node program of this repository, says how long it took and whether it passed. */
function passes(name, args) {
  const began = Date.now();
  const passed = spawnSync(process.execPath, args, { cwd: root, env: environment(), stdio: 'inherit', windowsHide: true, shell: false }).status === 0;
  console.log(`${name}: ${((Date.now() - began) / 1000).toFixed(0)} s`);
  return passed;
}

async function main(argv) {
  const { values } = parseArgs({ args: argv, options: { all: { type: 'boolean' }, list: { type: 'boolean' }, 'no-scripts': { type: 'boolean' }, 'no-budget': { type: 'boolean' }, base: { type: 'string', default: 'origin/dev' } } });
  const graph = graphOf();
  const every = [...graph.keys()].filter((test) => test.startsWith('tests/')).sort();
  // The script tests are the list `npm run test:scripts` names, so a file it leaves out is left out here too.
  const listed = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts['test:scripts'].split(' ').filter((word) => word.endsWith('.test.mjs'));
  const chosen = values.all ? { node: every, scripts: listed, screen: true, distance: new Map() } : select(changedSince(values.base), graph);
  // A caller that runs `npm run test:scripts` itself leaves them out here.
  chosen.scripts = values['no-scripts'] ? [] : chosen.scripts.filter((test) => listed.includes(test));
  console.log(`Chosen: ${chosen.node.length} Node test files, ${chosen.scripts.length} script test files, screen checks ${chosen.screen ? 'yes' : 'no'}.`);
  if (values.list) {
    for (const test of [...chosen.node, ...chosen.scripts]) console.log(test);
    return 0;
  }
  // Only a change that reaches most of the suite is cut: any other runs all it asks for.
  const budget = !values.all && !values['no-budget'] && chosen.node.length > every.length / 2 ? BUDGET_S : Infinity;
  const node = chosen.node.length ? await nodeTests(chosen.node, chosen.distance, budget) : { failed: [], left: [] };
  // Two at a time: some of them measure time. Every part runs, so one go tells all that failed.
  const others = [
    chosen.scripts.length === 0 || passes('Script tests', ['--test', '--test-concurrency=2', ...chosen.scripts]),
    !chosen.screen || passes('Screen checks', ['scripts/ui-suite.mjs']),
  ];
  const passed = node.failed.length === 0 && others.every(Boolean);
  const partial = leftOut(node.left, chosen.node.length);
  if (partial) console.log(partial);
  console.log(!passed ? 'Tests FAILED.' : partial ? `Only the tests that ran passed: ${PARTIAL}.` : 'Every chosen test passed.');
  return passed ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) process.exitCode = await main(process.argv.slice(2));
