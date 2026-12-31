// What a point saves and leaves out, and what stays on the disk when a step of it is cut.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { closeSync, existsSync, ftruncateSync, linkSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync, writeSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import type { ProtectedRoot } from '../../../../src/native/index.ts';
import { historyCalls } from '../../../../src/engine/rewind/calls.ts';
import { FILE_LIMIT, RETENTION } from '../../../../src/projects/rewind/budget.ts';
import { journalTexts, newPool, type Point, pointText, readPoint, recordsWith } from '../../../../src/projects/rewind/records.ts';
import { decode, encode } from '../../../../src/shared/codec/json.ts';
import { rewindJournal, rewindSavedPoint } from '../../../../src/shared/codec/projects.ts';
import { type Between, during } from './cuts.ts';
import { CONVERSATION, Desk, emptySaved, json, key, message, newFolder } from './support.ts';

type Captured = Awaited<ReturnType<ProtectedRoot['openCaptured']>>;
/** Not every volume keeps the journal that gives a file its token; there everything is read again. This one gives them all. */
const tokens: Between = async (name, real, asked) => {
  const found = await real(...asked);
  if (name !== 'openCaptured') return found;
  const captured = found as Captured;
  return { ...captured, token: captured.token ?? captured.fingerprint };
};
test('only unchanged files that were checked are reused, and never after a restart', () => during(tokens, async () => {
  const s = await Desk.start();
  s.write('source', 'original');
  s.git.names = ['source'];
  await s.capture('first', 1);
  s.history.resetWork();
  await s.seal(2);
  assert.deepEqual([s.history.work.filesReused, s.history.work.filesRead, s.history.work.objectFlushes], [1, 0, 0], 'an unchanged project only publishes its record');

  const { atime, mtime } = statSync(s.path('source'));
  const file = openSync(s.path('source'), 'r+');
  writeSync(file, 'changed!');
  closeSync(file);
  utimesSync(s.path('source'), atime, mtime);
  s.history.resetWork();
  await s.capture('second', 3);
  assert.deepEqual([s.history.work.filesRead, s.history.work.filesReused], [1, 0], 'an edit of the same size with its old time put back is read');
  await s.seal(4);
  await s.reopen(5);
  s.history.resetWork();
  await s.capture('third', 6);
  assert.deepEqual([s.history.work.filesRead, s.history.work.filesReused], [1, 0]);
  await s.seal(7);

  // A file that got a second name is refused before anything is reused.
  linkSync(s.path('source'), s.path('alias'));
  s.history.resetWork();
  const { coverage } = await s.capture('fourth', 8);
  assert.deepEqual([coverage.saved, coverage.incomplete, s.history.work.filesRead, s.history.work.filesReused], [0, true, 0, 0]);
}));

test('a folder read ahead costs its first point only what changed since, and what was read stays while it may be needed', () => during(tokens, async () => {
  const s = await Desk.start();
  for (const name of ['kept', 'edited', 'gone']) s.write(name, name);
  s.git.names = ['kept', 'edited', 'gone'];
  await s.history.prime(s.folder);
  assert.deepEqual(s.history.list(CONVERSATION), [], 'it is no point');
  assert.ok(s.packs().length > 0);
  await s.history.cleanupKnown(2);
  assert.ok(s.packs().length > 0, 'a cleanup meanwhile leaves it');
  s.write('edited', 'edited by a checkout');
  s.write('new', 'new');
  rmSync(s.path('gone'));
  s.git.names = ['kept', 'edited', 'gone', 'new'];
  s.history.resetWork();
  const { coverage } = await s.capture('first', 3);
  assert.deepEqual([s.history.work.filesReused, s.history.work.filesRead, coverage.saved, coverage.incomplete], [1, 2, 3, false]);
  // The point itself has all of it from now on, also after a restart.
  for (const name of ['kept', 'edited', 'new']) s.write(name, 'by the turn');
  await s.seal(4);
  await s.reopen(5);
  await s.restore('first', 'files', 6);
  assert.deepEqual(['kept', 'edited', 'new'].map((name) => readFileSync(s.path(name), 'utf8')), ['kept', 'edited by a checkout', 'new']);
}));

test('what was read of a folder nobody worked in goes with the next cleanup', async () => {
  const s = await Desk.start();
  s.write('source', 'original');
  s.git.names = ['source'];
  await s.history.prime(s.folder);
  s.history.unprime(s.folder);
  await s.history.cleanupKnown(2);
  assert.deepEqual(s.packs(), []);
});

