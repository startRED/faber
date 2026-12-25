// A new copy starts from the build folders of its project: only downloaded dependencies, never through a link, never over a
// build that began first.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { seedsOf } from '../../../src/engine/projects/seeds.ts';
import * as native from '../../../src/native/index.ts';
import { binLink, copyTree, LIMITS, type Outcome, plan, run, scrub, sweepLeftovers } from '../../../src/projects/project/seed.ts';
import { temporaryFolder } from '../temp.ts';

const ID = 'c0ffee00-0000-4000-8000-000000000001';
const WINDOWS = process.platform === 'win32';
const BUILT = 1_700_000_000;
const MB = 1024 ** 2;
const roomy = async (): Promise<number> => Number.MAX_SAFE_INTEGER;
const write = (path: string, text: string): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

interface Fixture {
  readonly data: string;
  readonly root: string;
  readonly copy: string;
  readonly debug: string;
  readonly staging: string;
}
/** A project with a crate `app` (a program `app-cli`, a test cargo finds by itself, a dependency `serde` already built, a member
 * deep in the tree) and `node_modules` with its lockfile, and its new copy with only the tracked files. The project also has a
 * member the copy's older commit lacks. */
function fixture(): Fixture {
  const top = realpathSync(temporaryFolder('seed'));
  const [data, root] = [join(top, 'data'), join(top, 'project')];
  const copy = join(data, 'copies', ID);
  for (const at of [root, copy]) {
    write(join(at, 'Cargo.toml'), '[package] # the app\nname = "app" # its name\nversion = "0.1.0"\n\n[[bin]]\nname = "app-cli"\npath = "src/main.rs"\n\n[dependencies]\nserde = "1"\n');
    write(join(at, 'src/main.rs'), 'fn main() {}\n');
    write(join(at, 'tests/smoke.rs'), '#[test]\nfn smoke() {}\n');
    write(join(at, 'crates/core/parts/inner/Cargo.toml'), '[package]\nname = "inner-part"\nversion = "0.1.0"\n');
    write(join(at, 'package.json'), '{}\n');
    write(join(at, 'package-lock.json'), '{"lockfileVersion": 3}\n');
  }
  write(join(root, 'crates/newer/Cargo.toml'), '[package]\nname = "newer"\nversion = "0.1.0"\n');
  const debug = join(root, 'target/debug');
  for (const path of [
    '.fingerprint/app-0123456789abcdef/bin-app', '.fingerprint/inner-part-00112233aabbccdd/lib-inner_part', '.fingerprint/newer-44556677aabbccdd/lib-newer',
    '.fingerprint/serde-fedcba9876543210/lib-serde', 'build/app-0123456789abcdef/output', 'build/serde-fedcba9876543210/output', 'deps/libserde-fedcba9876543210.rlib',
    'deps/app_cli-0123456789abcdef.exe', 'deps/smoke-0123456789abcdef.exe', 'deps/libinner_part-00112233aabbccdd.rlib', 'incremental/app_cli-1zx9q8/s-1/dep-graph.bin',
    'app-cli.exe', 'app-cli.d', 'examples/demo.exe',
    // A custom `build.target-dir` inside target: its profile is found too.
    '../cache/ci/debug/.fingerprint/app-0123456789abcdef/bin-app', '../cache/ci/debug/app-cli.exe', '../CACHEDIR.TAG',
  ]) write(join(debug, path), path);
  write(join(root, 'node_modules/left-pad/index.js'), 'module.exports = 1;\n');
  utimesSync(join(debug, 'deps/libserde-fedcba9876543210.rlib'), BUILT, BUILT);
  return { data, root, copy, debug: join(copy, 'target/debug'), staging: join(data, 'copies', `.seed-${ID}`) };
}
const planned = async (f: Fixture) => (await plan(f.data, ID, f.root, f.copy)) ?? assert.fail('no plan');
type Results = Record<string, Outcome>;
const byName = (results: [string, Outcome][]): Results => Object.fromEntries(results.map(([to, outcome]) => [to.split(/[\\/]/).at(-1), outcome]));
const seed = async (f: Fixture, limits = LIMITS, free: () => Promise<number | null> = roomy): Promise<Results> => byName(await run(await planned(f), limits, free));
/** Whether the drive shares a file's blocks with its copy. */
async function shares(dir: string): Promise<boolean> {
  write(join(dir, '.probe'), 'probe');
  using input = await native.openRegular(join(dir, '.probe'));
  const { file, cloned } = await native.createCloned(input, join(dir, '.probe-to'));
  file.close();
  return cloned;
}

