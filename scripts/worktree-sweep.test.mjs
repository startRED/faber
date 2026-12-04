import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { scheduleWorktreeSweep } from './cargo.mjs';
import { onlyMarkers, optionsFor, sweepWorktrees } from './worktree-sweep.mjs';

const now = Date.now();
const day = 86400000;
const old = (file) => utimesSync(file, new Date(now - 9 * day), new Date(now - 9 * day));
function fixture(t) {
  const parent = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'faber-worktree-sweep-')));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const main = path.join(parent, 'main');
  mkdirSync(main);
  const records = [{ folder: main }];
  const statuses = new Map();
  const commits = new Map();
  const calls = [];
  function add(name, options = {}) {
    const folder = path.join(options.ship ? path.join(main, '.faber', 'verify') : parent, name);
    records.push({ ...options, folder });
    if (!options.missing) {
      mkdirSync(folder, { recursive: true });
      writeFileSync(path.join(folder, '.git'), 'gitdir: fixture');
      if (!options.recent) {
        old(path.join(folder, '.git'));
        old(folder);
      }
    }
    statuses.set(folder, options.status ?? '');
    commits.set(folder, options.unmerged !== true);
    return folder;
  }
  function git(args, cwd) {
    if (args[0] === '-c' && args[1].startsWith('core.excludesFile=')) {
      const ignores = readFileSync(args[1].slice('core.excludesFile='.length), 'utf8');
      assert.deepEqual(ignores.trim().split('\n'), ['/.faber-lane.stopped', '/.faber-lane.landed', '/.faber/mock/']);
      return git(args.slice(2), cwd);
    }
    if (args[0] === 'worktree' && args[1] === 'list') {
      assert.deepEqual(args, ['worktree', 'list', '--porcelain', '-z']);
      return records.map((r) => [
        'worktree ' + r.folder, 'HEAD abc', r.ship ? 'detached' : 'branch refs/heads/lane',
        ...(r.lock ? ['locked ' + r.lock] : r.locked ? ['locked'] : []), '',
      ].join('\0')).join('\0') + '\0';
    }
    if (args[0] === 'worktree') {
      calls.push(args);
      if (args[1] === 'remove') records.splice(records.findIndex((r) => r.folder === args.at(-1)), 1);
      return '';
    }
    if (args.includes('--absolute-git-dir')) return path.join(main, '.git', 'worktrees', path.basename(cwd));
    if (args.includes('--git-common-dir')) return path.join(main, '.git');
    if (args[0] === 'status') return statuses.get(cwd);
    if (args[0] === 'merge-base' && commits.get(cwd)) return '';
    if (args[0] === 'log') return String(Math.floor((now - 9 * day) / 1000));
    throw Error('unexpected git ' + args.join(' '));
  }
  return { main, add, git, calls, statuses };
}

test('the manual options are dry-run, JSON, and a positive whole number of days', () => {
  assert.deepEqual(optionsFor([]), { dryRun: false, json: false, staleDays: 7 });
  assert.deepEqual(optionsFor(['--dry-run', '--stale-days', '3', '--json']), { dryRun: true, json: true, staleDays: 3 });
  for (const args of [['--force'], ['--stale-days'], ['--stale-days', '0'], ['--stale-days', '1.5']]) {
    assert.throws(() => optionsFor(args), /Usage/);
  }
});

test('a dry run keeps the main checkout, live processes, locks, recent folders and real local work', (t) => {
  const { main, add, git, calls } = fixture(t);
  const clean = add('expired');
  const markers = add('markers', { status: '!! .faber/mock/\0?? .faber-lane.stopped\0' });
  add('locked', { locked: true });
  add('recent', { recent: true });
  add('current');
  add('unmerged', { unmerged: true });
  add('ignored-secret', { status: '!! .env.local\0' });
  add('tracked-edit', { status: ' M src.ts\0' });
  const running = add('running');
  const similar = add('running-backup');
  const missing = add('missing', { missing: true });
  const results = sweepWorktrees({ git, current: path.join(path.dirname(main), 'current'), dryRun: true, now,
    paths: () => [path.join(running, 'nested', 'bin.exe')] });
  assert.deepEqual(results.filter((r) => r.action === 'would-remove').map((r) => r.path), [clean, markers, similar, missing]);
  assert.deepEqual(calls, []);
  assert.equal(onlyMarkers('R  .faber-lane.stopped\0old-name\0'), false);
  assert.equal(onlyMarkers('?? .faber/mockery\0'), false);
});

