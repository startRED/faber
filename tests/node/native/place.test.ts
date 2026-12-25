// A program that is running cannot be written over or deleted: an install moves it aside and puts the new one in its place.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { type FileHandle, open } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { place } from '../../../src/store/install/place.ts';
import { temporaryFolder } from '../temp.ts';
import { pause, windows } from './helpers.ts';

test('a running program is replaced with the files beside it, and comes back when one of them fails', { skip: !windows }, async () => {
  const folder = temporaryFolder('place');
  const at = (name: string): string => path.join(folder, name);
  const [program, helper] = [at('tool.exe'), at('helper.txt')];
  copyFileSync(path.join(process.env.SystemRoot ?? '', 'System32', 'cmd.exe'), program);
  const old = readFileSync(program);
  writeFileSync(helper, 'old');
  writeFileSync(at('from.exe'), 'new');
  // It reads its input, which stays open.
  const child = spawn(program, ['/d', '/q', '/k'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  const ended = once(child, 'exit');
  try {
    await once(child.stdout, 'data');
    const files = [{ from: at('from.exe'), to: program }, { from: at('from.exe'), to: helper }];
    await assert.rejects(place([...files, { from: at('missing'), to: at('other') }], { replace: true }));
    await assert.rejects(place([...files, { from: at('from.exe'), to: folder }], { replace: true }), /is a folder/);
    assert.ok(readFileSync(program).equals(old));
    assert.deepEqual([readFileSync(helper, 'utf8'), readdirSync(folder).sort()], ['old', ['from.exe', 'helper.txt', 'tool.exe']]);
    await assert.rejects(place(files, { replace: false }), { code: 'AlreadyExists' });
    await place(files, { replace: true });
    assert.deepEqual([readFileSync(program, 'utf8'), readFileSync(helper, 'utf8')], ['new', 'new']);
    assert.match(readdirSync(folder).join(' '), /tool\.exe\.[0-9a-f]{12}\.faber-old/, 'the one running keeps its file');
  } finally {
    child.stdin.end('exit\r\n');
    await ended;
  }
  await place([{ from: at('from.exe'), to: program }], { replace: true });
  assert.deepEqual(readdirSync(folder).sort(), ['from.exe', 'helper.txt', 'tool.exe'], 'the next install takes it away');
});

/** libuv's `UV_FS_O_EXLOCK`: shares the file with nobody, as a scanner may. */
const ALONE = 0x1000_0000;
/** Holds the first file `named` gives that nobody else has open, for `ms`. */
async function scan(named: () => string | undefined, ms: number): Promise<void> {
  let held: FileHandle | undefined;
  while (!held) {
    const file = named();
    held = file === undefined ? undefined : await open(file, ALONE).catch(() => undefined);
    await pause(0);
  }
  await pause(ms);
  await held.close();
}

test('a scanner that holds the old program or the new copy for a second does not fail the install', { skip: !windows }, async () => {
  for (const held of ['tool.exe', /\.faber-new$/]) {
    const folder = temporaryFolder('place');
    const at = (name: string): string => path.join(folder, name);
    writeFileSync(at('tool.exe'), 'old');
    writeFileSync(at('from.exe'), Buffer.alloc(4 * 1024 * 1024, 7));
    const scanning = scan(() => readdirSync(folder).filter((name) => (typeof held === 'string' ? name === held : held.test(name))).map(at)[0], 1200);
    await place([{ from: at('from.exe'), to: at('tool.exe') }], { replace: true });
    await scanning;
    assert.equal(readFileSync(at('tool.exe')).length, 4 * 1024 * 1024);
    assert.deepEqual(readdirSync(folder).sort(), ['from.exe', 'tool.exe']);
  }
});
