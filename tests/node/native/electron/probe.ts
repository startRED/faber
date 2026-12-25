// Runs in the utilityProcess: the stream paths that depend on the program the addon is loaded in, and one of each other kind.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { connectUserPipe, listenUserPipe, openRoot, spawn } from '../../../../src/native/index.ts';
import { all, alive, eventually, terminal, until } from '../helpers.ts';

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

async function killed(): Promise<void> {
  const child = await spawn({ file, args: ['-e', 'console.log("up"); setInterval(() => {}, 1000)'], env });
  await until(child.stdout, 'up');
  child.tree.close();
  await eventually(() => !alive(child.pid), 'closing the tree ends the child');
}

async function channel(): Promise<void> {
  const name = `\\\\.\\pipe\\faber-native-electron-${process.pid}`;
  const server = await listenUserPipe(name, ({ socket, inOwnTree }) => { socket.end(String(inOwnTree)); });
  assert.equal((await all(await connectUserPipe(name))).toString(), 'false');
  server.close();
}

async function shell(): Promise<void> {
  const pty = await terminal(tmpdir(), 'console.log("size " + process.stdout.columns)', env);
  await until(pty.output, 'size 90');
  assert.equal(await pty.exited, 0);
}

async function files(): Promise<void> {
  using root = await openRoot(tmpdir());
  assert.ok(await root.availableSpace() > 0);
}

try {
  assert.ok(process.versions.electron && 'parentPort' in process, 'this is not a utilityProcess');
  for (const check of [streams, killed, channel, shell, files]) {
    const started = performance.now();
    await check();
    console.log(`ok ${check.name} ${Math.round(performance.now() - started)} ms`);
  }
  console.log(`the addon works in the utilityProcess of Electron ${process.versions.electron}`);
  process.exit(0);
} catch (error) {
  console.error(error);
  process.exit(1);
}
