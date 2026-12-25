import assert from 'node:assert/strict';
import fs, { existsSync, rmSync, writeFileSync } from 'node:fs';
import promises from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import path, { join } from 'node:path';
import { mock, test } from 'node:test';
import { findCli, findCliSoon, findIn, remembered, resolveCli, stamp, type Computer } from '../../../src/store/cli.ts';
import { temporaryFolder } from '../temp.ts';
import { folder, put } from './permissions_support.ts';

const files: Record<string, string> = {
  'C:\\npm\\claude.cmd': '@ECHO off\r\n"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"   %*\r\n',
  'C:\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe': '',
  'C:\\npm\\gemini.cmd': '@IF EXIST "%~dp0\\node.exe" (\r\n  "%~dp0\\node.exe"  "%~dp0\\node_modules\\@google\\gemini-cli\\dist\\index.js" %*\r\n)',
  'C:\\npm\\odd.cmd': '"%dp0%\\%x%\\a.exe" "%dp0%\\gone.exe" "%dp0%',
  'C:\\node\\node.exe': '',
  'C:\\codex\\codex.exe': '',
};
const windows: Computer = { windows: true, exists: (at) => at in files, read: (at) => files[at] ?? assert.fail(at) };

test('a shim of npm is followed to the real program', () => {
  const at = 'C:\\npm\\;;C:\\codex;C:\\node';
  assert.deepEqual(resolveCli('claude', at, windows), { command: 'C:\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe', prefix: [] });
  assert.deepEqual(resolveCli('codex', at, windows), { command: 'C:\\codex\\codex.exe', prefix: [] });
  assert.deepEqual(resolveCli('gemini', at, windows), { command: 'C:\\node\\node.exe', prefix: ['C:\\npm\\node_modules\\@google\\gemini-cli\\dist\\index.js'] });
  assert.equal(resolveCli('missing', at, windows), null);
  const beside: Computer = { ...windows, exists: () => true, read: () => '' };
  assert.equal(resolveCli('claude', '.;bin;C:;%NONE%', beside), null, 'no program of the current folder');
  assert.equal(resolveCli('odd', at, windows), null, 'a shim is never started itself');
  assert.deepEqual(resolveCli('claude', '/usr/bin', { ...windows, windows: false, exists: (p) => p === '/usr/bin/claude' }), { command: '/usr/bin/claude', prefix: [] });
});

test('a program in an installer\'s own folder is found outside PATH', () => {
  const home = 'C:\\Users\\Example User';
  const env = (name: string): string | undefined => ({ USERPROFILE: home, APPDATA: `${home}\\AppData\\Roaming`, LOCALAPPDATA: `${home}\\AppData\\Local`, HOME: '/home/example' })[name];
  const only = (...there: string[]): Computer => ({
    windows: true,
    exists: (at) => there.includes(at),
    read: (at) => (at.endsWith('codex.cmd') ? '"%dp0%\\node.exe" "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*' : assert.fail('only the shim may be read')),
  });
  assert.equal(findIn('claude', '', env, only(`${home}\\.local\\bin\\claude.exe`))?.command, `${home}\\.local\\bin\\claude.exe`);
  assert.equal(findIn('claude', '', env, { ...only('/home/example/.local/bin/claude'), windows: false })?.command, '/home/example/.local/bin/claude');
  const npm = `${home}\\AppData\\Roaming\\npm`;
  assert.deepEqual(findIn('codex', '', env, only(`${npm}\\codex.cmd`, `${npm}\\node.exe`)), { command: `${npm}\\node.exe`, prefix: [`${npm}\\node_modules\\@openai\\codex\\bin\\codex.js`] });
  assert.equal(findIn('agy', '', env, only(`${home}\\AppData\\Local\\agy\\bin\\agy.exe`))?.prefix.length, 0);
  assert.equal(findIn('agy', '', () => undefined, only(`${home}\\AppData\\Local\\agy\\bin\\agy.exe`)), null);
});

test('an updated program has another stamp', (t) => {
  const at = put(path.join(folder(t), 'a.exe'), 'one');
  const before = stamp({ command: at, prefix: ['gone.js'] });
  assert.equal(stamp({ command: at, prefix: [] }), before);
  writeFileSync(at, 'longer');
  assert.notEqual(stamp({ command: at, prefix: [] }), before);
});

