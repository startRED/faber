// The parts the verifier decides with: what changed, what a check reads, what it cost before and whether a build fits.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setImmediate as turn } from 'node:timers/promises';
import { test } from 'node:test';
import { testClock } from '../../../src/lib/clock.ts';
import { admission, cap, FLOOR } from '../../../src/projects/verify/admit.ts';
import { changed, changedFiles, look, moved } from '../../../src/projects/verify/changes.ts';
import { type Entry, journal, KEPT } from '../../../src/projects/verify/journal.ts';
import { inputKey, NO_LOCAL } from '../../../src/projects/verify/plan.ts';
import { heavy, reads, RUST_FORMAT, rustDependents, rustManifests, watch } from '../../../src/projects/verify/select.ts';
import { temporaryFolder } from '../temp.ts';
import { scripted } from './git_support.ts';

const base = temporaryFolder('verify-parts');
const WINDOWS = process.platform === 'win32';
const words = (line: string): string[] => line.split(' ');

// ----- Changes -----

const [HEAD, FORK] = ['1'.repeat(40), '2'.repeat(40)];
const git = (table: Record<string, string>) => scripted((args) => table[args.join(' ')] ?? false);
const ROOT = 'rev-parse --show-toplevel';
const TIP = 'rev-parse --verify --quiet HEAD^{commit}';
const FRESH = 'ls-files --others --exclude-standard -z --full-name';

test("the changes count from where the branch left its base and leave Faber's own logs out", async () => {
  mkdirSync(join(base, 'ui'));
  writeFileSync(join(base, 'ui/App.tsx'), 'a');
  const asked = git({
    [ROOT]: `${base}\n`, [TIP]: `${HEAD}\n`, 'merge-base HEAD refs/heads/main': `${FORK}\n`,
    [`diff --name-only -z --no-renames ${FORK} --`]: 'ui/App.tsx\0gone.rs\0',
    [FRESH]: 'new.md\0.faber/verify/1-fast.log\0app/.faber/verify/x.log\0',
  });
  const found = (await changed(asked, base, 'refs/heads/main')) ?? assert.fail('nothing known');
  assert.equal(found.base, FORK);
  assert.deepEqual(found.files, [['gone.rs', null], ['new.md', null], ['ui/App.tsx', createHash('sha256').update('a').digest('hex')]]);
  assert.ok(asked.calls.every(({ args }) => args.every((a) => !a.includes('verify/'))), 'git is never asked about the logs');
});

test('a copy brought forward past a local branch left behind counts only its own work', async () => {
  const late = '3'.repeat(40);
  const table = {
    [ROOT]: `${base}\n`, [TIP]: `${HEAD}\n`, 'merge-base HEAD refs/heads/dev': `${FORK}\n`,
    'merge-base HEAD refs/heads/dev refs/remotes/origin/dev': `${late}\n`,
    [`diff --name-only -z --no-renames ${late} --`]: 'mine.ts\0', [`diff --name-only -z --no-renames ${FORK} --`]: 'mine.ts\0theirs.rs\0', [FRESH]: '',
  };
  const found = await changed(git(table), base, 'refs/heads/dev');
  assert.deepEqual([found?.base, found?.files], [late, [['mine.ts', null]]]);
});

test('a folder outside git, or one git answers in part, has no changes to select from', async () => {
  assert.equal(await changed(git({}), base), undefined);
  const part = { [ROOT]: `${base}\n`, [TIP]: `${HEAD}\n`, 'merge-base HEAD refs/heads/main': `${FORK}\n`, [`diff --name-only -z --no-renames ${FORK} --`]: '' };
  assert.equal(await changed(git(part), base, 'refs/heads/main'), undefined, 'the new files are not known');
});

