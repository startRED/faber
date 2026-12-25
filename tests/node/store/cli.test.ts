import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { findIn, resolveCli, stamp, type Computer } from '../../../src/store/cli.ts';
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
