import { execFileSync } from 'node:child_process';
import { lstatSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { OLD, parseWorktrees, readWorktree } from './space.mjs';

const DAY = OLD / 7;
const SHIP_IDLE = DAY / 12;
const usage = 'Usage: node scripts/landing/worktree-sweep.mjs [--dry-run] [--stale-days <n>] [--json]';
const run = (command, args, options = {}) => execFileSync(command, args, {
  encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, maxBuffer: 32 << 20, ...options,
});
const normalize = (folder) => process.platform === 'win32' ? path.normalize(folder).toLowerCase() : path.normalize(folder);
const inside = (folder, root) => {
  const relative = path.relative(normalize(root), normalize(folder));
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep));
};
function stat(file) {
  try { return lstatSync(file); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

export function optionsFor(args) {
  const options = { dryRun: false, json: false, staleDays: 7 };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--dry-run') options.dryRun = true;
    else if (args[i] === '--json') options.json = true;
    else if (args[i] === '--stale-days' && /^\d+$/.test(args[i + 1] ?? '')) {
      options.staleDays = Number(args[++i]);
      if (!Number.isSafeInteger(options.staleDays * DAY) || options.staleDays < 1) throw Error(usage);
    } else throw Error(usage);
  }
  return options;
}

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code !== 'ESRCH'; }
}

function processPaths() {
  if (process.platform === 'win32') {
    const script = fileURLToPath(new URL('./worktree-processes.ps1', import.meta.url));
    const output = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', readFileSync(script, 'utf8')], { timeout: 15000 });
    return JSON.parse(output);
  }
  if (process.platform === 'linux') {
    const paths = [];
    const read = (file) => { try { paths.push(readlinkSync(file)); } catch (error) {
      if (!['ENOENT', 'ESRCH', 'EACCES', 'EPERM', 'EINVAL'].includes(error.code)) throw error;
    } };
    for (const pid of readdirSync('/proc').filter((entry) => /^\d+$/.test(entry))) {
      const proc = path.join('/proc', pid);
      read(path.join(proc, 'cwd'));
      read(path.join(proc, 'exe'));
      try { for (const fd of readdirSync(path.join(proc, 'fd'))) read(path.join(proc, 'fd', fd)); }
      catch (error) { if (!['ENOENT', 'ESRCH', 'EACCES', 'EPERM'].includes(error.code)) throw error; }
    }
    return paths;
  }
  return run('lsof', ['-nP', '-Fn'], { timeout: 15000 }).split('\n')
    .filter((line) => line.startsWith('n/')).map((line) => line.slice(1));
}

// Explicitly generated markers are the only dirty entries eligible for forced removal.
export function onlyMarkers(status) {
  return status.split('\0').filter(Boolean).every((entry) => {
    if (!entry.startsWith('?? ') && !entry.startsWith('!! ')) return false;
    return /^(\.faber-lane\.(stopped|landed)|\.faber\/mock\/.*)$/.test(entry.slice(3));
  });
}

const listArgs = ['worktree', 'list', '--porcelain', '-z'];
const protectedActivity = ['index', 'HEAD', 'logs/HEAD', 'FETCH_HEAD'];

