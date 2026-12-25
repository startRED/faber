import assert from 'node:assert/strict';
import fsPromises, { mkdir, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync, realpathSync, symlinkSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { PassThrough } from 'node:stream';
import { mock, test } from 'node:test';
import { revision } from '../../../src/lib/ids.ts';
import type { NativeChild, SpawnOptions } from '../../../src/native/types.ts';
import { catalog } from '../../../src/projects/tools/catalog.ts';
import { COMPUTER } from '../../../src/projects/tools/kits/store.ts';
import { isPin, portablePath } from '../../../src/projects/tools/names.ts';
import { bring, downloadRuntime, downloadSize, extractRuntime, launchOf, lineOf, type RuntimePorts, verify, verifyCached, verifyState } from '../../../src/projects/tools/runtime.ts';
import { bundleOf, bundles, launchFiles, wheelFiles } from '../../../src/projects/tools/runtime/bundles.ts';
import { isUnpackedZip, NO_BYTECODE, packagesAre, SITE, sitePackagesAre } from '../../../src/projects/tools/runtime/integrity.ts';
import { interpreterNow, interpreterState, recordInterpreter } from '../../../src/projects/tools/runtime/interpreter.ts';
import { FILE_LIMIT, validateRuntime } from '../../../src/projects/tools/runtime/pins.ts';
import { runUv, UV_TIMEOUT, uvArguments, uvStart } from '../../../src/projects/tools/runtime/uv.ts';
import { failureOf, integrityOf } from '../../../src/projects/tools/runtime/walk.ts';
import type { Stock } from '../../../src/projects/tools/stock.ts';
import { unpackZip } from '../../../src/projects/tools/unpack.ts';
import { get as lockText } from '../../../src/projects/runtime-locks/locks.ts';
import { validateUrl } from '../../../src/store/install.ts';
import type { ToolItem } from '../../../src/shared/projects.ts';
import { temporaryFolder } from '../temp.ts';
import { audio, net, saved, still, zipOf } from './support/tool_files.ts';

const base = realpathSync(temporaryFolder('tool-runtime'));
let count = 0;
const fresh = async (): Promise<string> => {
  const folder = join(base, `${count++}`);
  await mkdir(folder);
  return folder;
};
const windows = process.platform === 'win32';
const PYTHON = windows ? '.venv/Scripts/python.exe' : '.venv/bin/python';
const catalogRow = (id: string): ToolItem => catalog().find((item) => item.id === id)!;
const put = async (path: string, text: string | Uint8Array): Promise<void> => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
};
const stockOf = (data: string, item: ToolItem): Stock => ({ data, root: join(data, 'tools'), newRoot: async () => undefined, items: [item], resources: [], plugins: [] });
/** A runtime made from a file the test wrote. */
async function made(payload = 'audio fixture'): Promise<{ item: ToolItem; root: string }> {
  const [folder, item] = [await fresh(), audio('review-audio', payload)];
  const root = join(folder, 'runtime');
  await extractRuntime(item, { archive: saved(folder, Buffer.from(payload)), packages: new Map() }, root, still);
  return { item, root };
}
/** Runs `work` while the named file cannot be read, as when another program holds it. */
async function whileHeld<T>(path: string, work: () => Promise<T>): Promise<T> {
  const refuse = (real: (...args: never[]) => unknown) => (...args: unknown[]) => (resolve(String(args[0])) === resolve(path) ? Promise.reject(Object.assign(new Error('held'), { code: 'EBUSY' })) : (real as (...all: unknown[]) => unknown)(...args));
  const mocks = (['open', 'readFile'] as const).map((name) => mock.method(fsPromises, name, refuse(fsPromises[name] as never) as never));
  syncBuiltinESMExports();
  try {
    return await work();
  } finally {
    for (const one of mocks) one.mock.restore();
    syncBuiltinESMExports();
  }
}