test('work committed on main itself is not known, so nothing is cut off', async () => {
  const on = git({ [ROOT]: '/repo\n', [TIP]: `${HEAD}\n`, 'merge-base HEAD refs/heads/main': `${HEAD}\n`, [`diff --name-only -z --no-renames ${HEAD} --`]: '', [FRESH]: '' });
  assert.equal(await changed(on, '.'), undefined, 'on main, main is no base');
  // The branch a copy came from is: a copy with no commit of its own has only what is not committed.
  assert.deepEqual((await changed(on, '.', 'refs/heads/main'))?.files, []);
});

test('a look marks what differs even when what changed is not known, and lists new files from the top', async () => {
  const top = join(base, 'mono');
  const app = join(top, 'app');
  mkdirSync(app, { recursive: true });
  writeFileSync(join(app, 'a.ts'), 'one');
  const on = git({
    [ROOT]: `${top}\n`, [TIP]: `${HEAD}\n`, 'merge-base HEAD refs/heads/main': `${HEAD}\n`,
    [`diff --name-only -z --no-renames ${HEAD} --`]: 'app/a.ts\0app/gone.ts\0', [FRESH]: 'shared/new.js\0',
  });
  const before = await look(on, app);
  assert.equal(before.changed, undefined);
  assert.deepEqual(before.marks?.map(([path]) => path), ['app/a.ts', 'app/gone.ts', 'shared/new.js']);
  assert.equal(on.calls.find(({ args }) => args.includes('ls-files'))?.cwd, top);
  assert.deepEqual(moved(before.marks, (await look(on, app)).marks), []);
  writeFileSync(join(app, 'a.ts'), 'two');
  assert.deepEqual(moved(before.marks, (await look(on, app)).marks), ['app/a.ts']);
});

test('a folder outside git is looked at too, without what it builds', async () => {
  const dir = join(base, 'plain');
  for (const name of ['src', 'dist', 'node_modules/x', '.cache']) mkdirSync(join(dir, name), { recursive: true });
  for (const name of ['src/a.js', 'dist/a.js', 'node_modules/x/a.js', '.cache/a.js', 'debug.log']) writeFileSync(join(dir, name), '1');
  const before = await look(null, dir);
  assert.deepEqual([before.changed, before.marks?.map(([path]) => path)], [undefined, ['src/a.js']]);
  writeFileSync(join(dir, 'dist/b.js'), '1');
  writeFileSync(join(dir, 'src/b.js'), '1');
  assert.deepEqual(moved(before.marks, (await look(null, dir)).marks), ['src/b.js']);
});

test('what a check writes itself is no change of the work', () => {
  const own = ['app/dist/x.js', 'coverage/lcov.info', 'junit.xml', 'reports/test-results.json', 'x.log', 'test.db', 'a.tsbuildinfo'];
  assert.deepEqual(moved([], own.map((path) => [path, '1'] as const)), []);
  const work = ['report.ts', 'data.json', 'pom.xml', '0/.env', 'a.md'];
  assert.deepEqual(moved([], work.map((path) => [path, '1'] as const)), work);
});

test('the journal recognizes 2.0 content keys', () => {
  const check = { command: 'git status', tokens: ['git', 'status'], watch: 'all', heavy: false } as const;
  const local = { env: [['A', 'a'], ['B', 'b']], path: ['D:\\Tools', 'bin'] } as const;
  const text = 'base\ngit status\nLocal { env: {"A": "a", "B": "b"}, path: ["D:\\\\Tools", "bin"] }\na.txt\0hash\n';
  assert.equal(inputKey(check, local, { base: 'base', files: [['a.txt', 'hash']] }), createHash('sha256').update(text).digest('hex'));
});