test('a copy given up while a turn is being closed takes nothing from that turn, and reading ahead never takes long', async () => {
  const s = await Desk.start();
  const calls = historyCalls(s.history);
  s.write('source', 'before');
  s.git.names = ['source'];
  const ready = newFolder('ready');
  writeFileSync(join(ready, 'source'), 'a copy');
  await calls.prime(ready);
  const left = s.git.calls.map(({ deadline }) => deadline! - performance.now());
  assert.ok(left.length > 0 && left.every((ms) => ms <= 3_000), 'a turn that waits for it has 10 seconds');
  await s.capture('first', 1);
  s.write('source', 'by the turn');
  const scanned = await calls.scan({ root: s.folder, at: 2, writers: [], cursors: [] });
  assert.equal(scanned.ready, true);
  calls.unprime(ready);
  const { failed } = await calls.publish(3);
  assert.equal(failed, undefined);
  await s.reopen(4);
  const packs = readdirSync(join(s.data, 'rewind'), { recursive: true }).filter((name) => String(name).endsWith('.pack'));
  assert.equal(packs.length, 2, 'what the turn began with and what it left; the copy went');
  await s.restore('first', 'files', 5);
  assert.equal(readFileSync(s.path('source'), 'utf8'), 'before');
});

test('a pack that no point names yet is removed at the next start', async () => {
  const s = await Desk.start();
  s.write('source', 'original bytes');
  s.git.names = ['source'];
  await s.capture('first', 1);
  await s.seal(2);
  const kept = s.packs();
  assert.ok(kept.length > 0);
  // The record cannot be written after the pack was: its folder is a file now.
  const [points, held] = [join(s.store, 'points'), join(s.store, 'held-points')];
  renameSync(points, held);
  writeFileSync(points, 'this is no folder');
  s.write('source', 'different bytes');
  s.history.resetWork();
  await assert.rejects(s.capture('second', 3));
  assert.equal(s.history.work.objectFlushes, 1, 'the pack was durable before the record failed');
  assert.equal(s.history.list(CONVERSATION).length, 1);
  assert.ok(s.packs().length > kept.length);
  rmSync(points);
  renameSync(held, points);
  await s.reopen(4);
  assert.equal(s.history.list(CONVERSATION).length, 1);
  assert.deepEqual(s.packs(), kept);
  assert.equal(s.read('source'), 'different bytes');
});

test('sign-ins, repositories inside the project, hard links and links are left out, whatever the names say', async () => {
  const s = await Desk.start();
  for (const path of ['safe', '.codex/auth.json', '.claude/token', '.env', '.git/config', 'nested/.git/config', 'nested/source', 'ignored']) s.write(path, 'private marker');
  linkSync(s.path('safe'), s.path('hardlink'));
  s.write('ordinary', 'safe source');
  s.write('directory/file', 'not listed');
  const outside = newFolder('outside');
  writeFileSync(join(outside, 'theirs'), 'not of this project');
  symlinkSync(outside, s.path('junction'), 'junction');
  s.git.names = ['ordinary', 'hardlink', 'directory', '.codex/auth.json', '.claude/token', '.env', '.git/config', 'nested/source', '../outside', 'junction', 'junction/theirs'];
  const { coverage } = await s.capture('m1', 1);
  assert.equal(coverage.saved, 1);
  // Folders, links and secret names are no gap; what may be the person's own file but cannot be saved is one.
  assert.deepEqual([coverage.skipped, coverage.incomplete], [2, true]);
  const { before } = json(join(s.store, 'points', readdirSync(join(s.store, 'points'))[0] as string));
  assert.deepEqual(Object.keys(before.files), ['ordinary']);
  assert.deepEqual(before.skipped, ['hardlink', 'junction/theirs']);
  assert.ok(!readFileSync(join(s.store, 'objects/pack', s.packs().find((name) => name.endsWith('.pack')) as string), 'latin1').includes('private marker'));
});

test('files that go by the names of keys are left out too, and what an older point holds of one can still go back', async () => {
  const s = await Desk.start();
  const keys = ['.netrc', 'keys/id_rsa', 'app.keystore', 'App.JKS', 'me.ppk', 'service-account.json', 'service-account-prod.json', 'secrets.yaml', 'prod.tfvars'];
  const plain = ['id_rsa.pub', 'keystore.ts', 'secrets.ts', 'account.json'];
  for (const name of [...keys, ...plain]) s.write(name, 'private marker');
  s.git.names = [...keys, ...plain];
  const { id, coverage } = await s.capture('m1', 1);
  const path = join(s.store, 'points', `${id}.json`);
  assert.deepEqual([Object.keys(json(path).before.files), coverage.saved], [[...plain].sort(), plain.length]);
  s.write('account.json', 'after');
  await s.seal(2);
  // As a version of Faber that kept these files wrote it.
  const older = json(path);
  for (const side of [older.before, older.after]) {
    side.files['secrets.yaml'] = side.files['account.json'];
    side.excluded = side.excluded.filter((name: string) => name !== 'secrets.yaml');
    delete side.files['account.json'];
  }
  writeFileSync(path, JSON.stringify(older));
  s.write('secrets.yaml', 'after');
  await s.reopen(3);
  assert.deepEqual((await s.restore('m1', 'files', 4)).restored, ['secrets.yaml']);
  assert.equal(s.read('secrets.yaml'), 'private marker');
});

