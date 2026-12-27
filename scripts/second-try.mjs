// Runs a Node command and, in CI, runs what failed once more before calling it red (docs/dev/testing.md#second-try).
//
//   node scripts/second-try.mjs <file> [arguments]     the whole program again
//   node scripts/second-try.mjs --test [options] <glob> only the test files that failed, each from its start
//
// Node's own `--test-rerun-failures` is not used: in Node 24.16 a test made in a loop that always fails passes on its
// second run, since it is told from its siblings by their shared line.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tolerated } from './ui-suite.mjs';

/** More failures than this in one job are no chance: they are not run again. */
export const MOST = 2;

/** The line CI shows on the run's page, so a pass on the second try is never silent. */
export const notice = (name) => `::warning title=Passed on the second try::${name.replaceAll('%', '%25').replace(/\r?\n/g, ' ')}`;

/** What to run after `args` failed, given the test files that failed; null when a second try would prove nothing. */
export function again(args, files) {
  if (!args.includes('--test')) return args;
  const failed = [...new Set(files)];
  if (!failed.length || failed.length > MOST) return null;
  return [...args.filter((arg) => arg.startsWith('--') && !arg.startsWith('--test-shard')), ...failed];
}

/** Runs `args`; `run(args)` gives { code, files }. A failure that comes back, or any outside CI and in the nightly run, stays one. */
export function secondTry(args, run, env = process.env, say = console.log) {
  const first = run(args);
  if (first.code === 0 || !tolerated(env)) return first.code;
  const next = again(args, first.files);
  if (!next) return first.code;
  say(`Failed once. Again: node ${next.join(' ')}`);
  const second = run(next);
  if (second.code === 0) say(notice(next === args ? args.join(' ') : first.files.join(', ')));
  return second.code;
}

/** As a test reporter, this file writes the path of each file with a failed test. */
export default async function* failedFiles(events) {
  for await (const { type, data } of events) if (type === 'test:fail' && data.file) yield `${data.file}\n`;
}

function run(args) {
  const folder = mkdtempSync(join(tmpdir(), 'faber-second-try-'));
  const list = join(folder, 'failed.txt');
  const reporters = args.includes('--test')
    ? ['--test-reporter=spec', '--test-reporter-destination=stdout', `--test-reporter=${pathToFileURL(import.meta.filename)}`, `--test-reporter-destination=${list}`] : [];
  try {
    const { status } = spawnSync(process.execPath, [...reporters, ...args], { stdio: 'inherit', windowsHide: true });
    let files = [];
    try { files = [...new Set(readFileSync(list, 'utf8').split('\n').filter(Boolean))]; } catch { /* Not a test run, or it ended before it wrote. */ }
    return { code: status ?? 1, files };
  } finally { rmSync(folder, { recursive: true, force: true }); }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) process.exitCode = secondTry(process.argv.slice(2), run);