test('a pass is of the .env files and the installed packages too, which git ignores', async () => {
  const dir = join(base, 'ignored');
  mkdirSync(join(dir, 'node_modules'), { recursive: true });
  const asked = git({ [ROOT]: `${dir}\n`, [TIP]: `${HEAD}\n`, 'merge-base HEAD refs/heads/main': `${FORK}\n`, [`diff --name-only -z --no-renames ${FORK} --`]: '', [FRESH]: '' });
  const check = { command: 'npm test', tokens: ['npm', 'test'], watch: 'all', heavy: false } as const;
  const key = async (): Promise<string | undefined> => inputKey(check, NO_LOCAL, (await changed(asked, dir, 'refs/heads/main')) ?? assert.fail('nothing known'));
  const keys = [await key()];
  writeFileSync(join(dir, '.env'), 'A=1');
  keys.push(await key());
  writeFileSync(join(dir, '.env'), 'A=12');
  keys.push(await key());
  writeFileSync(join(dir, 'node_modules/.package-lock.json'), '{}');
  keys.push(await key());
  assert.equal(new Set(keys).size, 4);
  assert.equal(await key(), keys[3]);
});

test('with too many files changed what changed counts as not known, and the sources are marked first', async () => {
  const names = Array.from({ length: 6000 }, (_, n) => `node_modules/p/${n}.js`);
  const files = await changedFiles(base, [Buffer.from(names.join('\0')), Buffer.from('src/z.ts\0')], []);
  assert.equal(files.files, undefined);
  assert.equal(files.marks[0]?.[0], 'src/z.ts');
  const more = await changedFiles(base, [Buffer.from([...names, 'src/z.ts', 'zz.js'].join('\0'))], []);
  assert.ok(moved(files.marks, more.marks).includes('*'));
});

// ----- Journal -----

const entry = (command: string, key: string, ok: boolean, millis: number, at: number, more: Partial<Entry> = {}): Entry => ({ project: 'p', command, key, ok, millis, at, ...more });

test('the journal tells the last failure, a flaky check and the median cost', async () => {
  const kept = journal();
  assert.deepEqual(await kept.known('p', 'lint'), { failed: false, flaky: false });
  for (const [n, millis] of [300, 100, 200].entries()) await kept.add(entry('lint', `k${n}`, true, millis, n));
  assert.deepEqual(await kept.known('p', 'lint'), { failed: false, cost: 200, flaky: false });
  assert.equal(await kept.add(entry('lint', 'k9', false, 50, 10)), false, 'a failure on new content');
  assert.ok((await kept.known('p', 'lint')).failed);
  assert.equal(await kept.add(entry('lint', 'k8', false, 50, 11)), false, 'still not flaky on other content');
  assert.ok(await kept.add(entry('lint', 'k1', false, 50, 12)), 'it passed and failed on the same content');
  const { key: _, ...none } = entry('lint', '', true, 1, 13);
  assert.equal(await kept.add(none), false);
  assert.equal(await kept.add({ ...none, ok: false }), false, 'no content, never flaky');
  assert.deepEqual(await kept.known('q', 'lint'), { failed: false, flaky: false }, 'another project');
  await kept.add(entry('lint', 'k2', true, 1, 14, { peak: 7 }));
  await kept.add(entry('lint', 'k3', true, 1, 15, { peak: 5 }));
  assert.equal((await kept.known('p', 'lint')).peak, 7, 'the highest kept peak');
});

test('the journal keeps the last results and survives a restart and a torn line', async () => {
  const file = join(base, 'verify', 'journal.jsonl');
  const kept = journal(file);
  for (let at = 0; at < 3 * KEPT; at++) await kept.add(entry('test', `k${at}`, at % 2 === 0, at, at));
  const lines = readFileSync(file, 'utf8').split('\n').length - 1;
  assert.ok(lines <= 2 * KEPT + 1, `the file is rewritten from memory: ${lines} lines`);
  appendFileSync(file, '{"project":"p","comm');
  const again = journal(file);
  assert.equal((await again.known('p', 'test')).failed, true);
  await again.add(entry('test', 'after', false, 1, 1000));
  assert.equal((await journal(file).kept('p', 'test')).at(-1)?.key, 'after', 'the result after a torn line survives a restart');
  assert.equal((await again.kept('p', 'test')).length, KEPT);
});

// ----- Selection -----