test('big files are not held open while others are read: another program has to be able to save them', async () => {
  const s = await Desk.start();
  s.git.names = Array.from({ length: 40 }, (_, i) => `big${String(i).padStart(2, '0')}`);
  for (const name of s.git.names) s.write(name, Buffer.alloc(300 * 1024, name));
  let open = 0;
  const others: number[] = [];
  const counted: Between = async (name, real, asked) => {
    const captured = await real(...asked);
    if (name !== 'openCaptured') return captured;
    const { file } = captured as Captured;
    const [read, close] = [file.readStable.bind(file), file.close.bind(file)];
    open++;
    file.readStable = async (...args) => {
      const bytes = await read(...args);
      others.push(open - 1);
      return bytes;
    };
    file.close = () => {
      open--;
      close();
    };
    return captured;
  };
  const { coverage } = await during(counted, () => s.capture('m1', 1));
  assert.deepEqual([coverage.saved, coverage.incomplete, others.length, open], [40, false, 40, 0]);
  // The next ones may be looked at in that moment, but none waits open for its turn.
  assert.ok(Math.min(...others.slice(16, 24)) <= 2, `${others.join(' ')}`);
});

test('a file that is too large makes the point partial, and a listing that fails is an error', async () => {
  const s = await Desk.start();
  s.write('safe', 'before');
  const large = openSync(s.path('large'), 'w');
  ftruncateSync(large, FILE_LIMIT + 1);
  closeSync(large);
  s.git.names = ['safe', 'large'];
  const { coverage } = await s.capture('m1', 1);
  assert.deepEqual([coverage.saved, coverage.skipped, coverage.incomplete], [1, 1, true]);
  s.git.fail = true;
  await assert.rejects(s.capture('m1', 2));
  assert.equal(s.read('safe'), 'before');
});

test('a folder that is no repository is listed through the history\'s own, and gets none', async () => {
  const s = await Desk.start();
  s.write('safe', 'before');
  s.git.names = ['safe'];
  s.git.noRepository = true;
  assert.equal((await s.capture('m1', 1)).coverage.saved, 1);
  const own = s.git.calls.flatMap((call) => call.args).find((arg) => arg.startsWith('--git-dir='))?.slice('--git-dir='.length) ?? '';
  assert.equal(dirname(own), join(s.data, 'rewind'));
  assert.ok(!s.has('.git'));
});

test('a hundred open points refuse another capture instead of passing the limit', async () => {
  const s = await Desk.start();
  for (let at = 1; at <= 100; at++) await s.capture(`m${at}`, at);
  assert.equal(s.history.list(CONVERSATION).length, 100);
  await assert.rejects(s.capture('overflow', 101), key('budget'));
  assert.equal(s.history.list(CONVERSATION).length, 100);
});

test('open points and restores to finish are kept however old, and names of others are left alone', async () => {
  const s = await Desk.start();
  s.write('file', 'before');
  s.git.names = ['file'];
  await s.capture('m1', 1);
  writeFileSync(join(s.data, 'rewind/keep-user-file'), 'keep');
  await s.history.cleanup(RETENTION + 2);
  assert.equal(s.history.list(CONVERSATION).length, 1);
  s.write('file', 'after');
  await s.seal(2);
  const restored = await s.restore('m1', 'both', 3);
  await s.history.cleanup(RETENTION + 4);
  assert.ok(s.history.recoveryFor(CONVERSATION), 'a restore to finish never expires');
  assert.equal(s.history.list(CONVERSATION).length, 1);
  await s.history.acknowledge(restored.id);
  await s.history.cleanup(RETENTION + 5);
  assert.deepEqual(s.history.list(CONVERSATION), []);
  assert.equal(readFileSync(join(s.data, 'rewind/keep-user-file'), 'utf8'), 'keep');
});

test('a record that names a path of the repository itself is never used, and the others still serve', async () => {
  for (const [kind, named] of [['points', '.git/config'], ['journals', '.git/config'], ['points', 'sub/.git/hooks/pre-commit'], ['journals', '.git/hooks/pre-commit']] as const) {
    const s = await Desk.start();
    s.write('file', 'before');
    s.git.names = ['file'];
    await s.capture('m1', 1);
    s.write('file', 'after');
    await s.seal(2);
    await s.restore('m1', 'both', 3);
    const [name] = readdirSync(join(s.store, kind)).filter((entry) => entry.endsWith('.json')) as [string];
    const saved = join(s.store, kind, name);
    const record = json(saved);
    if (kind === 'points') record.before.absent.push(named);
    else record.operations[0].path = named;
    writeFileSync(saved, JSON.stringify(record));
    await s.reopen(4);
    assert.equal(s.history[kind].size, 0);
    assert.equal(s.history[kind === 'points' ? 'journals' : 'points'].size, 1);
    assert.deepEqual(s.history.brokenRoots(), kind === 'journals' ? [s.folder] : []);
  }
});