test('a match stops the asynchronous PATH search', async (t) => {
  const root = temporaryFolder('path-first');
  const file = join(root, process.platform === 'win32' ? 'first.exe' : 'first');
  writeFileSync(file, '');
  const asked: string[] = [];
  const stat = promises.stat;
  t.mock.method(promises, 'stat', async (name: string) => {
    asked.push(name);
    return name === file ? stat(file) : Promise.reject(new Error('unexpected lookup'));
  });
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  assert.deepEqual(await findCliSoon('first', root), { command: file, prefix: [] });
  assert.deepEqual(asked, [file]);
});

test('PATH probes overlap and a later slow folder cannot hold a match', async (t) => {
  const root = temporaryFolder('path-overlap');
  const before = process.env.PATH;
  const file = join(root, process.platform === 'win32' ? 'tool.exe' : 'tool');
  writeFileSync(file, '');
  const stat = promises.stat;
  const slow = Promise.withResolvers<void>();
  const asked: string[] = [];
  process.env.PATH = [join(root, 'empty'), root, join(root, 'slow')].join(path.delimiter);
  const probe = t.mock.method(promises, 'stat', async (name: string) => {
    asked.push(name);
    if (name === file) return stat(file);
    if (name.startsWith(join(root, 'slow'))) await slow.promise;
    throw new Error('missing');
  });
  syncBuiltinESMExports();
  t.after(() => {
    slow.resolve();
    process.env.PATH = before;
    probe.mock.restore();
    syncBuiltinESMExports();
  });
  const result = findCliSoon('tool');
  assert.ok(asked.includes(file));
  assert.deepEqual(await result, { command: file, prefix: [] });
});

test('a long PATH is asked without holding the main loop, and the answer is the same', async () => {
  const [folder, before] = [temporaryFolder('path'), process.env.PATH];
  const windows = process.platform === 'win32';
  const empty = Array.from({ length: 40 }, (_, n) => join(folder, `empty ${n}`));
  const file = join(folder, windows ? 'faber-tool.exe' : 'faber-tool');
  writeFileSync(file, '');
  process.env.PATH = [...empty, folder].join(windows ? ';' : ':');
  const [asked, read] = [mock.method(fs, 'statSync'), mock.method(fs, 'readFileSync')];
  syncBuiltinESMExports();
  try {
    assert.deepEqual([await findCliSoon('faber-tool'), await findCliSoon('faber-gone'), asked.mock.callCount()], [{ command: file, prefix: [] }, null, 0]);
    if (windows) {
      writeFileSync(join(folder, 'node.exe'), '');
      writeFileSync(join(folder, 'npmtool.cmd'), '"%~dp0\\node.exe" "%~dp0\\tool.js" %*');
      writeFileSync(join(folder, 'tool.js'), '');
      const found = await findCliSoon('npmtool');
      assert.deepEqual([asked.mock.callCount(), read.mock.callCount()], [0, 0], 'npm\'s shim and its Node too');
      assert.deepEqual(found, findCli('npmtool'));
      assert.deepEqual(found?.prefix, [join(folder, 'tool.js')]);
      writeFileSync(join(folder, 'broken.cmd'), Buffer.from([0xff, 0xfe, 0x22]));
      assert.equal(await findCliSoon('broken'), null);
    }
  } finally {
    process.env.PATH = before;
    asked.mock.restore();
    read.mock.restore();
    syncBuiltinESMExports();
  }
});

test('a program found is remembered while it stays, and a missing one is looked for again', async () => {
  const file = join(temporaryFolder('remembered'), 'tool');
  let looks = 0;
  const find = remembered(async () => (looks += 1, existsSync(file) ? file : undefined));
  assert.deepEqual([await Promise.all([find(), find()]), looks], [[undefined, undefined], 1]);
  writeFileSync(file, '');
  assert.deepEqual([await find(), await find(), looks], [file, file, 2]);
  rmSync(file);
  assert.deepEqual([await find(), looks], [undefined, 3]);
});