export function sweepWorktrees({
  git, current, dryRun = false, staleDays = 7, onlyShip = false, now = Date.now(), paths = processPaths, live = alive,
}) {
  const list = () => parseWorktrees(git(listArgs));
  const records = list();
  if (!records.length || !path.isAbsolute(records[0].path)) throw Error('Could not identify the main checkout.');
  const main = records[0].path;
  const active = () => paths().filter((p) => typeof p === 'string' && path.isAbsolute(p)).flatMap((p) => {
    try { return [p, realpathSync.native(p)]; } catch { return [p]; }
  });
  let snapshot;
  const isBusy = (folder) => (snapshot ??= active()).some((p) => inside(p, folder));

  function decide(record, registeredNow = records, recheck = false) {
    const folder = record.path;
    if (!path.isAbsolute(folder) || path.resolve(folder) === path.parse(folder).root) return { why: 'unsafe path' };
    if (inside(main, folder) || inside(current, folder)) return { why: 'main or current checkout' };
    if (registeredNow.some((other) => other.path !== folder && inside(other.path, folder))) return { why: 'contains another worktree' };

    const verify = path.dirname(folder);
    const faber = path.dirname(verify);
    const ship = record.detached && /^ship-[a-zA-Z0-9]+$/.test(path.basename(folder)) &&
      path.basename(verify) === 'verify' && path.basename(faber) === '.faber' &&
      registeredNow.some((owner) => normalize(owner.path) === normalize(path.dirname(faber)));
    if (onlyShip && !ship) return { why: 'not a temporary shipping worktree' };
    const pid = /^pid=([1-9]\d*)$/.exec(record.lockReason ?? '')?.[1];
    if (record.locked && (!ship || (record.lockReason && !pid))) return { why: 'locked in Git' };
    if (ship && pid && (!Number.isSafeInteger(Number(pid)) || live(Number(pid)))) return { why: 'shipping process is running' };

    if (!stat(path.parse(folder).root)) return { why: 'worktree volume is unavailable' };
    const folderStat = stat(folder);
    if (!folderStat) {
      const parent = path.dirname(folder);
      if (!stat(parent)?.isDirectory() || normalize(realpathSync.native(parent)) !== normalize(parent)) {
        return { why: 'worktree parent is unavailable or linked' };
      }
      return { remove: 'missing', why: 'folder is missing' };
    }
    // Refuse links both at and above the folder. The path passed to Git must resolve to this exact checkout.
    if (!folderStat.isDirectory() || normalize(realpathSync.native(folder)) !== normalize(folder) ||
        !stat(path.join(folder, '.git'))?.isFile()) return { why: 'could not verify the checkout folder' };
    const gitDir = git(['rev-parse', '--absolute-git-dir'], folder).trim();
    const common = git(['rev-parse', '--path-format=absolute', '--git-common-dir'], folder).trim();
    if (normalize(common) !== normalize(path.join(main, '.git')) ||
        normalize(path.dirname(gitDir)) !== normalize(path.join(common, 'worktrees'))) return { why: 'unexpected Git directory' };

    if (ship) {
      if (!pid && now - Math.max(folderStat.mtimeMs, stat(path.join(folder, '.git')).mtimeMs, stat(gitDir)?.mtimeMs ?? 0) <= SHIP_IDLE) {
        return { why: 'recent shipping worktree without a PID' };
      }
      return isBusy(folder) ? { why: 'a live process uses the path' } : { remove: 'ship', why: 'abandoned shipping worktree' };
    }

    if (record.prunable || !record.head) return { why: 'could not verify the Git record' };
    if (now - folderStat.mtimeMs <= staleDays * DAY || stat(path.join(folder, '.faber-lane'))) return { why: 'recent or claimed worktree' };
    if (protectedActivity.some((name) => {
      const file = stat(path.join(gitDir, name));
      return file && now - file.mtimeMs <= staleDays * DAY;
    })) return { why: 'recent Git activity' };
    const markers = ['.faber-lane.stopped', '.faber-lane.landed', '.faber/mock'];
    if (markers.some((name) => {
      const info = stat(path.join(folder, name));
      return info && now - info.mtimeMs <= staleDays * DAY;
    })) return { why: 'recent lane activity' };

    if (recheck && isBusy(folder)) return { why: 'a live process uses the path' };
    const status = git(['status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignored=matching', '--ignore-submodules=none'], folder);
    if (!onlyMarkers(status)) return { why: 'local changes or files' };
    // readWorktree also recognizes a squash whose changed files are already on the base.
    const read = readWorktree(record, (args, cwd) => args[0] === 'status' ? '' : git(args, cwd), now);
    if (!read.merged || read.age == null || read.age <= staleDays * DAY) return { why: 'unmerged, recent or unreadable work' };
    return isBusy(folder) ? { why: 'a live process uses the path' } :
      { remove: status ? 'markers' : 'clean', why: 'expired work already on origin/dev' };
  }

  const results = [];
  let removedOrphans = false;
  for (const record of records) {
    if (onlyShip && !record.detached) continue;
    try {
      const verdict = decide(record);
      if (onlyShip && !verdict.remove) continue;
      if (!verdict.remove || dryRun) {
        results.push({ path: record.path, action: verdict.remove ? 'would-remove' : 'keep', why: verdict.why });
        continue;
      }

      // Refresh before every removal. A different Git record, lock, or new local work cancels the receipt.
      const currentRecords = list();
      const latest = currentRecords.find((entry) => entry.path === record.path);
      snapshot = undefined;
      if (JSON.stringify(latest) !== JSON.stringify(record) || decide(latest, currentRecords, true).remove !== verdict.remove) {
        results.push({ path: record.path, action: 'keep', why: 'changed during the sweep' });
        continue;
      }
      if (record.locked) git(['worktree', 'unlock', record.path]);
      try { removeWorktree(git, record.path, verdict.remove); }
      catch (error) {
        if (record.locked) try {
          git(['worktree', 'lock', ...(record.lockReason ? ['--reason', record.lockReason] : []), record.path]);
        } catch { /* The original removal error describes the failure. */ }
        throw error;
      }
      removedOrphans ||= ['ship', 'missing'].includes(verdict.remove);
      results.push({ path: record.path, action: 'removed', why: verdict.why });
    } catch (error) { results.push({ path: record.path, action: 'error', why: error.message }); }
  }
  if (removedOrphans) {
    try { git(['worktree', 'prune', '--expire=never']); }
    catch (error) { results.push({ path: main, action: 'error', why: error.message }); }
  }
  return results;
}

function removeWorktree(git, folder, kind) {
  const args = ['worktree', 'remove', '--', folder];
  if (kind === 'ship') {
    git(['worktree', 'remove', '--force', '--force', '--', folder]);
    return;
  }
  if (kind !== 'markers') {
    git(args);
    return;
  }
  // Give this Git invocation the generated ignores so Git still refuses real untracked and tracked work.
  const temp = mkdtempSync(path.join(os.tmpdir(), 'faber-worktree-ignore-'));
  const excludes = path.join(temp, 'exclude');
  try {
    writeFileSync(excludes, '/.faber-lane.stopped\n/.faber-lane.landed\n/.faber/mock/\n', { flag: 'wx' });
    git(['-c', 'core.excludesFile=' + excludes, ...args]);
  } finally {
    rmSync(excludes, { force: true });
    rmdirSync(temp);
  }
}

function main() {
  const options = optionsFor(process.argv.slice(2));
  const current = realpathSync.native(process.cwd());
  const git = (args, cwd = current) => run('git', ['--no-optional-locks', ...args], { cwd });
  const results = sweepWorktrees({ ...options, git, current });
  if (options.json) console.log(JSON.stringify(results, null, 2));
  else for (const item of results) console.log(item.action + ' ' + item.path + ' (' + item.why + ')');
  if (results.some(({ action }) => action === 'error')) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