test('a record that is damaged, or under another name than its own, is set aside with all its folder keeps', async () => {
  const s = await Desk.start();
  s.git.names = ['file'];
  for (const [at, text] of ['one', 'two'].entries()) {
    s.write('file', text);
    await s.capture(`m${at + 1}`, 10 * at + 1);
    s.write('file', `${text}, then the turn`);
    await s.seal(10 * at + 2);
  }
  const points = join(s.store, 'points');
  const packs = () => readdirSync(join(s.store, 'objects/pack')).sort();
  const name = `${s.history.list(CONVERSATION)[0]?.id}.json`;
  const [text, kept] = [readFileSync(join(points, name), 'utf8'), packs()];
  for (const [other, bytes] of [[name, text.slice(0, -3)], ['c4718dc3-5227-43ef-a205-868144f79dca.json', text]] as const) {
    rmSync(join(points, name), { force: true });
    writeFileSync(join(points, other), bytes);
    await s.reopen(30);
    assert.deepEqual(s.history.list(CONVERSATION).map(({ messageId }) => messageId), ['m2'], 'the other point serves');
    assert.equal((await s.history.previewRestore(s.request('m2', 'files'))).conflicts, 0);
    assert.deepEqual([readFileSync(join(points, other), 'utf8'), packs()], [bytes, kept], 'nothing it may need is removed');
    rmSync(join(points, other));
  }
  writeFileSync(join(points, name), text);
  assert.equal((await s.reopen(31)).list(CONVERSATION).length, 2);
});

test('a damaged record goes when it is as old as any other that goes, and what only it needed with it', async () => {
  const s = await Desk.start();
  s.git.names = ['file'];
  s.write('file', 'before');
  await s.capture('m1', 1);
  s.write('file', 'after');
  await s.seal(2);
  const path = join(s.store, 'points', `${s.history.list(CONVERSATION)[0]?.id}.json`);
  writeFileSync(path, '{');
  await s.reopen(Date.now());
  assert.equal(readFileSync(path, 'utf8'), '{');
  await s.reopen(Date.now() + 31 * 24 * 3600 * 1000);
  assert.deepEqual([existsSync(path), readdirSync(join(s.store, 'objects/pack'))], [false, []]);
});

test('a folder of the history that a cut left half made does not close it', async () => {
  const s = await Desk.start();
  mkdirSync(join(s.data, 'rewind', 'a'.repeat(64)));
  await s.reopen(2);
  s.git.names = ['file'];
  s.write('file', 'before');
  assert.equal((await s.capture('m1', 3)).coverage.saved, 1);
});

test('names that are no text, or look like numbers or parts of an object, are kept apart', async () => {
  const s = await Desk.start();
  s.git.names = ['b', '7', '10', '__proto__', 'constructor', 'Zz', 'é'];
  for (const name of s.git.names) s.write(name, `of ${name}`);
  await s.capture('m1', 1);
  const [name] = readdirSync(join(s.store, 'points')) as [string];
  const text = readFileSync(join(s.store, 'points', name), 'utf8');
  const order = [...text.matchAll(/"([^"]+)":\{"oid"/g)].map((match) => match[1]);
  assert.deepEqual(order, ['10', '7', 'Zz', '__proto__', 'b', 'constructor', 'é'], 'in the order of their bytes, as Rust writes them');
  for (const file of s.git.names) s.write(file, 'after');
  await s.seal(2);
  await s.reopen(3);
  const preview = await s.history.previewRestore(s.request('m1', 'files'));
  assert.equal(preview.replacements, 7);
});