test('a new copy starts from the build of its project with only downloaded dependencies kept', async () => {
  const f = fixture();
  const results = await seed(f);
  assert.deepEqual(Object.values(results).map((o) => typeof o), ['number', 'number'], JSON.stringify(results));
  for (const kept of ['.fingerprint/serde-fedcba9876543210/lib-serde', 'build/serde-fedcba9876543210/output', '../CACHEDIR.TAG', '../../node_modules/left-pad/index.js']) assert.ok(existsSync(join(f.debug, kept)), kept);
  assert.equal(statSync(join(f.debug, 'deps/libserde-fedcba9876543210.rlib')).mtimeMs, BUILT * 1000, 'or cargo would build it again');
  for (const gone of [
    '.fingerprint/app-0123456789abcdef', '.fingerprint/inner-part-00112233aabbccdd', '.fingerprint/newer-44556677aabbccdd', 'build/app-0123456789abcdef', 'deps/app_cli-0123456789abcdef.exe',
    'deps/smoke-0123456789abcdef.exe', 'deps/libinner_part-00112233aabbccdd.rlib', 'incremental/app_cli-1zx9q8', 'app-cli.exe', 'app-cli.d', 'examples',
    '../cache/ci/debug/.fingerprint/app-0123456789abcdef', '../cache/ci/debug/app-cli.exe',
  ]) assert.ok(!existsSync(join(f.debug, gone)), `${gone} is the project's own`);
  assert.ok(existsSync(join(f.root, 'target/debug/app-cli.exe')), "the project's folder is untouched");
  assert.ok(!existsSync(f.staging));
});

test('a build the agent started first keeps its own folder, even an empty one', async () => {
  const f = fixture();
  const whole = await planned(f);
  mkdirSync(join(f.copy, 'target'));
  assert.equal(byName(await run(whole, LIMITS, roomy)).target, 'inUse');
  assert.deepEqual(readdirSync(join(f.copy, 'target')), []);
});

test('node_modules needs the same lockfile, then and right before the move', async () => {
  const other = '{"lockfileVersion": 3, "upgraded": true}\n';
  const older = fixture();
  write(join(older.copy, 'package-lock.json'), other);
  assert.deepEqual(Object.keys(await seed(older)), ['target'], 'a copy from another commit installs its own packages');
  const none = fixture();
  for (const at of [none.root, none.copy]) rmSync(join(at, 'package-lock.json'));
  assert.deepEqual(Object.keys(await seed(none)), ['target'], 'without a lockfile the versions are unknown');
  const tracked = fixture();
  write(join(tracked.copy, 'node_modules/tracked.js'), 'checked out by git');
  assert.deepEqual(Object.keys(await seed(tracked)), ['target']);
  assert.ok(!existsSync(join(tracked.copy, 'node_modules/left-pad')));
  // The agent changed the copy's lockfile, or both alike, while the folder was copied.
  for (const both of [false, true]) {
    const f = fixture();
    const whole = await planned(f);
    for (const at of both ? [f.copy, f.root] : [f.copy]) write(join(at, 'package-lock.json'), other);
    assert.equal(byName(await run(whole, LIMITS, roomy)).node_modules, 'failed');
    assert.ok(!existsSync(join(f.copy, 'node_modules')));
  }
});

