// The tests of a developer without Rust (docs/dev/testing.md). Nothing is compiled.
//
//   npm test                      only what changed since `origin/dev`, uncommitted files included
//   npm test -- --base <ref>      only what changed since <ref>
//   npm test -- --list            says what would run and runs nothing
//   npm run test:all              every Node test, every script test and the screen checks
//
// A test is picked when it imports a changed file, directly or through other files. A changed file that tests may read
// by path (data beside the code, fixtures, manifests) picks every test, since no import says who reads it.

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, globSync, readFileSync } from 'node:fs';
import { availableParallelism, freemem } from 'node:os';
import { dirname, join, posix, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const NODE_TESTS = 'tests/node/**/*.test.ts';
const SCRIPT_TESTS = 'scripts/**/*.test.mjs';
const IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\(\s*|\bnew URL\(\s*)(['"])(\.{1,2}\/[^'"\n]+)\1/g;

/** The files of this repository that `text`, at `file`, names in an import or in `new URL`. */
export function importsOf(file, text) {
  return [...text.matchAll(IMPORT)].map((found) => posix.join(posix.dirname(file), found[2]));
}

/** `file` and everything it imports, directly or not. `read` answers null for what cannot be read. */
export function closure(file, read, seen = new Set()) {
  if (seen.has(file)) return seen;
  const text = read(file);
  if (text === null) return seen;
  seen.add(file);
  if (/\.(ts|tsx|mjs|cjs|js)$/.test(file)) for (const next of importsOf(file, text)) closure(next, read, seen);
  return seen;
}

/**
 * What the changed files ask for: the Node test files, the script test files and whether the screen checks run.
 * `graph` maps each test file to the files it imports, itself included.
 */
export function select(changed, graph) {
  const node = new Set();
  const scripts = new Set();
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
    }
    const readByPath = !imported && !file.startsWith('tests/ui/') && /^(src|tests|assets|native)\/|^tsconfig\.node\.json$/.test(file);
    if (readByPath) all(node, 'tests/');
  }
  return { node: [...node].sort(), scripts: [...scripts].sort(), screen };
}

const root = resolve(import.meta.dirname, '..');
/** A test file and what it starts take about this much. */
const PER_FILE = 300 * 2 ** 20;

/** How many test files run at once: as many as the free memory holds, at most one per processor but one, at least two. */
export const atOnce = (free, processors) => Math.max(2, Math.min(processors - 1, Math.floor(free / PER_FILE)));
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: 64 << 20 });
const names = (text) => text.split('\0').filter(Boolean);

function changedSince(base) {
  const ancestor = git('merge-base', base, 'HEAD').trim();
  // Without renames both the old and the new path are listed, so a test of the old place runs too.
  const tracked = names(git('diff', '--name-only', '--no-renames', '-z', ancestor));
  return [...new Set([...tracked, ...names(git('ls-files', '--others', '--exclude-standard', '-z'))])];
}

function graphOf() {
  const texts = new Map();
  const read = (file) => {
    if (!texts.has(file)) {
      const path = join(root, file);
      texts.set(file, existsSync(path) && dirname(file) !== file ? readOrNull(path) : null);
    }
    return texts.get(file);
  };
  const tests = [NODE_TESTS, SCRIPT_TESTS].flatMap((pattern) => globSync(pattern, { cwd: root })).map((file) => file.replaceAll('\\', '/'));
  return new Map(tests.map((test) => [test, closure(test, read)]));
}

function readOrNull(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

/** Runs one Node program of this repository, says how long it took and whether it passed. Node keeps what it compiled
 * of each file for the next process, the test files' and the ones they start. */
function passes(name, args) {
  const began = Date.now();
  const env = { ...process.env, NODE_COMPILE_CACHE: join(root, 'node_modules', '.cache', 'node-compile') };
  const passed = spawnSync(process.execPath, args, { cwd: root, env, stdio: 'inherit', windowsHide: true, shell: false }).status === 0;
  console.log(`${name}: ${((Date.now() - began) / 1000).toFixed(0)} s`);
  return passed;
}

const at = (file) => pathToFileURL(join(root, 'scripts', file)).href;

function main(argv) {
  const { values } = parseArgs({ args: argv, options: { all: { type: 'boolean' }, list: { type: 'boolean' }, 'no-scripts': { type: 'boolean' }, base: { type: 'string', default: 'origin/dev' } } });
  const graph = graphOf();
  const every = (prefix) => [...graph.keys()].filter((test) => test.startsWith(prefix)).sort();
  // The script tests are the list `npm run test:scripts` names, so a file it leaves out is left out here too.
  const listed = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts['test:scripts'].split(' ').filter((word) => word.endsWith('.test.mjs'));
  const chosen = values.all ? { node: every('tests/'), scripts: listed, screen: true } : select(changedSince(values.base), graph);
  // A caller that runs `npm run test:scripts` itself leaves them out here.
  chosen.scripts = values['no-scripts'] ? [] : chosen.scripts.filter((test) => listed.includes(test));
  console.log(`Node tests: ${chosen.node.length}. Script tests: ${chosen.scripts.length}. Screen checks: ${chosen.screen ? 'yes' : 'no'}.`);
  if (values.list) {
    for (const test of [...chosen.node, ...chosen.scripts]) console.log(test);
    return 0;
  }
  // The pattern, not 300 names, when every test runs: a Windows command line has a limit.
  const nodeFiles = chosen.node.length === every('tests/').length ? [NODE_TESTS] : chosen.node;
  const files = atOnce(freemem(), availableParallelism());
  const report = ['--test-reporter=spec', '--test-reporter-destination=stdout', `--test-reporter=${at('test-slowest.mjs')}`, '--test-reporter-destination=stdout'];
  const runs = [
    chosen.node.length > 0 && ['Node tests', ['--import', at('test-no-fsync.mjs'), '--test', `--test-concurrency=${files}`, ...report, ...nodeFiles]],
    // Two at a time: some of them measure time.
    chosen.scripts.length > 0 && ['Script tests', ['--test', '--test-concurrency=2', ...chosen.scripts]],
    chosen.screen && ['Screen checks', ['scripts/ui-suite.mjs']],
  ].filter(Boolean);
  // Every part runs, so one go tells all that failed.
  return runs.map(([name, args]) => passes(name, args)).every(Boolean) ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) process.exitCode = main(process.argv.slice(2));