test('points and journals are the text the shared format writes', async () => {
  const s = await Desk.start();
  s.write('a', 'before');
  s.write('b/c', 'before');
  s.git.names = ['a', 'b/c', 'gone'];
  s.git.ignored = ['node_modules/'];
  await s.capture('m1', 1);
  s.write('a', 'after');
  await s.seal(2);
  await s.restore('m1', 'both', 3);
  const own = recordsWith();
  const read = (kind: string): string => readFileSync(join(s.store, kind, readdirSync(join(s.store, kind))[0] as string), 'utf8');
  const [point, journal] = [read('points'), read('journals')];
  assert.equal(encode(rewindSavedPoint, decode(rewindSavedPoint, point)), point);
  assert.equal(encode(own.point, decode(own.point, point)), point);
  assert.equal(encode(rewindJournal, decode(rewindJournal, journal)), journal);
  assert.equal(encode(own.journal, decode(own.journal, journal)), journal);
});
test('a point is written and read with each protection once, and its text and what it says stay the same', async () => {
  const s = await Desk.start();
  s.write('a', 'before');
  s.git.names = ['a'];
  await s.capture('m1', 1);
  const own = recordsWith();
  const file = join(s.store, 'points', readdirSync(join(s.store, 'points'))[0] as string);
  const point = decode(own.point, readFileSync(file, 'utf8'));
  const image = point.before.files.get('a');
  assert.ok(image);
  const as = (protection: string, identity = image.identity) => ({ ...image, protection, identity });
  const files = new Map([
    ['a', as('\x01\xff\0')], ['b', as('\x01\xff\0')], ['c', as('')], ['d', as('\x01\xff')], ['e', as('\x01\xff\0')], ['é "protection":[1]', as('\x02')],
    // The names of what comes after the files, and one a list of numbers would sort first.
    ['saved', as('\x03')], ['protection', as('\x03')], ['z', as('\x01\xff\0')],
  ]);
  const talk = { ...point.saved, summary: 'a "protection":[1,2],"saved":{ in words' };
  for (const over of [{}, { after: { ...point.before, files: new Map([['7', as('\x05')], ['8', as('\x05')]]) } }]) {
    const whole: Point = { ...point, before: { ...point.before, files }, saved: talk, ...over };
    const text = encode(own.point, whole);
    assert.equal(pointText(whole), text);
    assert.deepEqual(readPoint(Buffer.from(text), newPool()), decode(own.point, text));
    // A later Faber may keep more beside the files; what is no protection of theirs is left alone.
    const later = '{"later":{"protection":[1,2],"saved":{"protection":[1,2]}},';
    for (const more of [text.replace(',"saved":{', `,"saved":${later}`), text.replace(',"saved":{', `,"saved" : ${later}`), text.replace('"info":{', '"info":{"protection":["x"],'), text.replace('"info":{', '"info":{"protection":[1,2],')]) {
      assert.deepEqual(readPoint(Buffer.from(more), newPool()), decode(own.point, more));
    }
  }
  // The last one is much shorter than the one before, with less than that one left of the file; and none is like another.
  const long = 'x'.repeat(5_000);
  const many = new Map(Array.from({ length: 300 }, (_, i) => [`f${i}`, as(`${i}`)]));
  for (const other of [new Map([['a', as(long)], ['b', as('\x01')]]), new Map([['a', as('\x01')], ['b', as(long)]]), many]) {
    const whole: Point = { ...point, before: { ...point.before, files: other } };
    const text = encode(own.point, whole);
    assert.equal(pointText(whole), text);
    assert.deepEqual(readPoint(Buffer.from(text), newPool()), decode(own.point, text));
  }
  const text = encode(own.point, { ...point, before: { ...point.before, files } });
  for (const bad of [text.slice(0, text.indexOf('"protection":[') + 16), text.slice(0, -9), text.replace('[1,255,0]', '[1,256,0]'), text.replace('[1,255,0]', '"x"'), text.replaceAll('[1,255,0]', '[1,[2],0]'), '']) {
    assert.throws(() => readPoint(Buffer.from(bad), newPool()), bad.slice(-40));
  }
  assert.throws(() => readPoint(Buffer.from([0x7b, 0xff, 0x7d]), newPool()));
});
test('a journal written step by step is the text of the shared format, and an unchanged version is made into text once', async () => {
  const s = await Desk.start();
  s.write('a', 'before');
  s.git.names = ['a', 'gone'];
  await s.capture('m1', 1);
  s.write('a', 'after');
  s.write('gone', 'new');
  await s.seal(2);
  const { id } = await s.restore('m1', 'both', 3);
  const own = recordsWith();
  const journal = decode(own.journal, readFileSync(join(s.store, 'journals', `${id}.json`), 'utf8'));
  const [operation] = journal.operations;
  assert.ok(operation?.before && journal.operations.length === 2);
  let made = 0;
  const { protection, ...rest } = operation.before;
  operation.before = Object.defineProperty({ ...rest, protection }, 'protection', { enumerable: true, get: () => (made++, protection) });
  const expected = structuredClone(journal);
  const text = journalTexts(own);
  made = 0;
  const steps: ((one: typeof journal) => void)[] = [
    () => {},
    (one) => void (one.operations[0]!.applied = false),
    (one) => void (one.operations[0]!.temporary = { path: 'q "\u2028\ud800é', identity: null }),
    (one) => void (one.operations[1]!.displaced = { path: '7', identity: '\0\xff' }),
    (one) => void one.retained.push(['__proto__', { oid: 'f'.repeat(64), bytes: 0, protection: '', identity: '\x01', offset: 7, pack: 'e'.repeat(64) }]),
    (one) => void (one.before = { ...one.before, summary: 'sum', messages: [message('é"', { text: '\ud800\n' })] }),
    (one) => void Object.assign(one, { point: null, message_id: null, mode: null, operations: [], partial: true, files_done: true }),
  ];
  for (const step of steps) {
    step(journal);
    step(expected);
    assert.equal(text(journal), encode(own.journal, expected));
  }
  assert.equal(made, 1);
});