test('a manifest nobody can read, in the copy or the project, seeds no target', async () => {
  for (const at of ['copy', 'root'] as const) {
    const f = fixture();
    write(join(f[at], 'crates/broken/Cargo.toml'), '[package\nname = ');
    assert.deepEqual(Object.keys(await seed(f)), ['node_modules']);
  }
});

test('too big, or too little room, seeds nothing', async () => {
  const f = fixture();
  const all = (outcome: Outcome): Results => ({ target: outcome, node_modules: outcome });
  assert.deepEqual(await seed(f, { largest: 10, keepFree: 0 }), all('tooBig'));
  assert.deepEqual(await seed(f, LIMITS, async () => LIMITS.keepFree), all('noRoom'));
  assert.deepEqual(await seed(f, LIMITS, async () => null), all('noRoom'), 'an unknown room is not room');
  let asked = 0;
  assert.deepEqual(await seed(f, LIMITS, async () => ((asked += 1) % 2 === 1 ? Number.MAX_SAFE_INTEGER : LIMITS.keepFree - 1)), all('noRoom'), 'the copy took more than counted');
  assert.ok(!existsSync(join(f.copy, 'target')) && !existsSync(join(f.copy, 'node_modules')));
  const back = await seed(f, LIMITS, async () => (existsSync(join(f.staging, '0')) ? LIMITS.keepFree - 1 : Number.MAX_SAFE_INTEGER));
  assert.deepEqual([back.target, typeof back.node_modules], ['noRoom', 'number'], 'what was discarded gives its room back first');
});

test('a folder that grew after it was measured stops at what is left', async () => {
  const f = fixture();
  if (await shares(f.root)) return;
  const grown = join(f.root, 'grown');
  write(join(grown, 'big.bin'), 'x'.repeat(8192));
  const top = realpathSync.native(grown);
  await assert.rejects(copyTree(grown, join(f.copy, 'staged'), { top: WINDOWS ? `\\\\?\\${top}` : top, links: false, sharedOnly: false, left: 5000 }), /tooBig/);
  assert.ok(statSync(join(f.copy, 'staged/big.bin')).size <= 5001, 'it never read past it');
});

test('a drive that shares blocks seeds without room for the bytes, and one that cannot seeds nothing', async () => {
  const f = fixture();
  const big = 'x'.repeat(2 * MB);
  write(join(f.root, 'target/debug/deps/libbig-0011223344556677.rlib'), big);
  write(join(f.root, 'node_modules/big/blob.bin'), big);
  const results = await seed(f, LIMITS, async () => LIMITS.keepFree + MB);
  if (await shares(f.root)) {
    assert.ok(Object.values(results).every((o) => typeof o === 'number' && o < MB), JSON.stringify(results));
    assert.equal(readFileSync(join(f.debug, 'deps/libbig-0011223344556677.rlib'), 'utf8'), big);
  } else assert.deepEqual(results, { target: 'noRoom', node_modules: 'noRoom' });
  assert.ok(!existsSync(f.staging));
});

test('a project without build folders, or a copy outside the folder of copies, has no plan', async () => {
  const f = fixture();
  assert.equal(await plan(f.data, '../escape', f.root, f.copy), null);
  assert.equal(await plan(f.data, ID, f.root, f.root), null, 'the project is never its own copy');
  for (const name of ['target', 'node_modules']) rmSync(join(f.root, name), { recursive: true });
  assert.equal(await plan(f.data, ID, f.root, f.copy), null);
});

test("only npm's links that stay inside through plain folders are kept", () => {
  const at = (folder: string, to: string): boolean => binLink(folder.split('/'), to, false);
  assert.ok(at('.bin', '../left-pad/index.js'));
  assert.ok(at('a/node_modules/.bin', '../../../x/cli.js'));
  for (const [folder, to] of [['.bin', '../../outside'], ['.bin', '/usr/bin/node'], ['.bin', 'other/../../left-pad'], ['.bin', '../a/.bin/other'], ['a/b', '../..'], ['.bin', '../.BIN/other'], ['.BIN', 'other/../../x'], ['\ufffd', '../pkg/cli.js']] as const)
    assert.ok(!at(folder, to), `${folder} ${to}`);
  assert.ok(!binLink(['.bin'], '../left-pad/index.js', true), 'no link is ever copied on Windows');
});