test('the control of the computer is pinned, starts without a shell and takes a Python of its own', async () => {
  const item = catalogRow(COMPUTER);
  const runtime = item.runtime!;
  const platform = bundles()[COMPUTER]!.platforms.windows!;
  const lock = (await lockText(platform.lock))!;
  assert.equal(lock.split('==').length - 1, platform.wheels.length);
  const files = await wheelFiles(platform.wheels.map(({ sha256 }) => sha256));
  for (const [at, wheel] of platform.wheels.entries()) {
    assert.ok(wheel.source.startsWith('https://files.pythonhosted.org/') && isPin(wheel.sha256) && lock.includes(wheel.sha256), wheel.path);
    assert.ok(Object.keys(files[at] ?? {}).length > 0, wheel.path);
  }
  assert.ok(platform.wheels.some(({ sha256 }) => sha256 === runtime.sha256));
  const [environment, install] = uvArguments('root', runtime);
  assert.equal(environment[environment.indexOf('--python') + 1], '3.14.7');
  assert.ok(environment.includes('--managed-python') && !environment.includes('--no-python-downloads') && install.includes('--require-hashes'));
  assert.ok(uvArguments('root', catalogRow('faster-whisper').runtime!)[0].includes('--no-python-downloads'));
  const launch = launchOf(item, 'root');
  assert.equal(launch.name, 'faber-computer-control');
  if (windows) assert.equal(launch.command, join('root', '.venv/Scripts/python.exe'));
  assert.deepEqual(launch.args, ['-I', '-B', join('root', 'run.py')]);
  assert.deepEqual(launch.env, {});
});

test('only the control of the computer may carry its startup file, and only that text', async () => {
  const folder = await fresh();
  const site = join(folder, SITE);
  await mkdir(site, { recursive: true });
  const right = (computer: boolean): Promise<boolean> => sitePackagesAre(folder, { lock: '', wheels: [] }, computer).catch(() => false);
  assert.equal(await right(true), false);
  await writeFile(join(site, NO_BYTECODE[0]), NO_BYTECODE[1]);
  assert.equal(await right(true), true);
  assert.equal(await right(false), false);
  await writeFile(join(site, NO_BYTECODE[0]), 'import os\n');
  assert.equal(await right(true), false);
});

/** A program that ends when the test says, or never. */
function program(code?: number): { child: NativeChild; closed: () => boolean } {
  let closed = false;
  const streams = { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() };
  const child = { ...streams, exited: code === undefined ? new Promise<number>(() => {}) : Promise.resolve(code), close: () => (closed = true), kill: () => (closed = true) };
  return { child: child as unknown as NativeChild, closed: () => closed };
}
test('uv has five minutes, then it is stopped, and any end but a good one fails the install', async () => {
  assert.equal(UV_TIMEOUT, 300_000);
  const options = uvStart('C:/fake/uv.exe', base, []);
  for (const [code, right] of [[undefined, false], [1, false], [0, true]] as const) {
    const { child, closed } = program(code);
    const run = runUv(() => Promise.resolve(child), options, 5);
    if (right) await run;
    else await assert.rejects(run, /error\.tools\.install/);
    assert.ok(closed());
  }
  await assert.rejects(runUv(() => Promise.reject(new Error('ENOENT')), options), /error\.tools\.install/);
});

test('uv gets its arguments one by one, and only the places of the system from the environment', () => {
  const hostile = ['pip', 'C:/spaces & $(injected)/input'];
  const options = uvStart('C:/fake/uv.exe', 'an item with spaces', hostile, { PATH: 'p', SystemRoot: 's', HOME: 'h', UV_INDEX_URL: 'https://evil.test', SECRET_TOKEN: 'x', PYTHONPATH: 'y' });
  assert.deepEqual([options.file, options.cwd, options.args], ['C:/fake/uv.exe', 'an item with spaces', hostile]);
  assert.deepEqual(options.env, { UV_INDEX_URL: null, SECRET_TOKEN: null, PYTHONPATH: null, UV_NO_PROGRESS: '1', UV_NO_CONFIG: '1', UV_NO_CACHE: '1' });
  const [environment, install] = uvArguments('root', audio('local-python', 'python', { kind: 'python' }).runtime!);
  assert.equal(environment[0], 'venv');
  for (const word of ['--offline', '--no-index', '--no-build', '--no-deps', '--require-hashes', '-r', 'requirements.txt']) assert.ok(install.includes(word), word);
});