test('the turn of the AI\'s own session goes on the point only for the session that was there before', async () => {
  const s = await Desk.start();
  s.saved = { ...emptySaved(), sessions: { codex: 'thread' } };
  await s.capture('m1', 1);
  s.history.turnCursor(CONVERSATION, 'turn-m1', { entry: 'e', turn: 'native-turn' }, 'thread');
  await s.seal(2);
  await s.capture('m2', 3);
  s.history.turnCursor(CONVERSATION, 'turn-m2', { entry: null, turn: 'other-turn' }, 'another thread');
  await s.seal(4);
  await s.reopen(5);
  const [first, second] = s.history.list(CONVERSATION);
  assert.deepEqual([first?.sealed, first?.cursor, second?.cursor.turn], [true, { entry: 'e', turn: 'native-turn' }, 'other-turn']);
  const natives = readdirSync(join(s.store, 'points')).map((name) => json(join(s.store, 'points', name))).sort((a, b) => a.sequence - b.sequence).map((point) => point.saved.native);
  assert.deepEqual(natives, [{ thread: 'thread', before_turn: 'native-turn' }, undefined]);
});

test('a link to a folder above it, where git goes round for ever, does not keep a message from being saved', async () => {
  const s = await Desk.start();
  s.write('src/[a] b/one', 'before');
  symlinkSync(s.folder, s.path('src/[a] b/up'), 'junction');
  s.git.names = ['src/[a] b/one'];
  s.git.prefix = 'apps/mine/\n';
  s.git.lostWithout = '--exclude=/apps/mine/src/\\[a] b/up/';
  assert.deepEqual((await s.capture('m1', 1)).coverage, { saved: 1, skipped: 0, unavailable: false, incomplete: false });
  s.write('src/[a] b/one', 'after');
  // From now on git is asked without the link at once, for as long as it is one.
  const from = performance.now();
  await s.seal(2);
  assert.ok(performance.now() - from < 1_900);
  assert.equal((await s.restore('m1', 'both', 3)).restored.length, 1);
  assert.equal(s.read('src/[a] b/one'), 'before');
  rmSync(s.path('src/[a] b/up'));
  s.write('src/[a] b/up/two', 'a file of the project');
  s.git.lostWithout = '';
  await s.capture('m2', 4);
  assert.deepEqual(s.git.leftOut, []);
});

test('a git that is only slow is waited for, and what is behind a link that it leaves out is told', async () => {
  for (const slower of [true, false]) {
    const s = await Desk.start();
    s.write('one', 'before');
    const outside = newFolder('outside');
    writeFileSync(join(outside, 'file'), '');
    symlinkSync(outside, s.path('data'), 'junction');
    symlinkSync(s.folder, s.path('loop'), 'junction');
    s.git.names = ['one', 'data/file'];
    s.git.takes = slower ? 2_300 : 60_000;
    // Asked again without the links, it never comes back.
    const { executeWindow } = s.git.executor;
    if (slower) Object.assign(s.git.executor, { executeWindow: (...asked: Parameters<typeof executeWindow>) => (asked[0].args.some((arg) => arg.startsWith('--exclude=')) ? new Promise(() => {}) : executeWindow(...asked)) });
    else s.git.names = ['one'];
    const { coverage } = await s.capture('m1', 1);
    assert.deepEqual(coverage, { saved: 1, skipped: 1, unavailable: false, incomplete: true }, slower ? 'the slow one' : 'the other one');
  }
});

test('a loop that git leaves by itself is left out from the next message on', async () => {
  const s = await Desk.start();
  s.write('one', 'before');
  symlinkSync(s.folder, s.path('loop'), 'junction');
  s.git.names = ['one', 'loop/one', 'loop/loop/one'];
  assert.equal((await s.capture('m1', 1)).coverage.skipped, 2);
  s.git.names = ['one'];
  assert.equal((await s.capture('m2', 2)).coverage.skipped, 0);
  assert.deepEqual(s.git.leftOut, ['--exclude=/loop/']);
});

