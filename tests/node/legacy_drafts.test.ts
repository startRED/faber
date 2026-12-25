import assert from 'node:assert/strict';
import { closeSync, constants, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, symlinkSync, writeFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { browserClosed, databaseFolders, digestOf, type Draft, draftsFrom1, draftsOf, due, findSource, MARKER, meet, type Move, moveFrom2, seenOf, snapshot, sources, sweep } from '../../src/desktop/legacy_drafts.ts';

function profile(t: { after: (end: () => void) => void }) {
  const at = mkdtempSync(path.join(tmpdir(), 'faber-drafts-test-'));
  t.after(() => rmSync(at, { recursive: true, force: true }));
  const put = (root: string, file: string, text: string) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  return { at, put };
}

function pages(t: TestContext, hang?: 'reader' | 'writer', mark = ['faber.unsent-attachments.a', '1'], attached = false) {
  const { at, put } = profile(t);
  if (attached) put(at, `new/${MARKER}`, JSON.stringify({ storage: null, failed: 0, drafts: { a: digestOf({ text: 'hello', files: '{}' }) } }));
  put(at, 'webview/Local Storage/leveldb/CURRENT', 'draft');
  const closed: string[] = [];
  const written: string[] = [];
  const pending = Promise.withResolvers<void>();
  const old = { webRequest: { onBeforeRequest() {} }, protocol: { handle() {} }, async clearStorageData() {} };
  class BrowserWindow {
    readonly side: 'reader' | 'writer';
    constructor({ webPreferences }: { webPreferences: { session: unknown } }) {
      this.side = webPreferences.session === old ? 'reader' : 'writer';
    }
    async loadURL() {}
    destroy() { closed.push(this.side); }
    webContents = {
      executeJavaScript: async (script: string) => {
        if (this.side === 'writer') written.push(script);
        if (this.side === hang && (hang === 'reader' || script.includes('readwrite'))) {
          t.mock.timers.tick(hang === 'reader' ? 25_000 : 30_000);
          return pending.promise;
        }
        if (script.includes('Object.keys(localStorage)')) return {
          local: this.side === 'reader' ? [['faber.unsent.a', 'hello'], mark] : attached ? [['faber.unsent.a', 'hello'], ['faber.unsent-attachments.a', '1']] : [],
        };
        if (attached && this.side === 'writer' && script.includes('.get(key)')) return '{}';
        return script.includes('let written') ? 0 : undefined;
      },
    };
  }
  if (hang) t.mock.timers.enable({ apis: ['setTimeout'] });
  const move = {
    dataDir: at, localAppData: at, temp: at, profile: path.join(at, 'new'),
    electron: { BrowserWindow, session: { fromPath: () => old } }, into: { session: { flushStorageData() {} }, page: 'blank' },
  } as unknown as Move;
  return { move, closed, written, pending };
}

test('forgotten words stay deleted during the move', async (t) => {
  const { move, written } = pages(t, undefined, ['faber.unsent-attachments.a', 'forget']);
  assert.deepEqual(await moveFrom2(move), { local: 0, attachments: 0, failed: 0 });
  assert.ok(!written.some((script) => script.includes('hello')));
});

test('missing marked attachments leave a retry', async (t) => {
  const { move } = pages(t);
  assert.deepEqual(await moveFrom2(move), { local: 1, attachments: 0, failed: 1 });
  const seen = seenOf(readFileSync(path.join(move.profile, MARKER), 'utf8'))!;
  assert.ok(due(seen, seen.storage));
});

test('missing source files preserve imported attachments', async (t) => {
  const { move, written } = pages(t, undefined, undefined, true);
  assert.deepEqual(await moveFrom2(move), { local: 0, attachments: 0, failed: 1 });
  assert.ok(!written.some((script) => script.includes('readwrite')));
  const seen = seenOf(readFileSync(path.join(move.profile, MARKER), 'utf8'))!;
  assert.equal(seen.drafts['a'], digestOf({ text: 'hello', files: '{}' }));
});

test('attachment removal clears the marker before deletion', async (t) => {
  const { move, written } = pages(t, undefined, ['faber.unsent-attachments.a', '0'], true);
  assert.deepEqual(await moveFrom2(move), { local: 1, attachments: 0, failed: 0 });
  const clear = written.findIndex((script) => script.includes('localStorage.removeItem(mark)'));
  assert.ok(clear >= 0 && clear < written.findIndex((script) => script.includes('readwrite')));
});

test('timeout destroys the pending draft writer before returning', async (t) => {
  const { move, closed, written, pending } = pages(t, 'writer');
  assert.equal(await moveFrom2(move), 'failed');
  assert.deepEqual(closed.sort(), ['reader', 'writer']);
  pending.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(!written.some((script) => script.includes('localStorage.setItem')));
});

test('the 1.0 reader closes after 25 seconds', async (t) => {
  const { move, closed } = pages(t, 'reader');
  await assert.rejects(draftsFrom1(move, []), /timed out/);
  assert.deepEqual(closed, ['reader']);
});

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
  put(at, 'faber-draft-reader-aB3dE6/profile/1.log', 'copy');
  put(at, 'faber-draft-reader-aB3dE6/faber-made-this', '');
  utimesSync(path.join(at, 'faber-draft-reader-aB3dE6/faber-made-this'), 1_000, 1_000);
  put(at, 'faber-draft-reader-hElD12/profile/lockfile', '');
  put(at, 'faber-draft-reader-hElD12/faber-made-this', '');
  utimesSync(path.join(at, 'faber-draft-reader-hElD12/faber-made-this'), 1_000, 1_000);
  const open = openSync(path.join(at, 'faber-draft-reader-hElD12/profile/lockfile'), constants.O_RDWR | 0x1000_0000);
  put(at, 'faber-draft-reader-yOuNg1/faber-made-this', '');
  put(at, 'faber-draft-reader-backup/1.txt', 'mine');
  put(at, 'faber-draft-reader-notes/1.txt', 'mine');
  for (let i = 0; i < 3; i += 1) assert.equal(await moveFrom2(move), 'failed', 'there is no Electron here');
  assert.equal(await moveFrom2(move), 'done');
  assert.ok(!existsSync(path.join(at, 'faber-draft-reader-aB3dE6')));
  assert.ok(existsSync(path.join(at, 'faber-draft-reader-hElD12/faber-made-this')), 'what is held keeps its mark');
  closeSync(open);
  await sweep(at);
  assert.ok(!existsSync(path.join(at, 'faber-draft-reader-hElD12')), 'and goes once it is let go');
  assert.ok(existsSync(path.join(at, 'faber-draft-reader-notes/1.txt')), 'not a name this Faber gives');
  assert.ok(existsSync(path.join(at, 'faber-draft-reader-backup/1.txt')), 'the name fits, but Faber did not make it');
  assert.ok(existsSync(path.join(at, 'faber-draft-reader-yOuNg1')), 'another Faber may be reading it');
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

test('a move is due once for each state of the old storage, and three times when it fails', async (t) => {
  const { at, put } = profile(t);
  assert.ok(due(null, null) && due(seenOf('done'), null));
  const seen = (storage: string | null, failed: number) => seenOf(JSON.stringify({ storage, drafts: {}, failed }));
  assert.ok(!due(seen('a', 0), 'a') && !due(seen(null, 0), null));
  assert.ok(due(seen('a', 0), 'b') && due(seen(null, 0), 'a') && due(seen('a', 3), 'b'));
  assert.ok(due(seen('a', 1), 'a') && due(seen('a', 2), 'a') && !due(seen('a', 3), 'a'));
  // A person with no 2.0, who then goes back to one and types there.
  const move = { dataDir: path.join(at, 'data'), localAppData: path.join(at, 'local'), profile: path.join(at, 'new'), temp: at } as Move;
  assert.equal(await moveFrom2(move), 'none');
  assert.equal(await moveFrom2(move), 'done');
  const source = sources(move.dataDir, move.localAppData)[1]!;
  put(source.root, 'Local Storage/leveldb/1.log', 'x');
  assert.equal(await moveFrom2(move, Promise.resolve(false)), 'later');
  for (let i = 0; i < 3; i += 1) await moveFrom2(move);
  assert.equal(await moveFrom2(move), 'done');
  put(source.root, 'Local Storage/leveldb/1.log', 'x and more');
  assert.equal(await moveFrom2(move, Promise.resolve(false)), 'later', 'it changed');
});

test('a draft changed only in 2.0 comes over, one sent here does not come back, and two changed ones both stay', () => {
  const draft = (text: string | null, files: string | null = null): Draft => ({ text, files });
  const last = digestOf(draft('first', 'picture'));
  assert.deepEqual(meet(draft('first'), draft(null)), draft('first'), 'the first move');
  assert.equal(meet(draft('first', 'picture'), draft(null), last), null, 'sent here');
  assert.equal(meet(draft('first', 'picture'), draft('rewritten'), last), null);
  assert.deepEqual(meet(draft('first and more'), draft('first', 'picture'), last), draft('first and more'), 'untouched here');
  assert.deepEqual(meet(draft('typed there'), draft(null), last), draft('typed there'), 'sent here, then typed again there');
  assert.deepEqual(meet(draft('there', 'theirs'), draft('here', 'ours'), last), draft('here\n\nthere', 'ours'));
  assert.deepEqual(meet(draft('here', 'theirs'), draft('here, longer'), last), draft('here, longer', 'theirs'));
  assert.equal(meet(draft(null), draft('here'), last), null, 'sent there');
});

test('words that came without their picture come only once, and the picture follows when it can be read', () => {
  const draft = (text: string | null, files: string | null = null): Draft => ({ text, files });
  const [words, whole, last] = [draft('words'), draft('words', 'picture'), digestOf(draft('words'))];
  for (const ours of [draft(null), draft('rewritten')]) {
    assert.equal(meet(words, ours, last), null, 'still unreadable');
    assert.deepEqual(meet(whole, ours, last), { ...ours, files: 'picture' });
  }
  assert.deepEqual(meet(whole, words, last), whole, 'untouched here');
  assert.equal(meet(whole, draft('rewritten', 'ours'), last), null);
});

test('unsent words of 1.0 come with their attachments, and one whose attachments are gone says so', async () => {
  const bytes = { 'faber:blob': 'aGk=', type: 'image/png' };
  const record = { images: [{ name: 'a.png', mediaType: 'image/png', bytes }], files: [], inlined: ['x'] };
  const local: [string, string][] = [
    ['faber.unsent.chat', 'hello'], ['faber.unsent-attachments.chat', '1'], ['faber.unsent.sent', 'old'], ['faber.unsent-attachments.gone', '1'],
    ['faber.unsent.forgot', 'x'], ['faber.unsent-attachments.forgot', 'forget'], ['faber.place', '{"p":1}'],
  ];
  assert.deepEqual(await draftsOf(local, async (script) => script.includes('"chat"') ? { size: 64, record } : undefined, ['sent']), {
    drafts: [{ key: 'chat', text: 'hello', attachments: { images: [{ name: 'a.png', mediaType: 'image/png', type: 'image/png', bytes: 'aGk=' }], files: [], inlined: ['x'] } }],
    place: '{"p":1}',
    incomplete: true,
    more: false,
  });
});

test('both pending import markers hide partial drafts', async (t) => {
  for (const kind of ['tauri', 'legacy']) {
    const mark: [string, string] = [`faber.${kind}-drafts-imported.a`, 'pending'];
    const { move, written } = pages(t, undefined, mark);
    assert.deepEqual(await moveFrom2(move), { local: 0, attachments: 0, failed: 0 });
    assert.ok(!written.some((script) => script.includes('hello')));
    assert.deepEqual(await draftsOf([['faber.unsent.a', 'half'], mark], async () => assert.fail(), []),
      { drafts: [], place: null, incomplete: true, more: false });
  }
});

test('only unfinished attachments are read and a failure leaves the next draft', async () => {
  const reads: string[] = [];
  const batch = await draftsOf([['faber.unsent-attachments.a', '1'], ['faber.unsent-attachments.b', '1'], ['faber.unsent.c', 'ok']], async (script) => {
    reads.push(script);
    throw new Error('unreadable');
  }, ['a']);
  assert.equal(reads.length, 1);
  assert.match(reads[0]!, /"b"/);
  assert.deepEqual(batch, { drafts: [{ key: 'c', text: 'ok', attachments: undefined }], place: null, incomplete: true, more: false });
});

test('legacy batches stop at 256 fields or 24 MiB and bound the saved place', async () => {
  const local = Array.from({ length: 257 }, (_, i): [string, string] => [`faber.unsent.${i}`, 'x']);
  const batch = await draftsOf([...local, ['faber.place', 'x'.repeat(4097)]], async () => assert.fail(), []);
  assert.deepEqual([batch.drafts.length, batch.more, batch.place], [256, true, null]);
  const sized = await draftsOf([['faber.unsent.a', 'x'], ['faber.unsent-attachments.b', '1']], async () => ({ size: 24 * 1024 * 1024 - 4 }), []);
  assert.deepEqual(sized, { drafts: [{ key: 'a', text: 'x', attachments: undefined }], place: null, incomplete: false, more: true });
});
