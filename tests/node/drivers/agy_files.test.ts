// Antigravity's folders, paths and relay: real files in a folder of each test and real sockets of this PC alone,
// but no process.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { bindBridge } from '../../../src/drivers/agy/bridge.ts';
import { inside, keptOut, localAbsolute, openFolder, readOnlyAllows, realPath } from '../../../src/drivers/agy/paths.ts';
import { skip } from '../../../src/drivers/agy/skips.ts';
import { FLAG, SECRET_VARIABLE, stdioMode, validSecret } from '../../../src/drivers/agy/stdio.ts';
import { type Delivery, oneshot } from '../../../src/drivers/contract.ts';
import { folder } from './agy_support.ts';
import { heldClock, type Loose } from './replay.ts';

const windows = process.platform === 'win32';

// ------------------------------------------------------------------------------------------------------------------ the skips

test('skills not in use are listed in the profile while a session is open', async (t) => {
  const profile = folder(t);
  const file = join(profile, 'config', 'skills.json');
  const saved = (): unknown => JSON.parse(readFileSync(file, 'utf8'));
  const nothing = await skip(profile, []);
  assert.ok(!existsSync(file), 'nothing to skip writes nothing');
  const first = await skip(profile, ['came-with-repo']);
  assert.deepEqual(saved(), { exclude: ['came-with-repo'] });
  const second = await skip(profile, ['other', 'came-with-repo']);
  assert.deepEqual(saved(), { exclude: ['came-with-repo', 'other'] });
  await first.release();
  assert.deepEqual(saved(), { exclude: ['came-with-repo', 'other'] }, 'the other session still needs both');
  await second.release();
  assert.ok(!existsSync(file), 'the last session takes the list away');
  await nothing.release();

  // Another profile's sessions never reach this list, and what else it says is kept.
  const theirs = await skip(folder(t), ['theirs']);
  writeFileSync(file, '{"include":["mine"],"exclude":["stale"]}');
  const kept = await skip(profile, ['new']);
  assert.deepEqual(saved(), { include: ['mine'], exclude: ['new'] });
  await kept.release();
  assert.deepEqual(saved(), { include: ['mine'] });
  await theirs.release();

  // Not a plain file: a session with something to skip does not start; one with nothing to skip does.
  rmSync(file);
  mkdirSync(file);
  await assert.rejects(skip(profile, ['new']));
  await (await skip(profile, [])).release();
});

// ------------------------------------------------------------------------------------------------------------------ the paths

test('a path is resolved to its real place, whether or not it exists yet', async (t) => {
  const dir = folder(t);
  const real = realpathSync.native(dir);
  writeFileSync(join(dir, 'file'), '');
  assert.equal(await realPath(dir, 'file'), join(real, 'file'));
  assert.equal(await realPath(dir, join(dir, 'file')), join(real, 'file'));
  assert.equal(await realPath(dir, 'missing/deep'), join(real, 'missing', 'deep'));
  assert.equal(await realPath(dir, 'file/missing'), undefined, 'nothing is inside a file');
  assert.equal(await realPath(dir, ''), undefined);
});

test('a link leads to what it points at, and one to nowhere has no known place', async (t) => {
  const dir = folder(t);
  mkdirSync(join(dir, '.codex'));
  symlinkSync(join(dir, '.codex'), join(dir, 'alias'), 'junction');
  symlinkSync(join(dir, 'gone'), join(dir, 'dangling'), 'junction');
  assert.equal(await realPath(dir, 'alias/auth.json'), join(realpathSync.native(dir), '.codex', 'auth.json'));
  assert.equal(await realPath(dir, 'dangling/x'), undefined);
});

test('a name Windows would read as another one has no known place', { skip: !windows }, async (t) => {
  const dir = folder(t);
  mkdirSync(join(dir, '.codex'));
  for (const path of ['.codex./auth.json', '.codex /auth.json', '.codex/auth.json.', '.codex/auth.json::$DATA', 'C:auth.json']) {
    assert.equal(await realPath(dir, path), undefined, path);
  }
  assert.ok(await realPath(dir, '.\\.codex\\..\\.codex\\auth.json'), 'a dot that means a folder is fine');
});