test('a file of the catalog that is gone, changed or replaced by a folder is damage', async () => {
  const { item, root } = await made();
  assert.equal(await verifyState(root, item), 'intact');
  for (const name of ['source', 'payload/audio.dat', 'instructions/SKILL.md']) {
    const path = join(root, name);
    const original = await readFile(path);
    await writeFile(path, 'x'.repeat(original.length));
    assert.equal(await verifyState(root, item), 'tampered', name);
    await rm(path);
    assert.equal(await verifyState(root, item), 'tampered', name);
    await mkdir(path);
    assert.equal(await verifyState(root, item), 'tampered', name);
    await rm(path, { recursive: true });
    await writeFile(path, original);
    assert.equal(await verifyState(root, item), 'intact', name);
  }
});

test('a file that cannot be read now is not damage', async () => {
  const { item, root } = await made();
  for (const name of ['source', 'payload/audio.dat']) {
    assert.equal(await whileHeld(join(root, name), () => verifyState(root, item)), 'cannotCheck', name);
    assert.equal(await verifyState(root, item), 'intact');
  }
  for (const code of ['EPERM', 'EBUSY', 'EACCES', 'ETIMEDOUT', 'EIO']) assert.equal(failureOf(Object.assign(new Error(code), { code })), 'cannotCheck', code);
  for (const code of ['ENOENT', 'ENOTDIR']) assert.equal(failureOf(Object.assign(new Error(code), { code })), 'tampered', code);
});

test('a file nobody pinned is damage wherever it lies', async () => {
  const { item, root } = await made();
  for (const extra of ['extra.py', 'weights/extra.bin', 'library/antlr4/antlr4-python3-runtime-evil/src/faster_whisper/__init__.py']) {
    await put(join(root, extra), 'hostile');
    assert.equal(await verifyState(root, item), 'tampered', extra);
    await rm(join(root, extra.split('/')[0]!), { recursive: true });
  }
  assert.equal(await verifyState(root, item), 'intact');
});

test('the check before a launch reads no payload again, and still sees a change that kept size and time', async () => {
  const { item, root } = await made('audio');
  assert.ok(await verify(root, item));
  const reads: string[] = [];
  const real = fsPromises.readFile;
  const spy = mock.method(fsPromises, 'readFile', ((...args: Parameters<typeof real>) => {
    reads.push(String(args[0]));
    return real(...args);
  }) as typeof real);
  syncBuiltinESMExports();
  assert.ok(await verifyCached(root, item));
  spy.mock.restore();
  syncBuiltinESMExports();
  assert.deepEqual(reads, []);
  const payload = join(root, 'payload/audio.dat');
  const { atime, mtime } = await stat(payload);
  await writeFile(payload, 'evil!');
  await utimes(payload, atime, mtime);
  assert.equal(await verifyCached(root, item), false);
});

test("a download is moved only from Faber's own staging folder", async () => {
  const folder = await fresh();
  const staging = join(folder, '.staging-install');
  await put(join(folder, '.staging-download/wheel'), 'wheel');
  await put(join(folder, 'source'), 'source');
  await mkdir(staging);
  await bring(join(folder, '.staging-download/wheel'), join(staging, 'wheel'), staging);
  await bring(join(folder, 'source'), join(staging, 'source'), staging);
  assert.equal(existsSync(join(folder, '.staging-download/wheel')), false);
  assert.equal(readFileSync(join(folder, 'source'), 'utf8'), 'source');
  assert.deepEqual((await readdir(staging)).sort(), ['source', 'wheel']);
});

