// The Rust engine and the TypeScript one, given the same work and compared: answers, events, what the CLIs were sent and the
// files left on disk. How to write a case: tests/compare/README.md.
//
//   node scripts/compare/run.mjs [--cases <texts or globs, with commas>] [--engine both|rust|ts|golden] [--workers 4] [--all] [--report <file>] [--table <file>]
//   node scripts/compare/run.mjs record [--cases ...]     stores the Rust answers in tests/compare/golden/
//   node scripts/compare/run.mjs coverage                 the commands no stored answer covers
//
// both     runs Rust and TypeScript and compares them (the default)
// golden   runs TypeScript and compares it with what `record` stored: needs no Rust program, which is what CI runs
// --report writes what became of each command: equal, different, missing (not written yet) or unreached
// --table  the same as a page to read, with every command there is; run it with every case
// rust, ts runs one engine twice and compares it with itself, to find what is not steady
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { alike } from './alike.mjs';
import { differences, explanations, judge, openAlike, unexplained } from './differ.mjs';
import { program, ROOT } from './engine.mjs';
import { play } from './play.mjs';
import { table } from './table.mjs';

const CASES = path.join(ROOT, 'tests/compare');
const GOLDEN = path.join(CASES, 'golden');
const beside = path.resolve(ROOT, '../ts-tmp');
/** Short, so a copy of a repository inside it stays under Windows' path limit. */
const WORLDS = process.env.FABER_COMPARE_DIR ?? path.join(existsSync(beside) ? beside : os.tmpdir(), 'compare');

function options(argv) {
  const opts = { mode: 'run', engine: 'both', workers: 4, cases: '', all: false, keep: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (['record', 'coverage'].includes(arg)) opts.mode = arg;
    else if (arg === '--all') opts.all = true;
    else if (arg === '--keep') opts.keep = true;
    else if (['--cases', '--engine', '--workers', '--report', '--table'].includes(arg) && argv[i + 1]) opts[arg.slice(2)] = argv[++i];
    else throw new Error(`unknown argument ${arg}`);
  }
  if (!['both', 'rust', 'ts', 'golden'].includes(opts.engine)) throw new Error('--engine is both, rust, ts or golden');
  return opts;
}

/** Every case of the folder: a file exports one, or a list. Its name is the file's, and the case's own after a slash. */
export async function cases(wanted = '') {
  const found = [];
  for (const file of readdirSync(CASES).filter((name) => /\.case\.(mjs|json)$/.test(name)).sort()) {
    const held = file.endsWith('.json') ? JSON.parse(readFileSync(path.join(CASES, file), 'utf8')) : (await import(pathToFileURL(path.join(CASES, file)).href)).default;
    const stem = file.replace(/\.case\.\w+$/, '');
    for (const test of [held].flat()) found.push({ ...test, name: test.name ? `${stem}/${test.name}` : stem });
  }
  const rule = wanted && new RegExp(wanted.split(',').map((one) => one.replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*').replaceAll('?', '.')).join('|'));
  return found.filter((test) => !rule || rule.test(test.name));
}

const LONG = 1200;

const digestOf = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16);
const big = (value) => { const json = value && typeof value === 'object' ? JSON.stringify(value) : ''; return json.length > LONG ? json : undefined; };

/** Counts the large values, so those met again are stored once. */
function count(value, met) {
  const json = big(value);
  if (!json) return;
  met.set(digestOf(json), (met.get(digestOf(json)) ?? 0) + 1);
  if (met.get(digestOf(json)) === 1) for (const item of Object.values(value)) count(item, met);
}

/** A golden file keeps each long text, and each large value met twice, once by its digest in `golden/texts/`. */
function pack(value, texts, met) {
  if (typeof value === 'string' && value.length > LONG) {
    texts.set(digestOf(value), value);
    return { $text: digestOf(value) };
  }
  const json = big(value);
  if (json && met.get(digestOf(json)) > 1) {
    texts.set(digestOf(json), json);
    return { $value: digestOf(json) };
  }
  if (Array.isArray(value)) return value.map((item) => pack(item, texts, met));
  return value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([name, item]) => [name, pack(item, texts, met)])) : value;
}