test('a link into a folder that nobody may read takes no point away at the next start', async () => {
  const s = await Desk.start();
  const outside = newFolder('outside');
  mkdirSync(join(outside, '.ssh'));
  writeFileSync(join(outside, '.ssh', 'notes'), '');
  symlinkSync(join(outside, '.ssh'), s.path('shared'), 'junction');
  s.write('file', 'before');
  s.git.names = ['file', 'shared/notes'];
  assert.deepEqual((await s.capture('m1', 1)).coverage, { saved: 1, skipped: 1, unavailable: false, incomplete: true });
  s.write('file', 'after');
  await s.seal(2);
  await s.reopen(3);
  assert.deepEqual((await s.restore('m1', 'files', 4)).restored, ['file']);
  assert.equal(s.read('file'), 'before');
});

test('a saved folder that was moved into a protected one, with a link in its place, takes no point or restore away', async () => {
  const s = await Desk.start();
  s.write('skills/one', 'before');
  s.write('file', 'before');
  s.git.names = ['file', 'skills/one'];
  await s.capture('m1', 1);
  for (const name of s.git.names) s.write(name, 'after');
  await s.seal(2);
  const { id } = await s.restore('m1', 'files', 3);
  await s.history.acknowledge(id);
  const outside = newFolder('outside');
  mkdirSync(join(outside, '.ssh'));
  renameSync(s.path('skills'), join(outside, '.ssh', 'skills'));
  symlinkSync(join(outside, '.ssh', 'skills'), s.path('skills'), 'junction');
  await s.reopen(4);
  assert.deepEqual([s.history.points.size, s.history.journals.size, s.history.brokenRoots()], [1, 1, []]);
  // The file behind the link is still never touched.
  const redone = await s.redo(id, 5, ['skills/one']);
  assert.deepEqual([redone.restored, redone.failed, s.read('file'), readFileSync(join(outside, '.ssh', 'skills', 'one'), 'utf8')], [['file'], ['skills/one'], 'after', 'before']);
});

test('what only a damaged restore needed stays as long as its text, which a start finds again under its other name', async () => {
  const now = Date.now();
  const s = await Desk.start();
  s.write('file', 'before');
  s.git.names = ['file'];
  await s.capture('m1', now);
  s.write('file', 'after');
  await s.seal(now);
  const { id } = await s.restore('m1', 'files', now);
  await s.history.acknowledge(id);
  const [path, apart] = ['json', 'json.damaged'].map((end) => join(s.store, 'journals', `${id}.${end}`)) as [string, string];
  writeFileSync(path, '{');
  const kept = s.packs();
  await s.reopen(now);
  assert.deepEqual([s.history.brokenRoots(), s.history.damagedFor()], [[s.folder], [[CONVERSATION, false]]]);
  assert.deepEqual(await s.history.putDamagedApart(), []);
  for (let start = 0; start < 2; start++) {
    assert.deepEqual([existsSync(path), readFileSync(apart, 'utf8'), s.packs(), s.history.brokenRoots(), s.history.damagedFor(), await s.history.readAgain()], [false, '{', kept, [], [], []]);
    await s.reopen(now);
  }
  assert.deepEqual((await s.restore('m1', 'files', now, ['file'])).failed, [], 'the folder serves');
  await s.reopen(now + 31 * 24 * 3600 * 1000);
  assert.equal(existsSync(apart), false);
});

test('a restore that a later Faber has not finished holds its folder and conversation until that one does, however old it is', async () => {
  const now = Date.now();
  const s = await Desk.start();
  s.write('file', 'before');
  s.git.names = ['file'];
  await s.capture('m1', now);
  s.write('file', 'after');
  await s.seal(now);
  const { id } = await s.restore('m1', 'files', now);
  const path = join(s.store, 'journals', `${id}.json`);
  const text = readFileSync(path, 'utf8');
  const { operations, ...rest } = JSON.parse(text);
  const later = JSON.stringify({ ...rest, steps: operations });
  writeFileSync(path, later);
  const kept = s.packs();
  const holds = () => [s.history.brokenRoots(), s.history.brokenFor(), s.history.damagedFor()];
  const held = [[s.folder], [CONVERSATION], []];
  for (const at of [now, now + 31 * 24 * 3600 * 1000, now + 400 * 24 * 3600 * 1000]) {
    await s.reopen(at);
    assert.deepEqual(holds(), held);
    assert.deepEqual([await s.history.putDamagedApart(), await s.history.readAgain()], [[s.folder], [s.folder]]);
    assert.deepEqual([holds(), readFileSync(path, 'utf8'), readdirSync(join(s.store, 'journals')), s.packs()], [held, later, [`${id}.json`], kept]);
  }
  // The point beside it is of that Faber too.
  const [point = ''] = readdirSync(join(s.store, 'points'));
  writeFileSync(join(s.store, 'points', point), '{"format":3}');
  await s.reopen(now);
  assert.deepEqual(holds(), held, 'the record itself says where, and whose it is');
  writeFileSync(path, text);
  assert.deepEqual([await s.history.readAgain(), s.history.brokenFor(), s.history.recoveryFor(CONVERSATION)], [[], [], true]);
});

