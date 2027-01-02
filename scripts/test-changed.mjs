// The tests of a developer without Rust (docs/dev/testing.md). Nothing is compiled.
//
//   npm test                      only what changed since `origin/dev`, uncommitted files included
//   npm test -- --base <ref>      only what changed since <ref>
//   npm test -- --list            says what would run and runs nothing
//   npm test -- --no-budget       every test the change asks for, however long they take, and the whole screen suite
//   npm run test:all              every Node test, every script test and the screen checks
//
// A test is picked when it imports a changed file, directly or through other files. A changed file that tests may read
// by path (data beside the code, fixtures, manifests) picks every test, since no import says who reads it.
//
// A proof answers in about a minute, whatever was changed. The tests that hold the words of the changed lines run first, then
// the nearest to the change in imports, the slowest of those first, beside the screen checks near it; what does not fit is named with the command that runs it,
// and the run is called partial: never "passed". The durability tests and the ones that read sources by path are never
// left out. CI runs everything on every landed commit, so a test left out here is run later, not lost.

import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, globSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism, freemem } from 'node:os';
import { dirname, join, posix, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { DURABILITY } from './checks/durability.mjs';
import { MOST } from './second-try.mjs';

const NODE_TESTS = 'tests/node/**/*.test.ts';
const SCRIPT_TESTS = 'scripts/**/*.test.mjs';
const CHECK_FILES = 'tests/ui/*.check.ts';
const IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\(\s*|\bnew URL\(\s*)(['"])(\.{1,2}\/[^'"\n]+)\1/g;
/** The words a run that left tests out says, which `ship.mjs` and `proof.mjs` look for. */
export const PARTIAL = 'NOT ALL TESTS RAN';
/** A test file is not started once it would end after this many seconds, and one still running at `CUT_S` is ended. */
const BUDGET_S = 36;
const CUT_S = 44;
/** What a file nobody measured yet is taken to need. */
const UNKNOWN_S = 3;
/** Seconds of checks a window may take, what one check is taken to need, and the windows ui-suite opens. */
const SCREEN_S = 22;
const CHECK_S = 0.3;
const WINDOWS = 2;
/** The checks of what every language must keep, asked by any change to the words. */
export const LOCALE_RULES = ['tests/ui/i18n.check.ts', 'tests/ui/mojibake.check.ts'];
/** A check that reaches the change only through the whole app, or not by imports at all. */
const FAR = 99;
export { DURABILITY };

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
  'tests/node/source_text.test.ts': /^(ui|src)\//,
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
export function closure(test, read, imports = importsOf) {
  const found = new Map();
  let level = [test];
  for (let distance = 0; level.length; distance++) {
    const next = [];
    for (const file of level) {
      if (found.has(file)) continue;
      const text = read(file);
      if (text === null) continue;
      found.set(file, distance);
      if (/\.(ts|tsx|mjs|cjs|js)$/.test(file)) next.push(...imports(file, text));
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

/** A word many tests hold says nothing about which one checks the changed line. */
const COMMON = 12;
/** How much each of `tests` speaks of the changed lines: the names and quoted words in `lines`, the rarer among the tests the more. */
export function speaksOf(tests, lines, read) {
  const words = new Set([...lines.matchAll(/'([\w][\w.\-/]{3,60})'|\b([a-z]+[A-Z]\w+|\w+_\w+)\b/g)].map((found) => found[1] ?? found[2]));
  const texts = new Map(tests.map((test) => [test, read(test) ?? '']));
  const said = new Map();
  for (const word of words) {
    const by = tests.filter((test) => texts.get(test).includes(word));
    if (by.length <= COMMON) for (const test of by) said.set(test, (said.get(test) ?? 0) + 1 / by.length);
  }
  return said;
}

/** The ones that are never left out first, then those that speak of the changed lines, then the nearest to the change; the slowest first among equals. */
export function ordered(files, distance, times, must = new Set(), said = new Map()) {
  const rank = (file) => (must.has(file) ? [0, 0, 0, -(times[file] ?? UNKNOWN_S)] : [1, -(said.get(file) ?? 0), distance.get(file) ?? Number.MAX_SAFE_INTEGER, -(times[file] ?? UNKNOWN_S)]);
  const ranks = new Map(files.map((file) => [file, rank(file)]));
  return [...files].sort((a, b) => {
    const at = ranks.get(a).findIndex((value, i) => value !== ranks.get(b)[i]);
    return at < 0 ? a.localeCompare(b) : ranks.get(a)[at] - ranks.get(b)[at];
  });
}

/**
 * The check files a change asks for: the ones it may never skip and, for the rest, how many imports away from it each is.
 * `graph` maps each check file to what it imports; `sources` the screen's files to their text; `keys` are the words whose
 * text changed.
 */
export function screenChecks(changed, graph, sources = new Map(), keys = []) {
  const must = new Set();
  const distance = new Map();
  const near = (file, far) => distance.set(file, Math.min(far, distance.get(file) ?? Infinity));
  const sample = () => [...graph.keys()].forEach((check) => near(check, FAR));
  const reached = (file) => {
    let any = false;
    for (const [check, files] of graph) {
      if (!files.has(file)) continue;
      any = true;
      near(check, files.get(file));
    }
    return any;
  };
  for (const file of changed) {
    if (graph.has(file)) must.add(file);
    else if (file.startsWith('ui/locales/')) {
      LOCALE_RULES.filter((check) => graph.has(check)).forEach((check) => must.add(check));
      // Who says one of these words: the checks that name it, and the ones that draw a file that does.
      const says = (text) => keys.some((key) => text.includes(`'${key}'`) || text.includes(`"${key}"`) || text.includes(`\`${key}\``));
      let any = false;
      for (const [path, text] of sources) {
        if (path.startsWith('ui/locales/') || !says(text)) continue;
        if (graph.has(path)) {
          near(path, 0);
          any = true;
        } else any = reached(path) || any;
      }
      if (!any) sample();
    } else if (/^(ui|tests\/ui)\//.test(file) || /^(package(-lock)?\.json|vite\.config\.ts|tsconfig\.json)$/.test(file)) {
      if (!reached(file)) sample();
    }
  }
  for (const check of must) distance.delete(check);
  return { must: [...must], distance };
}

/** The check files that fit in the windows' time: every `must`, then the nearest, the biggest first; the rest is left. */
export function planScreen({ must, distance }, cost, budget = SCREEN_S * WINDOWS) {
  const files = [...must];
  let spent = files.reduce((sum, file) => sum + cost(file), 0);
  const left = [];
  for (const file of [...distance.keys()].sort((a, b) => distance.get(a) - distance.get(b) || cost(b) - cost(a) || a.localeCompare(b))) {
    if (files.length && spent + cost(file) > budget) left.push(file);
    else {
      files.push(file);
      spent += cost(file);
    }
  }
  return { files: files.sort(), left: left.sort() };
}

/** How many test files run at once: as many as the free memory holds, at most half the processors or three, at least two. On
 * 16 of them, 128 files took 92 s by 8 and by 15 at once: the rest only slowed the person and other agents, and made tests
 * lose to their time limits. */
export const atOnce = (free, processors) => Math.max(2, Math.min(Math.max(3, Math.ceil(processors / 2)), Math.floor(free / (300 * 2 ** 20))));

/**
 * Runs `files` in order, `width` at a time. With a `budget` in seconds, a file that would end after it is not started, and
 * one still running at `cut` is ended and counts as left out; a file of `must` is neither. `run` answers whether a file
 * passed, or 'cut' after the `limit` seconds it was given; `clock` answers seconds. While `tight` says the PC is almost out
 * of memory, because other runs started since, a file starts only beside one other at most.
 */
export async function pool(files, { width, budget = Infinity, cut = budget, must = new Set(), times = {}, run, tight = () => false, nap = () => sleep(1000), clock = () => Date.now() / 1000 }) {
  const began = clock();
  const queue = [...files];
  const done = { ran: [], failed: [], left: [] };
  let busy = 0;
  const worker = async () => {
    while (queue.length > 0) {
      if (busy >= 2 && tight()) {
        await nap();
        continue;
      }
      const file = queue.shift();
      const start = clock();
      const free = budget === Infinity || must.has(file);
      if (!free && start - began + (times[file] ?? UNKNOWN_S) > budget) {
        done.left.push(file);
        continue;
      }
      busy++;
      const passed = await run(file, free ? undefined : Math.max(1, cut - (start - began))).finally(() => busy--);
      times[file] = Math.round((clock() - start) * 10) / 10;
      if (passed === 'cut') {
        done.left.push(file);
        continue;
      }
      done.ran.push(file);
      if (!passed) done.failed.push(file);
    }
  };
  await Promise.all(Array.from({ length: width }, worker));
  done.left.sort();
  return done;
}

/** How many left-out files a run names: hundreds of them pushed the failure above out of what an agent reads. */
const NAMED = 5;
/** What a run says about what it left out; nothing when it ran all. */
export function leftOut(left, total, checks = [], allChecks = 0) {
  if (!left.length && !checks.length) return '';
  const part = (files, of, what) => (files.length ? `${files.length} of ${of} ${what} were left out:\n${files.slice(0, NAMED).map((file) => `  ${file}\n`).join('')}${files.length > NAMED ? `  and ${files.length - NAMED} more (\`npm test -- --list\` names all this change asks for)\n` : ''}` : '');
  return `${PARTIAL}: this run is partial, to answer in about a minute.\n${part(left, total, 'test files')}${part(checks, allChecks, 'screen check files')}CI runs them on every landed commit. Here: \`npm run test:all\`, or \`npm test -- --no-budget\` for what this change asks for.`;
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

/** The names of the words whose lines changed in the languages' files. */
function changedKeys(base, files) {
  const locales = files.filter((file) => file.startsWith('ui/locales/'));
  if (!locales.length) return [];
  const diff = git('diff', '-U0', git('merge-base', base, 'HEAD').trim(), '--', ...locales);
  return [...new Set([...diff.matchAll(/^[+-]\s*'([\w.-]+)'\s*:/gm)].map((found) => found[1]))];
}

/** The lines that came or went in the code: the words of a test say nothing of which other test checks them. */
function changedLines(base, files) {
  const code = files.filter((file) => /^(src|scripts|ui)\/.*\.(ts|tsx|mjs)$/.test(file) && !/\.test\.|^ui\/locales\//.test(file));
  if (!code.length) return '';
  const diff = git('diff', '-U0', git('merge-base', base, 'HEAD').trim(), '--', ...code);
  return diff.split('\n').filter((line) => /^[+-](?![+-]{2} )/.test(line)).join('\n');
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
  // Hundreds of tests share the same files: each file's imports are read out of it once, not once for each test.
  const named = new Map();
  const imports = (file, text) => named.get(file) ?? named.set(file, importsOf(file, text)).get(file);
  const of = (patterns) => new Map(patterns.flatMap((pattern) => globSync(pattern, { cwd: root })).map((file) => file.replaceAll('\\', '/')).map((file) => [file, closure(file, read, imports)]));
  return { tests: of([NODE_TESTS, SCRIPT_TESTS]), checks: of([CHECK_FILES]), read };
}

const cache = (...parts) => join(root, 'node_modules', '.cache', ...parts);
// Node keeps what it compiled of each file for the next process, the test files' and the ones they start.
const environment = () => ({ ...process.env, NODE_COMPILE_CACHE: cache('node-compile') });

/** No test file runs longer, also where no budget holds: one that does is ended, named and failed. */
export const CAP_S = 300;
/** How long the output of a program that ended may stay open: something it started still holds it. */
const DRAIN_S = 5;

/** Its own children go with it. */
function endTree(child) {
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
  else child.kill('SIGKILL');
}

/**
 * Runs one Node program of this repository beside whatever else runs, and shows what it said when it ends. Past `limit`
 * seconds it is `cut` (the budget); past `cap` with no limit it is `hung`.
 */
export function start(args, { env = environment(), limit, cap, spawner = spawn, end = endTree } = {}) {
  return new Promise((done) => {
    const child = spawner(process.execPath, args, { cwd: root, env, windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    let cut = false;
    let hung = false;
    let draining;
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (text) => (output = (output + text).slice(-8000)));
    const most = limit ?? cap;
    const timer = most === undefined ? undefined : setTimeout(() => {
      if (limit === undefined) hung = true;
      else cut = true;
      end(child);
    }, most * 1000);
    const over = (code, said) => {
      clearTimeout(timer);
      clearTimeout(draining);
      done({ code, output: said, cut, hung });
    };
    child.on('error', (error) => over(1, error.message));
    // `close` waits for every holder of the pipes, and a process the program left behind may never end.
    child.on('exit', () => {
      // What it did in its time stands.
      clearTimeout(timer);
      draining = setTimeout(() => {
        output += `\nIt ended, but a process it started still holds its output.`;
        child.stdout.destroy();
        child.stderr.destroy();
      }, DRAIN_S * 1000);
    });
    child.on('close', (code) => over(code, output));
  });
}

/** The files that failed again alone. A timing test can lose to a full PC once; a fault of the change comes back, and more
 * failures than CI runs again are no chance. */
export async function failedAgain(failed, run, say = console.log) {
  if (failed.length > MOST) return failed;
  const still = [];
  for (const file of failed) {
    if (await run(file)) say(`Passed on the second try, alone: ${file}. Read its failure above if this change could reach it.`);
    else still.push(file);
  }
  return still;
}

async function nodeTests(files, distance, budget, said) {
  const stored = cache('faber-test-times.json');
  const times = JSON.parse(readOrNull(stored) ?? '{}');
  const noFsync = pathToFileURL(join(root, 'scripts', 'checks', 'test-no-fsync.mjs')).href;
  const must = new Set(files.filter((file) => DURABILITY.has(file) || file in READERS));
  const run = async (file, limit) => {
    // The scripts' tests are as `npm run test:scripts` runs them.
    const args = [...(file.startsWith('scripts/') ? [] : ['--import', noFsync]), file];
    const { code, output, cut, hung } = await start(args, { limit, cap: CAP_S });
    if (cut) return 'cut';
    if (hung) console.log(`HUNG ${file}: still running after ${CAP_S} s, so it was ended.\n${output}`);
    else if (code !== 0) console.log(`FAILED ${file}\n${output}`);
    return code === 0 && !hung;
  };
  const began = Date.now();
  const done = await pool(ordered(files, distance, times, must, said), { width: atOnce(freemem(), availableParallelism()), budget, cut: budget + CUT_S - BUDGET_S, must, times, run, tight: () => freemem() < 2 ** 30 });
  mkdirSync(cache(), { recursive: true });
  writeFileSync(stored, JSON.stringify(times));
  console.log(`Tests: ${done.ran.length} files ran in ${((Date.now() - began) / 1000).toFixed(0)} s, ${done.failed.length} failed.`);
  const slowest = [...done.ran].sort((a, b) => times[b] - times[a]).slice(0, 5);
  if (slowest.length) console.log(`Slowest test files: ${slowest.map((file) => `${file} ${times[file]} s`).join(', ')}`);
  return { ...done, run };
}

async function screenTests(files) {
  if (!files) return true;
  const began = Date.now();
  const asked = files.length ? ['--files', files.map((file) => file.slice('tests/ui/'.length, -'.check.ts'.length)).join(',')] : [];
  const { code, output } = await start(['scripts/ui-suite.mjs', ...asked]);
  console.log(`${output}\nScreen checks: ${((Date.now() - began) / 1000).toFixed(0)} s`);
  return code === 0;
}

async function main(argv) {
  const { values } = parseArgs({ args: argv, options: { all: { type: 'boolean' }, list: { type: 'boolean' }, 'no-scripts': { type: 'boolean' }, 'no-budget': { type: 'boolean' }, base: { type: 'string', default: 'origin/dev' } } });
  const graph = graphOf();
  const every = [...graph.tests.keys()].filter((test) => test.startsWith('tests/')).sort();
  const changed = values.all ? [] : changedSince(values.base);
  const chosen = values.all ? { node: every, scripts: [...graph.tests.keys()].filter((test) => test.startsWith('scripts/')).sort(), screen: true, distance: new Map() } : select(changed, graph.tests);
  // A caller that runs `npm run test:scripts` itself leaves them out here.
  chosen.scripts = values['no-scripts'] ? [] : chosen.scripts;
  const whole = values.all || values['no-budget'];
  // Null: no screen check. None named: the whole suite.
  let screen = chosen.screen ? { files: [], left: [] } : null;
  if (screen && !whole) {
    const sources = new Map([...globSync('ui/**/*.{ts,tsx}', { cwd: root }).map((file) => file.replaceAll('\\', '/')), ...graph.checks.keys()].map((file) => [file, graph.read(file) ?? '']));
    const cost = (file) => (sources.get(file)?.match(/\bcheck\(/g)?.length ?? 1) * CHECK_S;
    screen = planScreen(screenChecks(changed, graph.checks, sources, changedKeys(values.base, changed)), cost);
    if (!screen.files.length) screen = null;
  }
  const checks = !screen ? 'none' : screen.files.length ? `${screen.files.length} of ${graph.checks.size} files` : 'all';
  console.log(`Chosen: ${chosen.node.length} Node test files, ${chosen.scripts.length} script test files, screen checks ${checks}.`);
  if (values.list) {
    for (const test of [...chosen.node, ...chosen.scripts, ...(screen?.files ?? [])]) console.log(test);
    return 0;
  }
  const files = [...chosen.node, ...chosen.scripts];
  // The screen's run is the slowest, so it starts first; the rest goes beside it.
  const [checked, node] = await Promise.all([
    screenTests(screen?.files),
    files.length ? nodeTests(files, chosen.distance, whole ? Infinity : BUDGET_S, whole ? undefined : speaksOf(files, changedLines(values.base, changed), graph.read)) : { failed: [], left: [] },
  ]);
  // Only once everything else ended is the PC as quiet as it gets.
  const failed = await failedAgain(node.failed, node.run);
  const passed = failed.length === 0 && checked;
  const partial = leftOut(node.left, files.length, screen?.left, graph.checks.size);
  if (partial) console.log(partial);
  console.log(!passed ? `Tests FAILED: ${[...failed, ...(checked ? [] : ['the screen checks'])].join(', ')}.` : partial ? `Partial: only the tests that ran passed, ${PARTIAL}.` : 'Every chosen test passed.');
  return passed ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) process.exitCode = await main(process.argv.slice(2));