test('only a tool whose inputs are fixed selects, and any other command reads everything', () => {
  const scripts = new Map(Object.entries({
    typecheck: 'tsc --noEmit', lint: 'oxlint ui tests/ui', build: 'vite build', docs: 'node scripts/docs.mjs', both: 'tsc --noEmit && node scripts/docs.mjs',
    again: 'npm run typecheck', loop: 'NPM run loop', check: 'tsc --noEmit', precheck: 'node check-docs.mjs',
  }));
  const read = (line: string, path: string) => reads(watch(words(line), scripts), path);
  assert.ok(read('cargo fmt --all --check', 'engine/src/verify.rs') && read('cargo fmt --all --check', 'engine/Cargo.toml'));
  assert.ok(!read('cargo fmt --all --check', 'ui/App.tsx') && !read('cargo fmt --all --check', 'docs/a.md'));
  assert.ok(read('npm run typecheck', 'ui/App.tsx') && read('npm run typecheck', 'ui/data.json'));
  assert.ok(!read('npm run typecheck', 'engine/src/lib.rs') && !read('npm run lint', 'docs/a.md'));
  // A Cargo build reads data files, a bundler and a docs script anything: they always run.
  for (const every of ['cargo test', 'cargo clippy --workspace', 'cargo t --claims', 'npm run build', 'npm run docs', 'npm run both', 'npm run again', 'npm run loop', 'npm run check', 'npm run missing', 'npm test', 'eslint .', 'make check'])
    assert.equal(watch(words(every), scripts), 'all', every);
  assert.equal(reads(RUST_FORMAT, 'docs/rs'), false, 'an ending is matched on the file name');
  assert.ok(reads(RUST_FORMAT, 'Cargo.toml') && !reads(RUST_FORMAT, 'other-Cargo.toml'));
});

test('only a Cargo build is heavy', () => {
  assert.ok(heavy(words('cargo clippy --workspace')) && heavy(words('cargo.exe t --claims')));
  assert.ok(!heavy(words('cargo fmt --all --check')) && !heavy(words('npm run build')));
});

test('the packages that depend on a touched one at any depth are checked too', async () => {
  const root = join(base, 'ws');
  mkdirSync(join(root, 'app'), { recursive: true });
  writeFileSync(join(root, 'app/Cargo.toml'), '[package]\nname = "app"\n[workspace]\n');
  const held = (manifest: string, ...deps: string[]) => ({ manifest_path: join(root, manifest), dependencies: [...deps.map((d) => ({ name: 'x', path: join(root, d) })), { name: 'serde' }] });
  const metadata = JSON.stringify({
    packages: [held('core/Cargo.toml'), held('app/Cargo.toml', 'core'), held('tool/Cargo.toml', 'app'), held('other/Cargo.toml'),
      // Outside the project's folder: never named.
      held('../away/Cargo.toml', 'core')],
  });
  const touched = [{ path: 'core/Cargo.toml', workspace: false }];
  assert.deepEqual(await rustDependents(root, metadata, touched), [{ path: 'app/Cargo.toml', workspace: true }, { path: 'tool/Cargo.toml', workspace: false }]);
  assert.deepEqual(await rustDependents(root, metadata, [{ path: 'other/Cargo.toml', workspace: false }]), []);
  assert.deepEqual(await rustDependents(root, 'not json', touched), []);
  if (!WINDOWS) return;
  assert.equal((await rustDependents(root.toUpperCase(), metadata, touched)).length, 2, "a folder whose case differs from Cargo's");
  assert.equal((await rustDependents(`\\\\?\\${root}`, metadata, touched)).length, 2, 'a folder written with the \\\\?\\ prefix');
});

