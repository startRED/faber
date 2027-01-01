import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { localeNeeded, messageArgs, proof, proofEnvironment, proofsFor, prove, QUICK, SCRIPT_TESTS, stages, temporaryWorktree, withTrailer } from './ship.mjs';

test('proofs follow the changed files', () => {
  assert.deepEqual(proofsFor(['docs/a.json', 'README.md']), [['npm', 'run', 'docs']]);
  const all = proofsFor(['ui/a.ts', 'scripts/a.mjs', 'engine/a.rs']);
  assert.equal(all.length, 8);
  assert.deepEqual(all.at(-1), ['cargo', 'fmt', '--all', '--check']);
  assert.equal(proofsFor(['Cargo.lock']).length, 7);
  assert.equal(proofsFor(['ui/a.ts']).length, 6);
  // An everyday change compiles no Rust, and its tests are compared with the base it lands on.
  assert.ok(!proofsFor(['ui/a.ts', 'src/a.ts']).flat().some((word) => /cargo/.test(word)));
  assert.deepEqual(proofsFor(['src/a.ts'], false, 'abc').at(-1), ['npm', 'test', '--', '--base', 'abc']);
  assert.equal(proofsFor(['scripts/a.mjs']).at(-1).at(-1), '--no-scripts', 'the script tests run once');
  for (const file of ['.github/workflows/ci.yml', '.github/dependabot.yml'])
    assert.ok(proofsFor([file]).includes(SCRIPT_TESTS), file);
  for (const file of ['scripts/bench/light.mjs', 'scripts/bench/todo.test.mjs'])
    assert.ok(proofsFor([file]).some((p) => p.join(' ') === 'npm run test:scripts'), file);
});
test('a landing leaves out no script test but those of the benchmark', () => {
  const cwd = fileURLToPath(new URL('..', import.meta.url));
  const found = (patterns) => globSync(patterns, { cwd }).map((file) => file.replaceAll('\\', '/')).sort();
  const landed = found(SCRIPT_TESTS.filter((word) => word.endsWith('.test.mjs')));
  assert.ok(landed.length > 30);
  assert.deepEqual(landed, found('scripts/**/*.test.mjs').filter((file) => !file.startsWith('scripts/bench/')));
});
test('independent proofs run side by side, the tests alone after them', async () => {
  const proofs = proofsFor(['ui/a.ts', 'scripts/a.mjs', 'native/src/a.rs'], true);
  const plan = stages(proofs);
  assert.deepEqual(plan.map((stage) => stage.length), [7, 1, 1]);
  assert.deepEqual(plan.flat().map(String).sort(), proofs.map(String).sort(), 'every proof runs exactly once');
  assert.equal(plan[1][0], SCRIPT_TESTS);
  assert.equal(plan[2][0][1], 'test');
  let running = 0, most = 0;
  const seen = [];
  const check = async (args) => {
    seen.push(args);
    most = Math.max(most, ++running);
    await new Promise((done) => setImmediate(done));
    running--;
    return args[2] !== 'typecheck';
  };
  assert.equal(await prove(proofs, check), false);
  assert.equal(most, 7);
  assert.equal(seen.length, 7, 'a failure ends its stage and starts no later one');
  assert.equal(await prove(proofs.filter((p) => p[2] !== 'typecheck'), check), true);
});
test('a stale native addon stops a landing and turns CI red', () => {
  const check = 'node scripts/native-build.mjs --check';
  for (const file of ['winproc/src/rewind/windows.rs', 'native/src/pty.rs', 'native/prebuilt/win32-x64/faber-native.node', 'src/native/index.ts'])
    assert.ok(proofsFor([file]).some((proof) => proof.join(' ') === check), file);
  const lints = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8').replaceAll('\r\n', '\n').split('\n  checks:\n')[1].split('\n  node:\n')[0];
  assert.ok(lints.includes(check));
});
test('locale proof follows English changes and removed key uses', () => {
  const en = "  'menu.open': 'Open',\n  'look.dark.name': 'Dark',";
  assert.equal(localeNeeded(['ui/locales/en.ts'], '', en), true);
  assert.equal(localeNeeded(['ui/a.ts'], "-t('menu.open')", en), true);
  assert.equal(localeNeeded(['ui/a.ts'], '-t(`look.${id}.name`)', en), true);
  assert.equal(localeNeeded(['ui/a.ts'], '-t(`${section}.${action}`)', en), true);
  assert.equal(localeNeeded(['ui/a.ts'], '-  `${section}.${action}`', en), true);
  assert.equal(localeNeeded(['ui/a.ts'], '-  ${section}.${action}', en), true);
  assert.equal(localeNeeded(['ui/a.ts'], '+t("menu.open")', en), false);
  assert.equal(localeNeeded(['ui/a.ts'], "-const prefix = 'look.da'", en), true);
  assert.equal(localeNeeded(['ui/a.ts'], '-const x = 1', en), false);
  assert.ok(proofsFor(['ui/a.ts'], true).at(-1).includes('scripts/shown-texts.mjs'));
});
test('adds a pull request trailer once', () => {
  assert.equal(withTrailer('fix: a\n', 12), 'fix: a\n\nPull-request: #12\n');
  assert.equal(withTrailer('fix: a\n\nPull-request: #3\n', 12), 'fix: a\n\nPull-request: #3\n');
  assert.equal(withTrailer('fix: a', null), 'fix: a\n');
});