test('a damaged restore older than a month waits for its conversation to be told, and stays a month more', async () => {
  const day = 24 * 3600 * 1000;
  const now = Date.now();
  const s = await Desk.start();
  s.write('file', 'before');
  s.git.names = ['file'];
  await s.capture('m1', now - 40 * day);
  s.write('file', 'after');
  await s.seal(now - 40 * day);
  const { id } = await s.restore('m1', 'files', now - 40 * day);
  const path = join(s.store, 'journals', `${id}.json`);
  writeFileSync(path, '{"cut in ha');
  utimesSync(path, new Date(now - 40 * day), new Date(now - 40 * day));
  const kept = s.packs();
  for (let start = 0; start < 2; start++) {
    await s.reopen(now);
    assert.deepEqual([existsSync(path), s.history.damagedFor(), s.packs()], [true, [[CONVERSATION, false]], kept]);
  }
  await s.history.putDamagedApart();
  await s.history.cleanup(now);
  assert.equal(existsSync(`${path}.damaged`), true);
  for (const [at, there] of [[now, true], [now + 29 * day, true], [now + 31 * day, false]] as const) {
    await s.reopen(at);
    assert.equal(existsSync(`${path}.damaged`), there);
  }
  assert.deepEqual(s.packs(), []);
});

test('a busy restore note still counts after listing', async (t) => {
  const s = await Desk.start();
  await s.capture('m1', 1);
  const { id } = await s.restore('m1', 'conversation', 2);
  const path = join(s.store, 'journals', `${id}.json`);
  writeFileSync(path, '{"conversation_done":true}');
  writeFileSync(`${path}.told`, '');
  const real = fs.lstat;
  t.mock.method(fs, 'lstat', (async (name: string, options: never) => {
    if (String(name).endsWith(`${id}.json.told`)) throw Object.assign(new Error(), { code: 'EBUSY' });
    return real(name, options);
  }) as never);
  syncBuiltinESMExports();
  try {
    await s.reopen(3);
    assert.deepEqual(s.history.damagedFor(), []);
    assert.deepEqual(s.history.brokenRoots(), []);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});

test('a note lost after listing leaves the journal to be reported again', async () => {
  const s = await Desk.start();
  await s.capture('m1', 1);
  const { id } = await s.restore('m1', 'conversation', 2);
  const path = join(s.store, 'journals', `${id}.json`);
  writeFileSync(path, '{"conversation_done":true}');
  writeFileSync(`${path}.told`, '');
  await during((name, real, asked) => {
    if (name === 'openFile' && String(asked[0]).endsWith(`${id}.json`)) rmSync(`${path}.told`);
    return real(...asked);
  }, () => s.reopen(3));
  assert.deepEqual(s.history.damagedFor(), [[CONVERSATION, true]]);
  await s.history.putDamagedApart();
  assert.ok(existsSync(`${path}.told`));
});

test('a restore of a later Faber keeps its name and holds nobody once told, is found by that Faber, and goes when it is old', async () => {
  const now = Date.now();
  const s = await Desk.start();
  s.write('file', 'before');
  s.git.names = ['file'];
  await s.capture('m1', now);
  s.write('file', 'after');
  await s.seal(now);
  const { id } = await s.restore('m1', 'files', now);
  await s.history.acknowledge(id);
  const path = join(s.store, 'journals', `${id}.json`);
  const text = readFileSync(path, 'utf8');
  const { operations, ...rest } = JSON.parse(text);
  const later = JSON.stringify({ ...rest, steps: operations });
  writeFileSync(path, later);
  const old = new Date(now - 40 * 24 * 3600 * 1000);
  utimesSync(path, old, old);
  const kept = s.packs();
  await s.reopen(now);
  assert.deepEqual([s.history.brokenRoots(), s.history.damagedFor()], [[s.folder], [[CONVERSATION, true]]]);
  assert.deepEqual(await s.history.putDamagedApart(), []);
  await s.history.cleanup(now);
  for (let start = 0; start < 2; start++) {
    assert.deepEqual([readFileSync(path, 'utf8'), s.packs(), s.history.brokenRoots(), s.history.damagedFor(), await s.history.readAgain()], [later, kept, [], [], []]);
    await s.reopen(now);
  }
  // That Faber can read it: here, with the text put back.
  writeFileSync(path, text);
  await s.reopen(now);
  assert.deepEqual([[...s.history.journals.keys()], readdirSync(join(s.store, 'journals'))], [[id], [`${id}.json`]], 'nothing of the note is left');
  writeFileSync(path, later);
  await s.reopen(now);
  await s.history.putDamagedApart();
  await s.reopen(now + 31 * 24 * 3600 * 1000);
  assert.deepEqual([readdirSync(join(s.store, 'journals')), s.packs()], [[], []], 'it holds nothing for ever');
});
