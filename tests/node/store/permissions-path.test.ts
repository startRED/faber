import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { canonicalize, exists, fullPath, isDir, isFile, linkTarget, reached } from '../../../src/store/permissions/disk.ts';
import { ancestors, besideIt, isAbsolute, join, parent, parts, relative } from '../../../src/store/permissions/path.ts';

const windows = { skip: process.platform !== 'win32' };
let base = '';
// The table climbs out of its folder and back in, by this name.
let dir = '';
before(() => {
  base = canonicalPlain(mkdtempSync(path.join(process.env.FABER_TEST_TMP ?? tmpdir(), 'faber-names-')));
  dir = path.join(base, 'x');
  mkdirSync(dir);
  if (process.platform !== 'win32') return;
  writeFileSync(path.join(dir, 'a.txt'), 'a');
  mkdirSync(path.join(dir, 'dir'));
  mkdirSync(path.join(dir, 'safe'));
  mkdirSync(`\\\\?\\${dir}\\safe.`);
  symlinkSync(path.join(dir, 'dir'), path.join(dir, 'junc'), 'junction');
  symlinkSync(path.join(dir, 'gone'), path.join(dir, 'dang'), 'junction');
});
after(() => rmSync(base, { recursive: true, force: true }));
function canonicalPlain(at: string): string {
  const real = canonicalize(at);
  return real.ok ? real.value.replace('\\\\?\\', '') : at;
}
const answer = (at: string): string => {
  const real = canonicalize(at);
  return real.ok ? real.value.replace(`\\\\?\\${dir}`, '<x>') : real.why;
};
interface Table {
  plain: [name: string, full: string | null, real: string][];
  verbatim: [name: string, real: string][];
  devices: [path: string, real: string][];
  streams: [name: string, real: string][];
}

// The answers are Windows' own (GetFullPathNameW, CreateFileW and GetFinalPathNameByHandleW), frozen: Rust passes them on,
// and Node hides them.
test('a path reads as Windows itself reads it, down to why it opens nothing', windows, () => {
  const table = JSON.parse(readFileSync(new URL('./fixtures/windows-names.json', import.meta.url), 'utf8')) as Table;
  assert.ok(table.plain.length > 200 && table.verbatim.length > 50);
  for (const [name, full, real] of table.plain) {
    if (full !== null) assert.equal(fullPath(`${dir}\\${name}`).toLowerCase().replace(dir.toLowerCase(), '<x>'), full.toLowerCase(), JSON.stringify(name));
    assert.equal(answer(`${dir}\\${name}`), real, JSON.stringify(name));
  }
  for (const [name, real] of table.verbatim) assert.equal(answer(`\\\\?\\${dir}\\${name}`), real, `verbatim ${JSON.stringify(name)}`);
});

test('a path that names the drive as a device reads as Windows reads it', { skip: !process.env.SystemRoot?.startsWith('C:') }, () => {
  const { devices } = JSON.parse(readFileSync(new URL('./fixtures/windows-names.json', import.meta.url), 'utf8')) as Table;
  assert.ok(devices.length > 300);
  for (const [name, real] of devices) {
    const got = canonicalize(name);
    assert.equal((got.ok ? got.value : got.why).toLowerCase(), real.toLowerCase(), JSON.stringify(name));
  }
});

test('a folder answers to its long names, and a name with a stream reads as Windows reads it', windows, () => {
  const { streams } = JSON.parse(readFileSync(new URL('./fixtures/windows-names.json', import.meta.url), 'utf8')) as Table;
  assert.ok(streams.length > 2_000);
  const at = path.join(dir, 'st');
  mkdirSync(path.join(at, 'data', 'sub'), { recursive: true });
  writeFileSync(path.join(at, 'data', 'f.txt'), 'a');
  for (const [name, real] of streams) assert.equal(answer(`${at}\\${name}`).replace('<x>\\st', '<x>'), real, JSON.stringify(name));
  // The nearest folder that is there decides, whatever the folders on the way are called.
  assert.equal(reached(at, ['data::$INDEX_ALLOCATION', 'sub', 'x', 'y:z']), 3);
  assert.equal(reached(at, ['data:$I30', 'x', 'nul:x']), 2);
  assert.equal(reached(at, ['data:$I30.', 'x', 'y::$DATA. ']), 2);
  // A name with a stream at the end of its own path, and then the null device or no name at all.
  assert.equal(reached(at, ['data', 'nul:x', 'nul']), 3);
  assert.equal(reached(at, ['data', 'x:x', '. ']), 3);
  assert.equal(reached(at, ['data', 'nul']), 2);
  for (const names of [['data:x', 'y'], ['none', 'a|b', 'c:x'], ['none', 'x', 'y::$BAD']]) assert.equal(reached(at, names), null);
});

