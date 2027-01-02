// What a view may show of its conversation's folder and of the web: which names, which grant, and never through a link, an
// older view or a folder that took the place of the one it was given in.
import assert from 'node:assert/strict';
import { linkSync, mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import test from 'node:test';
import { mediaWith, relativeName } from '../../../src/engine/media.ts';
import { CHUNK, type MediaError } from '../../../src/engine/media/kind.ts';
import { type Answer, fetchMedia, fetchWith, type Net, policy, realNet } from '../../../src/engine/media/web.ts';
import { systemClock } from '../../../src/lib/clock.ts';
import * as native from '../../../src/native/index.ts';
import { temporaryFolder } from '../temp.ts';

const root = temporaryFolder('media-grants');
let folders = 0;
const PNG = Buffer.from('\x89PNG\r\n\x1a\n', 'latin1');
const CALL = { outside: false, checkRevoked: () => {} };
const offline: Net = { resolve: async () => assert.fail('nothing is resolved'), send: async () => assert.fail('nothing is sent') };
const world = () => {
  const folder = join(root, `${(folders += 1)}`);
  mkdirSync(folder);
  writeFileSync(join(folder, 'picture.png'), PNG);
  const open = () => {
    const media = mediaWith({ native, clock: systemClock, conversations: { folder: async () => folder }, store: { settings: { now: () => ({}) } } } as never, offline);
    const call = <T>(name: 'media_enter' | 'media_grant' | 'media_leave' | 'media_release', args: object) => Promise.resolve(media.handlers[name]!(args as never, CALL)) as Promise<T>;
    return {
      enter: (id = 'first') => call<string>('media_enter', { id }),
      grant: (path = 'picture.png', id = 'first') => call<string>('media_grant', { id, path }),
      leave: (lease: string) => call('media_leave', { lease }),
      release: (lease: string, url: string) => call('media_release', { lease, url }),
      shows: async (grant: string) => {
        const said = await media.read(grant, null);
        return 'error' in said ? said.error : 'shown';
      },
    };
  };
  return { folder, open };
};

test('a name above the folder, absolute, with a drive or inside a sign-in folder is refused, and so are bytes of no kind', async () => {
  const w = world();
  for (const path of ['../picture.png', '/picture.png', '.CoDeX/picture.png', 'folder/../picture.png', 'C:/picture.png']) {
    assert.equal(relativeName(w.folder, path), undefined, path);
  }
  assert.equal(relativeName(w.folder, 'picture.png'), 'picture.png');
  writeFileSync(join(w.folder, 'wrong.png'), '<html>wrong bytes</html>');
  const media = w.open();
  await media.enter();
  await assert.rejects(media.grant('../picture.png'), { key: 'error.media.path' });
  await assert.rejects(media.grant('wrong.png'), { key: 'error.media.gone' });
});

test('a picture of another folder of this PC shows, and a protected folder or a link that took its place does not', { skip: process.platform !== 'win32' }, async () => {
  const w = world();
  const other = join(root, `other${folders}`);
  mkdirSync(join(other, '.codex'), { recursive: true });
  writeFileSync(join(other, 'shot.png'), PNG);
  writeFileSync(join(other, '.codex', 'shot.png'), PNG);
  const media = w.open();
  await media.enter();
  const written = join(other, 'shot.png').replaceAll('\\', '/');
  const grant = await media.grant(`/${written}`);
  assert.equal(await media.shows(grant), 'shown');
  assert.equal(await media.shows(await media.grant()), 'shown', "the conversation's own still show");
  await assert.rejects(media.grant(join(other, '.codex', 'shot.png')), { key: 'error.media.path' });
  await assert.rejects(media.grant('//server/share/shot.png'), { key: 'error.media.path' });
  // A plain-looking folder that leads into a protected one is judged where it leads.
  symlinkSync(join(other, '.codex'), join(other, 'plain'), 'junction');
  await assert.rejects(media.grant(join(other, 'plain', 'shot.png')), { key: 'error.media.path' });
  renameSync(other, `${other}-moved`);
  mkdirSync(other);
  writeFileSync(join(other, 'shot.png'), PNG);
  assert.notEqual(await media.shows(grant), 'shown', 'another folder took its place');
});

test('a second name for another file, swapped in after the first load, is not shown', async () => {
  const w = world();
  const media = w.open();
  await media.enter();
  const grant = await media.grant();
  assert.equal(await media.shows(grant), 'shown');
  const outside = join(root, `outside${folders}.png`);
  writeFileSync(outside, PNG);
  rmSync(join(w.folder, 'picture.png'));
  linkSync(outside, join(w.folder, 'picture.png'));
  assert.equal(await media.shows(grant), 'error.media.gone');
});

test('a grant ends with its view, is its own each time, and neither a new view nor a restart takes an older one', async () => {
  const w = world();
  const media = w.open();
  const view = await media.enter();
  const grant = await media.grant();
  await media.leave(view);
  assert.equal(await media.shows(grant), 'error.media.closed');
  const next = await media.enter();
  // Leaving the older view does not close the one on the screen.
  await media.leave(view);
  const [one, two] = [await media.grant(), await media.grant()];
  assert.notEqual(one, two);
  assert.deepEqual([await media.shows(grant), await media.shows(one), await media.shows(two)], ['error.media.closed', 'shown', 'shown']);
  await assert.rejects(media.grant('picture.png', 'other'), { key: 'error.media.closed' });
  await media.release(next, `faber-media://grant/${one}`);
  assert.deepEqual([await media.shows(one), await media.shows(two)], ['error.media.closed', 'shown']);
  const restarted = w.open();
  await restarted.enter();
  assert.equal(await restarted.shows(two), 'error.media.closed');
  assert.equal(await restarted.shows(await restarted.grant()), 'shown');
});

test('the conversation on the stage and the one beside it show their pictures at once, and each ends its own', async () => {
  const media = world().open();
  const [main, side] = [await media.enter(), await media.enter('side')];
  const [one, two] = [await media.grant(), await media.grant('picture.png', 'side')];
  assert.deepEqual([await media.shows(one), await media.shows(two)], ['shown', 'shown']);
  await media.leave(side);
  assert.deepEqual([await media.shows(one), await media.shows(two)], ['shown', 'error.media.closed']);
  await media.leave(main);
  assert.equal(await media.shows(one), 'error.media.closed');
  // A screen that never says it left keeps only the latest ones.
  for (const id of ['a', 'b', 'c', 'd', 'e']) await media.enter(id);
  await assert.rejects(media.grant('picture.png', 'a'), { key: 'error.media.closed' });
  assert.equal(await media.shows(await media.grant('picture.png', 'e')), 'shown');
});

test('a grant does not follow a folder that took the place of the one it was given in', async () => {
  const w = world();
  const media = w.open();
  await media.enter();
  const grant = await media.grant();
  renameSync(w.folder, `${w.folder}-old`);
  mkdirSync(w.folder);
  writeFileSync(join(w.folder, 'picture.png'), PNG);
  assert.equal(await media.shows(grant), 'error.media.gone');
});

const answer = (status: number, headers: Record<string, string>, body: Buffer): Answer => {
  let left: Buffer | null = body;
  return { status, header: (name) => headers[name], chunk: async () => ([left, (left = null)][0] ?? null), close: () => {} };
};
const check = (url: URL) => policy('live', [], url);
const public_ = async () => ['8.8.8.8'];

test('a third item of a gallery waits for a fetch slot instead of failing', async () => {
  const held: (() => void)[] = [];
  const net: Net = {
    resolve: public_,
    send: () => new Promise<Answer>((done) => held.push(() => done(answer(200, { 'content-length': String(PNG.length) }, PNG)))),
  };
  const all = [1, 2, 3].map((n) => fetchMedia(new URL(`https://p.invalid/${n}`), undefined, false, check, net));
  const turn = () => new Promise((done) => setImmediate(done));
  await turn();
  await turn();
  assert.equal(held.length, 2, 'two at a time');
  held[0]!();
  while (held.length < 3) await turn();
  held[1]!();
  held[2]!();
  assert.deepEqual((await Promise.all(all)).map((chunk) => chunk.type), ['image/png', 'image/png', 'image/png']);
});

test('an SVG whose comment is longer than what is looked at first comes whole', async () => {
  const svg = Buffer.from(`<!--${'a'.repeat(4096)}--><svg xmlns="http://www.w3.org/2000/svg"></svg>`);
  const net: Net = { resolve: public_, send: async () => answer(200, { 'content-length': String(svg.length) }, svg) };
  const chunk = await fetchWith(new URL('https://example.com/image'), undefined, false, check, net, new AbortController().signal);
  assert.deepEqual([chunk.type, svg.equals(chunk.bytes)], ['image/svg+xml', true]);
});

test('the first opening of a video takes one request for the bytes it serves', async () => {
  const file = Buffer.alloc(CHUNK);
  file.set([0x1a, 0x45, 0xdf, 0xa3]);
  file.write('\x42\x82\x84webm', 4, 'latin1');
  const asked: string[] = [];
  const net: Net = {
    resolve: public_,
    send: async (_, range) => (asked.push(range), answer(206, { 'content-range': `bytes 0-${CHUNK - 1}/${CHUNK + 1}` }, file)),
  };
  const chunk = await fetchWith(new URL('https://p.invalid/v'), 'bytes=0-', false, check, net, new AbortController().signal);
  assert.deepEqual(asked, [`bytes=0-${CHUNK - 1}`]);
  assert.deepEqual([chunk.type, file.equals(chunk.bytes), chunk.contentRange], ['video/webm', true, `bytes 0-${CHUNK - 1}/${CHUNK + 1}`]);
});

test('an https request speaks TLS from its first byte and takes no plain answer', async (t) => {
  const first: number[] = [];
  const server = createServer((connection) => {
    connection.once('data', (bytes) => {
      first.push((bytes as Buffer)[0]!);
      connection.end('HTTP/1.1 200 OK\r\nContent-Length: 8\r\n\r\n\x89PNG\r\n\x1a\n', 'latin1');
    });
    connection.on('error', () => {});
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => void server.close());
  const { port } = server.address() as { port: number };
  const sent = realNet('test').send({ url: new URL(`https://fixture.invalid:${port}/`), addresses: ['127.0.0.1'] }, 'bytes=0-4095', AbortSignal.timeout(5000));
  await assert.rejects(sent, (e: unknown) => (e as MediaError).key === 'error.media.webUnreachable');
  assert.deepEqual(first, [0x16]);
});
