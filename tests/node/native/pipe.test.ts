import assert from 'node:assert/strict';
import { execFile, spawn as nodeSpawn } from 'node:child_process';
import { copyFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import { promisify } from 'node:util';
import { connectUserPipe, listenUserPipe } from '../../../src/native/index.ts';
import type { PipeConnection } from '../../../src/native/types.ts';
import { all, atEnd, folder, node, pause, until, windows } from './helpers.ts';

const run = promisify(execFile);
const only = { skip: !windows };
let next = 0;
const pipeName = (): string => `\\\\.\\pipe\\faber-native-test-${process.pid}-${next++}`;

/** Serves `name`, giving each client to `use`. */
async function serve(t: TestContext, name: string, use: (client: PipeConnection) => void): Promise<void> {
  const server = await listenUserPipe(name, (client) => {
    client.socket.on('error', () => {});
    atEnd(t, () => { client.socket.destroy(); });
    use(client);
  });
  atEnd(t, () => { server.close(); });
}

/** A copy of Node that Windows runs at Low integrity, as a sandboxed program would. */
async function lowNode(t: TestContext): Promise<string> {
  const copy = path.join(folder(t), 'low.exe');
  copyFileSync(process.execPath, copy);
  await run('icacls.exe', [copy, '/grant', `${process.env.USERNAME ?? ''}:F`], { windowsHide: true });
  await run('icacls.exe', [copy, '/setintegritylevel', 'low'], { windowsHide: true });
  return copy;
}

test('megabytes go both ways over the user-only pipe, for several clients', only, async (t) => {
  const name = pipeName();
  await serve(t, name, ({ socket }) => { socket.pipe(socket); });
  await Promise.all([1, 2, 3].map(async () => {
    const client = await connectUserPipe(name);
    const sent = randomBytes(2 << 20);
    client.write(sent);
    let got = Buffer.alloc(0);
    for await (const part of client) {
      got = Buffer.concat([got, part as Buffer]);
      if (got.length >= sent.length) break;
    }
    assert.ok(got.equals(sent));
  }));
});

test('a served name is refused to a second server, and free again after closing', only, async (t) => {
  const name = pipeName();
  const first = await listenUserPipe(name, () => {});
  await assert.rejects(listenUserPipe(name, () => {}), { code: 'PermissionDenied', osCode: 5 });
  first.close();
  await pause(100);
  await serve(t, name, () => {});
  await assert.rejects(connectUserPipe(pipeName()), { code: 'NotFound' });
  await assert.rejects(connectUserPipe('C:\\Windows\\win.ini'), { code: 'InvalidInput' });
});

test('the server knows a client started by one of our own trees', only, async (t) => {
  const name = pipeName();
  const seen: boolean[] = [];
  await serve(t, name, ({ socket, inOwnTree }) => { seen.push(inOwnTree); socket.end('ok'); });
  const script = `require('node:net').connect(${JSON.stringify(name)}).on('data', (d) => { console.log(String(d)); process.exit(0); })`;

  const ours = await node(t, script);
  await until(ours.stdout, 'ok');
  // Started by Node itself: in none of our jobs.
  const other = nodeSpawn(process.execPath, ['-e', script], { windowsHide: true });
  await until(other.stdout, 'ok');
  // Our child's own child, which lost every mark: the job still tells.
  const deep = await node(t, `require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(script)}], { stdio: 'inherit', env: {} }).on('close', () => {})`);
  await until(deep.stdout, 'ok');
  assert.deepEqual(seen, [true, false, true]);
});

test('the access list of the pipe names only the signed-in user', only, async (t) => {
  const name = pipeName();
  await serve(t, name, () => {});
  const short = name.slice('\\\\.\\pipe\\'.length);
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-Command', `
    $p = New-Object IO.Pipes.NamedPipeClientStream('.', '${short}', [IO.Pipes.PipeAccessRights]'ReadData,ReadPermissions', 0, 0, 0)
    $p.Connect(2000); $l = $p.GetAccessControl(); $l.AreAccessRulesProtected
    foreach ($r in $l.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])) { "$($r.AccessControlType) $($r.PipeAccessRights) $($r.IdentityReference.Value)" }
    [Security.Principal.WindowsIdentity]::GetCurrent().User.Value`], { windowsHide: true });
  // 0x1f01ff is every right on a file. By number: Windows writes some accounts, such as the built-in administrator, under a short name of their own.
  const lines = stdout.trim().split(/\r?\n/);
  assert.deepEqual(lines, ['True', `Allow ${0x1f01ff} ${lines.at(-1)}`, lines.at(-1)]);
  assert.match(lines.at(-1) ?? '', /^S-1-/);
});

test('a program of lower integrity is kept out, and its look-alike pipe is refused', only, async (t) => {
  const low = await lowNode(t);
  const name = pipeName();
  let clients = 0;
  await serve(t, name, () => { clients++; });
  const client = await node(t, `require('node:net').connect(${JSON.stringify(name)}).on('error', (e) => { console.log(e.code); }).on('connect', () => { console.log('in'); process.exit(); })`, { file: low });
  assert.match((await all(client.stdout)).toString(), /EPERM|EACCES/);
  assert.equal(clients, 0);

  const planted = pipeName();
  const server = await node(t, `require('node:net').createServer((s) => s.on('error', () => {})).listen(${JSON.stringify(planted)}, () => console.log('listening'))`, { file: low });
  await until(server.stdout, 'listening');
  await assert.rejects(connectUserPipe(planted), { code: 'PermissionDenied' });
});