function unpack(value) {
  if (Array.isArray(value)) return value.map(unpack);
  if (!value || typeof value !== 'object') return value;
  if (typeof value.$text === 'string') return readFileSync(path.join(GOLDEN, 'texts', `${value.$text}.txt`), 'utf8');
  if (typeof value.$value === 'string') return JSON.parse(readFileSync(path.join(GOLDEN, 'texts', `${value.$value}.txt`), 'utf8'));
  return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, unpack(item)]));
}

/** Whether the other engine goes on with the case at some point. */
const changes = ({ steps }) => [steps].flat(2).some((step) => step.engine === 'other');
const goldenFile = (name) => path.join(GOLDEN, `${name.replaceAll('/', '--')}.json`);
/** One line per step, conversation, call and file, so a change in a golden file reads as one. */
const lines = (transcript) => `{\n${Object.entries(transcript).map(([part, held]) => (Array.isArray(held)
  ? `${JSON.stringify(part)}:[\n${held.map((item) => JSON.stringify(item)).join(',\n')}\n]`
  : `${JSON.stringify(part)}:{\n${Object.entries(held).map(([name, item]) => `${JSON.stringify(name)}:${JSON.stringify(item)}`).join(',\n')}\n}`)).join(',\n')}\n}\n`;

/** What the stored answers cover: a command counts once some case gets a good answer from it, and once it refuses. */
export function coverage(list) {
  const known = JSON.parse(readFileSync(path.join(CASES, 'commands.json'), 'utf8'));
  const called = new Map();
  for (const test of list) {
    for (const step of JSON.parse(readFileSync(goldenFile(test.name), 'utf8')).steps) {
      if (step.command) (called.get(step.command) ?? called.set(step.command, new Set()).get(step.command)).add('ok' in step ? 'good' : 'bad');
    }
  }
  const names = known.commands.map((one) => one.name);
  const uncalled = names.filter((name) => !called.get(name)?.has('good'));
  return {
    commands: names.length,
    good: names.length - uncalled.length,
    bad: names.filter((name) => called.get(name)?.has('bad')).length,
    unexplained: uncalled.filter((name) => !known.uncovered[name]),
    explained: uncalled.filter((name) => known.uncovered[name]).map((name) => `${name}: ${known.uncovered[name]}`),
    unknown: [...called.keys()].filter((name) => !names.includes(name)),
  };
}

function commitOf(file) {
  try { return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: path.dirname(file), encoding: 'utf8', windowsHide: true }).trim(); } catch { return undefined; }
}