test('an unpacked archive is compared by whole names', async () => {
  const folder = await fresh();
  const archive = saved(folder, zipOf([['a.txt', 'fixture'], ['a/b.txt', 'fixture']]));
  const payload = join(folder, 'payload');
  await unpackZip(archive, payload);
  assert.equal(await isUnpackedZip(archive, payload), true);
  await writeFile(join(payload, 'a.txt'), 'changed');
  assert.equal(await isUnpackedZip(archive, payload), false);
  assert.equal(await whileHeld(archive, () => integrityOf(isUnpackedZip(archive, payload))), 'cannotCheck');
});

test('packages hold only pinned files', async () => {
  const folder = await fresh();
  const site = join(folder, 'site');
  const expected = new Map([['module.py', revision('original')]]);
  const state = (): Promise<string> => integrityOf(packagesAre(site, expected));
  await put(join(site, 'module.py'), 'original');
  await put(join(site, 'one-1.0.dist-info/RECORD'), 'what uv notes');
  assert.equal(await state(), 'intact');
  assert.equal(await whileHeld(join(site, 'module.py'), state), 'cannotCheck');
  await writeFile(join(site, 'module.py'), 'tampered');
  await writeFile(join(folder, 'module.py.sha256'), 'forged local receipt');
  assert.equal(await state(), 'tampered');
  await writeFile(join(site, 'module.py'), 'original');
  for (const extra of ['module.pyc', 'startup.pth', 'more/other.py']) {
    await put(join(site, extra), 'import something');
    assert.equal(await state(), 'tampered', extra);
    await rm(join(site, extra));
  }
  assert.equal(await state(), 'intact');
});

/** An environment as uv leaves it, for a runtime inside a store. */
async function environment(): Promise<{ root: string; item: ToolItem; make: () => Promise<void> }> {
  const root = join(await fresh(), 'tools/runtimes/local-python');
  const make = async (): Promise<void> => {
    await put(join(root, '.venv/pyvenv.cfg'), 'trusted uv configuration');
    await put(join(root, PYTHON), 'trusted interpreter');
  };
  await make();
  return { root, item: audio('local-python', 'python', { kind: 'python' }), make };
}
test('the interpreter is compared with what the install wrote down, outside its folder', async () => {
  const { root, item, make } = await environment();
  const state = (): Promise<string> => interpreterState(root, item);
  await recordInterpreter(root, item);
  assert.equal(await state(), 'intact');
  await writeFile(join(root, PYTHON), 'tampered interpreter');
  assert.equal(await state(), 'tampered');
  await make();
  await writeFile(join(root, '.venv/pyvenv.cfg'), 'tampered configuration');
  assert.equal(await state(), 'tampered');
  await make();
  for (const extra of ['python._pth', 'PYTHON._PTH', 'PYTHON312.ZIP']) {
    const path = join(root, dirname(PYTHON), extra);
    await writeFile(path, 'untrusted startup file');
    assert.equal(await state(), 'tampered', extra);
    await rm(path);
  }
  assert.equal(await state(), 'intact');
  await writeFile(join(root, PYTHON), 'forged interpreter');
  const files = await interpreterNow(join(root, '.venv'));
  await writeFile(join(root, 'interpreter.json'), JSON.stringify(files));
  assert.equal(await state(), 'tampered');
  // A forged receipt names a record nobody wrote: nothing says the files are wrong, and nothing lets them run.
  const forged = JSON.stringify({ id: item.id, commit: item.commit, source: item.runtime!.sha256, files });
  await writeFile(join(root, 'interpreter.json'), revision(forged));
  assert.equal(await state(), 'cannotCheck');
  await writeFile(join(root, 'interpreter.json'), 'a'.repeat(4096));
  assert.equal(await state(), 'tampered');
});

