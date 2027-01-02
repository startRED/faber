import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, existsSync, fstatSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { nativeBackend } from '../../../src/engine/terminals.ts';
import type { PtyOptions } from '../../../src/native/types.ts';
import { openPty } from '../../../src/native/index.ts';
import {
  alive, all, answerCursor, atEnd, batchFolder, cmd, eventually, folder, node, noneLeft, ownChildren, pause, terminal, until, windows, withBrokenSocket,
} from './helpers.ts';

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

// Many times what every buffer on the way holds, and no more: Windows' console host is slow on a busy PC.
test('long terminal output arrives to the last line', async (t) => {
  const pty = await terminal(folder(t), 'for (let i = 0; i < 4000; i++) process.stdout.write("line " + i + "\\r\\n"); process.stdout.write("the end\\r\\n")');
  atEnd(t, () => { pty.close(); });
  let seen = '';
  pty.output.on('data', (part: Buffer) => { seen = (seen + part.toString()).slice(-4000); });
  assert.equal(await pty.exited, 0);
  assert.match(seen, /line 3999/);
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

test('a shell at its prompt has nothing inside it, and has while a program runs', async (t) => {
  const at = { data: '', exit: false };
  const pty = await nativeBackend({ native: { openPty } } as never)({ program: cmd, args: ['/d'], cwd: folder(t), cols: 80, rows: 24 }, {
    held: false, exit: () => void (at.exit = true),
    data: (bytes) => void ((at.data += Buffer.from(bytes)), Buffer.from(bytes).includes('\x1b[6n') && pty.write('\x1b[1;1R')),
  });
  atEnd(t, () => { pty.end(); });
  await eventually(() => at.data.includes('>'), 'the prompt');
  assert.equal(pty.busy(), false);
  pty.write(`"${process.execPath}" -e "console.log('be' + 'gan'); setTimeout(() => {}, 1500)"\r`);
  await eventually(() => at.data.includes('began'), 'the program');
  assert.equal(pty.busy(), true);
  await eventually(() => !pty.busy(), 'its end');
});

test('Ctrl+C ends a program in a terminal, also when Faber was opened detached, as after an update', { skip: !windows }, async (t) => {
  // In a program of its own: one opened this way has Ctrl+C off, and what it starts inherits that.
  const native = new URL('../../../src/native/index.ts', import.meta.url).href;
  const source = `
    const { openPty } = await import(${JSON.stringify(native)});
    const pty = await openPty({ file: ${JSON.stringify(cmd)}, args: ['/d'], cwd: process.cwd(), cols: 80, rows: 24 });
    let seen = '';
    pty.output.on('data', (part) => { seen += part; if (String(part).includes('\\x1b[6n')) pty.input.write('\\x1b[1;1R'); });
    const until = async (check) => { for (let n = 0; n < 1000 && !check(); n++) await new Promise((next) => setTimeout(next, 10)); return check(); };
    await until(() => seen.includes('>'));
    pty.input.write('ping -n 60 127.0.0.1\\r');
    const ran = await until(() => /TTL=/i.test(seen));
    pty.input.write('\\x03');
    const ended = await until(() => pty.tree.descendants().length === 0);
    // The shell itself goes on: it answers what only it can work out.
    pty.input.write('set /a 41000+873\\r');
    const answers = await until(() => seen.includes('41873'));
    pty.close();
    process.exit(!ran ? 4 : !ended ? 3 : answers ? 0 : 5);`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', source], { cwd: folder(t), detached: true, stdio: ['ignore', 'ignore', 'inherit'], windowsHide: true });
  const [code] = await once(child, 'exit');
  assert.equal(code, 0, code === 3 ? 'the program went on after Ctrl+C' : code === 5 ? 'Ctrl+C ended the shell too' : 'the program never ran');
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

test('of two spellings of one variable the last one counts in a terminal too', { skip: !windows }, async (t) => {
  for (let i = 0; i < 8; i++) {
    const pty = await openPty({ file: cmd, args: ['/d', '/c', 'set', 'FABER_CASE'], cwd: folder(t), cols: 80, rows: 24, env: { Faber_Case: 'first', FABER_CASE: 'last' } });
    answerCursor(pty);
    atEnd(t, () => { pty.close(); });
    await until(pty.output, /=(first|last)/).then((text) => { assert.match(text, /=last/); });
  }
});

test('a terminal whose streams cannot be made is ended, not left running', { skip: !windows }, async (t) => {
  const before = await ownChildren();
  const given = await withBrokenSocket(2, async () => {
    await assert.rejects(openPty({ file: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'], cwd: folder(t), cols: 80, rows: 24 }), /no socket/);
  });
  await noneLeft(before);
  assert.throws(() => fstatSync(given[1] ?? -1), { code: 'EBADF' });
});

test('a terminal does not open somewhere else when its folder is gone', async (t) => {
  const dir = folder(t);
  for (const cwd of [path.join(dir, 'gone'), `${dir}\0x`, process.execPath]) {
    await assert.rejects(openPty({ file: process.execPath, args: ['-e', '1'], cwd, cols: 80, rows: 24 }), { code: 'NotADirectory' }, JSON.stringify(cwd));
  }
});

test('no way of naming a batch file runs one in a terminal, and an odd PATHEXT harms nothing', { skip: !windows }, async (t) => {
  const { dir, refused } = batchFolder(t);
  for (const [file, code] of Object.entries(refused)) {
    for (const PATHEXT of ['.EXE;.CMD', '.EXE;']) {
      await assert.rejects(openPty({ file, cwd: dir, cols: 80, rows: 24, env: { PATHEXT } }), { code }, JSON.stringify(file));
    }
  }
  await pause(100);
  assert.equal(existsSync(path.join(dir, 'ran')), false);
});

test('a conpty.dll in the current folder is not loaded', { skip: !windows }, async (t) => {
  const dir = folder(t);
  // Any library with the names a terminal needs would be taken for the real one.
  copyFileSync(path.join(process.env.SystemRoot ?? '', 'System32', 'kernel32.dll'), path.join(dir, 'conpty.dll'));
  const child = await node(t, `
    import(${JSON.stringify(new URL('../../../src/native/index.ts', import.meta.url).href)}).then(async ({ openPty }) => {
      const pty = await openPty({ file: process.execPath, args: ['-e', '1'], cwd: process.cwd(), cols: 80, rows: 24 });
      console.log(JSON.stringify(process.report.getReport().sharedObjects));
      pty.close();
      process.exit(0);
    });`, { cwd: dir });
  const loaded = JSON.parse((await all(child.stdout)).toString()) as string[];
  assert.ok(loaded.some((file) => /kernel32\.dll$/i.test(file)));
  assert.deepEqual(loaded.filter((file) => /conpty\.dll$/i.test(file)), []);
});
