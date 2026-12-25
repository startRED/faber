// The line that opens a CLI in a terminal, read by the real `cmd`: here in the same hidden console, so no window opens.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { windowsLine } from '../../../src/host/terminal.ts';
import { temporaryFolder } from '../temp.ts';
import { windows } from './helpers.ts';

test('a program in a folder with parentheses and no space is the one that starts, with its words whole', { skip: !windows }, () => {
  const system = path.join(process.env.SystemRoot ?? '', 'System32');
  const folder = path.join(temporaryFolder('line'), 'ana(1),b;c=d');
  mkdirSync(folder);
  const command = path.join(folder, 'tool.exe');
  copyFileSync(path.join(system, 'where.exe'), command);
  const line = windowsLine({ command, args: ['/r', folder, 'tool.exe'], cwd: folder }).replace('start "Faber"', 'start "Faber" /b /wait');
  const said = spawnSync(path.join(system, 'cmd.exe'), [line], { windowsVerbatimArguments: true, windowsHide: true, encoding: 'utf8', timeout: 20_000 });
  assert.equal(said.stdout.trim().toLowerCase(), command.toLowerCase());
});