function sandbox(t) {
  const directory = mkdtempSync(join(tmpdir(), 'faber-ship-test-'));
  t.after(() => {
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    rmSync(directory, { recursive: true, force: true });
  });
  return directory;
}

test('parallel deliveries share objects through separate locked, detached worktrees and remove only their own copy', (t) => {
  const directory = sandbox(t);
  const source = join(directory, 'source.git');
  const commands = [];
  const execute = (command, args, options) => {
    assert.equal(command, 'git');
    commands.push({ args, options });
    if (args[0] === 'worktree') {
      assert.deepEqual(args, ['worktree', 'list', '--porcelain', '-z']);
      return `worktree ${directory}\0HEAD source\0\0`;
    }
    if (args[0] === 'rev-parse') return `${source}\n`;
    if (args[1] === 'config') return args.at(-1) === 'user.name' ? 'Local identity' : 'local@example.test';
    if (args[1] === 'worktree') {
      assert.equal(args[0], `--git-dir=${source}`);
      if (args[2] === 'add') {
        assert.deepEqual(args.slice(3, 9), ['--quiet', '--detach', '--no-checkout', '--lock', '--reason', `pid=${process.pid}`]);
        const dir = args.at(-2);
        assert.equal(dirname(dir), directory);
        writeFileSync(join(dir, '.git'), `gitdir: ${join(source, 'worktrees', basename(dir))}\n`);
      } else {
        assert.deepEqual(args.slice(2, 5), ['remove', '--force', '--force']);
        assert.equal(dirname(args.at(-1)), directory);
        rmSync(args.at(-1), { recursive: true });
      }
      return '';
    }
    assert.equal(args[0], `--git-dir=${join(source, 'worktrees', basename(options.cwd))}`);
    assert.equal(args[1], `--work-tree=${options.cwd}`);
    return 'candidate\n';
  };
  const first = temporaryWorktree('original', directory, execute);
  const second = temporaryWorktree('original', directory, execute);
  assert.notEqual(first.dir, second.dir);
  assert.equal(first.env.GIT_AUTHOR_NAME, process.env.GIT_AUTHOR_NAME ?? 'Local identity');
  assert.equal(first.env.GIT_COMMITTER_EMAIL, process.env.GIT_COMMITTER_EMAIL ?? 'local@example.test');
  assert.equal(first.git('rev-parse', 'HEAD'), 'candidate');
  first.remove();
  assert.ok(!existsSync(first.dir));
  assert.ok(existsSync(second.dir));
  assert.equal(second.git('rev-parse', 'HEAD'), 'candidate');
  second.remove();
  assert.ok(commands.every(({ args }) => !args.some((arg) => ['clone', 'reset'].includes(arg))));
  assert.ok(commands.filter(({ args }) => args.includes('config')).every(({ args }) => args.includes('--get')));
  const worktreeCommands = commands.map(({ args }) => args[0] === 'worktree' ? args[1] : args[2])
    .filter((verb) => ['list', 'add', 'remove'].includes(verb));
  assert.deepEqual(worktreeCommands, ['list', 'add', 'list', 'add', 'remove', 'remove']);
});

test('an invalid worktree marker is cleaned up without discovering the source repository', (t) => {
  const directory = sandbox(t);
  const source = join(directory, 'source.git');
  let removed = false;
  const execute = (_, args) => {
    if (args[0] === 'worktree' && args[1] === 'list') return `worktree ${directory}\0HEAD source\0\0`;
    if (args[0] === 'rev-parse') return source;
    assert.equal(args[0], `--git-dir=${source}`);
    if (args[1] === 'config') throw Error('Identity is unset');
    assert.equal(args[1], 'worktree');
    if (args[2] === 'add') writeFileSync(join(args.at(-2), '.git'), 'broken marker\n');
    else {
      assert.equal(dirname(args.at(-1)), directory);
      rmSync(args.at(-1), { recursive: true });
      removed = true;
    }
    return '';
  };
  assert.throws(() => temporaryWorktree('original', directory, execute), /no valid Git directory/);
  assert.ok(removed);
});

