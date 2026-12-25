import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { type IncomingMessage, type ServerResponse, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import { crc32, deflateRawSync, gzipSync } from 'node:zlib';
import type { Workers } from '../../../src/lib/workers.ts';
import { openPlainFile } from '../../../src/native/index.ts';
import type { Fail } from '../../../src/shared/failure.ts';
import { resolveCli } from '../../../src/store/cli.ts';
import {
  AGY_SETUP_LIMIT, type DownloadError, type InstallPorts, type InstallProgress, type InstallRequest, METADATA_LIMIT, type PathValue, type Reach, type UserPath, type Writer,
  allowedUrl, continueDownload, defaultDownload, defaultFetch, digestOf, downloadWith, extractTarGz, extractZip, fetchHead, installWindows, isWriteFailure,
  loopbackOrigin, pathWith, registerPath, sanitizeArchivePath, userAgent, validVersion, validateUrl, writeFailure,
} from '../../../src/store/install.ts';

const windows = { skip: process.platform !== 'win32' };
const BASE = 'https://downloads.claude.ai/claude-code-releases';
const RELEASE = 'https://api.github.com/repos/openai/codex/releases/latest';
const ARCHIVE = 'https://github.com/openai/codex/releases/download/rust-v0.162.1/codex-x86_64-pc-windows-msvc.exe.zip';
// The published vector for the three bytes `abc`.
const BINARY_SHA = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
// Built by hand: one stored file codex-x86_64-pc-windows-msvc.exe, bytes `abc`. Its digest was checked apart from the installer.
const ZIP = Buffer.from(
  '504b030414000000000000000000c2412435030000000300000020000000636f6465782d7838365f36342d70632d77696e646f77732d6d7376632e657865616263504b0102140014000000000000000000c24124350300000003000000200000000000000000000000000000000000636f6465782d7838365f36342d70632d77696e646f77732d6d7376632e657865504b050600000000010001004e000000410000000000',
  'hex',
);
const ZIP_SHA = '9822b5254c9890463aefb0f59f99087ba31d9c64d3668fa9899f52768258b8ce';
const HOSTS = ['downloads.claude.ai', 'api.github.com', 'github.com', 'release-assets.githubusercontent.com', 'antigravity-cli-auto-updater-974169037036.us-central1.run.app', 'storage.googleapis.com'];
const AGY_MANIFEST = 'https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/windows_amd64.json';
const AGY_BINARY = 'https://storage.googleapis.com/antigravity-public/antigravity-cli/1.5.14-5302690847260672/windows-x64/cli_windows_x64.exe';
const AGY_SHA = 'ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f';

const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const json = (value: unknown): Buffer => Buffer.from(JSON.stringify(value));
const folder = (t: TestContext): string => {
  const dir = mkdtempSync(path.join(process.env.FABER_TEST_TMP ?? tmpdir(), 'install-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
/** Every file under a folder but the lock an install leaves, empty. */
const tree = (dir: string): string[] =>
  existsSync(dir) ? readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && e.name !== '.faber-install.lock').map((e) => path.relative(dir, path.join(e.parentPath, e.name)).replaceAll('\\', '/')).sort() : [];

/** A ZIP as releases publish it. `bend` spoils the record of one file. */
function zipOf(files: [name: string, bytes: string][], bend: (central: Buffer, local: Buffer) => void = () => {}): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let at = 0;
  for (const [name, text] of files) {
    const bytes = Buffer.from(text);
    const packed = deflateRawSync(bytes);
    const title = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(title.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc32(bytes), 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(bytes.length, 24);
    central.writeUInt16LE(title.length, 28);
    central.writeUInt32LE(at, 42);
    bend(central, local);
    locals.push(local, title, packed);
    centrals.push(central, title);
    at += 30 + title.length + packed.length;
  }
  const list = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(list.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...locals, list, end]);
}
/** One file of a tar, as `ustar` writes it. */
function tarred(name: string, text: string, kind = '0', prefix = ''): Buffer {
  const header = Buffer.alloc(512);
  header.write(name, 0);
  header.write(`${Buffer.byteLength(text).toString(8).padStart(11, '0')}\0`, 124);
  header.write('        ', 148);
  header.write(kind, 156);
  header.write('ustar\0', 257);
  header.write(prefix, 345);
  header.write(`${header.reduce((a, b) => a + b, 0).toString(8).padStart(6, '0')}\0 `, 148);
  return Buffer.concat([header, Buffer.from(text), Buffer.alloc((512 - (Buffer.byteLength(text) % 512)) % 512)]);
}
const tarOf = (...files: Buffer[]): Buffer => gzipSync(Buffer.concat([...files, Buffer.alloc(1024)]));

/** An install with everything outside it scripted. */
function rig(t: TestContext, vendor: string) {
  const root = folder(t);
  const destination = path.join(root, 'user profile', '.local', 'bin');
  mkdirSync(destination, { recursive: true });
  const profile = path.join(root, 'user profile');
  const request: InstallRequest = {
    vendor, windows: true, arch: 'x86_64', dataDir: path.join(root, 'data'), destination, userProfile: profile,
    sources: { claudeBase: BASE, codexRelease: RELEASE, allowedHosts: HOSTS },
  };
  const temporary = path.join(request.dataDir, 'install-tmp', vendor);
  const requests: string[] = [];
  const calls: { program: string; args: readonly string[]; bytes: string }[] = [];
  const paths: string[] = [];
  const events: InstallProgress[] = [];
  const left: string[][] = [];
  const assets = (digest = ZIP_SHA) => [
    { name: 'codex-aarch64-pc-windows-msvc.exe.zip', browser_download_url: ARCHIVE.replace('x86_64', 'aarch64'), digest: `sha256:${'0'.repeat(64)}` },
    { name: 'codex-x86_64-pc-windows-msvc.exe.zip', browser_download_url: ARCHIVE, digest: `sha256:${digest}` },
  ];
  const responses: Record<string, Uint8Array> = {
    [`${BASE}/latest`]: Buffer.from('2.1.89\n'),
    [`${BASE}/2.1.89/manifest.json`]: json({ platforms: { 'win32-x64': { checksum: BINARY_SHA }, 'win32-arm64': { checksum: '0'.repeat(64) } } }),
    [`${BASE}/2.1.89/win32-x64/claude.exe`]: Buffer.from('abc'),
    [RELEASE]: json({ assets: assets() }),
    [ARCHIVE]: ZIP,
    [AGY_MANIFEST]: json({ version: '1.5.14', url: AGY_BINARY, sha512: AGY_SHA }),
    [AGY_BINARY]: Buffer.from('abc'),
  };
  const answer = (url: string, payload: boolean): Uint8Array => {
    requests.push(url);
    assert.equal(/\.(exe|zip|tar\.gz)$/.test(url), payload, `a program goes to the disk, a document to memory: ${url}`);
    const bytes = responses[url];
    if (!bytes) throw new Error(`Unscripted network request: ${url}`);
    return bytes;
  };
  const ports: InstallPorts = {
    fetch: async (url) => answer(url, false),
    download: async (url, dest) => {
      const bytes = answer(url, true);
      writeFileSync(dest, bytes);
      return sha(bytes);
    },
    register: async (dir) => void paths.push(dir),
    run: async (program, args) => {
      const bytes = readFileSync(program, 'utf8');
      calls.push({ program, args, bytes });
      const own = vendor === 'gemini' ? program === path.join(destination, 'agy.exe') : program.startsWith(request.dataDir);
      assert.ok(own && bytes === 'abc' && args.length === 1 && args[0] === 'install', 'only the verified program runs, directly, with install');
      if (vendor === 'claude') writeFileSync(path.join(profile, '.local/bin/claude.exe'), bytes);
      return { code: 0, stdout: '', stderr: '' };
    },
    progress: (event) => {
      if (event.stage === 'failed') left.push(tree(temporary));
      events.push(event);
    },
  };
  const run = async (more: Partial<InstallPorts> = {}): Promise<string> => {
    const installed = await installWindows(request, { ...ports, ...more });
    assert.ok('command' in installed);
    assert.deepEqual(installed.prefix, []);
    return installed.command;
  };
  const failing = async (more: Partial<InstallPorts> = {}): Promise<Fail> => {
    const error = await run(more).then(() => assert.fail('it must fail'), (e: unknown) => e as Fail);
    const last = events.at(-1);
    assert.deepEqual([last?.stage, last?.key, last?.detail], ['failed', error.key, error.detail]);
    assert.ok(error.detail && error.detail !== error.key);
    assert.ok(!existsSync(temporary), 'nothing stays behind');
    return error;
  };
  return {
    root, destination, profile, request, temporary, requests, calls, paths, events, left, responses, ports, run, failing,
    stages: () => events.map((e) => e.stage),
    publish: (archive: Buffer) => Object.assign(responses, { [ARCHIVE]: archive, [RELEASE]: json({ assets: assets(sha(archive)) }) }),
  };
}
/** Whether what was installed is found the way Faber looks for it. */
const detected = (name: string, command: string): void => {
  const found = resolveCli(name, path.dirname(command), { windows: true, exists: (p) => existsSync(p), read: () => '' });
  assert.deepEqual(found, { command, prefix: [] });
};
const ALL: InstallProgress['stage'][] = ['prerequisite', 'download', 'verify', 'install', 'done'];

test('a verified program runs its own install without a shell, and nothing stays in the staging folder', windows, async (t) => {
  const r = rig(t, 'claude');
  const command = await r.run();
  assert.deepEqual(r.calls, [{ program: path.join(r.temporary, 'claude-2.1.89-win32-x64.exe'), args: ['install'], bytes: 'abc' }]);
  assert.deepEqual(tree(r.destination), ['claude.exe']);
  assert.deepEqual(r.requests, [`${BASE}/latest`, `${BASE}/2.1.89/manifest.json`, `${BASE}/2.1.89/win32-x64/claude.exe`], 'and Git, which is optional, is not fetched');
  assert.deepEqual([r.paths, r.stages(), existsSync(r.temporary)], [[r.destination], ALL, false]);
  detected('claude', command);
});

test('a file that does not match its published hash never runs, lands or stays', async (t) => {
  for (const [vendor, url] of [['claude', `${BASE}/2.1.89/win32-x64/claude.exe`], ['codex', ARCHIVE], ['gemini', AGY_BINARY]] as const) {
    const r = rig(t, vendor);
    r.responses[url] = Buffer.from('abd');
    assert.equal((await r.failing()).key, 'reason.setup.checksum');
    assert.deepEqual([r.calls, r.paths, tree(r.destination), r.left], [[], [], [], [[]]], 'deleted before the failure is said');
    assert.deepEqual(r.stages(), ['prerequisite', 'download', 'verify', 'failed']);
  }
});

test('a release archive is unpacked where it was asked, and nothing of it runs', windows, async (t) => {
  const r = rig(t, 'codex');
  const command = await r.run();
  assert.equal(readFileSync(path.join(r.destination, 'codex.exe'), 'utf8'), 'abc');
  assert.deepEqual([tree(r.destination), r.paths, r.calls, r.stages()], [['codex.exe'], [r.destination], [], ALL]);
  detected('codex', command);
});

test('a source outside the official hosts is refused before anything is asked', async (t) => {
  for (const untrusted of [
    'http://downloads.claude.ai/claude-code-releases', 'https://downloads.claude.ai.attacker.example/releases', 'https://downloads.claude.ai@attacker.example/releases',
  ]) {
    const r = rig(t, 'claude');
    r.request.sources = { ...r.request.sources, claudeBase: untrusted };
    assert.equal((await r.failing()).key, 'error.setup.download');
    assert.deepEqual([r.requests, r.calls], [[], []]);
  }
  const r = rig(t, 'codex');
  r.responses[RELEASE] = json({ assets: [{ name: 'codex-x86_64-pc-windows-msvc.exe.zip', browser_download_url: 'https://attacker.example/payload.zip', digest: 'x' }] });
  await r.failing();
  assert.deepEqual([r.requests, r.paths, tree(r.destination)], [[RELEASE], [], []], 'a release cannot authorize another host');
  const away = rig(t, 'codex');
  away.request.sources = { loopback: 'http://192.168.1.5:4100', codexRelease: 'http://192.168.1.5:4100/releases/latest' };
  assert.equal((await away.failing()).key, 'error.setup.download');
  assert.deepEqual(away.requests, []);
});

test('an install cut short starts again over what it left', windows, async (t) => {
  const r = rig(t, 'claude');
  assert.equal((await r.failing({ run: () => Promise.reject(new Error('interrupted')) })).key, 'error.setup.install');
  assert.deepEqual(tree(r.destination), []);
  mkdirSync(path.join(r.temporary, 'download'), { recursive: true });
  writeFileSync(path.join(r.temporary, 'download/claude-2.1.89-win32-x64.exe.part'), 'half');
  const command = await r.run();
  assert.equal(await r.run(), command, 'and again');
  assert.deepEqual([tree(r.destination), readFileSync(command, 'utf8')], [['claude.exe'], 'abc']);
  const codex = rig(t, 'codex');
  writeFileSync(path.join(codex.destination, 'codex.exe'), 'half of a program');
  assert.equal(readFileSync(await codex.run(), 'utf8'), 'abc');
});

test('what an earlier install left is not published, and a link in the staging folder\'s place is only taken away', windows, async (t) => {
  const r = rig(t, 'codex');
  const outside = path.join(r.destination, '../kept');
  mkdirSync(path.join(outside, 'codex-staging'), { recursive: true });
  writeFileSync(path.join(outside, 'codex-staging/planted.txt'), 'x');
  mkdirSync(path.dirname(r.temporary), { recursive: true });
  symlinkSync(outside, r.temporary, 'junction');
  assert.equal(readFileSync(await r.run(), 'utf8'), 'abc');
  assert.deepEqual([tree(r.destination), tree(outside), existsSync(r.temporary)], [['codex.exe'], ['codex-staging/planted.txt'], false]);
});

test('while a file an earlier install left cannot go, nothing is published', windows, async (t) => {
  const r = rig(t, 'codex');
  const left = path.join(r.temporary, 'codex-staging');
  mkdirSync(left, { recursive: true });
  writeFileSync(path.join(left, 'old.dll'), 'x');
  // Held as a program holds a file it uses: nobody may delete it.
  const held = await openPlainFile(left, 'old.dll');
  try {
    await assert.rejects(r.run(), { key: 'error.setup.install' });
    assert.deepEqual(tree(r.destination), []);
  } finally {
    held.close();
  }
  await r.run();
  assert.deepEqual(tree(r.destination), ['codex.exe']);
});

test('an installer that fails says why, and one that put its program elsewhere is a failure', async (t) => {
  for (const [answer, detail] of [
    [{ code: 3, stdout: 'said', stderr: ' worse \n' }, 'Claude installer failed with exit code 3: worse'],
    [{ code: 3, stdout: 'said', stderr: ' ' }, 'Claude installer failed with exit code 3: said'],
    [{ code: 1, stdout: '', stderr: '' }, 'Claude installer exited with exit code 1'],
    [{ code: 0, stdout: '', stderr: '' }, 'Claude installer completed but claude.exe was not found in installed location'],
  ] as const) {
    const error = await rig(t, 'claude').failing({ run: async () => answer });
    assert.deepEqual([error.key, error.detail], ['error.setup.install', detail]);
  }
});

test('the program is taken from where the installer puts it, not from where it was asked', async (t) => {
  const r = rig(t, 'claude');
  r.request.destination = path.join(r.root, 'elsewhere');
  assert.equal(await r.run(), path.join(r.profile, '.local', 'bin', 'claude.exe'));
  assert.deepEqual(r.paths, [path.join(r.profile, '.local', 'bin')]);
});

test('an unknown computer, vendor, version or release is refused by its key', async (t) => {
  const r = rig(t, 'claude');
  r.request.windows = false;
  assert.equal((await r.failing()).key, 'error.setup.unsupported');
  for (const vendor of ['other', 'constructor', '../claude']) assert.equal((await rig(t, vendor).failing()).key, 'error.setup.unsupported');
  for (const vendor of ['claude', 'codex', 'gemini']) {
    const odd = rig(t, vendor);
    odd.request.arch = 'mips';
    assert.equal((await odd.failing()).key, 'error.setup.unsupported');
  }
  for (const version of ['..\\..\\Startup\\x', 'C:x', '', '2.1/../x']) {
    const odd = rig(t, 'claude');
    odd.responses[`${BASE}/latest`] = Buffer.from(version);
    assert.equal((await odd.failing()).key, 'error.setup.download');
    assert.equal(odd.requests.length, 1);
  }
  for (const [release, key] of [[{}, 'error.setup.download'], [{ assets: [] }, 'error.setup.unsupported'], [{ assets: [null, { name: 'codex-x86_64-pc-windows-msvc.zip', browser_download_url: ARCHIVE }] }, 'error.setup.download']] as const) {
    const odd = rig(t, 'codex');
    odd.responses[RELEASE] = json(release);
    assert.equal((await odd.failing()).key, key);
  }
});

test('the release\'s own program is chosen among the helpers beside it, with the files it needs', async (t) => {
  const r = rig(t, 'codex');
  const archive = zipOf([['codex.exe', 'abc'], ['resources/', ''], ['resources/config.json', '{}']]);
  const helper = (name: string) => ({ name, browser_download_url: `https://github.com/openai/codex/${name}`, digest: 'sha256:0' });
  r.publish(archive);
  r.responses[RELEASE] = json({
    assets: [helper('codex-app-server-x86_64-pc-windows-msvc.exe.zip'), helper('codex-command-runner-x86_64-pc-windows-msvc.exe.zip'), { name: 'CODEX-x86_64-pc-windows-msvc.exe.zip', browser_download_url: ARCHIVE, digest: sha(archive).toUpperCase() }],
  });
  assert.equal(await r.run(), path.join(r.destination, 'codex.exe'));
  assert.deepEqual([r.requests, tree(r.destination)], [[RELEASE, ARCHIVE], ['codex.exe', 'resources/config.json']]);
});

test('a Codex that cannot be replaced whole stays as it was', async (t) => {
  const r = rig(t, 'codex');
  const old = { 'codex.exe': 'old', 'helper.exe': 'old helper' };
  for (const [name, text] of Object.entries(old)) writeFileSync(path.join(r.destination, name), text);
  mkdirSync(path.join(r.destination, 'z.dll'));
  r.publish(zipOf([['codex.exe', 'new'], ['helper.exe', 'new helper'], ['more/a.txt', 'a'], ['z.dll', 'its place is a folder']]));
  assert.equal((await r.failing()).key, 'error.setup.install');
  assert.deepEqual(tree(r.destination), Object.keys(old));
  for (const [name, text] of Object.entries(old)) assert.equal(readFileSync(path.join(r.destination, name), 'utf8'), text);
  rmSync(path.join(r.destination, 'z.dll'), { recursive: true });
  await r.run();
  assert.deepEqual([tree(r.destination), readFileSync(path.join(r.destination, 'codex.exe'), 'utf8')], [['codex.exe', 'helper.exe', 'more/a.txt', 'z.dll'], 'new']);
});

test('a Codex that an earlier Faber was killed over is back before anything is downloaded', windows, async (t) => {
  const r = rig(t, 'codex');
  const id = '0123456789ab';
  const program = path.join(r.destination, 'codex.exe');
  writeFileSync(`${program}.${id}.faber-old`, 'old');
  writeFileSync(`${program}.${id}.faber-new`, 'new');
  writeFileSync(path.join(r.destination, '.faber-swap.json'), JSON.stringify({ id, files: [{ name: 'codex.exe', had: true, sha256: sha(Buffer.from('new')) }] }));
  delete r.responses[RELEASE];
  await r.failing();
  assert.deepEqual([tree(r.destination), readFileSync(program, 'utf8')], [['codex.exe'], 'old']);
});

test('a program in the release\'s bin folder is found, named and put on the PATH there', windows, async (t) => {
  for (const name of ['bin/codex.exe', 'bin/codex-x86_64-pc-windows-msvc.exe']) {
    const r = rig(t, 'codex');
    r.publish(zipOf([[name, 'abc']]));
    const command = await r.run();
    assert.deepEqual([command, r.paths, tree(r.destination)], [path.join(r.destination, 'bin', 'codex.exe'), [path.join(r.destination, 'bin')], ['bin/codex.exe']]);
    detected('codex', command);
  }
  const without = rig(t, 'codex');
  without.publish(zipOf([['other.exe', 'abc']]));
  assert.equal((await without.failing()).key, 'error.setup.install');
  assert.deepEqual(tree(without.destination), []);
});

test('a second request for the same CLI leaves the first alone, and another CLI\'s staging is not touched', async (t) => {
  const r = rig(t, 'claude');
  const other = path.join(path.dirname(r.temporary), 'codex/download/codex.zip.part');
  mkdirSync(path.dirname(other), { recursive: true });
  writeFileSync(other, 'half');
  let second: unknown;
  await r.run({
    download: async (url, dest) => {
      second = await installWindows(r.request, { ...r.ports, progress: () => assert.fail('the second says nothing') });
      return r.ports.download(url, dest);
    },
  });
  assert.deepEqual(second, { alreadyRunning: true });
  assert.deepEqual([r.calls.length, r.stages(), readFileSync(other, 'utf8')], [1, ALL, 'half']);
});

test('why a download failed is told apart, and the half file is gone by then', async (t) => {
  const fault = (await import('../../../src/store/install.ts')).DownloadError;
  for (const vendor of ['claude', 'codex', 'gemini']) {
    for (const [error, key] of [
      [writeFailure(new Error('full')), 'reason.setup.write'], [new fault('timeout', 'x'), 'reason.setup.timeout'], [new fault('connection', 'x'), 'reason.setup.connection'],
      [new fault('refused', 'x'), 'reason.setup.blocked'], [new Error('x'), 'reason.setup.blocked'],
    ] as const) {
      const r = rig(t, vendor);
      const failed = await r.failing({ download: async (_, dest) => { writeFileSync(dest, 'half'); throw error; } });
      assert.equal(failed.key, key);
      assert.deepEqual([r.left, r.calls, r.paths, tree(r.destination), r.stages()], [[[]], [], [], [], ['prerequisite', 'download', 'failed']]);
    }
  }
});

// ---- Antigravity ----

test('Antigravity\'s verified program lands where its installer puts it and runs its own setup', windows, async (t) => {
  const r = rig(t, 'gemini');
  const command = await r.run();
  assert.deepEqual(r.requests, [AGY_MANIFEST, AGY_BINARY]);
  assert.deepEqual(r.calls, [{ program: path.join(r.destination, 'agy.exe'), args: ['install'], bytes: 'abc' }]);
  assert.deepEqual([r.paths, r.stages()], [[], ALL], 'its own setup writes the PATH');
  detected('agy', command);
});

test('an Antigravity manifest cannot send the download elsewhere or name another file', async (t) => {
  for (const [version, url] of [
    ['1.5.14', 'https://attacker.example/antigravity-public/antigravity-cli/agy.exe'], ['1.5.14', 'http://storage.googleapis.com/antigravity-public/antigravity-cli/agy.exe'],
    ['1.5.14', 'https://storage.googleapis.com/someone-else/agy.exe'], ['1.5.14', 'https://storage.googleapis.com/antigravity-public/antigravity-cli/../../someone-else/agy.exe'],
    ['1.5.14', 'https://github.com/antigravity-public/agy.exe'], ['1.5.14" & calc', AGY_BINARY], ['1.5.14|calc', AGY_BINARY], ['..\\..\\agy', AGY_BINARY],
  ] as const) {
    const r = rig(t, 'gemini');
    r.responses[AGY_MANIFEST] = json({ version, url, sha512: AGY_SHA });
    assert.equal((await r.failing()).key, 'error.setup.download');
    assert.deepEqual([r.requests, r.calls, tree(r.destination)], [[AGY_MANIFEST], [], []], `${version} ${url}`);
  }
  for (const manifest of [{}, { version: '1', url: AGY_BINARY, sha512: 'abc' }, [], null]) {
    const r = rig(t, 'gemini');
    r.responses[AGY_MANIFEST] = json(manifest);
    assert.equal((await r.failing()).key, 'error.setup.download');
  }
  for (const agyBase of ['https://antigravity-cli-auto-updater-974169037036.us-central1.run.app@attacker.example', 'https://attacker.example']) {
    const r = rig(t, 'gemini');
    r.request.sources = { agyBase };
    await r.failing();
    assert.deepEqual(r.requests, []);
  }
});

test('an agy.exe already in place is left alone', async (t) => {
  const r = rig(t, 'gemini');
  writeFileSync(path.join(r.destination, 'agy.exe'), 'running');
  const ran: string[] = [];
  await r.run({ run: async (program, args) => (ran.push(`${path.basename(program)} ${args.join(' ')}`), { code: 0, stdout: '1.5.14', stderr: '' }) });
  assert.deepEqual([readFileSync(path.join(r.destination, 'agy.exe'), 'utf8'), r.requests, ran], ['running', [], ['agy.exe --version']]);
});

test('an agy.exe that does not start is replaced by a whole one', async (t) => {
  for (const broken of [() => Promise.reject(new Error('not a program')), async () => ({ code: 3221225595, stdout: '', stderr: '' })]) {
    const r = rig(t, 'gemini');
    const program = path.join(r.destination, 'agy.exe');
    writeFileSync(program, 'cut half way');
    const ran: string[] = [];
    const run: InstallPorts['run'] = (_program, args) => {
      ran.push(args.join(' '));
      return args[0] === '--version' ? broken() : Promise.resolve({ code: 0, stdout: '', stderr: '' });
    };
    assert.equal(await r.run({ run }), program);
    assert.deepEqual([readFileSync(program, 'utf8'), ran, tree(r.destination)], ['abc', ['--version', 'install'], ['agy.exe']]);
  }
});

test('a copy cut half way never has the program\'s name, and the next install takes it away', async (t) => {
  const r = rig(t, 'gemini');
  const program = path.join(r.destination, 'agy.exe');
  const cut = `${program}.0123456789ab.faber-new`;
  const mine = [`${program}.notes.txt`, `${program}.0123456789ab.faber-newer`];
  for (const file of [cut, ...mine]) writeFileSync(file, 'half');
  const long = Buffer.alloc(96 * 1024 * 1024, 7);
  long[long.length - 1] = 8;
  r.responses[AGY_BINARY] = long;
  r.responses[AGY_MANIFEST] = json({ version: '1.5.14', url: AGY_BINARY, sha512: createHash('sha512').update(long).digest('hex') });
  let over = false;
  const installing = r.run({ run: async () => ({ code: 0, stdout: '', stderr: '' }) }).finally(() => (over = true));
  while (!existsSync(program) && !over) await new Promise((wake) => setImmediate(wake));
  assert.ok(readFileSync(program).equals(long), 'the first sight of it is the whole program');
  await installing;
  assert.deepEqual(tree(r.destination), [program, ...mine].map((file) => path.basename(file)).sort());
});

test('an Antigravity setup that fails or never ends does not fail the install', async (t) => {
  const r = rig(t, 'gemini');
  await r.run({ run: () => Promise.reject(new Error('refused')) });
  const hung = rig(t, 'gemini');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let stopped: AbortSignal | undefined;
  const installing = hung.run({
    run: (_program, _args, _cwd, signal) => {
      stopped = signal;
      setImmediate(() => {
        t.mock.timers.tick(AGY_SETUP_LIMIT - 1);
        assert.equal(signal?.aborted, false, 'it is given its time');
        t.mock.timers.tick(1);
      });
      return new Promise(() => {});
    },
  });
  await installing;
  assert.deepEqual([stopped?.aborted, hung.stages()], [true, ALL]);
});

// ---- Addresses, versions and the PATH ----

test('only official hosts are reached, whatever an address looks like', () => {
  const ok = (url: string, allowed: string[] = []): boolean => {
    try {
      validateUrl(url, allowed);
      return true;
    } catch {
      return false;
    }
  };
  for (const url of [AGY_BINARY, ARCHIVE, 'https://GitHub.com/x', 'https://us.aws.cdn.hf.co/m.gguf', 'https://cdn-lfs-eu-1.hf.co/x', 'https://a.region.of.tomorrow.hf.co/x']) assert.ok(ok(url), url);
  for (const url of [
    'https://attacker.example\\@github.com/payload.zip', 'https://github.com@attacker.example/x', 'https://github.com.attacker.example/x', 'http://github.com/x', 'ftp://github.com/x', 'github.com', '',
    'https://nothf.co/x', 'https://hf.co/x', 'https://cdn.hf.co.attacker.example/x', 'https://hf.com/x', 'https://storage.googleapis.com/someone-else/tool.exe',
    'https://storage.googleapis.com/antigravity-public/antigravity-hub/Antigravity.exe', 'https://storage.googleapis.com/antigravity-public/antigravity-cli/../../someone-else/x.exe',
    'https://storage.googleapis.com/antigravity-public/antigravity-cli/%2e%2e/%2E%2e/someone-else/x.exe', 'https://127.0.0.1/x', 'https://g\u0456thub.com/x',
  ]) assert.ok(!ok(url), url);
  assert.ok(!ok('https://attacker.example/x', ['attacker.example']), 'a list of allowed hosts adds none');
  assert.ok(!ok(ARCHIVE, ['api.github.com']) && ok(ARCHIVE, ['GITHUB.com']));
});

test('a loopback source replaces every official host and nothing else', () => {
  assert.equal(loopbackOrigin('http://127.0.0.1:4100/'), 'http://127.0.0.1:4100');
  assert.equal(loopbackOrigin('http://[::1]:4100'), 'http://[::1]:4100');
  for (const bad of ['http://localhost:4100', 'http://192.168.1.5:4100', 'https://127.0.0.1:4100', 'http://127.0.0.1', 'github.com', 'http://127.evil.example:80', 'http://[::2]:4100']) assert.equal(loopbackOrigin(bad), null, bad);
  const origin = 'http://127.0.0.1:4100';
  allowedUrl(`${origin}/releases/latest`, [], origin);
  for (const url of ['http://127.0.0.1:4101/x.zip', ARCHIVE, 'x']) assert.throws(() => allowedUrl(url, [], origin), url);
  assert.throws(() => allowedUrl(`${origin}/x`, [], null));
});

test('a version that could leave the staging folder is refused', () => {
  for (const good of ['2.1.80', '2.1.80-beta+1']) assert.ok(validVersion(good));
  for (const bad of ['', '..', '..\\..\\Startup\\x', 'C:x', '2.1/../x', 'a b', 'a\n', 'é', '1'.repeat(65)]) assert.ok(!validVersion(bad), bad);
});

test('the PATH gains the folder once and keeps every other entry and its kind', async () => {
  const current = '%USERPROFILE%\\AppData\\Local\\Microsoft\\WindowsApps;C:\\Tools;';
  const add = (text: string, dir: string, kind: 'plain' | 'expand' = 'expand') => pathWith({ text, kind }, dir, (name) => (name === 'USERPROFILE' ? 'C:\\Users\\a' : undefined));
  assert.equal(add(current, 'C:\\Users\\a\\.local\\bin'), '%USERPROFILE%\\AppData\\Local\\Microsoft\\WindowsApps;C:\\Tools;C:\\Users\\a\\.local\\bin');
  assert.equal(add(current, 'c:\\tools\\'), null);
  assert.equal(add('', 'C:\\x'), 'C:\\x');
  const named = '%NONE%\\x;%USERPROFILE%\\.local\\bin\\';
  assert.equal(add(named, 'C:\\Users\\a\\.local\\bin'), null, 'the same folder through a variable');
  assert.equal(add(named, 'C:\\Users\\a\\.local\\bin', 'plain'), `${named};C:\\Users\\a\\.local\\bin`, 'Windows reads no variable in this kind');
  const wrote: unknown[] = [];
  let locked = 0;
  const holding = (read: UserPath['read']): UserPath => {
    let now: PathValue | undefined;
    return { read: async () => now ?? read(), change: async (_seen, value) => (wrote.push((now = value)), true), lock: async () => (locked++, { close: () => void locked-- }) };
  };
  await registerPath('C:\\x', holding(async () => ({ text: 'C:\\y', kind: 'plain' })));
  await registerPath('C:\\x', holding(async () => null));
  await registerPath('C:\\Y\\', holding(async () => ({ text: 'C:\\y', kind: 'plain' })));
  await assert.rejects(registerPath('C:\\x', holding(() => Promise.reject(new Error('unreadable')))));
  assert.deepEqual(wrote, [{ text: 'C:\\y;C:\\x', kind: 'plain' }, { text: 'C:\\x', kind: 'expand' }], 'what cannot be read is never written over');
  for (const bad of ['C:\\a;b', 'bin', '.', 'C:\\\ud800']) await assert.rejects(registerPath(bad, holding(async () => null)), /folder name/, bad);
  assert.deepEqual([wrote.length, locked], [2, 0], 'and nobody is left waiting');
});

test('a folder already on the PATH asks for no lock, and one that is not waits for it a bounded time', async (t) => {
  const held = (lock: UserPath['lock']): UserPath => ({ read: async () => ({ text: 'C:\\x', kind: 'plain' }), change: () => assert.fail('nothing to change'), lock });
  await registerPath('C:\\X\\', held(() => assert.fail('the lock was asked for')));
  let kept: PathValue = { text: 'C:\\x', kind: 'plain' };
  await registerPath('C:\\y', { read: async () => kept, change: async (_seen, value) => ((kept = value), true), lock: () => Promise.reject(new Error('the lock is read-only')) });
  assert.equal(kept.text, 'C:\\x;C:\\y', 'the CLI is in place: no lock at all does not fail its install');
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  // Each try takes a while on a busy PC.
  await assert.rejects(registerPath('C:\\y', held(async () => ((now += 1000), null))), /another Faber/);
  assert.equal(now, 5000);
});

test('what another program writes to the PATH meanwhile stays, and a folder it wrote over is added again', async () => {
  /** A PATH that others change just before the changes and just after the writes given. */
  const shared = (others: Record<string, (now: string) => string>) => {
    const state = { now: 'C:\\a', changes: 0, writes: 0 };
    const other = (when: string): void => void (state.now = others[when]?.(state.now) ?? state.now);
    const path: UserPath = {
      read: async () => ({ text: state.now, kind: 'plain' }),
      change: async (seen, { text }) => {
        other(`change ${++state.changes}`);
        if (state.now !== seen?.text) return false;
        state.now = text;
        other(`write ${++state.writes}`);
        return true;
      },
      lock: async () => ({ close: () => {} }),
    };
    return { state, path };
  };
  const between = shared({ 'change 1': (now) => `${now};C:\\other` });
  await registerPath('C:\\x', between.path);
  assert.deepEqual([between.state.now, between.state.writes], ['C:\\a;C:\\other;C:\\x', 1]);
  const over = shared({ 'write 1': () => 'C:\\a;C:\\other' });
  await registerPath('C:\\x', over.path);
  assert.deepEqual([over.state.now, over.state.writes], ['C:\\a;C:\\other;C:\\x', 2]);
  let turn = 0;
  const never: UserPath = { read: async () => ({ text: `C:\\${++turn}`, kind: 'plain' }), change: async () => false, lock: async () => ({ close: () => {} }) };
  await assert.rejects(registerPath('C:\\x', never), /keeps changing/);
});

// ---- Archives ----

test('no name in an archive leads outside the folder it goes to', windows, async (t) => {
  assert.equal(sanitizeArchivePath('./a//b\\c'), 'a\\b\\c');
  const bad = ['../x', 'a/../../x', 'a\\..\\..\\x', '/x', '\\x', 'C:\\x', 'c:x', '\\\\host\\share\\x', '..', '.', ''];
  for (const name of bad) assert.throws(() => sanitizeArchivePath(name), name);
  const root = folder(t);
  const file = path.join(root, 'a');
  const dest = path.join(root, 'in', 'dest');
  mkdirSync(dest, { recursive: true });
  for (const name of [...bad.filter(Boolean), 'codex.exe:hidden', 'a\0b']) {
    writeFileSync(file, zipOf([[name, 'x']]));
    await assert.rejects(extractZip(file, dest), name);
    if (name.includes('\0')) continue;
    writeFileSync(file, tarOf(tarred(name, 'x')));
    await assert.rejects(extractTarGz(file, dest), name);
  }
  assert.deepEqual(tree(root), ['a']);
});

test('a ZIP that is not what it says is refused', async (t) => {
  const root = folder(t);
  const file = path.join(root, 'a.zip');
  const good = zipOf([['a', 'some text'], ['b/c', '']]);
  writeFileSync(file, Buffer.concat([Buffer.from(''), good]));
  await extractZip(file, path.join(root, 'good'));
  assert.deepEqual([tree(path.join(root, 'good')), readFileSync(path.join(root, 'good/a'), 'utf8')], [['a', 'b/c'], 'some text']);
  const bent: [string, Buffer][] = [
    ['empty', Buffer.alloc(0)], ['cut', good.subarray(0, -30)], ['cut in the middle', Buffer.concat([good.subarray(0, 20), good.subarray(40)])],
    ['crc', zipOf([['a', 'some text']], (central) => central.writeUInt32LE(1, 16))], ['size', zipOf([['a', 'some text']], (central) => central.writeUInt32LE(3, 24))],
    ['encrypted', zipOf([['a', 'x']], (central) => central.writeUInt16LE(1, 8))], ['another compression', zipOf([['a', 'x']], (central) => central.writeUInt16LE(12, 10))],
    ['place', zipOf([['a', 'x']], (central) => central.writeUInt32LE(5, 42))], ['far away', zipOf([['a', 'x']], (central) => central.writeUInt32LE(0xffff_fff0, 42))],
  ];
  for (const [why, bytes] of bent) {
    writeFileSync(file, bytes);
    await assert.rejects(extractZip(file, path.join(root, 'bad')), why);
  }
});

test('a ZIP with sizes in the long form is read', async (t) => {
  const root = folder(t);
  const text = 'long';
  const file = zipOf([['a', text]]);
  // The same archive with the size and the place said in an extra field.
  const list = file.lastIndexOf(Buffer.from([0x50, 0x4b, 1, 2]));
  const end = file.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  const central = Buffer.from(file.subarray(list, end));
  const extra = Buffer.alloc(20);
  extra.writeUInt16LE(1, 0);
  extra.writeUInt16LE(16, 2);
  extra.writeBigUInt64LE(BigInt(text.length), 4);
  extra.writeBigUInt64LE(0n, 12);
  central.writeUInt32LE(0xffff_ffff, 24);
  central.writeUInt32LE(0xffff_ffff, 42);
  central.writeUInt16LE(extra.length, 30);
  const [long, locator, tail] = [Buffer.alloc(56), Buffer.alloc(20), Buffer.from(file.subarray(end))];
  long.writeUInt32LE(0x06064b50, 0);
  long.writeBigUInt64LE(1n, 32);
  long.writeBigUInt64LE(BigInt(central.length + extra.length), 40);
  long.writeBigUInt64LE(BigInt(list), 48);
  locator.writeUInt32LE(0x07064b50, 0);
  locator.writeBigUInt64LE(BigInt(list + central.length + extra.length), 8);
  tail.fill(0xff, 8, 20);
  writeFileSync(path.join(root, 'a.zip'), Buffer.concat([file.subarray(0, list), central, extra, long, locator, tail]));
  await extractZip(path.join(root, 'a.zip'), root);
  assert.equal(readFileSync(path.join(root, 'a'), 'utf8'), text);
});

test('a tar.gz is unpacked with its long names, and a link in it is only a file', async (t) => {
  const root = folder(t);
  const file = path.join(root, 'a.tar.gz');
  const long = `deep/${'n'.repeat(120)}`;
  const record = (text: string): string => {
    let size = Buffer.byteLength(text) + 3;
    while (Buffer.byteLength(`${size} ${text}\n`) !== size) size++;
    return `${size} ${text}\n`;
  };
  writeFileSync(file, tarOf(
    tarred('dir/', '', '5'), tarred('dir/big', 'x'.repeat(200_000)), tarred('c', 'c', '0', 'pre'), tarred('././@LongLink', `${long}\0`, 'L'), tarred('cut', 'l'),
    tarred('h', record('mtime=1') + record('path=pax/é'), 'x'), tarred('cut', 'p'), tarred('g', record('comment=x'), 'g'), tarred('link', '', '2'),
  ));
  const dest = path.join(root, 'dest');
  await extractTarGz(file, dest);
  assert.deepEqual(tree(dest), ['deep/' + 'n'.repeat(120), 'dir/big', 'link', 'pax/é', 'pre/c'].sort());
  assert.deepEqual([statSync(path.join(dest, 'dir/big')).size, readFileSync(path.join(dest, 'pax/é'), 'utf8')], [200_000, 'p']);
  const sized = (size: string): Buffer => tarOf(tarred('x', record(`size=${size}`), 'x'), tarred('a', 'text'));
  writeFileSync(file, sized('4'));
  await extractTarGz(file, path.join(root, 'sized'));
  assert.equal(readFileSync(path.join(root, 'sized/a'), 'utf8'), 'text');
  writeFileSync(file, sized('5'));
  await assert.rejects(extractTarGz(file, path.join(root, 'bad')), /two sizes/);
  const spoiled = Buffer.from(tarred('a', 'x'));
  spoiled[0] = 98;
  for (const bytes of [tarOf(spoiled), gzipSync(tarred('a', 'x').subarray(0, 700)).subarray(0, 40), Buffer.from('no gzip'), gzipSync(tarred('a', 'x'.repeat(2000)).subarray(0, 1000))]) {
    writeFileSync(file, bytes);
    await assert.rejects(extractTarGz(file, path.join(root, 'bad')));
  }
});

// ---- The network, against a server of this computer ----

type Answerer = (request: IncomingMessage, response: ServerResponse) => void;
async function serving(t: TestContext, answer: Answerer): Promise<{ origin: string; reach: Reach }> {
  const server = createServer(answer);
  await new Promise<void>((ready) => void server.listen(0, '127.0.0.1', ready));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { origin, reach: { version: '1.2.3', loopback: origin, idle: 5000 } };
}
const faultOf = (work: Promise<unknown>): Promise<string> => work.then(() => 'none', (error: DownloadError) => error.fault);

test('a download writes the file, answers its hash and names Faber to the host', async (t) => {
  const agents: unknown[] = [];
  const { origin, reach } = await serving(t, (request, response) => {
    agents.push(request.headers['user-agent'], request.headers['accept-encoding']);
    response.end('hello');
  });
  const part = path.join(folder(t), 'hello.part');
  assert.equal(await defaultDownload(`${origin}/hello`, part, reach), sha(Buffer.from('hello')));
  assert.equal(readFileSync(part, 'utf8'), 'hello');
  assert.deepEqual(agents, [userAgent('1.2.3'), 'identity']);
  assert.match(userAgent('1.2.3'), /^Faber\/1\.2\.3 \(/);
});

test('a connection cut halfway, a silent server and a full disk are told apart and leave no file', async (t) => {
  const { origin, reach } = await serving(t, (request, response) => {
    response.writeHead(200, { 'content-length': 1024 * 1024 });
    response.write(Buffer.alloc(100 * 1024));
    if (request.url === '/cut') setTimeout(() => response.destroy(), 50);
    if (request.url === '/full') response.end(Buffer.alloc(924 * 1024));
  });
  const part = path.join(folder(t), 'x.part');
  assert.equal(await faultOf(defaultDownload(`${origin}/cut`, part, reach)), 'connection');
  assert.ok(!existsSync(part));
  assert.equal(await faultOf(defaultDownload(`${origin}/silent`, part, { ...reach, idle: 300 })), 'timeout');
  assert.ok(!existsSync(part));
  let closed = false;
  const full = async (dest: string): Promise<Writer> => {
    writeFileSync(dest, 'a');
    return { write: () => Promise.reject(new Error('the disk is full')), close: async () => void (closed = true) };
  };
  const error = await downloadWith(`${origin}/full`, part, reach, full).catch((e: unknown) => e);
  assert.deepEqual([isWriteFailure(error), closed, existsSync(part)], [true, true, false]);
  assert.match((error as Error).message, /the disk is full/);
  assert.equal(await faultOf(defaultDownload(`${origin}/x`, path.join(part, 'no/folder'), reach)), 'write');
});

test('the file grows while the body is still arriving', async (t) => {
  let more: () => void = () => {};
  const { origin, reach } = await serving(t, (_, response) => {
    response.write(Buffer.alloc(1024 * 1024, 1));
    more = () => response.end(Buffer.alloc(10, 2));
  });
  const part = path.join(folder(t), 'big.part');
  const download = defaultDownload(`${origin}/big`, part, reach);
  for (const end = Date.now() + 5000; !existsSync(part) || statSync(part).size < 1024 * 1024; ) {
    assert.ok(Date.now() < end, 'a body held until the end leaves the file empty');
    await new Promise((wake) => setTimeout(wake, 10));
  }
  more();
  assert.equal(await download, await digestOf(part));
});

test('a document over four megabytes is refused, said or not', async (t) => {
  const { origin, reach } = await serving(t, (request, response) => {
    const body = Buffer.alloc(METADATA_LIMIT + (request.url === '/exact' ? 0 : 1), ' ');
    if (request.url !== '/unsaid') response.writeHead(200, { 'content-length': body.length });
    response.end(body);
  });
  assert.equal((await defaultFetch(`${origin}/exact`, reach)).length, METADATA_LIMIT);
  for (const page of ['/said', '/unsaid']) await assert.rejects(defaultFetch(origin + page, reach), /larger than/, page);
});

test('every redirect is checked before it is followed', async (t) => {
  const asked: string[] = [];
  const { origin, reach } = await serving(t, (request, response) => {
    asked.push(request.url ?? '');
    const hop = Number(/^\/hop(\d+)$/.exec(request.url ?? '')?.[1] ?? Number.NaN);
    if (request.url === '/away') response.writeHead(302, { location: 'http://127.0.0.1:1/elsewhere' }).end();
    else if (hop > 0) response.writeHead(307, { location: `hop${hop - 1}` }).end('body');
    else if (hop === 0) response.end('there');
    else response.writeHead(404).end();
  });
  const part = path.join(folder(t), 'refused.part');
  for (const page of ['/away', '/gone', '/hop11']) {
    assert.equal(await faultOf(defaultFetch(origin + page, reach)), 'refused', page);
    assert.equal(await faultOf(defaultDownload(origin + page, part, reach)), 'refused', page);
    assert.ok(!existsSync(part), page);
  }
  assert.equal((await defaultFetch(`${origin}/hop10`, reach)).toString(), 'there');
  asked.length = 0;
  assert.equal(await faultOf(defaultFetch(`${origin}/x`, { version: '1', loopback: null })), 'refused');
  assert.deepEqual(asked, [], 'an address that is not official is never asked');
  let official: string[] = [];
  const request = (async (url: string) => {
    official.push(url);
    return new Response(null, { status: 302, headers: { location: 'https://attacker.example/x' } });
  }) as typeof fetch;
  assert.equal(await faultOf(defaultFetch(ARCHIVE, { version: '1', request })), 'refused');
  assert.deepEqual(official, [ARCHIVE]);
});

test('a document is asked for twice when the host was never reached, and once when it answered', async () => {
  let asked = 0;
  const request = (answer: () => Response): typeof fetch => (async () => {
    asked++;
    if (asked === 1) throw new TypeError('fetch failed', { cause: new Error('no route') });
    return answer();
  }) as typeof fetch;
  assert.equal((await defaultFetch(ARCHIVE, { version: '1', request: request(() => new Response('ok')) })).toString(), 'ok');
  assert.equal(asked, 2);
  asked = 1;
  assert.equal(await faultOf(defaultFetch(ARCHIVE, { version: '1', request: request(() => new Response('', { status: 403 })) })), 'refused');
  assert.equal(asked, 2);
});

test('a long download goes on from what is there, and starts again when the server does', async (t) => {
  const whole = Buffer.from('0123456789');
  const ranges: unknown[] = [];
  const { origin, reach } = await serving(t, (request, response) => {
    ranges.push(request.headers.range);
    const from = Number(/bytes=(\d+)-/.exec(request.headers.range ?? '')?.[1] ?? 0);
    if (request.url === '/whole') response.end(whole);
    else if (request.url === '/more') response.writeHead(206).end(Buffer.concat([whole, whole]));
    else if (request.url === '/less') response.writeHead(206).end(whole.subarray(from, 7));
    else response.writeHead(206).end(whole.subarray(from));
  });
  const dest = path.join(folder(t), 'model');
  const heard: [number, boolean][] = [];
  const go = (page: string) => continueDownload(origin + page, dest, 10, reach, (length, growing) => heard.push([length, growing]));
  writeFileSync(dest, '0123');
  assert.equal(await go('/part'), sha(whole));
  assert.deepEqual([ranges, heard, readFileSync(dest, 'utf8')], [['bytes=4-'], [[10, true], [10, false]], '0123456789']);
  assert.equal(await go('/part'), sha(whole), 'nothing is asked when it is all there');
  assert.equal(ranges.length, 1);
  for (const before of ['01', 'longer than the whole']) {
    writeFileSync(dest, before);
    assert.equal(await go('/whole'), sha(whole));
    assert.equal(readFileSync(dest, 'utf8'), '0123456789');
  }
  writeFileSync(dest, '01');
  assert.equal(await faultOf(go('/less')), 'connection');
  assert.equal(readFileSync(dest, 'utf8'), '0123456', 'what came is kept');
  assert.equal(await faultOf(go('/more')), 'refused');
  assert.equal((await fetchHead(`${origin}/whole`, 4, reach)).toString(), '0123');
  await assert.rejects(continueDownload(`${origin}/part`, dest, 10, { ...reach, signal: AbortSignal.abort() }, () => {}));
});

test('a file of many megabytes is hashed in a thread of its own, which ends with it or when it is given up', async (t) => {
  const [small, large] = [path.join(folder(t), 'small'), path.join(folder(t), 'large')];
  const bytes = Buffer.alloc(8 * 1024 * 1024 + 1, 7);
  writeFileSync(small, 'abc');
  writeFileSync(large, bytes);
  assert.equal(await digestOf(large), sha(bytes));
  const seen: string[] = [];
  const thread = () => {
    const { promise, reject } = Promise.withResolvers<never>();
    return { run: (name: string) => (seen.push(name), promise), close: async () => void (seen.push('closed'), reject(new Error('closing'))) } as unknown as Workers;
  };
  assert.equal(await digestOf(small, undefined, 'sha256', thread), BINARY_SHA);
  assert.equal(seen.length, 0);
  const over = new AbortController();
  const work = digestOf(large, over.signal, 'sha256', thread);
  while (seen.length === 0) await new Promise((next) => setImmediate(next));
  over.abort(new Error('given up'));
  await assert.rejects(work, /given up/);
  assert.deepEqual([seen[0], seen.includes('closed')], ['hashWhole', true]);
  let open = 1;
  const quick = () => ({ run: async () => 'digest', close: async () => void (open -= 1) }) as unknown as Workers;
  assert.deepEqual([await digestOf(large, undefined, 'sha256', quick), open], ['digest', 0], 'a thread left behind keeps its memory');
});

test('a whole install goes through the real download', async (t) => {
  for (const vendor of ['claude', 'codex'] as const) {
    const asked: string[] = [];
    const { origin, reach } = await serving(t, (request, response) => {
      asked.push(request.url ?? '');
      const pages: Record<string, unknown> = {
        '/latest': '2.1.89\n', '/2.1.89/manifest.json': json({ platforms: { 'win32-x64': { checksum: BINARY_SHA } } }), '/2.1.89/win32-x64/claude.exe': 'abc', '/codex.zip': ZIP,
        '/releases/latest': json({ assets: [{ name: 'codex-x86_64-pc-windows-msvc.exe.zip', browser_download_url: `${origin}/codex.zip`, digest: `sha256:${ZIP_SHA}` }] }),
      };
      response.end(pages[request.url ?? '']);
    });
    const r = rig(t, vendor);
    r.request.sources = { loopback: origin, claudeBase: origin, codexRelease: `${origin}/releases/latest` };
    const real = { fetch: (url: string) => defaultFetch(url, reach), download: (url: string, dest: string) => defaultDownload(url, dest, reach) };
    assert.equal(readFileSync(await r.run(real), 'utf8'), 'abc');
    assert.deepEqual(asked, vendor === 'claude' ? ['/latest', '/2.1.89/manifest.json', '/2.1.89/win32-x64/claude.exe'] : ['/releases/latest', '/codex.zip']);
    assert.ok(!existsSync(r.temporary));
  }
});