test('the null device is only there in a folder that is', windows, () => {
  for (const name of ['nul', 'dir\\nul', 'dir/NUL. ', 'gone\\..\\nul', 'a.txt\\nul:']) assert.equal(answer(`${dir}\\${name}`), 'failed', name);
  for (const name of ['none\\nul', 'none/x/Nul .', 'dir\\none\\nul:', 'a|b\\nul']) assert.equal(answer(`${dir}\\${name}`), 'missing', name);
  // Without a drive and a root in the text, or when it is long, Rust asks for the full form first, and that is the device.
  for (const at of ['nul', 'no-such-folder\\nul', `${dir.slice(2)}\\none\\nul`, `${dir.slice(0, 2)}no-such-folder\\nul`, `${dir}\\${'x'.repeat(250)}\\nul`]) assert.deepEqual(canonicalize(at), { ok: false, why: 'failed' }, at);
});

test('a file named as a folder is not there', windows, () => {
  const file = path.join(dir, 'a.txt');
  assert.ok(isFile(file) && exists(file) && isDir(`${path.join(dir, 'dir')}\\`));
  for (const end of ['\\', '/']) assert.deepEqual([isFile(file + end), exists(file + end)], [false, false], end);
});

test('a link says where it leads, and a plain folder says it is none', windows, () => {
  assert.deepEqual(linkTarget(path.join(dir, 'dir')), { ok: true, value: null });
  const link = linkTarget(path.join(dir, 'dang'));
  assert.ok(link.ok && link.value?.startsWith(path.join(dir, 'gone')));
  assert.deepEqual(linkTarget(path.join(dir, 'none')), { ok: false, why: 'missing' });
});

test('only the first missing folder of a path is asked about', windows, () => {
  assert.equal(reached(dir, ['dir', 'x', 'y', 'z']), 2);
  assert.equal(reached(dir, ['dir', 'x', 'nul']), 3);
  assert.equal(reached(dir, ['none', 'a:b', 'c']), null);
  let asked = 0;
  assert.equal(reached(dir, Array.from({ length: 10_000 }, () => 'n'), () => ++asked > 0), 1);
  assert.equal(asked, 1);
});

test('paths join, step up and compare as in Rust, not as in Node', windows, () => {
  assert.equal(join('C:\\a', '..\\b'), 'C:\\a\\..\\b');
  assert.equal(join('\\\\?\\C:\\a', '..\\b'), '\\\\?\\C:\\b');
  assert.equal(join('C:\\a', 'D:b'), 'D:b');
  assert.equal(join('C:\\a', '\\b'), 'C:\\b');
  assert.equal(parent('C:\\'), null);
  assert.equal(parent('C:\\a'), 'C:\\');
  assert.deepEqual(ancestors('C:\\a\\b'), ['C:\\a\\b', 'C:\\a', 'C:\\']);
  assert.equal(relative('c:/a/b/c', 'C:\\a'), 'b\\c');
  assert.equal(relative('C:\\ab', 'C:\\a'), null);
  assert.equal(relative('\\\\?\\C:\\a\\b', 'C:\\a'), null);
  assert.equal(relative('C:\\A\\b', 'C:\\a'), null);
  assert.equal(relative('\\\\HOST\\s\\a', '\\\\host\\s'), null);
  assert.equal(besideIt('C:\\a\\Faber', 'x.json'), 'C:\\a\\x.json');
  assert.equal(isAbsolute('C:a') || isAbsolute('\\a'), false);
  assert.deepEqual(parts('\\\\?\\UNC\\h\\s\\a').map((part) => part.text), ['\\\\?\\UNC\\h\\s', '\\', 'a']);
});