test('shipping cleans only owned stale or missing temporary copies and keeps living or protected locks', (t) => {
  const { main, add, git, calls } = fixture(t);
  const dead = add('ship-dead', { ship: true, lock: 'pid=123', recent: true });
  const stale = add('ship-stale', { ship: true, locked: true });
  const gone = add('ship-missing', { ship: true, lock: 'pid=123', missing: true });
  add('ship-recent', { ship: true, locked: true, recent: true });
  add('ship-alive', { ship: true, lock: 'pid=456', missing: true });
  add('ship-kept', { ship: true, lock: 'external protection' });
  add('old-lane');
  const results = sweepWorktrees({ git, current: main, onlyShip: true, now, live: (pid) => pid === 456, paths: () => [] });
  assert.deepEqual(results.map(({ path: folder, action }) => [folder, action]), [dead, stale, gone].map((folder) => [folder, 'removed']));
  assert.deepEqual(calls, [
    ...[dead, stale].flatMap((folder) => [
      ['worktree', 'unlock', folder], ['worktree', 'remove', '--force', '--force', '--', folder],
    ]),
    ['worktree', 'unlock', gone], ['worktree', 'remove', '--', gone],
    ['worktree', 'prune', '--expire=never'],
  ]);
});

test('cleanup rechecks new local edits and never forces removal of a clean lane', (t) => {
  const { main, add, git, calls, statuses } = fixture(t);
  const changed = add('changed');
  const clean = add('clean');
  const markers = add('markers', { status: '?? .faber-lane.landed\0' });
  const result = sweepWorktrees({
    git, current: main, now, paths: () => { statuses.set(changed, '?? unfinished.ts\0'); return []; },
  });
  assert.equal(result.find((r) => r.path === changed).action, 'keep');
  assert.deepEqual(calls, [['worktree', 'remove', '--', clean], ['worktree', 'remove', '--', markers]]);
});

test('a failed process scan keeps data and reports why', (t) => {
  const { main, add, git, calls } = fixture(t);
  const lane = add('maybe-in-use');
  const results = sweepWorktrees({ git, current: main, now, paths() { throw Error('process scan failed'); } });
  assert.deepEqual(results.find((r) => r.path === lane), { path: lane, action: 'error', why: 'process scan failed' });
  assert.deepEqual(calls, []);
});

test('only the hourly storage receipt launches a hidden, detached worktree sweep', () => {
  const copy = path.resolve('active-worktree');
  const starts = [];
  let detached = false;
  const launch = (command, args, options) => {
    starts.push({ command, args, options });
    return { on: (event) => assert.equal(event, 'error'), unref: () => { detached = true; } };
  };
  const receipt = 'Faber worktree sweep due\r\nBuild storage: 25.1 GB -> 23.9 GB\n';
  assert.equal(scheduleWorktreeSweep(receipt, copy, { CI: 'true' }, launch), receipt.split('\r\n')[1]);
  assert.equal(scheduleWorktreeSweep('ordinary output\n', copy, {}, launch), 'ordinary output\n');
  assert.deepEqual(starts, []);
  assert.equal(scheduleWorktreeSweep(receipt, copy, {}, launch), receipt.split('\r\n')[1]);
  assert.equal(starts.length, 1);
  assert.equal(starts[0].command, process.execPath);
  assert.equal(path.basename(starts[0].args[0]), 'worktree-sweep.mjs');
  assert.deepEqual(starts[0].options, { cwd: copy, env: {}, detached: true, stdio: 'ignore', windowsHide: true });
  assert.equal(detached, true);
});