test('only a plain local path is looked at', () => {
  assert.ok(localAbsolute('C:\\Users\\RUNNER~1\\AppData\\main.rs', true), 'a short name is still local');
  assert.ok(localAbsolute('d:/app/main.rs', true));
  for (const path of ['\\\\host\\share\\x', '//host/share/x', '\\\\?\\C:\\x', '\\\\.\\pipe\\x', 'C:main.rs', '\\x', 'main.rs']) assert.ok(!localAbsolute(path, true), path);
  assert.ok(localAbsolute('/home/me/app/main.rs', false));
  for (const path of ['//host/share/x', 'main.rs', '']) assert.ok(!localAbsolute(path, false), path);
});

test('inside means the folder or below it', () => {
  for (const [sep, win] of [['\\', true], ['/', false]] as const) {
    const root = `${sep}work${sep}app`;
    assert.ok(inside(root, root, win) && inside(root, `${root}${sep}src${sep}a.rs`, win));
    assert.ok(!inside(root, `${root}2${sep}a.rs`, win), 'a sibling folder whose name starts the same');
    assert.ok(!inside(root, `${sep}work`, win) && !inside('', root, win));
  }
  assert.ok(inside('C:\\Work\\App', 'c:\\work\\app\\SRC\\a.rs', true));
  assert.ok(!inside('/Work', '/work/a', false));
});

test('a read-only session reads inside the project and nothing else', async (t) => {
  const [project, elsewhere, work] = [folder(t), folder(t), folder(t)];
  const main = join(project, 'main.rs');
  const token = join(project, '.claude', 'token.json');
  writeFileSync(main, '');
  writeFileSync(join(elsewhere, 'token.txt'), '');
  mkdirSync(join(project, '.claude'));
  writeFileSync(token, '');
  symlinkSync(elsewhere, join(project, 'out'), 'junction');
  const root = realpathSync.native(project);
  const allows = (tool: string, input: Loose, out = [join(root, '.claude')]): Promise<boolean> => readOnlyAllows(root, work, tool, input, out);
  assert.ok(await allows('Read', { file_path: main }));
  assert.ok(await allows('Read', { file_path: token }, []), 'what is kept out is what the next line refuses');
  const refused: [string, Loose, string][] = [
    ['Read', { file_path: token }, 'a sign-in folder, even in the project'],
    ['Read', { file_path: join(project, 'missing.rs') }, 'only a file that is there'],
    ['Read', { file_path: project }, 'never a folder'],
    ['Write', { file_path: main }, 'never a write'],
    ['Bash', { command: 'type main.rs' }, 'never a command'],
    ['Read', { file_path: join(elsewhere, 'token.txt') }, 'outside the project'],
    ['Read', { file_path: join(project, 'out', 'token.txt') }, 'through a link that leaves the project'],
    ['Read', { file_path: 'main.rs' }, 'relative to its own folder'],
    ['Read', {}, 'no path'],
    ['Read', { file_path: `${project}/../x` }, 'climbs out'],
    ['Read', { file_path: '\\\\attacker.example\\share\\x' }, 'a network path, never opened'],
  ];
  for (const [tool, input, why] of refused) assert.equal(await allows(tool, input), false, why);
});

test("the sign-in folders of the home folder are kept out, and Faber's data", async (t) => {
  const home = folder(t);
  const real = realpathSync.native(home);
  const out = await keptOut(home, 'C:\\data');
  for (const name of ['.claude', '.codex', '.gemini', '.ssh']) assert.ok(out.includes(join(real, name)), name);
  assert.ok(out.includes('C:\\data'));
  assert.deepEqual(await keptOut(undefined, undefined), []);
});

test("a folder of Faber's own is made once and never through a link", async (t) => {
  const [base, elsewhere] = [folder(t), folder(t)];
  assert.equal(await openFolder(base, 'profile'), join(base, 'profile'));
  assert.equal(await openFolder(base, 'profile'), join(base, 'profile'));
  symlinkSync(elsewhere, join(base, 'tmp'), 'junction');
  await assert.rejects(openFolder(base, 'tmp'));
  writeFileSync(join(base, 'file'), '');
  await assert.rejects(openFolder(base, 'file'));
});

// ------------------------------------------------------------------------------------------------------------------ the relay

const dial = (port: number): Promise<Socket> =>
  new Promise((resolve, reject) => {
    const socket = connect({ port, host: '127.0.0.1' });
    socket.once('connect', () => resolve(socket)).once('error', reject);
  });