test('a copy swapped for a link into the project receives nothing, and a link in a build folder stops it', async () => {
  const f = fixture();
  const whole = await planned(f);
  renameSync(f.copy, `${f.copy}-old`);
  mkdirSync(join(f.root, 'elsewhere'));
  symlinkSync(join(f.root, 'elsewhere'), f.copy, 'junction');
  assert.deepEqual(byName(await run(whole, LIMITS, roomy)), { target: 'failed', node_modules: 'failed' });
  assert.deepEqual(readdirSync(join(f.root, 'elsewhere')), []);
  const g = fixture();
  symlinkSync(g.root, join(g.root, 'node_modules/escape'), 'junction');
  symlinkSync(g.root, join(g.root, 'target/debug/escape'), 'junction');
  assert.deepEqual(await seed(g), { target: 'links', node_modules: 'links' });
  assert.ok(existsSync(join(g.root, 'src/main.rs')));
});

test('a profile a build made while the folder was copied is cleaned too', async () => {
  const staged = join(temporaryFolder('scrub'), 'staged');
  const own = new Set(['app', 'app-cli', 'app_cli']);
  for (const path of ['release/.fingerprint/app-0123456789abcdef/bin-app', 'release/app-cli.exe', 'release/deps/libserde-fedcba9876543210.rlib', 'debug/build/app-0123456789abcdef/out/target/debug/.fingerprint/app-0123456789abcdef/bin-app', 'debug/.fingerprint/serde-fedcba9876543210/lib-serde'])
    write(join(staged, path), path);
  await scrub(staged, own);
  for (const gone of ['release/app-cli.exe', 'release/.fingerprint/app-0123456789abcdef', 'debug/build/app-0123456789abcdef']) assert.ok(!existsSync(join(staged, gone)), gone);
  for (const kept of ['release/deps/libserde-fedcba9876543210.rlib', 'debug/.fingerprint/serde-fedcba9876543210/lib-serde']) assert.ok(existsSync(join(staged, kept)), kept);
});

test('a leftover staging folder is swept, but not while a seeding holds the lock', async () => {
  const f = fixture();
  const leftover = join(f.data, 'copies/.seed-c0ffee00-0000-4000-8000-000000000002');
  write(join(leftover, '0/file'), 'from a crash');
  await sweepLeftovers(f.data);
  assert.ok(existsSync(leftover), 'with no lock file no seeding ever ran');
  const held = (await native.lockFile(join(f.data, 'copies/.seed.lock'))) ?? assert.fail('the lock is taken');
  await sweepLeftovers(f.data);
  assert.ok(existsSync(join(leftover, '0/file')));
  held.close();
  await sweepLeftovers(f.data);
  assert.ok(!existsSync(leftover) && existsSync(join(f.copy, 'Cargo.toml')));
});

test('a copy counts as being seeded from the call until its thread ends', async () => {
  const f = fixture();
  const said: string[] = [];
  const seeds = seedsOf({ log: (line) => void said.push(line) }, { ...LIMITS, keepFree: 0 });
  seeds.begin(f.data, ID, { path: f.copy, root: f.root, branch: 'faber/x', base: '' });
  assert.ok(seeds.seeding(join(f.copy, 'src', '..')), 'another spelling names it too');
  await seeds.idle();
  assert.ok(!seeds.seeding(f.copy));
  assert.ok(existsSync(join(f.copy, 'node_modules/left-pad/index.js')), said.join('\n'));
  assert.equal(said.length, 2);
  assert.ok(!said.join().includes(f.data), 'the log holds no path');
  await seeds.close();
});
