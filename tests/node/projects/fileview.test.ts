// A file named by a reply, opened at its line.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { elsewhere, LINES, literal, parse, view } from '../../../src/projects/fileview.ts';
import { readable } from '../../../src/projects/changes/files.ts';
import { WINDOWS } from '../../../src/store/permissions/path.ts';
import { temporaryFolder } from '../temp.ts';

const onWindows = { skip: !WINDOWS };
test('line links accept padded numbers and reject overflow', () => {
  assert.deepEqual(parse('/work/app', 'README.md#L0000000000000001-L0000000000000002'), { path: 'README.md', line: 1, end: 2 });
  const path = 'README.md#L18446744073709551616';
  assert.deepEqual(parse('/work/app', path), { path });
});

test('every form the agents write gives the file and its line', () => {
  for (const [raw, expected] of [
    ['src/app.ts:42', { path: 'src/app.ts', line: 42 }], ['`src/app.ts:42:7`', { path: 'src/app.ts', line: 42 }], ['src/app.ts:10-20', { path: 'src/app.ts', line: 10, end: 20 }],
    ['src/app.ts#L5-L9', { path: 'src/app.ts', line: 5, end: 9 }], ['src/app.ts#L5', { path: 'src/app.ts', line: 5 }], ['./README.md', { path: 'README.md' }],
    ['app.ts:0', { path: 'app.ts' }], ['src/v2-20', { path: 'src/v2-20' }], ['docs/my notes.md:3', { path: 'docs/my notes.md', line: 3 }],
    ['docs/my%20notes.md', { path: 'docs/my notes.md' }], ['docs/a%C3%A7%C3%A3o.md', { path: 'docs/ação.md' }], ['docs/100%.md', { path: 'docs/100%.md' }],
    ['docs/%ff.md', { path: 'docs/%ff.md' }], ['src\\ui\\app.ts:12', { path: 'src/ui/app.ts', line: 12 }], ['/work/app/src/app.ts:4', { path: 'src/app.ts', line: 4 }],
    ['file:///work/app/src/app.ts', { path: 'src/app.ts' }],
  ] as const) assert.deepEqual(parse('/work/app', raw), expected, raw);
});

test('Windows paths name the same file, and only the drive letter may differ in case', onWindows, () => {
  const root = 'E:\\Projects\\app';
  assert.deepEqual(parse(root, 'E:\\Projects\\app\\src\\app.ts:42'), { path: 'src/app.ts', line: 42 });
  assert.deepEqual(parse(root, 'file:///E:/Projects/app/src/app.ts#L42'), { path: 'src/app.ts', line: 42 });
  assert.deepEqual(parse('\\\\?\\E:\\Projects\\app', 'E:/Projects/app/a b.ts'), { path: 'a b.ts' });
  for (const folder of ['E:\\Proj', '\\\\?\\E:\\Proj']) {
    assert.deepEqual(literal(folder, 'e:\\Proj\\page.html'), { path: 'page.html' });
    assert.equal(literal(folder, 'e:\\proj\\page.html'), null);
    assert.equal(literal(folder, 'f:\\Proj\\page.html'), null);
  }
  for (const [folder, other] of [[root, 'E:\\Projects\\APP\\page.html'], ['\\\\?\\UNC\\server\\share\\Project', '\\\\server\\share\\project\\page.html'], ['E:\\Projects\\app.', 'E:\\Projects\\app.\\page.html']] as const) {
    assert.equal(literal(folder, other), null, 'folders told apart by case or a last dot can be distinct');
    assert.deepEqual(literal(folder, 'page.html'), { path: 'page.html' });
  }
});

