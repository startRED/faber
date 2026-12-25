// Putting files and messages back, undoing that, and what a person changed meanwhile.
import assert from 'node:assert/strict';
import { chmodSync, linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { openRoot } from '../../../../src/native/index.ts';
import { RETENTION } from '../../../../src/projects/rewind/budget.ts';
import type { RewindPreview } from '../../../../src/shared/projects.ts';
import { CONVERSATION, Desk, json, key, message, newFolder } from './support.ts';

const counts = (preview: { replacements: number; recreations: number; removals: number; conflicts: number }): number[] => [preview.replacements, preview.recreations, preview.removals, preview.conflicts];
/** One file, changed by a turn: `before` and `after`. */
const changed = async (): Promise<Desk> => {
  const s = await Desk.start();
  s.write('file', 'before');
  s.git.names = ['file'];
  await s.capture('m1', 1);
  s.write('file', 'after');
  await s.seal(2);
  return s;
};

test('every kind of change goes back and forth without git writing anything', async () => {
  const s = await Desk.start();
  const names = ['dirty.txt', 'staged.txt', 'untracked.txt', 'binary.bin', 'removed.txt'];
  for (const name of names) s.write(name, `${name} before`);
  s.write('binary.bin', Buffer.from('\0before\xff', 'latin1'));
  s.write('.git/index', 'person index');
  s.git.names = names;
  assert.equal((await s.capture('m1', 1)).coverage.saved, 5);
  for (const name of names.slice(0, 4)) s.write(name, 'after');
  rmSync(s.path('removed.txt'));
  s.write('created.txt', 'created by command');
  s.git.names = [...names, 'created.txt'];
  await s.seal(2);
  s.write('unlisted.txt', 'keep outside saved range');
  const preview = await s.history.previewRestore(s.request('m1', 'both'));
  assert.deepEqual(counts(preview), [4, 1, 1, 0]);
  assert.equal(preview.notice, 'note.rewind.oldHandle');
  const restored = await s.restore('m1', 'both', 3);
  assert.deepEqual([restored.partial, restored.failed, restored.restored.length], [false, [], 6]);
  for (const name of ['dirty.txt', 'staged.txt', 'untracked.txt', 'removed.txt']) assert.equal(s.read(name), `${name} before`);
  assert.equal(s.read('binary.bin'), '\0before\xff');
  assert.ok(!s.has('created.txt'));
  assert.equal(s.read('unlisted.txt'), 'keep outside saved range');
  assert.equal(s.saved.messages.length, 0);
  await s.history.acknowledge(restored.id);
  const calls = s.git.calls.length;
  assert.equal((await s.redo(restored.id, 4)).partial, false);
  assert.equal(s.read('created.txt'), 'created by command');
  assert.ok(!s.has('removed.txt'));
  assert.equal(s.read('binary.bin'), 'after');
  assert.equal(s.saved.messages[0]?.id, 'm1');
  assert.equal(s.git.calls.length, calls, 'undoing runs nothing');
  assert.equal(s.read('.git/index'), 'person index');
  assert.deepEqual(readdirSync(s.folder).filter((name) => name.startsWith('.faber-rewind-')), []);
});

test('the messages alone go back without any file history', async () => {
  const s = await Desk.start();
  s.write('file', 'never change');
  s.saved.messages = [message('earlier'), message('cut', { text: 'later' })];
  s.saved.sessions = { claude: 'old-native-session' };
  const restored = await s.restore('cut', 'conversation', 3);
  assert.deepEqual(s.saved.messages.map((one) => one.id), ['earlier']);
  assert.deepEqual(s.saved.sessions, {});
  assert.equal(restored.notice, 'note.rewind.savedMessages');
  await s.history.acknowledge(restored.id);
  assert.equal((await s.redo(restored.id, 4)).partial, false);
  assert.equal(s.saved.messages.length, 2);
  assert.equal(s.read('file'), 'never change');
  assert.deepEqual(s.git.calls, []);
});

test('the files alone go back and the AI is told not to repeat what it ran', async () => {
  const s = await changed();
  const { messages } = s.saved;
  const { id, partial } = await s.restore('m1', 'files', 3);
  assert.equal(partial, false);
  assert.deepEqual(s.saved.messages, messages);
  assert.match(s.saved.summary ?? '', /Do not replay earlier commands/);
  assert.equal(s.read('file'), 'before');
  await s.history.acknowledge(id);
  await s.redo(id, 4);
  assert.deepEqual(s.saved.messages, messages);
  assert.equal(s.read('file'), 'after');
});

test('undoing stays offered after a restart, until it expires or the conversation goes on', async () => {
  for (const mode of ['conversation', 'both'] as const) {
    const s = await Desk.start();
    s.saved.messages = [message('cut')];
    const { id } = await s.restore('cut', mode, 2);
    const request = { conversationId: CONVERSATION, id, savedVersions: [] };
    const [pending, ...more] = s.history.redos(s.conversation, RETENTION + 2);
    assert.deepEqual([pending?.recovery, more.length], [true, 0], 'one to finish is offered even once undoing it expired');
    assert.ok((await s.history.previewRedo(request, s.conversation, RETENTION + 2)).recovery);
    await s.history.acknowledge(id);
    await s.reopen(3);
    assert.deepEqual(s.history.redos(s.conversation, 3), [{ id, messageId: 'cut', mode, expiresAt: RETENTION + 2, recovery: false }]);
    const preview = await s.history.previewRedo(request, s.conversation, 3);
    assert.deepEqual([preview.messages, preview.files], [1, []]);
    assert.deepEqual(s.history.redos(s.conversation, RETENTION + 2), []);
    await assert.rejects(s.history.previewRedo(request, s.conversation, RETENTION + 2), key('unavailable'));
    s.saved.messages.push(message('new', { text: 'new direction' }));
    assert.deepEqual(s.history.redos(s.conversation, 4), []);
    await assert.rejects(s.history.previewRedo(request, s.conversation, 4), key('conversationChanged'));
    await assert.rejects(s.redo(id, 4), key('conversationChanged'));
    assert.equal(s.saved.messages[0]?.id, 'new');
  }
});

test('the preview of an undo finds the conflicts the undo itself finds', async () => {
  const s = await Desk.start();
  s.git.names = ['replace', 'remove'];
  s.write('replace', 'before');
  s.write('remove', 'before');
  await s.capture('cut', 1);
  s.write('replace', 'after');
  rmSync(s.path('remove'));
  s.write('recreate', 'after');
  s.git.names = ['replace', 'recreate'];
  await s.seal(2);
  const { id } = await s.restore('cut', 'both', 3);
  await s.history.acknowledge(id);
  const request = { conversationId: CONVERSATION, id, savedVersions: [] };
  const preview = await s.history.previewRedo(request, s.conversation, 4);
  assert.deepEqual([...counts(preview), preview.messages], [1, 1, 1, 0, 1]);
  // Another file with the same bytes still asks.
  renameSync(s.path('replace'), s.path('held-original'));
  s.write('replace', 'before');
  s.write('remove', 'my edit');
  assert.equal((await s.history.previewRedo(request, s.conversation, 5)).conflicts, 2);
  assert.equal((await s.redo(id, 5)).kept.length, 2);
  assert.equal(s.read('remove'), 'my edit');
  assert.deepEqual(s.history.redos(s.conversation, 6).map((one) => [one.id, one.recovery]), [[id, true]], 'until the conversation is saved it is not done');
  await assert.rejects(s.redo(id, 6), key('unavailable'));
  await s.history.acknowledge(id);
  assert.deepEqual((await s.history.previewRedo(request, s.conversation, 6)).files.map(({ path, conflict }) => [path, conflict]), [['remove', true], ['replace', true]], 'only what was kept is still offered');
  assert.deepEqual((await s.redo(id, 6, ['replace', 'remove'])).kept, []);
  await s.history.acknowledge(id);
  await assert.rejects(s.history.previewRedo(request, s.conversation, 7), key('unavailable'), 'nothing is undone twice');
  // The Rust app offers nothing more here, and what the person had in the two files is out of reach.
  const [theirs, ...others] = s.history.redos(s.conversation, 7);
  assert.ok(theirs && theirs.id !== id && others.length === 0);
  assert.deepEqual((await s.redo(theirs.id, 7)).kept, []);
  assert.deepEqual([s.read('remove'), s.read('replace')], ['my edit', 'before']);
  await s.history.acknowledge(theirs.id);
  assert.deepEqual(s.history.redos(s.conversation, 8), [], 'nor is this one');
});

test('without a point of the files the messages still go back, and it says so', async () => {
  const s = await Desk.start();
  s.write('file', 'keep this version');
  s.saved.messages = [message('cut')];
  const { coverage, files } = await s.history.previewRestore(s.request('cut', 'both'));
  assert.deepEqual([coverage.unavailable, coverage.incomplete, files], [true, true, []]);
  await assert.rejects(s.history.previewRestore(s.request('cut', 'files')), key('unavailable'));
  const restored = await s.restore('cut', 'both', 2);
  assert.ok(restored.partial);
  assert.equal(s.saved.messages.length, 0);
  await s.history.acknowledge(restored.id);
  assert.ok((await s.redo(restored.id, 3)).partial);
  assert.equal(s.saved.messages[0]?.id, 'cut');
  assert.equal(s.read('file'), 'keep this version');
});

test('a file the person changed since stays, and goes back only when chosen, saved first', async () => {
  const s = await changed();
  s.write('file', 'my later edit');
  assert.equal((await s.history.previewRestore(s.request('m1', 'files'))).conflicts, 1);
  const kept = await s.restore('m1', 'files', 3);
  assert.deepEqual([kept.partial, kept.restored, kept.kept], [true, [], ['file']]);
  assert.equal(s.read('file'), 'my later edit');
  await s.history.acknowledge(kept.id);
  const restored = await s.restore('m1', 'files', 4, ['file']);
  assert.equal(s.read('file'), 'before');
  await s.history.acknowledge(restored.id);
  s.write('file', 'edit after restore');
  const redo = await s.redo(restored.id, 5);
  assert.deepEqual([redo.partial, redo.kept], [true, ['file']]);
  assert.equal(s.read('file'), 'edit after restore');
});

test('a file the person changed between two turns stays too, also when the last turn did not touch it', async () => {
  const s = await Desk.start();
  s.git.names = ['page', 'code', 'both', 'back'];
  for (const name of s.git.names) s.write(name, 'before');
  await s.capture('m1', 1);
  for (const name of ['code', 'both', 'back']) s.write(name, 'one');
  await s.seal(2);
  s.write('page', 'my own page');
  s.write('both', 'my own edit');
  s.write('back', 'a try');
  await s.capture('m2', 3);
  s.write('code', 'two');
  s.write('both', 'my own edit, and the turn\'s');
  s.write('back', 'one');
  await s.seal(4);
  const preview = await s.history.previewRestore(s.request('m1', 'files'));
  assert.deepEqual(preview.files.map(({ path, conflict }) => [path, conflict]), [['back', false], ['both', true], ['code', false], ['page', true]]);
  const result = await s.restore('m1', 'files', 5);
  assert.deepEqual([result.restored, result.kept, s.read('page')], [['back', 'code'], ['both', 'page'], 'my own page']);
  await s.history.acknowledge(result.id);
  assert.deepEqual((await s.restore('m1', 'files', 6, ['page'])).restored, ['page'], 'chosen, it goes back');
});

test('a shared ending cannot claim an edit already present at the next start', async () => {
  const s = await Desk.start();
  s.git.names = ['file', 'mixed', 'other'];
  s.write('file', 'before');
  s.write('mixed', 'before');
  s.write('other', 'before');
  await s.capture('m1', 1);
  s.history.recordWriters(CONVERSATION, ['process-tree']);
  s.write('file', 'mine');
  s.write('mixed', 'mine');
  await s.capture('m2', 2);
  s.write('mixed', 'mine and the second turn');
  s.write('other', 'second turn');
  await s.seal(3);
  await s.reopen(4);
  const result = await s.restore('m1', 'files', 5);
  assert.deepEqual([result.kept, result.restored, s.read('file')], [['file', 'mixed'], ['other'], 'mine']);
});

test('two turns closed together are no change by the person', async () => {
  const s = await Desk.start();
  s.git.names = ['file'];
  s.write('file', 'before');
  await s.capture('m1', 1);
  s.write('file', 'one');
  await s.capture('m2', 2);
  s.write('file', 'two');
  await s.seal(3);
  assert.equal((await s.history.previewRestore(s.request('m1', 'files'))).conflicts, 0);
  assert.deepEqual((await s.restore('m1', 'files', 4)).restored, ['file']);
});

test('undoing a chosen restore brings the person\'s own version back', async () => {
  const s = await changed();
  s.write('file', 'my version');
  const { id } = await s.restore('m1', 'files', 3, ['file']);
  assert.equal(s.read('file'), 'before');
  await s.history.acknowledge(id);
  assert.equal((await s.redo(id, 4)).partial, false);
  assert.equal(s.read('file'), 'my version');
});

test('folders that are gone are made again, and undoing removes only the file', async () => {
  const s = await Desk.start();
  s.write('deep/nested/file', 'before');
  s.git.names = ['deep/nested/file'];
  await s.capture('m1', 1);
  rmSync(s.path('deep'), { recursive: true });
  await s.seal(2);
  const { id, partial } = await s.restore('m1', 'files', 3);
  assert.equal(partial, false);
  assert.equal(s.read('deep/nested/file'), 'before');
  s.write('deep/nested/unlisted', 'keep');
  await s.history.acknowledge(id);
  await s.redo(id, 4);
  assert.ok(!s.has('deep/nested/file'));
  assert.equal(s.read('deep/nested/unlisted'), 'keep');
});

test('once a later point is gone every file has to be chosen', async () => {
  const s = await Desk.start();
  s.write('file', 'zero');
  s.git.names = ['file'];
  s.saved.messages = [];
  const first = await s.capture('m1', 1);
  s.saved.messages[0]!.rewind = first;
  s.write('file', 'one');
  await s.seal(2);
  const second = await s.capture('m2', 3);
  s.saved.messages[1]!.rewind = second;
  s.write('file', 'two');
  await s.seal(4);
  const pinned = await s.restore('m1', 'files', 10);
  await s.history.acknowledge(pinned.id);
  await s.history.cleanup(RETENTION + 3);
  assert.equal(s.history.list(CONVERSATION).length, 1, 'the first is held by its restore, the later one expired');
  s.write('file', 'one');
  const restored = await s.restore('m1', 'files', RETENTION + 4);
  assert.deepEqual([restored.partial, restored.kept], [true, ['file']]);
  assert.equal(s.read('file'), 'one');
});

test('a file put there by somebody else is not undone, even with the same bytes', async () => {
  const s = await changed();
  const { id } = await s.restore('m1', 'files', 3);
  await s.history.acknowledge(id);
  renameSync(s.path('file'), s.path('held'));
  s.write('file', 'before');
  const redo = await s.redo(id, 4);
  assert.deepEqual([redo.partial, redo.kept], [true, ['file']]);
  assert.deepEqual([s.read('file'), s.read('held')], ['before', 'before']);
});

test('a file that was ignored before the turn is never taken for a new one', async () => {
  const s = await Desk.start();
  s.write('private-cache/file', 'there before');
  s.git.ignored = ['private-cache/'];
  await s.capture('m1', 1);
  s.git.ignored = [];
  s.git.names = ['private-cache/file'];
  await s.seal(2);
  assert.deepEqual((await s.history.previewRestore(s.request('m1', 'files'))).files, []);
  await s.restore('m1', 'files', 3);
  assert.equal(s.read('private-cache/file'), 'there before');
});

test('what an open turn, another conversation or an unknown author may have written has to be chosen', async () => {
  const s = await Desk.start();
  s.write('file', 'before');
  s.git.names = ['file'];
  await s.capture('m1', 1);
  s.write('file', 'late helper output');
  assert.equal((await s.history.previewRestore(s.request('m1', 'files'))).conflicts, 1, 'the turn is not over');
  await s.seal(2);
  assert.equal((await s.history.previewRestore(s.request('m1', 'files'))).conflicts, 0);
  const { messages: _m, piece_values: _p, queued: _q, ...saved } = s.saved;
  await s.history.capture({ root: s.folder, conversation: 'e2c1b82e-98e8-4bca-9214-dd342896c10c', saved, message: 'theirs', turn: 't', at: 3, unknownAuthor: false });
  assert.equal((await s.history.previewRestore(s.request('m1', 'files'))).conflicts, 1, 'another conversation wrote here since');
  const own = await Desk.start();
  own.write('file', 'before');
  own.git.names = ['file'];
  await own.capture('m1', 1, { unknownAuthor: true });
  own.write('file', 'after');
  await own.seal(2);
  assert.equal((await own.history.previewRestore(own.request('m1', 'files'))).conflicts, 1);
});

test('another folder under the same name is never touched', async () => {
  const s = await changed();
  renameSync(s.folder, `${s.folder}-moved`);
  mkdirSync(s.folder);
  s.write('file', 'after');
  await assert.rejects(s.history.previewRestore(s.request('m1', 'files')), key('folderChanged'));
  await assert.rejects(s.restore('m1', 'both', 3), key('folderChanged'));
  assert.equal(s.read('file'), 'after');
  assert.equal(s.saved.messages.length, 1);
});

test('a link, a hard link and a locked file are left as they are', async () => {
  const s = await Desk.start();
  const names = ['link/file', 'hard', 'locked', 'folder', 'plain'];
  for (const name of names) s.write(name, 'before');
  s.git.names = names;
  await s.capture('m1', 1);
  for (const name of names) s.write(name, 'after');
  await s.seal(2);
  const outside = newFolder('outside');
  writeFileSync(join(outside, 'file'), 'after');
  rmSync(s.path('link'), { recursive: true });
  symlinkSync(outside, s.path('link'), 'junction');
  linkSync(s.path('hard'), s.path('second-name'));
  rmSync(s.path('folder'));
  mkdirSync(s.path('folder'));
  // Held as another program holds a file it is writing: nobody may replace it.
  const root = await openRoot(s.folder);
  const lock = await root.openFile('locked');
  const preview = await s.history.previewRestore(s.request('m1', 'files'));
  assert.deepEqual(preview.files.filter((file) => file.unavailable).map((file) => file.path), ['hard', 'link/file']);
  const result = await s.restore('m1', 'files', 3, names);
  lock.close();
  root.close();
  assert.deepEqual([result.restored, result.failed, result.partial, result.recovery], [['folder', 'plain'], ['hard', 'link/file', 'locked'], true, false]);
  assert.equal(readFileSync(join(outside, 'file'), 'utf8'), 'after');
  assert.deepEqual([s.read('second-name'), s.read('locked'), s.read('plain')], ['after', 'after', 'before']);
  assert.deepEqual(readdirSync(s.folder).filter((name) => name.startsWith('.faber-rewind-')), []);
});

test('a read-only file goes back, stays read-only and leaves nothing to finish', async () => {
  const s = await changed();
  chmodSync(s.path('file'), 0o444);
  const { id, restored, recovery } = await s.restore('m1', 'files', 3);
  assert.deepEqual([restored, recovery, s.read('file')], [['file'], false, 'before']);
  assert.deepEqual(readdirSync(s.folder), ['file']);
  // It stays read-only, and undoing does not take that for a change of the person's.
  assert.equal(lstatSync(s.path('file')).mode & 0o222, 0);
  await s.history.acknowledge(id);
  assert.deepEqual((await s.redo(id, 4)).kept, []);
  assert.deepEqual([s.read('file'), lstatSync(s.path('file')).mode & 0o222], ['after', 0]);
});

test('a file whose name changed only in its case is one file, which is never removed for its new name', { skip: process.platform !== 'win32' }, async () => {
  const s = await Desk.start();
  for (const name of ['Name', 'Same']) s.write(name, 'before');
  s.git.names = ['Name', 'Same'];
  await s.capture('m1', 1);
  renameSync(s.path('Name'), s.path('name'));
  renameSync(s.path('Same'), s.path('same'));
  s.write('name', 'after');
  s.git.names = ['name', 'same'];
  await s.seal(2);
  assert.deepEqual((await s.history.previewRestore(s.request('m1', 'files'))).files, [{ path: 'name', action: 'replace', conflict: false, unavailable: false }]);
  const { id, restored } = await s.restore('m1', 'files', 3);
  assert.deepEqual([restored, s.read('name'), s.read('same')], [['name'], 'before', 'before']);
  await s.history.acknowledge(id);
  await s.redo(id, 4);
  assert.equal(s.read('name'), 'after');
});

test('two names that JavaScript takes for one and the disk does not are two files', { skip: process.platform !== 'win32' }, async () => {
  const s = await Desk.start();
  s.write('\u1e9e.txt', 'before');
  s.git.names = ['\u1e9e.txt'];
  await s.capture('m1', 1);
  rmSync(s.path('\u1e9e.txt'));
  s.write('\u00df.txt', 'another file');
  s.git.names = ['\u00df.txt'];
  await s.seal(2);
  await s.restore('m1', 'files', 3);
  assert.deepEqual([s.read('\u1e9e.txt'), s.has('\u00df.txt')], ['before', false]);
});

test('a protected or ignored file that a turn deleted cannot come back, and the preview says so', async () => {
  const s = await Desk.start();
  for (const name of ['file', '.env', 'tracked.pem', 'build/out', 'cache/a']) s.write(name, 'before');
  s.git.names = ['file', '.env', 'tracked.pem'];
  s.git.ignored = ['build/', 'cache/'];
  await s.capture('m1', 1);
  s.write('file', 'after');
  for (const name of ['.env', 'tracked.pem', 'build', 'cache/a']) rmSync(s.path(name), { recursive: true });
  // Git still lists its own file that is gone.
  s.git.names = ['file', 'tracked.pem'];
  s.git.ignored = ['cache/'];
  await s.seal(2);
  assert.deepEqual((await s.history.previewRestore(s.request('m1', 'files'))).coverage, { saved: 1, skipped: 3, unavailable: false, incomplete: true });
  const { restored, partial } = await s.restore('m1', 'files', 3);
  assert.deepEqual([restored, partial], [['file'], true]);
  s.write('.env', 'made again');
  s.write('tracked.pem', 'made again');
  s.write('build/out', 'made again');
  assert.equal((await s.history.previewRestore(s.request('m1', 'files'))).coverage.incomplete, false, 'what is there again is not missing');
});

test('a change of case that git lists under both names is one file, which going back never removes', { skip: process.platform !== 'win32' }, async () => {
  // Git goes on listing the name it tracks, and lists the new one too where its own rule for case is not the disk's.
  for (const [old, now, both] of [['Índice.md', 'índice.md', true], ['Ícones/a.svg', 'ícones/a.svg', true], ['Plain.md', 'plain.md', true], ['ΟΔΟΣ', 'οδοσ', false]] as const) {
    for (const text of ['before', 'after']) {
      const s = await Desk.start();
      s.write(old, 'before');
      s.git.names = [old];
      await s.capture('m1', 1);
      const [from, to] = [old.split('/')[0] as string, now.split('/')[0] as string];
      renameSync(s.path(from), s.path(to));
      s.write(now, text);
      s.git.names = both ? [old, now] : [now];
      await s.seal(2);
      const preview = await s.history.previewRestore(s.request('m1', 'files'));
      assert.deepEqual([preview.removals, preview.conflicts, preview.files.length], [0, 0, text === 'after' ? 1 : 0], `${old}, ${text}`);
      const result = await s.restore('m1', 'files', 3);
      assert.deepEqual([result.partial, s.has(now), s.read(now)], [false, true, 'before'], `${old}, ${text}`);
      await s.history.acknowledge(result.id);
      await s.redo(result.id, 4);
      assert.equal(s.read(now), text, `${old}, ${text}`);
    }
  }
});

test('a folder in the place of a tracked file has a history of its own', async () => {
  const s = await Desk.start();
  for (const name of ['config/a.json', 'config/b.json']) s.write(name, 'of the person');
  s.git.names = ['config', 'config/a.json', 'config/b.json'];
  await s.capture('m1', 1);
  s.write('config/a.json', 'of the AI');
  rmSync(s.path('config/b.json'));
  s.git.names = ['config', 'config/a.json'];
  await s.seal(2);
  const files = async () => (await s.history.previewRestore(s.request('m1', 'files'))).files.map(({ path, action, conflict }) => [path, action, conflict]);
  assert.deepEqual(await files(), [['config/a.json', 'replace', false], ['config/b.json', 'recreate', false]]);
  // A point of before says that nobody looks under `config`, and holds the files all the same.
  const path = join(s.store, 'points', `${s.history.list(CONVERSATION)[0]?.id}.json`);
  const older = json(path);
  for (const side of [older.before, older.after]) Object.assign(side, { absent: side.absent.filter((name: string) => name !== 'config'), excluded: ['config'] });
  writeFileSync(path, JSON.stringify(older));
  await s.reopen(3);
  assert.deepEqual(await files(), [['config/a.json', 'replace', false], ['config/b.json', 'recreate', true]], 'whether the turn deleted it is not known');
  const { restored } = await s.restore('m1', 'files', 4, ['config/b.json']);
  assert.deepEqual([restored, s.read('config/a.json'), s.read('config/b.json')], [['config/a.json', 'config/b.json'], 'of the person', 'of the person']);
});

test('a file that became a folder comes back, and a folder that became a file, as the preview says', async () => {
  const file = ['thing'];
  const folder = ['thing/deep/two', 'thing/one'];
  for (const [had, has] of [[file, folder], [folder, file]] as const) {
    const s = await Desk.start();
    for (const name of had) s.write(name, `before ${name}`);
    s.git.names = [...had];
    await s.capture('m1', 1);
    rmSync(s.path('thing'), { recursive: true });
    for (const name of has) s.write(name, `after ${name}`);
    s.git.names = [...has];
    await s.seal(2);
    const there = () => [...had, ...has].filter((name) => s.has(name) && lstatSync(s.path(name)).isFile());
    const rows = (preview: RewindPreview) => preview.files.map(({ path, action, conflict, unavailable }) => [path, action, conflict, unavailable]);
    const expected = (back: readonly string[]) => ['thing', ...folder].map((name) => [name, back.includes(name) ? 'recreate' : 'remove', false, false]);
    assert.deepEqual(rows(await s.history.previewRestore(s.request('m1', 'files'))), expected(had));
    const result = await s.restore('m1', 'files', 3);
    assert.deepEqual([result.restored, result.failed, result.partial, there()], [['thing', ...folder], [], false, [...had]]);
    await s.history.acknowledge(result.id);
    assert.deepEqual(rows(await s.history.previewRedo({ conversationId: CONVERSATION, id: result.id, savedVersions: [] }, s.conversation, 4)).sort(), expected(has).sort());
    const redo = await s.redo(result.id, 4);
    assert.deepEqual([redo.failed, redo.partial, there()], [[], false, [...has]]);
  }
});

test('a folder in the place of a file stays while something in it is not from the turn', async () => {
  const s = await Desk.start();
  s.write('thing', 'before');
  s.git.names = ['thing'];
  await s.capture('m1', 1);
  rmSync(s.path('thing'));
  s.write('thing/one', 'after');
  s.git.names = ['thing/one'];
  await s.seal(2);
  s.write('thing/mine', 'of the person');
  const { files } = await s.history.previewRestore(s.request('m1', 'files'));
  assert.deepEqual(files.map(({ path, conflict, unavailable }) => [path, conflict, unavailable]), [['thing', true, true], ['thing/one', false, false]]);
  const { restored, failed } = await s.restore('m1', 'files', 3);
  assert.deepEqual([restored, failed, s.read('thing/mine')], [['thing/one'], ['thing'], 'of the person']);
});

test('a folder whose case is not the one git recorded goes back whole, and nothing private stays beside its files', { skip: process.platform !== 'win32' }, async () => {
  const s = await Desk.start();
  for (const name of ['docs/deep/x.txt', 'docs/gone.txt']) s.write(name, 'before');
  s.git.names = ['Docs/Deep/x.txt', 'Docs/gone.txt', 'Docs/new.txt'];
  await s.capture('m1', 1);
  s.write('docs/deep/x.txt', 'after');
  s.write('docs/new.txt', 'made');
  rmSync(s.path('docs/gone.txt'));
  await s.seal(2);
  const result = await s.restore('m1', 'files', 3);
  assert.deepEqual([result.failed, result.partial, [...result.restored].sort()], [[], false, ['Docs/Deep/x.txt', 'Docs/gone.txt', 'Docs/new.txt']]);
  assert.deepEqual([readdirSync(s.path('docs')).sort(), readdirSync(s.path('docs/deep')), s.read('docs/deep/x.txt')], [['deep', 'gone.txt'], ['x.txt'], 'before']);
  await s.history.acknowledge(result.id);
  assert.equal((await s.redo(result.id, 4)).partial, false);
  assert.deepEqual([readdirSync(s.path('docs')).sort(), readdirSync(s.path('docs/deep')), s.read('docs/deep/x.txt')], [['deep', 'new.txt'], ['x.txt'], 'after']);
});

test('what the person wrote between two turns is a conflict, and stays: the sequence of the second review', async () => {
  const s = await Desk.start();
  s.git.names = ['a.txt', 'other'];
  for (const name of s.git.names) s.write(name, 'before');
  await s.capture('m1', 1);
  s.write('a.txt', 'of the AI');
  await s.seal(2);
  s.write('a.txt', 'of the person');
  s.write('mine.txt', 'of the person');
  s.git.names = ['a.txt', 'mine.txt', 'other'];
  await s.capture('m2', 3);
  s.write('other', 'of the AI');
  await s.seal(4);
  const { files } = await s.history.previewRestore(s.request('m1', 'files'));
  assert.deepEqual(files.map(({ path, conflict }) => [path, conflict]), [['a.txt', true], ['mine.txt', true], ['other', false]]);
  const { restored, kept } = await s.restore('m1', 'files', 5);
  assert.deepEqual([restored, kept, s.read('a.txt'), s.read('mine.txt')], [['other'], ['a.txt', 'mine.txt'], 'of the person', 'of the person']);
});

test('the AI\'s own session goes back too only when it made the last answer and the messages go back', async () => {
  for (const [vendor, mode, native, kept] of [['codex', 'conversation', true, true], ['codex', 'both', true, true], ['codex', 'files', true, false], ['claude', 'conversation', true, false], ['codex', 'conversation', false, false]] as const) {
    const s = await Desk.start();
    const { id } = await s.capture('cut', 1);
    await s.seal(2);
    const path = join(s.store, 'points', `${id}.json`);
    const point = json(path);
    if (native) point.saved.native = { thread: 'native-thread', before_turn: 'native-cut' };
    writeFileSync(path, JSON.stringify(point));
    await s.reopen(3);
    s.saved.messages.push(message('answer', { role: 'assistant', vendor }));
    const result = await s.restore('cut', mode, 4);
    assert.deepEqual([s.saved.native !== undefined, s.saved.sessions.codex, result.notice], [kept, kept ? 'native-thread' : undefined, kept ? null : 'note.rewind.savedMessages'], `${vendor} ${mode} ${native}`);
  }
});

test('a file of the person\'s where a folder was stays, and leaves nothing to finish', async () => {
  const s = await Desk.start();
  for (const name of ['d/x', 'd/y', 't']) s.write(name, `before ${name}`);
  s.git.names = ['d/x', 'd/y', 't'];
  await s.capture('m1', 1);
  for (const name of ['d', 't']) rmSync(s.path(name), { recursive: true });
  s.write('t/one', 'after');
  s.git.names = ['t/one'];
  await s.seal(2);
  s.write('d', 'of the person');
  const first = await s.restore('m1', 'both', 3, ['d/x']);
  assert.deepEqual([first.failed, first.restored, first.recovery], [['d/x', 'd/y'], ['t', 't/one'], false]);
  assert.deepEqual([readdirSync(s.folder).sort(), s.read('d')], [['d', 't'], 'of the person']);
  await s.history.acknowledge(first.id);
  s.write('t', 'of the person too');
  const back = await s.redo(first.id, 4, ['t/one']);
  assert.deepEqual([back.failed, back.kept, back.recovery], [['t/one'], ['t'], false]);
  assert.deepEqual([readdirSync(s.folder).sort(), s.read('t')], [['d', 't'], 'of the person too']);
  // Once the person's file is away, what could not go back does.
  await s.history.acknowledge(first.id);
  rmSync(s.path('t'));
  assert.deepEqual((await s.redo(first.id, 5)).restored, ['t/one']);
});

test('a folder of tracked files that became a file comes back whole, though git goes on naming them', async () => {
  const s = await Desk.start();
  const names = ['d/deep/y', 'd/x'];
  for (const name of names) s.write(name, `before ${name}`);
  s.git.names = names;
  await s.capture('m1', 1);
  rmSync(s.path('d'), { recursive: true });
  s.write('d', 'after');
  s.git.names = [...names, 'd'];
  await s.seal(2);
  const { files, conflicts } = await s.history.previewRestore(s.request('m1', 'files'));
  assert.deepEqual([files.map(({ path, action }) => [path, action]), conflicts], [[['d', 'remove'], ['d/deep/y', 'recreate'], ['d/x', 'recreate']], 0]);
  const { id, restored, partial } = await s.restore('m1', 'files', 3);
  assert.deepEqual([restored, partial, names.map((name) => s.read(name))], [['d', ...names], false, names.map((name) => `before ${name}`)]);
  await s.history.acknowledge(id);
  assert.deepEqual([(await s.redo(id, 4)).partial, s.read('d')], [false, 'after']);
});

test('what a conversation in a folder inside this one, or around it, wrote meanwhile has to be chosen', async () => {
  const other = '7c1f8f0e-4a0b-4c0e-9d5c-0d2f3f1f6a11';
  for (const [mine, theirs, expected] of [['', 'sub', ['sub/x']], ['sub', '', ['x']], ['', 'elsewhere/../sub', ['sub/x']], ['sub', 'sub two', []]] as const) {
    const s = await Desk.start();
    for (const name of ['sub/x', 'y', 'sub two/z']) s.write(name, 'before');
    const top = mine === '' ? s.folder : join(s.folder, mine);
    const names = mine === '' ? ['sub/x', 'y'] : ['x'];
    s.git.names = names;
    await s.capture('m1', 1, { root: top });
    s.git.names = [];
    await s.capture('m2', 2, { root: join(s.folder, theirs), conversation: other });
    for (const name of ['sub/x', 'y', 'sub two/z']) s.write(name, 'after');
    s.git.names = names;
    await s.history.seal(await s.history.scanSeal(top), 3);
    const { files } = await s.history.previewRestore(s.request('m1', 'files'));
    assert.deepEqual([files.map(({ path }) => path), files.filter(({ conflict }) => conflict).map(({ path }) => path)], [names, expected], `${mine} and ${theirs}`);
  }
});

test('a folder the turn moved, with a link in its place, stays where it is while it cannot come back', async () => {
  const s = await Desk.start();
  const names = ['data/a', 'data/b'];
  for (const name of names) s.write(name, `text ${name}`);
  s.git.names = names;
  await s.capture('m1', 1);
  renameSync(s.path('data'), s.path('real'));
  symlinkSync(s.path('real'), s.path('data'), 'junction');
  s.write('real/new', 'made by the turn');
  // Moved and edited, so nothing but the link tells that it is the same file.
  s.write('real/b', 'edited by the turn');
  s.git.names = [...names, 'real/a', 'real/b', 'real/new'];
  await s.seal(2);
  const { files } = await s.history.previewRestore(s.request('m1', 'files'));
  assert.deepEqual(files.map(({ path, conflict, unavailable }) => [path, conflict, unavailable]), [['data/a', true, true], ['data/b', true, true], ['real/a', true, false], ['real/b', true, false], ['real/new', false, false]]);
  const { restored, kept, partial } = await s.restore('m1', 'files', 3);
  assert.deepEqual([restored, kept, partial, s.read('real/a'), s.read('real/b')], [['real/new'], ['real/a', 'real/b'], true, 'text data/a', 'edited by the turn']);
});

test('a file the turn moved goes back whole when nothing is in its way', async () => {
  const s = await Desk.start();
  s.write('old/a', 'text');
  s.git.names = ['old/a'];
  await s.capture('m1', 1);
  mkdirSync(s.path('new'));
  renameSync(s.path('old/a'), s.path('new/a'));
  s.git.names = ['old/a', 'new/a'];
  await s.seal(2);
  const { restored, partial } = await s.restore('m1', 'files', 3);
  assert.deepEqual([restored, partial, s.has('new/a'), s.read('old/a')], [['new/a', 'old/a'], false, false, 'text']);
});

test('a file whose place an empty folder took comes back when chosen, and the folder stays when not', async () => {
  const s = await changed();
  rmSync(s.path('file'));
  mkdirSync(s.path('file/inner'), { recursive: true });
  assert.deepEqual((await s.history.previewRestore(s.request('m1', 'files'))).files, [{ path: 'file', action: 'recreate', conflict: true, unavailable: false }]);
  assert.deepEqual((await s.restore('m1', 'files', 3)).kept, ['file']);
  assert.ok(s.has('file/inner'));
  assert.deepEqual([(await s.restore('m1', 'files', 4, ['file'])).restored, s.read('file')], [['file'], 'before']);
  // The same of what is undone.
  const again = await changed();
  const { id } = await again.restore('m1', 'files', 3);
  await again.history.acknowledge(id);
  rmSync(again.path('file'));
  mkdirSync(again.path('file'));
  assert.deepEqual([(await again.redo(id, 4, ['file'])).restored, again.read('file')], [['file'], 'after']);
});

test('what the person wrote in a file they chose to give back in a redo can be had again', async () => {
  const s = await changed();
  const { id } = await s.restore('m1', 'both', 3);
  await s.history.acknowledge(id);
  s.write('file', 'of the person');
  await s.redo(id, 4, ['file']);
  assert.equal(s.read('file'), 'after');
  await s.history.acknowledge(id);
  await s.reopen(5);
  const offers = s.history.redos(s.conversation, 5);
  assert.deepEqual(offers.map(({ messageId, mode, recovery }) => [messageId, mode, recovery]), [['m1', 'files', false]]);
  const next = offers[0]?.id ?? '';
  assert.deepEqual((await s.history.previewRedo({ conversationId: CONVERSATION, id: next, savedVersions: [] }, s.conversation, 5)).files, [{ path: 'file', action: 'replace', conflict: false, unavailable: false }]);
  assert.deepEqual([(await s.redo(next, 6)).restored, s.read('file')], [['file'], 'of the person']);
  await s.history.acknowledge(next);
  // Nobody wrote anything since, so there is nothing more to offer.
  assert.deepEqual(s.history.redos(s.conversation, 7), []);
});

test('what a redo left is offered before what the person had in the file it gave back, and a newer restore before both', async () => {
  const s = await Desk.start();
  s.git.names = ['a', 'b'];
  for (const name of s.git.names) s.write(name, `${name} before`);
  await s.capture('m1', 1);
  for (const name of s.git.names) s.write(name, `${name} after`);
  await s.seal(2);
  const { id } = await s.restore('m1', 'files', 3);
  await s.history.acknowledge(id);
  for (const name of s.git.names) s.write(name, `${name} of the person`);
  assert.deepEqual((await s.redo(id, 4, ['a'])).kept, ['b']);
  await s.history.acknowledge(id);
  const offers = (at: number): string[] => s.history.redos(s.conversation, at).map((one) => one.id);
  const [first, second, ...more] = offers(5);
  assert.deepEqual([first, more], [id, []]);
  assert.deepEqual((await s.history.previewRedo({ conversationId: CONVERSATION, id: second ?? '', savedVersions: [] }, s.conversation, 5)).files.map(({ path }) => path), ['a']);
  await s.reopen(6);
  assert.deepEqual(offers(6), [id, second], 'the same after a start');
  const newer = await s.restore('m1', 'files', 7, ['a', 'b']);
  await s.history.acknowledge(newer.id);
  assert.deepEqual(offers(8), [newer.id, id, second]);
});

test('a file the turn moved stays while a file the person edited is in the way of its return', async () => {
  const s = await Desk.start();
  s.write('data/a', 'text');
  s.git.names = ['data/a'];
  await s.capture('m1', 1);
  renameSync(s.path('data'), s.path('real'));
  s.write('data', 'a file of the turn');
  s.git.names = ['data', 'data/a', 'real/a'];
  await s.seal(2);
  s.write('data', 'edited by the person');
  const { files } = await s.history.previewRestore(s.request('m1', 'files'));
  assert.deepEqual(files.map(({ path, conflict }) => [path, conflict]), [['data', true], ['data/a', true], ['real/a', true]]);
  const { restored, kept, failed } = await s.restore('m1', 'files', 3);
  assert.deepEqual([restored, kept, failed, s.read('real/a'), s.read('data')], [[], ['data', 'real/a'], ['data/a'], 'text', 'edited by the person']);
});

test('a redo of files alone leaves the model chosen since and the messages that wait', async () => {
  const s = await changed();
  const { id } = await s.restore('m1', 'files', 3);
  await s.history.acknowledge(id);
  s.saved.choice = { vendor: 'claude', model: 'chosen since', effort: 'high' };
  s.saved.queued = [{ id: 'waits', text: 'the next message', at: 3, choice: { vendor: 'claude', model: 'chosen since', effort: 'high' } }];
  const { choice, queued } = structuredClone(s.saved);
  assert.deepEqual((await s.redo(id, 4)).restored, ['file']);
  assert.deepEqual([s.saved.choice, s.saved.queued, s.saved.summary], [choice, queued, null]);
});

test('the record of a redo of files keeps the sessions of before the restore, and the conversation starts without one', async () => {
  const s = await changed();
  s.saved.sessions = { claude: 'the session of the CLI' };
  const { id } = await s.restore('m1', 'files', 3);
  await s.history.acknowledge(id);
  const path = join(s.store, 'journals', `${id}.json`);
  const { before, after } = json(path);
  assert.deepEqual([before.sessions, s.saved.sessions], [{ claude: 'the session of the CLI' }, {}]);
  await s.redo(id, 4);
  assert.deepEqual([json(path).before, json(path).after, s.saved.sessions], [before, after, {}]);
});
