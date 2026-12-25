import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PtyOptions } from '../../../src/native/types.ts';
import { openPty } from '../../../src/native/index.ts';
import { alive, atEnd, eventually, folder, terminal, until } from './helpers.ts';

const script = `
  console.log('size ' + process.stdout.columns + 'x' + process.stdout.rows + ' ' + process.env.FABER_NATIVE_PTY);
  const now = () => { process.stdout._refreshSize(); return process.stdout.columns + 'x' + process.stdout.rows; };
  process.stdin.on('data', (d) => { const text = String(d).trim(); if (text === 'bye') process.exit(7); console.log('got ' + text + ' at ' + now()); });`;

test('a terminal echoes, resizes and reports its exit after all its output', async (t) => {
  const pty = await terminal(folder(t), script, { FABER_NATIVE_PTY: 'yes' });
  atEnd(t, () => { pty.close(); });
  await until(pty.output, 'size 90x30 yes');
  assert.ok(pty.tree.members().some((member) => member.pid === pty.pid));
  pty.input.write('hello\r');
  await until(pty.output, 'got hello at 90x30');
  pty.resize(61, 17);
  pty.input.write('again\r');
  await until(pty.output, 'got again at 61x17');
  pty.input.write('bye\r');
  assert.equal(await pty.exited, 7);
  assert.equal(pty.output.readableEnded, true);
  assert.throws(() => { pty.resize(80, 24); }, { code: 'Closed' });
});

test('megabytes of terminal output arrive to the last line', async (t) => {
  const pty = await terminal(folder(t), 'for (let i = 0; i < 40000; i++) process.stdout.write("line " + i + "\\r\\n"); process.stdout.write("the end\\r\\n")');
  atEnd(t, () => { pty.close(); });
  let seen = '';
  pty.output.on('data', (part: Buffer) => { seen = (seen + part.toString()).slice(-4000); });
  assert.equal(await pty.exited, 0);
  assert.match(seen, /line 39999/);
  assert.match(seen, /the end/);
});

test('closing a terminal ends its shell and what the shell started', async (t) => {
  const pty = await terminal(folder(t), 'const k = require("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"]); console.log("kid " + k.pid + "."); setInterval(() => {}, 1000)');
  const kid = Number(/kid (\d+)\./.exec(await until(pty.output, /kid \d+\./))?.[1]);
  assert.ok(alive(pty.pid) && alive(kid));
  pty.close();
  await eventually(() => !alive(pty.pid) && !alive(kid), 'the shell and its child end');
  await pty.exited;
});

test('a terminal closed before anyone read it ends all the same', async (t) => {
  const pty = await openPty({ file: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'], cwd: folder(t), cols: 80, rows: 24 });
  pty.close();
  await pty.exited;
  assert.equal(alive(pty.pid), false);
});

test('a shell that does not exist is an error', async (t) => {
  await assert.rejects(openPty({ file: 'cmd.exe', cwd: folder(t), cols: 80, rows: 24 }), { code: 'InvalidInput' });
  await assert.rejects(openPty({ file: `${process.execPath}.missing`, cwd: folder(t), cols: 80, rows: 24 }));
});

test('a zero byte or an odd name cannot slip another variable or argument into a terminal', async (t) => {
  const base = { file: process.execPath, cwd: folder(t), cols: 80, rows: 24 };
  const odd: Partial<PtyOptions>[] = [{ env: { A: 'x\0PATH=evil' } }, { env: { 'A=B': 'x' } }, { env: { '': 'x' } }, { args: ['-e\0', '1'] }];
  for (const more of odd) {
    await assert.rejects(openPty({ ...base, ...more }), { code: 'InvalidInput' }, JSON.stringify(more));
  }
});