async function main() {
  const opts = options(process.argv.slice(2));
  const list = await cases(opts.cases);
  if (!list.length) throw new Error(`no case is called ${opts.cases}`);
  if (opts.mode === 'coverage') return console.log(JSON.stringify(coverage(list), null, 2));
  const kinds = opts.mode === 'record' ? ['rust'] : { both: ['rust', 'ts'], golden: ['ts'], rust: ['rust', 'rust'], ts: ['ts', 'ts'] }[opts.engine];
  for (const kind of new Set(kinds)) {
    const [command, args] = program(kind);
    for (const file of [command, ...args]) if (!existsSync(file)) throw new Error(`the ${kind} engine is not at ${file}`);
  }
  const accepted = explanations(path.join(ROOT, 'scripts/compare/explained.json'));
  const begun = Date.now();
  // Of one length whatever the process: sizes on disk count the paths written there.
  const run = path.join(WORLDS, String(process.pid).padStart(6, '0'));
  const texts = new Map();
  const results = [];
  const tally = new Map();
  const kept = [];
  // The slowest first, so no long case is left alone at the end.
  const queue = list.map((test, i) => ({ test, i })).sort((a, b) => (b.test.slow ?? 0) - (a.test.slow ?? 0));
  const work = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const { test, i } = next;
      // Folders of one length: a text cut at a width is cut at the same place.
      const alone = kinds.length === 1 || kinds[0] === kinds[1];
      const plays = await Promise.all(kinds.map((kind, k) => play({ ...test, alone: alone && opts.engine !== 'golden' }, kind, path.join(run, `${i}${'ab'[k]}`), { keep: opts.keep })));
      const problems = plays.flatMap((one, k) => one.problems.map((problem) => `${kinds[k]}: ${problem}`));
      let found = [];
      const golden = goldenFile(test.name);
      if (opts.engine === 'golden' && opts.mode === 'run' && !existsSync(golden)) problems.push('no answer of Rust is stored: run record');
      else if (opts.mode === 'record') {
        if (!problems.length) kept.push([test.name, plays[0].transcript]);
      } else {
        const [rust, own] = (opts.engine === 'golden' ? [unpack(JSON.parse(readFileSync(golden, 'utf8'))), plays[0].transcript] : plays.map((one) => one.transcript)).map(alike);
        const [a, b] = openAlike(rust, own, changes(test));
        found = unexplained(test.name, differences(a, b), accepted);
        judge(tally, a, b, found, test.name);
      }
      const failed = problems.length || found.length;
      console.log(`${failed ? 'FAIL' : 'ok  '} ${test.name} ${(Math.max(...plays.map((one) => one.ms)) / 1000).toFixed(1)}s${plays[0].trace.length ? ` (${plays[0].trace.join(', ')})` : ''}`);
      for (const problem of problems) console.log(`       ${problem}`);
      for (const { where, a, b } of opts.all ? found : found.slice(0, 8)) console.log(`       ${where}\n         ${a}\n         ${b}`);
      if (!opts.all && found.length > 8) console.log(`       and ${found.length - 8} more (--all)`);
      results.push({ failed });
    }
  };
  await Promise.all(Array.from({ length: Number(opts.workers) }, work));
  if (opts.mode === 'record') {
    mkdirSync(path.join(GOLDEN, 'texts'), { recursive: true });
    const met = new Map();
    for (const [, transcript] of kept) for (const part of Object.values(transcript)) for (const item of Object.values(part)) count(item, met);
    for (const [name, transcript] of kept) writeFileSync(goldenFile(name), lines(pack(transcript, texts, met)));
    for (const [digest, text] of texts) writeFileSync(path.join(GOLDEN, 'texts', `${digest}.txt`), text);
    // A case that failed keeps what was stored of it, and the texts with it.
    if (!opts.cases && kept.length === list.length) {
      const used = new Set(texts.keys());
      for (const name of readdirSync(path.join(GOLDEN, 'texts'))) if (!used.has(name.slice(0, -4))) rmSync(path.join(GOLDEN, 'texts', name));
      const named = new Set(list.map((test) => path.basename(goldenFile(test.name))));
      for (const name of readdirSync(GOLDEN)) if (name.endsWith('.json') && !named.has(name)) rmSync(path.join(GOLDEN, name));
    }
  }
  if (!opts.keep) rmSync(run, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  else console.log(`worlds kept in ${run}`);
  if (tally.size && kinds.includes('ts')) {
    const of = (state) => [...tally].filter(([, held]) => held.state === state).map(([name]) => name).sort();
    console.log(`commands: ${of('equal').length} equal, ${of('different').length} different, ${of('missing').length} not written, ${of('unreached').length} not reached`);
    for (const [state, words] of [['different', 'different'], ['missing', 'not written']]) if (of(state).length) console.log(`  ${words}: ${of(state).join(' ')}`);
    // An engine that never answered says nothing of any command: the page keeps what it said before.
    if (opts.table && tally.size === of('unreached').length) console.log(`${opts.table} was not written: the engine answered nothing`);
    else if (opts.table) writeFileSync(opts.table, table(JSON.parse(readFileSync(path.join(CASES, 'commands.json'), 'utf8')), tally, { cases: list.length, equal: results.filter((one) => !one.failed).length, host: program('ts')[1][0], commit: process.env.FABER_TS_COMMIT ?? commitOf(program('ts')[1][0]) }));
    if (opts.report) writeFileSync(opts.report, `${JSON.stringify(Object.fromEntries([...tally].sort(([a], [b]) => (a < b ? -1 : 1))), null, 1)}\n`);
  }
  const failed = results.filter((one) => one.failed).length;
  if (!opts.cases) for (const entry of accepted.filter((one) => !one.used)) console.log(`never needed in explained.json: ${entry.where}`);
  console.log(`${results.length - failed} of ${results.length} cases equal, in ${((Date.now() - begun) / 1000).toFixed(0)} s`);
  process.exitCode = failed ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
