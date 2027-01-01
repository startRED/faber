import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync } from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';
import { cleared, verdict, failures, message as baseMessage } from './landing/base.mjs';
import { proved } from './landing/proved.mjs';
import { sweepWorktrees } from './landing/worktree-sweep.mjs';
import { PARTIAL } from './test-changed.mjs';

const words = (file) => file.startsWith('docs/') || file.endsWith('.md');
export function localeNeeded(files, diff, english) {
  if (files.includes('ui/locales/en.ts')) return true;
  const keys = [...english.matchAll(/^  ['"]([^'"]+)['"]:/gm)].map((m) => m[1]);
  const removed = diff.split('\n').filter((line) => line.startsWith('-') && !/^--- (a\/|\/dev\/null)/.test(line)).map((line) => line.slice(1));
  return removed.some((line) => {
    const literals = [...line.matchAll(/['"`]([^'"`]+)['"`]/g)].map((m) => m[1]);
    // Any removed `${` selects the check: a key built over several lines has no single line with both marks.
    return line.includes('${') || keys.some((key) => line.includes(key) || literals.some((literal) => key.startsWith(literal)) || key.split('.').slice(0, -1).some((_, i, parts) => line.includes(parts.slice(0, i + 1).join('.') + '.')));
  });
}
/** What every change of code proves, none of it compiling Rust. The app loads the committed addon: a change to its Rust
 * without a rebuild would pass every other proof and do nothing, hence the last one. */
export const QUICK = [['npm', 'run', 'lint'], ['npm', 'run', 'typecheck'], ['npm', 'run', 'docs'],
  ['npm', 'run', 'build'], ['node', 'scripts/native-build.mjs', '--check']];
/** `npm run test:scripts` without the tests of the benchmark's own tasks, which take seven times the rest and read nothing else. */
export const SCRIPT_TESTS = ['node', '--test', '--test-concurrency=2', 'scripts/*.test.mjs', 'scripts/!(bench)/*.test.mjs'];
export function proofsFor(files, locale = false, base = 'origin/dev') {
  if (files.every(words)) return [['npm', 'run', 'docs']];
  const proofs = [...QUICK];
  // The script tests also read the workflows and Dependabot's settings: a pinned action once turned the base red.
  const scripts = files.some((f) => f.startsWith('scripts/') || f.startsWith('.github/'));
  if (scripts) proofs.push(files.some((f) => /^(scripts\/)?bench\//.test(f)) ? ['npm', 'run', 'test:scripts'] : SCRIPT_TESTS);
  proofs.push(['npm', 'test', '--', '--base', base, ...(scripts ? ['--no-scripts'] : [])]);
  // Only a change to the Rust reference, or to the addon, compiles.
  // Only a change to the addon's Rust needs it: the check above already demands a rebuilt binary.
  if (files.some((f) => /(^|\/)(Cargo\.toml|Cargo\.lock)$|\.rs$/.test(f))) proofs.push(['cargo', 'fmt', '--all', '--check']);
  if (locale) proofs.push(['node', 'scripts/shown-texts.mjs']);
  return proofs;
}
/** What `npm run proof` does not run: all that is left for files it passed on (proved.mjs). */
export const unproven = (proofs) => (proofs.length === 1 ? proofs
  : proofs.filter((p) => !QUICK.includes(p) && !(p[0] === 'npm' && p[1] === 'test') && p[1] !== 'scripts/shown-texts.mjs'));
export function withTrailer(message, number) {
  const text = message.trimEnd();
  return number && !/^Pull-request:\s*#\d+\s*$/im.test(text) ? `${text}\n\nPull-request: #${number}\n` : `${text}\n`;
}

/** The landing takes the words of the newest commit that is work: bringing the base in is not. */
export const messageArgs = (commit) => ['log', '-1', '--first-parent', '--no-merges', '--format=%B', commit];

const run = (cmd, args, options = {}) => execFileSync(cmd, args, {
  encoding: 'utf8', windowsHide: true, maxBuffer: 64 << 20, ...options,
});
const git = (...args) => run('git', args).trim();
const list = (text) => text.split('\0').filter(Boolean);
export function temporaryWorktree(original, directory = resolve('.faber/verify'), execute = run) {
  try {
    const current = realpathSync.native(process.cwd());
    const git = (args, cwd = current) => execute('git', args, { cwd });
    for (const entry of sweepWorktrees({ git, current, onlyShip: true })) {
      if (entry.action === 'error') console.error('Worktree recovery failed for ' + entry.path + ': ' + entry.why);
    }
  } catch (error) { console.error('Worktree recovery failed: ' + error.message); }
  const source = execute('git', ['rev-parse', '--absolute-git-dir']).trim();
  directory = resolve(directory);
  mkdirSync(directory, { recursive: true });
  const dir = mkdtempSync(join(directory, 'ship-'));
  const sourceGit = (...args) => execute('git', [`--git-dir=${source}`, ...args]).trim();
  const env = { ...process.env };
  // The caller may keep its identity in config.worktree; inherit it without changing the shared configuration.
  for (const [key, field] of [['user.name', 'NAME'], ['user.email', 'EMAIL']]) {
    let value;
    try { value = sourceGit('config', '--get', key); } catch { /* Git can use its normal identity fallback. */ }
    if (value) for (const role of ['AUTHOR', 'COMMITTER']) env[`GIT_${role}_${field}`] ??= value;
  }
  const remove = () => {
    if (dirname(dir) !== directory) throw Error('Temporary worktree is outside the verification folder.');
    sourceGit('worktree', 'remove', '--force', '--force', dir);
  };
  try {
    // Reuse objects, but give each attempt its own detached HEAD, index and worktree-only fetch ref.
    sourceGit('worktree', 'add', '--quiet', '--detach', '--no-checkout', '--lock', '--reason', `pid=${process.pid}`, dir, original);
    const marker = readFileSync(join(dir, '.git'), 'utf8').match(/^gitdir: (.+)\r?\n?$/);
    if (!marker) throw Error('Temporary worktree has no valid Git directory.');
    const gitDir = resolve(dir, marker[1].trim());
    // An explicit Git directory fails closed instead of discovering the caller's repository if this folder disappears.
    env.GIT_DIR = gitDir;
    env.GIT_WORK_TREE = dir;
    const git = (...args) => execute('git', [`--git-dir=${gitDir}`, `--work-tree=${dir}`, ...args], { cwd: dir, env }).trim();
    return { dir, env, gitDir, git, remove };
  } catch (error) {
    try { remove(); } catch (cleanup) { console.error(`Temporary worktree retained at ${dir}: ${cleanup.message}`); }
    throw error;
  }
}
function redBase() {
  try {
    const fields = 'status,conclusion,headSha,databaseId,createdAt,displayTitle,url';
    const query = (event) => JSON.parse(run('gh', ['run', 'list', '--workflow', 'ci.yml', '--branch', 'dev', '--event', event, '--limit', '20', '--json', fields]));
    const runs = [...query('push'), ...query('workflow_dispatch')].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const red = verdict(runs);
    if (!red || cleared(red, run)) return '';
    let checks = [];
    try { checks = failures(run('gh', ['run', 'view', String(red.run.databaseId), '--log-failed'])); } catch { /* Logs can expire. */ }
    if (!checks.length) {
      const jobs = JSON.parse(run('gh', ['run', 'view', String(red.run.databaseId), '--json', 'jobs'])).jobs;
      checks = jobs.filter((j) => ['failure', 'timed_out', 'startup_failure'].includes(j.conclusion))
        .map((j) => `${j.name}: ${j.steps.filter((s) => ['failure', 'timed_out', 'startup_failure'].includes(s.conclusion)).map((s) => s.name).join(', ') || 'failed'}`);
    }
    return baseMessage(red, checks);
  } catch { return ''; } // Match base.mjs: unknown status does not block.
}
export function proofEnvironment(directory, inherited = process.env) {
  const env = { ...inherited };
  // Proofs create their own Git fixtures; pinning GIT_DIR would make those fixtures operate on the candidate instead.
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE']) delete env[key];
  env.GIT_CEILING_DIRECTORIES = [dirname(directory), env.GIT_CEILING_DIRECTORIES].filter(Boolean).join(delimiter);
  return env;
}
const start = (cmd, args, options) => new Promise((done) => {
  execFile(cmd, args, options, (error, stdout, stderr) => done({ status: error ? error.code ?? 1 : 0, stdout, stderr, error }));
});
export async function proof(args, cwd, env, execute = start) {
  const began = Date.now();
  // npm is a .cmd shim on Windows; use its JavaScript entry point without a shell.
  let [cmd, ...rest] = args;
  if (cmd === 'npm' && process.platform === 'win32') {
    const npm = run('where.exe', ['npm.cmd']).trim().split(/\r?\n/)[0];
    cmd = process.execPath;
    rest = [resolve(npm, '..', 'node_modules', 'npm', 'bin', 'npm-cli.js'), ...rest];
  }
  const result = await execute(cmd, rest, { cwd, env, encoding: 'utf8', windowsHide: true, maxBuffer: 64 << 20 });
  if (result.status === 0) {
    // The tests of a central file are cut to a budget: that run says so here too, never just "passed".
    const partial = String(result.stdout).split('\n').find((line) => line.startsWith(PARTIAL));
    console.log(`${partial ? 'Passed in part' : 'Passed'}: ${args.join(' ')} (${Math.round((Date.now() - began) / 1000)} s)`);
    if (partial) console.log(partial);
    for (const line of String(result.stdout).split('\n').filter((line) => line.startsWith('Passed on the second try'))) console.log(line);
    return true;
  }
  // The names of the files a cut run left out would push the failure itself out of the last lines.
  const lines = (result.stdout + '\n' + result.stderr).split('\n').filter((line) => !/^ {2}\S+\.(check|test)\.\w+$/.test(line));
  console.error(`${args.join(' ')} failed:\n${lines.slice(-40).join('\n')}${result.error || ''}`);
  return false;
}
/** The proofs that share nothing and take under half a minute run side by side, so one try tells everything they found.
 * The tests come after them, one group alone at a time: some measure time. */
export function stages(proofs) {
  const kind = ([, first, second]) => (first === 'test' || first === '--test' || second === 'test:scripts' ? 'alone' : 'quick');
  const of = (wanted) => proofs.filter((p) => kind(p) === wanted);
  return [of('quick'), ...of('alone').map((p) => [p])].filter((stage) => stage.length);
}
export async function prove(proofs, check) {
  for (const stage of stages(proofs)) {
    console.log(`Checking: ${stage.map((args) => args.join(' ')).join(' | ')}`);
    if (!(await Promise.all(stage.map(check))).every(Boolean)) return false;
  }
  return true;
}
export async function main(args) {
  let workspace;
  try {
    const dry = args.includes('--dry-run');
    const idx = args.indexOf('--message-file');
    if (args.some((a, i) => a !== '--dry-run' && a !== '--message-file' && !(idx >= 0 && i === idx + 1)) || (idx !== -1 && (!args[idx + 1] || args[idx + 1].startsWith('--')))) throw Error('Usage: ship.mjs [--message-file <path>] [--dry-run]');
    if (git('status', '--porcelain')) throw Error('Working tree has uncommitted changes.');
    const red = redBase();
    if (red) { console.error(red); if (process.env.FABER_PUSH_ON_RED !== '1') throw Error('Base is red; push refused.'); }
    const original = git('rev-parse', 'HEAD');
    const msg = idx < 0 ? run('git', messageArgs(original)) : readFileSync(args[idx + 1], 'utf8');
    let pr;
    try { const p = JSON.parse(run('gh', ['pr', 'view', '--json', 'number,state'])); if (p.state === 'OPEN') pr = p.number; } catch { /* A branch need not have a pull request. */ }
    const remote = git('remote', 'get-url', 'origin');
    workspace = temporaryWorktree(original);
    const { dir, git: g } = workspace;
    const proofEnv = proofEnvironment(dir);
    if (existsSync('node_modules')) symlinkSync(resolve('node_modules'), join(dir, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
    for (let attempt = 1; attempt <= 3; attempt++) {
      g('fetch', '--no-tags', '--no-write-fetch-head', remote, '+refs/heads/dev:refs/worktree/faber-ship-base');
      const base = g('rev-parse', 'refs/worktree/faber-ship-base');
      const ancestor = g('merge-base', base, original);
      const changed = list(g('diff', '--name-only', '-z', ancestor, original));
      if (!changed.length || g('rev-list', '--count', `${base}..${original}`) === '0') throw Error('Nothing is ahead of origin/dev.');
      g('checkout', '--quiet', '--detach', base);
      g('merge', '--squash', original);
      run('git', [`--git-dir=${workspace.gitDir}`, `--work-tree=${dir}`, 'commit', '--quiet', '-F', '-'], { cwd: dir, env: workspace.env, input: withTrailer(msg, pr) });
      run(process.execPath, ['scripts/numbers.mjs', 'assign', '--amend', '--base', base], {
        cwd: dir, env: workspace.env,
      });
      const finalFiles = list(g('diff', '--name-only', '-z', base, 'HEAD'));
      // Every candidate tree is checked again: a base change in another file can still break this one.
      const diff = g('diff', '--no-ext-diff', '--unified=0', base, 'HEAD', '--', 'ui/', ':(exclude)ui/locales/');
      const asked = proofsFor(finalFiles, localeNeeded(finalFiles, diff, readFileSync(join(dir, 'ui/locales/en.ts'), 'utf8')), base);
      // The tests passed on the base before; run again, they would only let the base move again. CI runs them all.
      const known = proved(process.cwd(), { tree: g('rev-parse', 'HEAD^{tree}'), base });
      if (known) console.log('npm run proof passed on these very files and this base: not run again.');
      const proofs = known ? unproven(asked) : attempt === 1 ? asked : stages(asked)[0];
      // Without installed packages lint and typecheck fail on files the change never touched; say why instead.
      if (proofs.length > 1 && !existsSync('node_modules')) throw Error('node_modules is missing here: run `npm ci` first.');
      if (!await prove(proofs, (args) => proof(args, dir, proofEnv))) return 1;
      const sha = g('rev-parse', 'HEAD');
      if (dry) { console.log(`Dry run: ${sha} ${g('log', '-1', '--format=%s')}`); return 0; }
      try { g('push', remote, 'HEAD:refs/heads/dev'); }
      catch (e) {
        const error = String(e.stderr || e.message);
        if (!/non-fast-forward|fetch first/i.test(error)) { console.error(error); return 2; }
        continue;
      }
      console.log(`Landed: ${sha} ${g('log', '-1', '--format=%s')}`);
      if (pr) {
        run('gh', ['pr', 'comment', String(pr), '--body', `Landed directly on dev as ${sha} (fast lane).`]);
        run('gh', ['pr', 'close', String(pr)]);
      }
      return 0;
    }
    console.error('Push failed after 3 attempts because dev kept moving.');
    return 2;
  } catch (e) { console.error(String(e.stderr || e.message)); return 1; }
  finally {
    if (workspace) try { workspace.remove(); }
    catch (error) { console.error(`Temporary worktree retained at ${workspace.dir}: ${error.message}`); return 1; }
  }
}
if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) process.exitCode = await main(process.argv.slice(2));