test('installing again repairs a cut or changed record of the interpreter', async () => {
  const { root, item } = await environment();
  await recordInterpreter(root, item);
  const registry = join(root, '../../runtime-pins');
  const record = join(registry, await readFile(join(root, 'interpreter.json'), 'utf8'));
  const original = await readFile(record);
  for (const broken of ['', 'partial', 'x'.repeat(original.length)]) {
    await writeFile(record, broken);
    assert.equal(await interpreterState(root, item), 'tampered');
    await recordInterpreter(root, item);
    assert.deepEqual(await readFile(record), original);
    assert.equal(await interpreterState(root, item), 'intact');
  }
  await recordInterpreter(root, item);
  assert.equal((await readdir(registry)).length, 1);
});

test("an update of the system's own Python cannot be judged", { skip: windows && 'only Unix links the interpreter' }, async () => {
  const { root, item } = await environment();
  const native = join(await fresh(), 'python3.12');
  await writeFile(native, 'original');
  await rm(join(root, PYTHON));
  symlinkSync(native, join(root, PYTHON));
  await recordInterpreter(root, item);
  assert.equal(await interpreterState(root, item), 'intact');
  await writeFile(native, 'upgraded');
  assert.equal(await interpreterState(root, item), 'cannotCheck');
});

test('a descriptor out of its bounds is refused', () => {
  const runtime = audio('local-audio', 'audio').runtime!;
  validateRuntime(runtime);
  for (const wrong of [{ size: FILE_LIMIT + 1 }, { size: 0 }, { command: '../escape' }, { sha256: 'short' }, { capability: 'other' }, { min_vram_mb: 0 }, { python: '3.14.7' }, { weights_license: '' }]) {
    assert.throws(() => validateRuntime({ ...runtime, ...wrong }), /error\.tools\.digest/, JSON.stringify(wrong));
  }
  assert.throws(() => validateRuntime({ ...runtime, source: 'https://evil.test/audio.dat' }), /error\.tools\.host/);
});

test('every runtime is pinned and installs from a lock with hashes', async () => {
  const rows = catalog().filter(({ runtime }) => runtime);
  assert.equal(rows.length, 12);
  for (const item of rows) {
    validateRuntime(item.runtime!);
    const bundle = bundleOf(item)!;
    assert.ok(portablePath(bundle.entry) && Object.keys(bundle.platforms).length > 0, item.id);
    for (const asset of [...bundle.assets, ...Object.values(bundle.platforms).flatMap(({ wheels }) => wheels)]) {
      assert.ok(portablePath(asset.path) && isPin(asset.sha256) && asset.size > 0 && asset.size <= 3 * 1024 ** 3, asset.path);
      validateUrl(asset.source);
    }
    if (item.runtime!.kind !== 'python') continue;
    for (const [os, { lock, wheels }] of Object.entries(bundle.platforms)) {
      const text = (await lockText(lock))!;
      const files = await wheelFiles(wheels.map(({ sha256 }) => sha256));
      assert.ok(wheels.length > 0);
      for (const [at, { path, sha256 }] of wheels.entries()) {
        for (const [other, mark] of [['windows', 'win_amd64'], ['linux', 'manylinux'], ['macos', 'macosx']]) assert.ok(os === other || !path.includes(mark!), path);
        assert.ok(text.includes(`--hash=sha256:${sha256}`), `${item.id} ${path}`);
        const own = Object.entries(files[at] ?? {});
        assert.ok(own.length > 0 && own.every(([name, digest]) => portablePath(name) && isPin(digest)), path);
      }
    }
  }
});

test("the pins and scripts are Rust's, byte for byte", async () => {
  const rust = join(import.meta.dirname, '../../../engine-projects/src');
  const ours = join(import.meta.dirname, '../../../src/projects');
  const same = async (own: string, theirs: string): Promise<void> => assert.ok((await readFile(join(ours, own))).equals(await readFile(join(rust, theirs))), own);
  for (const name of (await readdir(join(rust, 'runtime-locks'))).filter((file) => file.endsWith('.txt'))) await same(`runtime-locks/${name}`, `runtime-locks/${name}`);
  await same('tools/runtime/audio-launch.py', 'runtime-launch.py');
  await same('tools/runtime/computer-launch.py', 'computer-launch.py');
  await same('tools/runtime/computer-guard.py', 'computer-guard.py');
  await same('tools/tools.json', 'tools.json');
});

