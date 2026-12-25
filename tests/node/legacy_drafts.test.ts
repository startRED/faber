import assert from 'node:assert/strict';
import { closeSync, constants, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { browserClosed, databaseFolders, draftsOf, due, failedAgain, findSource, MARKER, type Move, moveFrom2, snapshot, sources } from '../../src/desktop/legacy_drafts.ts';

function profile(t: { after: (end: () => void) => void }) {
  const at = mkdtempSync(path.join(tmpdir(), 'faber-drafts-test-'));
  t.after(() => rmSync(at, { recursive: true, force: true }));
  const put = (root: string, file: string, text: string) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  return { at, put };
}

test('the profile 2.0 used is the one read, whichever Faber came before', async (t) => {
  const { at, put } = profile(t);
  const places = sources(path.join(at, 'data'), path.join(at, 'local'));
  assert.equal(await findSource(places), null);
  for (const place of [...places].reverse()) {
    put(place.root, 'Local Storage/leveldb/CURRENT', 'x');
    assert.deepEqual(await findSource(places), place);
  }
  assert.deepEqual(places.map((place) => place.origin), ['http://tauri.localhost', 'http://tauri.localhost', 'faber://app']);
});

test('nothing is read or marked while the old window is open, or in a start that was refused', { skip: process.platform !== 'win32' }, async (t) => {
  const { at, put } = profile(t);
  const move = { dataDir: path.join(at, 'data'), localAppData: path.join(at, 'local'), profile: path.join(at, 'new'), temp: at } as Move;
  const source = sources(move.dataDir, move.localAppData)[1]!;
  const lock = path.join(path.dirname(source.root), 'lockfile');
  put(source.root, 'Local Storage/leveldb/CURRENT', 'x');
  assert.equal(await moveFrom2(move, Promise.resolve(false)), 'later');
  assert.ok(!existsSync(path.join(move.profile, MARKER)), 'the next start moves them');
  assert.equal(await browserClosed(source, 0), true, 'no browser');
  // The copy an earlier start could not remove goes, though nothing is due any more.
  put(at, 'faber-draft-reader-x/1.log', 'copy');
  put(move.profile, MARKER, 'done');
  assert.equal(await moveFrom2(move), 'done');
  assert.ok(!existsSync(path.join(at, 'faber-draft-reader-x')));
  // As Chromium holds it: open, and shared with nobody.
  const held = openSync(lock, constants.O_RDWR | constants.O_CREAT | 0x1000_0000);
  assert.equal(await browserClosed(source, 200), false);
  const closed = browserClosed(source, 10_000);
  closeSync(held);
  assert.equal(await closed, true, 'a lock nobody holds is what a power cut leaves');
});

test('only the two stores are copied, without the lock, and the original stays', async (t) => {
  const { at, put } = profile(t);
  const [source, to] = [{ root: path.join(at, 'old'), origin: 'http://tauri.localhost' }, path.join(at, 'new')];
  assert.deepEqual(databaseFolders('faber://app'), ['faber_app_0.indexeddb.leveldb', 'faber_app_0.indexeddb.blob']);
  put(source.root, 'Local Storage/leveldb/LOCK', '');
  put(source.root, 'Local Storage/leveldb/1.log', 'drafts');
  put(source.root, 'IndexedDB/http_tauri.localhost_0.indexeddb.blob/1/00/2', 'picture');
  put(source.root, 'IndexedDB/https_site.test_0.indexeddb.leveldb/1.log', 'other');
  put(source.root, 'Cookies', 'secret');
  await snapshot(source, to);
  assert.equal(readFileSync(path.join(to, 'Local Storage/leveldb/1.log'), 'utf8'), 'drafts');
  assert.equal(readFileSync(path.join(to, 'IndexedDB/http_tauri.localhost_0.indexeddb.blob/1/00/2'), 'utf8'), 'picture');
  for (const gone of ['Cookies', 'Local Storage/leveldb/LOCK', 'IndexedDB/https_site.test_0.indexeddb.leveldb']) assert.ok(!existsSync(path.join(to, gone)), gone);
  assert.ok(existsSync(path.join(source.root, 'Local Storage/leveldb/LOCK')));
  await assert.rejects(snapshot(source, path.join(at, 'small'), 5), /size limit/);
});

test('a linked folder is refused', async (t) => {
  const { at, put } = profile(t);
  put(path.join(at, 'elsewhere'), 'leveldb/1.log', 'not ours');
  mkdirSync(path.join(at, 'old'));
  symlinkSync(path.join(at, 'elsewhere'), path.join(at, 'old', 'Local Storage'), 'junction');
  await assert.rejects(snapshot({ root: path.join(at, 'old'), origin: 'http://tauri.localhost' }, path.join(at, 'new')), /link/);
});

test('the move runs once, and a failing one three times', () => {
  assert.ok(due(null));
  assert.ok(!due('done') && !due('none'));
  assert.equal(failedAgain(null), 'failed 1');
  assert.ok(due('failed 1') && due(failedAgain('failed 1')) && !due(failedAgain('failed 2')));
});

test('unsent words of 1.0 come with their attachments, and one whose attachments are gone says so', () => {
  const bytes = { 'faber:blob': 'aGk=', type: 'image/png' };
  const record = { images: [{ name: 'a.png', mediaType: 'image/png', bytes }], files: [], inlined: ['x'] };
  const local: [string, string][] = [
    ['faber.unsent.chat', 'hello'], ['faber.unsent-attachments.chat', '1'], ['faber.unsent.sent', 'old'], ['faber.unsent-attachments.gone', '1'],
    ['faber.unsent.forgot', 'x'], ['faber.unsent-attachments.forgot', 'forget'], ['faber.place', '{"p":1}'],
  ];
  assert.deepEqual(draftsOf(local, new Map([['chat', record]]), ['sent']), {
    drafts: [{ key: 'chat', text: 'hello', attachments: { images: [{ name: 'a.png', mediaType: 'image/png', type: 'image/png', bytes: 'aGk=' }], files: [], inlined: ['x'] } }],
    place: '{"p":1}',
    incomplete: true,
    more: false,
  });
});