test('a Rust change names the manifest of the package that holds it', async () => {
  const top = join(base, 'repo');
  mkdirSync(join(top, '.git'), { recursive: true });
  // The project is opened in a subfolder of the repository: git's paths start with `app/`.
  const root = join(top, 'app');
  const write = (path: string, text: string): void => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  write('Cargo.toml', '[package]\nname = "app"\n\n[workspace]\nmembers = ["engine"]\ndefault-members = ["engine"]\n');
  write('engine/Cargo.toml', "[dependencies]\nname = 'x'\n\n[ package ] # the engine\nname = 'engine'\n");
  write('vendor/engine/Cargo.toml', '[package]\nname = "engine"\n');
  write('odd dir/Cargo.toml', '[package] # spaces in its folder\nname = "odd"\n');
  const named = async (...paths: string[]) => (await rustManifests(root, paths.map((p) => [p, null] as const))).map((m) => `${m.path}${m.workspace ? '*' : ''}`);
  assert.deepEqual(await named('app/engine/src/verify/select.rs', 'app/engine/Cargo.toml', 'app/engine/src/lib.rs'), ['engine/Cargo.toml']);
  assert.deepEqual(await named('app/vendor/engine/src/lib.rs'), ['vendor/engine/Cargo.toml'], 'a nested workspace is named by its path');
  assert.deepEqual(await named('app/build.rs'), ['Cargo.toml*'], 'the root is a package and a workspace');
  assert.deepEqual(await named('app/odd dir/src/lib.rs'), ['odd dir/Cargo.toml']);
  assert.deepEqual(await named('app/ui/App.tsx', 'app/docs/a.md'), [], 'no Rust file, no package');
  assert.deepEqual(await named('other/src/lib.rs', 'app/../x/src/lib.rs'), [], 'outside the folder');
  if (WINDOWS) assert.deepEqual(await named('APP/engine/src/lib.rs'), ['engine/Cargo.toml'], 'case');
});

// ----- Admission -----

const GB = 2 ** 30;

test("a check's memory cap is never under what it usually takes, and none without a record", () => {
  assert.equal(cap(6 * GB, 5 * GB), 9 * GB, 'a busy PC: half again its usual peak');
  assert.equal(cap(2 * GB, 12 * GB), 10 * GB, "an idle PC: what is free past the person's 2");
  assert.equal(cap(GB / 4, undefined), FLOOR, 'never under the floor, even with no reading');
  assert.equal(cap(undefined, 12 * GB), undefined, 'a check never measured runs uncapped');
});

const gate = () => {
  const clock = testClock();
  const line = admission(clock);
  const never = new AbortController().signal;
  /** What gives the place back, or undefined when ten seconds were not enough. */
  const soon = async (need: number | undefined, free: () => number | undefined) => {
    const giveUp = new AbortController();
    let release: (() => void) | undefined;
    const asked = line.admit(need, free, giveUp.signal).then((r) => void (release = r), () => {});
    for (let s = 0; s < 10 && !release; s++) {
      await turn();
      clock.tick(1000);
    }
    giveUp.abort();
    await asked;
    return release;
  };
  return { line, soon, never };
};

test('builds run together only when their known peaks fit, and an unknown one runs alone', async () => {
  const { soon } = gate();
  const free = () => 10 * GB;
  const first = (await soon(3 * GB, free)) ?? assert.fail('the first always starts');
  const second = (await soon(4 * GB, free)) ?? assert.fail('3 + 4 + the reserve fit in 10');
  assert.equal(await soon(2 * GB, free), undefined, '3 + 4 + 2 + the reserve do not');
  first();
  first();
  second();
  const unknown = (await soon(undefined, free)) ?? assert.fail('alone it starts');
  assert.equal(await soon(GB, free), undefined, 'nothing joins a build of unknown size');
  unknown();
  assert.ok(await soon(GB, () => undefined));
  assert.equal(await soon(GB, () => undefined), undefined, 'with no reading, one at a time');
});

test('a build that waits is not passed by smaller ones and starts when the running one ends', async () => {
  const { line, soon, never } = gate();
  const free = () => 10 * GB;
  const small = await line.admit(GB, free, never);
  const big: (() => void)[] = [];
  const waiting = line.admit(undefined, free, never).then((r) => void big.push(r));
  assert.equal(await soon(GB, free), undefined, 'a small build that would fit waits behind the big one that came first');
  assert.equal(big.length, 0);
  small();
  await waiting;
  big[0]?.();
  assert.ok(await soon(1, free));
});