const EVERYWHERE = { windows: { lock: '', wheels: [] }, linux: { lock: '', wheels: [] }, macos: { lock: '', wheels: [] } };
/** Runs `work` with a bundle for `item`, which the catalog does not have. */
async function bundled<T>(item: ToolItem, over: object, work: () => Promise<T>): Promise<T> {
  bundles()[item.id] = { platforms: EVERYWHERE, assets: [], unpack: false, entry: item.runtime!.command, ...over };
  try {
    return await work();
  } finally {
    delete bundles()[item.id];
  }
}
test('a runtime is downloaded with its models into a private folder, checked and made', async () => {
  const data = await fresh();
  const item = audio('whole-audio', 'the release');
  const model = { source: 'https://github.com/fixture/audio/releases/download/v1/model.bin', sha256: revision('the model'), size: 9, path: 'weights/model.bin' };
  await bundled(item, { assets: [model] }, async () => {
    const network = net({ '/source': Buffer.from('the release'), '/weights/model.bin': Buffer.from('the model') });
    assert.equal(downloadSize(item), item.runtime!.size + 9);
    const got = await downloadRuntime(stockOf(data, item), item, still, network);
    assert.deepEqual(network.asked, ['/source', '/weights/model.bin']);
    const root = join(data, 'tools/.staging-0');
    await extractRuntime(item, got, root, still);
    assert.equal(await verifyState(root, item), 'intact');
    assert.equal(await readFile(join(root, 'weights/model.bin'), 'utf8'), 'the model');
    await got.done();
    await got.done();
    assert.deepEqual((await readdir(join(data, 'tools'))).filter((name) => !name.startsWith('.staging-0')), []);
  });
});

test('a download that is wrong, too long, cut or without room leaves nothing', async () => {
  const data = await fresh();
  const item = audio('whole-audio', 'the release');
  const room = (free: number): RuntimePorts => ({ ...still, space: () => Promise.resolve(free) });
  const needed = item.runtime!.size + FILE_LIMIT;
  await bundled(item, {}, async () => {
    const got = (body: string | undefined, ports = still): Promise<unknown> => downloadRuntime(stockOf(data, item), item, ports, net(body === undefined ? {} : { '/source': Buffer.from(body) }));
    await assert.rejects(got('the releasX'), /error\.tools\.digest/);
    await assert.rejects(got('the release and more'), /error\.tools\.digest/);
    await assert.rejects(got('the'), /error\.tools\.digest/);
    await assert.rejects(got(undefined), /error\.tools\.install/);
    await assert.rejects(got('the release', room(needed - 1)), /error\.tools\.space/);
    await assert.rejects(got('the release', { ...still, space: () => Promise.reject(new Error('gone')) }), /error\.tools\.install/);
    assert.deepEqual(await readdir(join(data, 'tools')), []);
    await (await downloadRuntime(stockOf(data, item), item, room(needed), net({ '/source': Buffer.from('the release') }))).done();
    assert.deepEqual(await readdir(join(data, 'tools')), []);
  });
});