test('a base that moved asks for the quick proofs again, never for the tests', () => {
  assert.deepEqual(stages(proofsFor(['scripts/a.mjs', 'ui/a.ts']))[0], QUICK);
  assert.deepEqual(stages(proofsFor(['docs/a.md']))[0], [['npm', 'run', 'docs']]);
});

test('a ship candidate numbers the fetched snapshot and checks its final tree on every retry', () => {
  const source = readFileSync(new URL('./ship.mjs', import.meta.url), 'utf8');
  assert.match(source, /'--no-write-fetch-head'.*\+refs\/heads\/dev:refs\/worktree\/faber-ship-base/);
  assert.match(source, /'scripts\/numbers\.mjs', 'assign', '--amend', '--base', base/);
  const loop = source.slice(source.indexOf('for (let attempt = 1; attempt <= 3; attempt++)'));
  assert.ok(loop.indexOf("g('merge', '--squash', original)") < loop.indexOf('proofsFor(finalFiles,'));
  assert.ok(loop.indexOf('proofsFor(finalFiles,') < loop.indexOf("g('push', remote"));
});

test('proof subprocesses cannot discover the source and can still create independent Git fixtures', async () => {
  const directory = join(resolve('verification'), 'ship-unique');
  const ceiling = resolve('another-ceiling');
  const env = proofEnvironment(directory, {
    PATH: 'preserved', GIT_DIR: 'source', GIT_WORK_TREE: 'source-tree', GIT_COMMON_DIR: 'common',
    GIT_INDEX_FILE: 'source-index', GIT_CEILING_DIRECTORIES: ceiling,
  });
  assert.deepEqual(env, { PATH: 'preserved', GIT_CEILING_DIRECTORIES: `${dirname(directory)}${delimiter}${ceiling}` });
  let invoked = false;
  assert.ok(await proof(['node', 'fixture-proof.mjs'], directory, env, (command, args, options) => {
    assert.equal(command, 'node');
    assert.deepEqual(args, ['fixture-proof.mjs']);
    assert.equal(options.cwd, directory);
    assert.equal(options.env, env);
    assert.equal(options.windowsHide, true);
    invoked = true;
    return { status: 0 };
  }));
  assert.ok(invoked);
  assert.equal(await proof([process.execPath, '-e', 'process.exit(0)'], resolve('.'), process.env), true);
  assert.equal(await proof([process.execPath, '-e', 'process.exit(3)'], resolve('.'), process.env), false);
  assert.equal(await proof(['no-such-program-here'], resolve('.'), process.env), false);
});

test('a landing whose tests were cut to the budget says so', async (t) => {
  const said = [];
  t.mock.method(console, 'log', (line) => said.push(line));
  const run = (stdout) => proof(['node', 'x'], '.', {}, async () => ({ status: 0, stdout, stderr: '' }));
  assert.equal(await run('Node tests\nNOT ALL TESTS RAN: 3 of 9 files\n  a'), true);
  assert.match(said[0], /^Passed in part: node x/);
  assert.match(said[1], /^NOT ALL TESTS RAN: 3 of 9/);
  said.length = 0;
  await run('Every chosen test passed.');
  assert.deepEqual([said.length, said[0].startsWith('Passed: ')], [1, true]);
});

test('a failed landing names its failure, not the files a cut run left out', async (t) => {
  const said = [];
  t.mock.method(console, 'error', (line) => said.push(line));
  const left = Array.from({ length: 60 }, (_, n) => `  tests/ui/left-${n}.check.ts`).join('\n');
  assert.equal(await proof(['node', 'x'], '.', {}, async () => ({ status: 1, stdout: `FAILED tests/node/a.test.ts\n${left}\nTests FAILED.`, stderr: '' })), false);
  assert.match(said[0], /FAILED tests\/node\/a\.test\.ts\nTests FAILED\./);
});

test('a branch that brought the base in lands under the words of its own work', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'faber-ship-words-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.test', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8', windowsHide: true });
  git('init', '-q', '-b', 'dev');
  git('commit', '-q', '--allow-empty', '-m', 'base');
  git('checkout', '-q', '-b', 'work');
  git('commit', '-q', '--allow-empty', '-m', 'fix(x): the work');
  git('checkout', '-q', 'dev');
  git('commit', '-q', '--allow-empty', '-m', 'docs: another');
  git('checkout', '-q', 'work');
  git('merge', '-q', '--no-ff', '--no-edit', 'dev');
  assert.match(git('log', '-1', '--format=%s'), /^Merge/);
  assert.equal(git(...messageArgs('HEAD')).trim(), 'fix(x): the work');
});