const closed = (socket: Socket): Promise<void> => new Promise((resolve) => void socket.resume().on('error', () => {}).once('close', () => resolve()));
const heardFrom = (socket: Socket): Promise<string> => new Promise((resolve) => socket.once('data', (data) => resolve(String(data))));

test('one connection that knows the secret gets in, once, with its first message', async () => {
  const bridge = await bindBridge();
  const intruder = await dial(bridge.port);
  intruder.write('x'.repeat(64));
  await closed(intruder);
  const client = await dial(bridge.port);
  // The secret in two pieces, the second with the first message and half of the next right behind it.
  client.write(bridge.secret.slice(0, 10));
  client.write(`${bridge.secret.slice(10)}{"id":1}\n{"id"`);
  assert.deepEqual(await bridge.next(), { kind: 'request', message: { id: 1 } });
  client.write(':2}\n{"id":3}\n');
  assert.deepEqual(await bridge.next(), { kind: 'request', message: { id: 2 } });
  assert.deepEqual(await bridge.next(), { kind: 'request', message: { id: 3 } });
  await assert.rejects(dial(bridge.port), 'the secret is spent');
  const [ack, delivered] = oneshot<Delivery>();
  assert.ok(bridge.reply({ value: { id: 3 }, ack }));
  assert.equal(await heardFrom(client), '{"id":3}\n');
  assert.equal(await delivered.value, 'delivered');
  const last = bridge.next();
  client.end();
  assert.deepEqual(await last, { kind: 'lost' });
  const [late, unheard] = oneshot<Delivery>();
  assert.equal(bridge.reply({ value: {}, ack: late }), false);
  assert.equal(await unheard.value, undefined);
  assert.deepEqual(await bridge.next(), { kind: 'lost' });
});

test('silence instead of a secret is cut after a second, and closing ends whoever is connected', async () => {
  const clock = heldClock();
  const bridge = await bindBridge(clock);
  const silent = await dial(bridge.port);
  const cut = closed(silent);
  await clock.advance(1_000);
  await cut;
  const client = await dial(bridge.port);
  client.write(`${bridge.secret}{"id":1}\n`);
  await bridge.next();
  bridge.close();
  await closed(client);
});

test('what is not a message, or is too long to be one, ends the connection', async () => {
  for (const bytes of ['not json\n', Buffer.from([0x22, 0xff, 0x22, 0x0a]), `"${'x'.repeat(1024 * 1024)}"\n`]) {
    const bridge = await bindBridge();
    const client = await dial(bridge.port);
    client.on('error', () => {});
    client.write(bridge.secret);
    client.write(bytes);
    assert.deepEqual(await bridge.next(), { kind: 'lost' });
  }
});

test("Faber's own program joins its streams to the relay", async () => {
  const bridge = await bindBridge();
  const [stdin, stdout] = [new PassThrough(), new PassThrough()];
  const env = (name: string): string | undefined => (name === SECRET_VARIABLE ? bridge.secret : undefined);
  const code = stdioMode([FLAG, String(bridge.port)], { env, stdin, stdout });
  stdin.write('{"id":1}\n');
  assert.deepEqual(await bridge.next(), { kind: 'request', message: { id: 1 } });
  bridge.reply({ value: { id: 1 } });
  assert.equal(String(await new Promise((resolve) => stdout.once('data', resolve))), '{"id":1}\n');
  stdin.end();
  assert.equal(await code, 0);
  assert.deepEqual(await bridge.next(), { kind: 'lost' });
});

test('it is a tool server only when started as one, with a port and the secret', async () => {
  const world = (secret?: string): Loose => ({ env: () => secret, stdin: new PassThrough(), stdout: new PassThrough() });
  assert.equal(stdioMode([], world()), undefined);
  assert.equal(stdioMode(['open', FLAG], world()), undefined);
  for (const args of [[FLAG], [FLAG, 'x'], [FLAG, '70000'], [FLAG, '1', 'more'], [FLAG, '1']]) assert.equal(await stdioMode(args, world()), 1, String(args));
  assert.ok(validSecret('a0'.repeat(32)) && !validSecret('A0'.repeat(32)) && !validSecret('abc'));
});
