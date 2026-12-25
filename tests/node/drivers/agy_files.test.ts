// Antigravity's folders, paths and relay: real files in a folder of each test and real sockets of this PC alone,
// but no process.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { dirname, join } from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import { test, type TestContext } from 'node:test';
import { bindBridge, type Bridge } from '../../../src/drivers/agy/bridge.ts';
import { agyFolder, leftovers, ownFolder, sweep } from '../../../src/drivers/agy/folders.ts';
import { inside, keptOut, localAbsolute, openFolder, readOnlyAllows, realPath } from '../../../src/drivers/agy/paths.ts';
import { skip } from '../../../src/drivers/agy/skips.ts';
import { FLAG, SECRET_VARIABLE, stdioMode, validSecret } from '../../../src/drivers/agy/stdio.ts';
import { type Delivery, oneshot } from '../../../src/drivers/contract.ts';
import type { Timers } from '../../../src/drivers/runner.ts';
import { connectStoreRoots } from '../../../src/store/permissions.ts';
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
  const token = join(project, 'kept', 'token.json');
  writeFileSync(main, '');
  writeFileSync(join(elsewhere, 'token.txt'), '');
  mkdirSync(join(project, 'kept'));
  writeFileSync(token, '');
  symlinkSync(elsewhere, join(project, 'out'), 'junction');
  const root = realpathSync.native(project);
  const allows = (tool: string, input: Loose, out = [join(root, 'kept')]): Promise<boolean> => readOnlyAllows(root, work, tool, input, out);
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

test('a read-only session is refused every sign-in file the engine refuses the other AIs', async (t) => {
  connectStoreRoots({ dataRoots: () => [], profileDataRoots: () => [], externalDataRoots: () => [] });
  const [project, work] = [folder(t), folder(t)];
  const root = realpathSync.native(project);
  const allows = (path: string): Promise<boolean> => readOnlyAllows(root, work, 'Read', { file_path: path }, []);
  const file = (...names: string[]): string => {
    const path = join(root, ...names);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, '');
    return path;
  };
  const main = file('src', 'main.ts');
  assert.ok(await allows(main));
  assert.equal(await readOnlyAllows(root, work, 'Read', { file_path: main }, undefined), false, 'with no home folder known, nothing is read');
  for (const names of [['.git-credentials'], ['.npmrc'], ['packages', 'site', '.npmrc'], ['.claude.json'], ['AppData', 'Roaming', 'GitHub CLI', 'hosts.yml']]) {
    const path = file(...names);
    assert.equal(await allows(path), false, path);
  }
  // A sign-in folder moved by its variable, and a link with a harmless name to one.
  const moved = file('moved-codex', 'auth.json');
  symlinkSync(dirname(moved), join(root, 'notes'), 'junction');
  const before = process.env['CODEX_HOME'];
  t.after(() => {
    if (before === undefined) delete process.env['CODEX_HOME'];
    else process.env['CODEX_HOME'] = before;
  });
  process.env['CODEX_HOME'] = dirname(moved);
  assert.equal(await allows(moved), false);
  assert.equal(await allows(join(root, 'notes', 'auth.json')), false);
});

