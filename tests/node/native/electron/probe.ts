// Runs in the utilityProcess: the stream paths that depend on the program the addon is loaded in, and one of each other kind.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { inspect } from 'node:util';
import { connectUserPipe, listenUserPipe, openPty, openRoot, spawn } from '../../../../src/native/index.ts';
import { all, alive, answerCursor, eventually, kidOf, parent, until } from '../helpers.ts';

// Electron runs as plain Node when asked to, so the children need no Node of their own.
const env = { ELECTRON_RUN_AS_NODE: '1' };
const file = process.execPath;

async function streams(): Promise<void> {
  const child = await spawn({ file, args: ['-e', 'process.stdin.pipe(process.stdout)'], env });
  const sent = randomBytes(8 << 20);
  child.stdin.end(sent);
  const got = await all(child.stdout);
  assert.ok(got.equals(sent), `${got.length} of ${sent.length} bytes`);
  assert.equal(await child.exited, 0);
}

async function killsTree(): Promise<void> {
  const child = await spawn({ file, args: ['-e', parent('setInterval(() => {}, 1000);')], env });
  const kid = kidOf(await until(child.stdout, /kid \d+\n/));
  assert.ok(kid !== child.pid && alive(child.pid) && alive(kid));
  assert.ok(child.tree.descendants().some((member) => member.pid === kid));
  child.tree.close();
  await eventually(() => !alive(child.pid) && !alive(kid), 'closing the tree ends the child and its grandchild');
}

async function channel(): Promise<void> {
  const name = `\\\\.\\pipe\\faber-native-electron-${process.pid}`;
  const server = await listenUserPipe(name, ({ socket, inOwnTree }) => { socket.end(String(inOwnTree)); });
  assert.equal((await all(await connectUserPipe(name))).toString(), 'false');
  server.close();
}

// Electron is a window program and cannot write to a terminal, so the shell here is the system's own.
async function shell(): Promise<void> {
  const cmd = path.join(process.env.SystemRoot ?? '', 'System32', 'cmd.exe');
  const pty = await openPty({ file: cmd, args: ['/d', '/c', 'mode', 'con'], cwd: tmpdir(), cols: 97, rows: 30 });
  answerCursor(pty);
  await until(pty.output, /\b97\b/);
  assert.equal(await pty.exited, 0);
}

async function files(): Promise<void> {
  using root = await openRoot(tmpdir());
  assert.ok(await root.availableSpace() > 0);
}

try {
  assert.ok(process.versions.electron && 'parentPort' in process, 'this is not a utilityProcess');
  for (const check of [streams, killsTree, channel, shell, files]) {
    const started = performance.now();
    await check();
    console.log(`ok ${check.name} ${Math.round(performance.now() - started)} ms`);
  }
  process.stdout.write(`the addon works in the utilityProcess of Electron ${process.versions.electron}\n`, () => process.exit(0));
} catch (error) {
  process.stderr.write(`${inspect(error)}\n`, () => process.exit(1));
}