test('nothing is asked of the network for a computer that cannot run it', async () => {
  const data = await fresh();
  const network = net({});
  const refused = async (item: ToolItem, bundle: object | undefined, ports: Partial<RuntimePorts>, key: RegExp): Promise<void> => {
    const run = (): Promise<unknown> => downloadRuntime(stockOf(data, item), item, { ...still, ...ports }, network);
    await assert.rejects(bundle ? bundled(item, bundle, run) : run(), key);
  };
  await refused(audio('no-bundle', 'x'), undefined, {}, /error\.tools\.host/);
  await refused(audio('other-entry', 'x'), { entry: 'other.dat' }, {}, /error\.tools\.digest/);
  await refused(audio('no-system', 'x'), { platforms: {} }, {}, /error\.tools\.host/);
  const heavy = audio('needs-card', 'x', { min_vram_mb: 8000 });
  await refused(heavy, {}, {}, /error\.tools\.vram/);
  await refused(heavy, {}, { vram: () => Promise.resolve(7999) }, /error\.tools\.vram/);
  await refused(heavy, {}, { vram: () => Promise.reject(new Error('no driver')) }, /error\.tools\.vram/);
  if (process.arch === 'x64') await refused(audio('needs-uv', 'x', { kind: 'python' }), {}, {}, /error\.tools\.uvMissing/);
  assert.deepEqual(network.asked, []);
  assert.equal(existsSync(join(data, 'tools')), false);
});

test('a Python runtime is made by uv in two steps, and what uv leaves for building is taken out', { skip: !windows && 'the environment has the shape uv makes on Windows' }, async () => {
  const folder = join(await fresh(), 'tools');
  await mkdir(folder);
  const item = audio('voice', 'the wheel', { kind: 'python', command: '.venv/Scripts/python.exe', source: 'https://files.pythonhosted.org/voice.whl' });
  const row = catalogRow('faster-whisper');
  const lock = bundleOf(row)!.platforms.windows!.lock;
  const calls: SpawnOptions[] = [];
  const ports = (codes: number[]): RuntimePorts => ({
    ...still,
    uv: async () => 'C:/fake/uv.exe',
    start: async (options) => {
      calls.push(options);
      const site = join(options.cwd!, SITE);
      if (options.args![0] === 'venv') {
        await put(join(options.cwd!, PYTHON), 'python');
        await put(join(options.cwd!, '.venv/pyvenv.cfg'), 'cfg');
        await put(join(site, '_virtualenv.py'), 'hook');
        await put(join(site, '_virtualenv.pth'), 'hook');
        await put(join(site, '__pycache__/_virtualenv.cpython-312.pyc'), 'hook');
      }
      return program(codes.shift()).child;
    },
  });
  await bundled(item, { platforms: { windows: { lock, wheels: [] } } }, async () => {
    const make = (name: string, codes: number[], own = item): Promise<void> => extractRuntime(own, { archive: saved(folder, Buffer.from('the wheel')), packages: new Map() }, join(folder, name), ports(codes));
    await make('.staging-a', [0, 0]);
    assert.deepEqual(calls.map(({ args }) => args), [...uvArguments(join(folder, '.staging-a'), item.runtime!)]);
    assert.ok(calls.every(({ file, cwd }) => file === 'C:/fake/uv.exe' && cwd === join(folder, '.staging-a')));
    const root = join(folder, '.staging-a');
    assert.deepEqual(await readdir(join(root, SITE)), ['__pycache__']);
    assert.deepEqual(await readdir(join(root, SITE, '__pycache__')), []);
    assert.equal(existsSync(join(root, 'wheels')), false);
    assert.equal(await readFile(join(root, 'requirements.txt'), 'utf8'), await lockText(lock));
    assert.equal(await readFile(join(root, 'run.py'), 'utf8'), (await launchFiles(item))['run.py']);
    assert.equal(await verifyState(root, item), 'intact');
    await assert.rejects(make('.staging-b', [1]), /error\.tools\.install/);
    await assert.rejects(make('.staging-c', [0, 1]), /error\.tools\.install/);
    const managed = audio('voice', 'the wheel', { ...item.runtime!, python: '3.14.7', capability: 'computer' });
    await assert.rejects(make('.staging-d', [1], managed), /error\.tools\.python/);
  });
});

test('the line of a runtime quotes its paths and names who made the voices', () => {
  const kind = catalogRow('faster-whisper');
  assert.match(lineOf(kind, 'C:\\a b'), /^Installed audio runtime faster-whisper: .*; command ".*" -I -B ".*run\.py"; licence /);
});