test("the sign-in folders of the home folder are kept out, and Faber's data", async (t) => {
  const home = folder(t);
  const real = realpathSync.native(home);
  const out = (await keptOut(home, 'C:\\data')) ?? [];
  for (const name of ['.claude', '.codex', '.gemini', '.ssh']) assert.ok(out.includes(join(real, name)), name);
  assert.ok(out.includes('C:\\data'));
  assert.equal(await keptOut(undefined, 'C:\\data'), undefined, 'nobody knows where the sign-ins are');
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
/** A relay closed with its test, also when that fails: an open port would keep this file running for good. */
const bridgeOf = async (t: TestContext, clock?: Timers): Promise<Bridge> => {
  const bridge = await bindBridge(clock);
  t.after(() => bridge.close());
  return bridge;
};
const closed = (socket: Socket): Promise<void> => new Promise((resolve) => void socket.resume().on('error', () => {}).once('close', () => resolve()));
const heardFrom = (socket: Socket): Promise<string> => new Promise((resolve) => socket.once('data', (data) => resolve(String(data))));

test('one connection that knows the secret gets in, once, with its first message', async (t) => {
  const bridge = await bridgeOf(t);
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

test('silence instead of a secret is cut after a second, and closing ends whoever is connected', async (t) => {
  const clock = heldClock();
  const bridge = await bridgeOf(t, clock);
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

test('silent connections neither delay the tool server nor cut it off', async (t) => {
  // The clock stands still: nobody is cut for its silence here.
  const bridge = await bridgeOf(t, heldClock());
  const silent = await Promise.all(Array.from({ length: 150 }, () => dial(bridge.port)));
  const client = await dial(bridge.port);
  client.write(`${bridge.secret}{"id":1}\n`);
  assert.deepEqual(await bridge.next(), { kind: 'request', message: { id: 1 } });
  await Promise.all(silent.map(closed));
  bridge.close();

  const flooded = await bridgeOf(t, heldClock());
  const first = await dial(flooded.port);
  const gone = closed(first);
  const crowd: Socket[] = [];
  // In small lots: Windows itself refuses what comes faster than a program accepts.
  while (crowd.length < 512) crowd.push(...(await Promise.all(Array.from({ length: 16 }, () => dial(flooded.port)))));
  await gone;
  crowd.at(-1)?.write(`${flooded.secret}{"id":2}\n`);
  assert.deepEqual(await flooded.next(), { kind: 'request', message: { id: 2 } }, 'the newest stays, the oldest went');
  flooded.close();
  crowd.forEach((socket) => socket.destroy());
});

test('what is not a message, or is too long to be one, ends the connection', async (t) => {
  for (const bytes of ['not json\n', Buffer.from([0x22, 0xff, 0x22, 0x0a]), `"${'x'.repeat(1024 * 1024)}"\n`]) {
    const bridge = await bridgeOf(t);
    const client = await dial(bridge.port);
    client.on('error', () => {});
    client.write(bridge.secret);
    client.write(bytes);
    assert.deepEqual(await bridge.next(), { kind: 'lost' });
  }
});

test("Faber's own program joins its streams to the relay", async (t) => {
  const bridge = await bridgeOf(t);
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

test('the tool server ends with its Faber though nobody reads its answers', async (t) => {
  const bridge = await bridgeOf(t);
  // An agy that stopped reading: what is written waits.
  const stdout = new Writable({ highWaterMark: 1, write: () => {} });
  const code = stdioMode([FLAG, String(bridge.port)], { env: () => bridge.secret, stdin: new PassThrough(), stdout });
  const words = 'x'.repeat(256 * 1024);
  for (let id = 0; id < 20; id++) while (!bridge.reply({ value: { id, words } })) await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setTimeout(resolve, 50));
  bridge.close();
  assert.equal(typeof (await code), 'number');
});

test('it is a tool server only when started as one, with a port and the secret', async () => {
  const world = (secret?: string): Loose => ({ env: () => secret, stdin: new PassThrough(), stdout: new PassThrough() });
  assert.equal(stdioMode([], world()), undefined);
  assert.equal(stdioMode(['open', FLAG], world()), undefined);
  for (const args of [[FLAG], [FLAG, 'x'], [FLAG, '70000'], [FLAG, '1', 'more'], [FLAG, '1']]) assert.equal(await stdioMode(args, world()), 1, String(args));
  assert.ok(validSecret('a0'.repeat(32)) && !validSecret('A0'.repeat(32)) && !validSecret('abc'));
});

// ------------------------------------------------------------------------------------------------------------- what is left over

test('the folders a killed Faber left go at the next start, and nothing else does', async (t) => {
  const [data, elsewhere] = [folder(t), folder(t)];
  await sweep(await leftovers(data));
  assert.deepEqual(readdirSync(data), [], 'nothing is made for somebody who never used it');
  const root = await agyFolder(data);
  const [temporary, tmp] = [await ownFolder(root, 'temporary'), await ownFolder(root, 'tmp')];
  // Faber 2.0's: one whose process is gone, and one whose number a program has now (this test's parent).
  const [old, used] = [join(root, 'tmp', '99999996-1766620800123456789'), join(root, 'tmp', `${process.ppid}-1766620800123456789`)];
  for (const one of [old, used, join(root, 'tmp', '99999996-12345')]) mkdirSync(one);
  const chat = join(temporary.path, 'antigravity-cli', 'conversations', 'chat.db');
  mkdirSync(dirname(chat), { recursive: true });
  writeFileSync(chat, 'private');
  // A link an agent made in its temp folder: the link goes, what it points at stays.
  writeFileSync(join(elsewhere, 'work.txt'), 'kept');
  symlinkSync(elsewhere, join(tmp.path, 'link'), 'junction');
  const kept = [join(root, 'profile', 'antigravity-cli', 'conversations', 'normal.db'), join(root, 'temporary', 'notes', 'a.txt'), join(root, 'tmp', '12-notes.txt')];
  for (const file of kept) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, 'kept');
  }
  await sweep(await leftovers(data));
  assert.ok(!existsSync(temporary.path) && !existsSync(tmp.path) && !existsSync(old));
  assert.ok(existsSync(used) && existsSync(join(root, 'tmp', '99999996-12345')), 'in use for all anyone knows, or no name of ours');
  for (const file of [...kept, join(elsewhere, 'work.txt')]) assert.equal(readFileSync(file, 'utf8'), 'kept', file);
});

test('a link in the place of those folders is never followed', async (t) => {
  const log = t.mock.method(console, 'error', () => {});
  const [data, elsewhere] = [folder(t), folder(t)];
  const theirs = join(elsewhere, '7-00000000-0000-4000-8000-000000000000');
  mkdirSync(theirs);
  symlinkSync(elsewhere, join(await agyFolder(data), 'temporary'), 'junction');
  await sweep(await leftovers(data));
  assert.ok(existsSync(theirs));
  assert.equal(log.mock.callCount(), 1);
});