test('a file in another folder of this PC is named by its whole path, never a network one, a protected one or a relative one', onWindows, () => {
  assert.deepEqual(parse('E:\\Projects\\app', '/E:/Projects/app/a.html:3'), { path: 'a.html', line: 3 }, 'some AIs write a slash before the drive');
  assert.equal(parse('E:\\Projects\\app', '.faber/verify/shot.png'), null, 'what an agent may read leaves the logs out');
  assert.deepEqual(parse('E:\\Projects\\app', '.faber/verify/shot.png', readable), { path: '.faber/verify/shot.png' }, 'the screen shows the picture of a check');
  for (const raw of ['C:\\Temp\\out\\page.html', '/C:/Temp/out/page.html', 'file:///C:/Temp/out/page.html', '`C:/Temp/out/page.html`']) {
    assert.deepEqual(elsewhere(raw), { root: 'C:/Temp/out', at: { path: 'page.html' } }, raw);
  }
  assert.deepEqual(elsewhere('C:/page.html:7'), { root: 'C:/', at: { path: 'page.html', line: 7 } });
  for (const raw of ['page.html', '../page.html', '//server/share/page.html', '\\\\server\\share\\page.html', '\\\\?\\C:\\page.html', 'file://server/share/page.html', 'C://server/page.html',
    'C:/Temp/../page.html', 'C:/Users/me/.ssh/key.html', 'C:/Users/me/.claude/a.html', 'C:/Users/me/.codex/a.html', 'C:/Temp/.env', 'C:/Temp/.git/a.html', 'C:/PROGRA~1/a.html', 'C:/Temp/a.html:stream', '']) {
    assert.equal(elsewhere(raw), null, raw);
  }
});

test('a folder whose name is no text is never matched by one that reads alike', () => {
  const root = WINDOWS ? 'E:\\work\\p\ud800' : '/work/p\ud800';
  assert.equal(literal(root, `${root}/page.html`), null);
  assert.deepEqual(literal(root, 'page.html'), { path: 'page.html' });
});

test('anything outside the folder and every protected file is refused', () => {
  for (const raw of [
    '../secret.txt', 'src/../../secret.txt', 'E:\\Projects\\other\\a.ts', 'E:\\Projects\\app-old\\a.ts', 'E:\\Projects\\app', '/etc/passwd', 'C:/Windows/win.ini', '.git/config', '.GIT/config',
    '.git./config', '.env', '.ENV', 'src/.env.', 'GIT~1/config', 'ENV~1', 'notes.txt:secret', 'src /app.ts', 'src//app.ts', '', '%2e%2e/secret.txt', 'a%00b',
  ]) assert.equal(parse('E:\\Projects\\app', raw), null, raw);
});

test('a view holds the lines around the one asked for, never more than a patch', async () => {
  const folder = temporaryFolder('fileview');
  mkdirSync(join(folder, 'src'));
  writeFileSync(join(folder, 'src/long.txt'), Array.from({ length: LINES * 3 }, (_, i) => `line ${i + 1}\r\n`).join(''));
  writeFileSync(join(folder, 'src/short.txt'), 'one\ntwo\nthree');
  writeFileSync(join(folder, 'src/blob.bin'), Buffer.from([1, 0, 2]));
  const long = await view(folder, 'src/long.txt:6000');
  assert.deepEqual([long.line, long.total, long.first], [6000, LINES * 3, 6000 - LINES / 2]);
  assert.equal(long.text.split('\n').length, LINES);
  assert.equal(long.text.split('\n')[LINES / 2], 'line 6000');
  assert.equal((await view(folder, 'src/long.txt:11999')).first, LINES * 2 + 1);
  assert.deepEqual(await view(folder, 'src/short.txt:2-9'), { path: 'src/short.txt', line: 2, end: 3, first: 1, text: 'one\ntwo\nthree', total: 3, tooLarge: false, binary: false });
  assert.equal((await view(folder, 'src/short.txt:9')).line, undefined);
  assert.equal((await view(folder, 'src/blob.bin')).binary, true);
  for (const [raw, error] of [['src/gone.txt', 'error.file.missing'], ['src', 'error.file.read'], ['../x.txt', 'error.file.outside']] as const) assert.equal((await view(folder, raw)).error, error);
});
