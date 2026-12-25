// What the history refuses to read, save and put back, and what it shows while a turn is being closed.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { openRoot } from '../../../../src/native/index.ts';
import { CapturePolicy, allowed } from '../../../../src/projects/rewind/policy.ts';
import { CONVERSATION, Desk, json, key, message, newFolder } from './support.ts';

const captured = async (name = 'file'): Promise<Desk> => {
  const s = await Desk.start();
  s.write(name, 'before\n');
  s.git.names = [name];
  await s.capture('m1', 1);
  s.write(name, 'after\n');
  return s;
};

test('a credential file moved by a variable is refused by its place, however the variable writes it', async () => {
  const folder = newFolder();
  writeFileSync(join(folder, 'ordinary'), 'fake credentials');
  const aliased = `${folder}/sub/../ordinary`;
  const moved = (name: string): string | undefined => (name === 'AWS_SHARED_CREDENTIALS_FILE' ? aliased : undefined);
  const none = (): undefined => undefined;
  assert.equal(allowed(folder, 'ordinary', moved), false);
  assert.ok(allowed(folder, 'source.rs', none) && allowed(folder, 'ordinary', none));
  const root = await openRoot(folder);
  const file = await root.openFile('ordinary');
  assert.equal(await new CapturePolicy(root.path, moved).allowsFile('ordinary', file), false);
  assert.equal(await new CapturePolicy(root.path, none).allowsFile('ordinary', file), true);
  file.close();
  root.close();
  assert.equal(new CapturePolicy(folder, none).canReuseAdmission('ordinary'), true);
  assert.equal(new CapturePolicy(folder, none).canReuseAdmission('sub/ordinary'), false, 'a folder on the way can change its names');
  assert.equal(new CapturePolicy(folder, moved).canReuseAdmission('ordinary'), false, 'a credential moved since asks again');
});

test('a file is judged by the name of what is really open, not by the name that was asked for', async () => {
  const folder = newFolder();
  writeFileSync(join(folder, 'ordinary.txt'), 'allowed contents');
  writeFileSync(join(folder, 'credentials.json'), 'fake credentials');
  const root = await openRoot(folder);
  const [secretFile, plain] = [await root.openFile('credentials.json'), await root.openFile('ordinary.txt')];
  const policy = new CapturePolicy(root.path);
  assert.equal(await policy.allowsFile('ordinary.txt', secretFile), false);
  assert.equal(await policy.allowsFile('ordinary.txt', plain), true);
  secretFile.close();
  plain.close();
  root.close();
});

test('going back neither reads nor changes a current file that is a credential', async (t) => {
  const s = await captured('ordinary');
  await s.seal(2);
  writeFileSync(s.path('credentials.json'), 'fake credentials');
  const root = await openRoot(s.folder);
  const file = await root.openFile('credentials.json');
  const read = t.mock.method(Object.getPrototypeOf(file) as typeof file, 'readStable');
  file.close();
  // The same look restore and undo take at what is there now.
  const history = s.history as unknown as { current(root: unknown, path: string): Promise<unknown> };
  await assert.rejects(history.current(root, 'credentials.json'), key('path'));
  assert.equal(read.mock.callCount(), 0);
  read.mock.restore();
  root.close();
  const before = process.env['AWS_SHARED_CREDENTIALS_FILE'];
  t.after(() => void (before === undefined ? delete process.env['AWS_SHARED_CREDENTIALS_FILE'] : (process.env['AWS_SHARED_CREDENTIALS_FILE'] = before)));
  process.env['AWS_SHARED_CREDENTIALS_FILE'] = s.path('ordinary');
  assert.deepEqual((await s.restore('m1', 'files', 3)).failed, ['ordinary']);
  assert.equal(s.read('ordinary'), 'after\n');
});

test('while the record of a closed turn is being written nothing calls it saved and nothing of it is shown', async () => {
  const s = await captured();
  const history = s.history as unknown as { savePoint(point: unknown): Promise<void> };
  const save = history.savePoint.bind(history);
  let looked = 0;
  history.savePoint = async (point) => {
    looked++;
    assert.equal(s.history.list(CONVERSATION)[0]!.sealed, false);
    const review = s.history.review(CONVERSATION, 'm1', 0);
    assert.deepEqual([review.sealed, review.files, review.coverage.unavailable], [false, [], false]);
    await assert.rejects(s.history.reviewPatch(CONVERSATION, 'm1', 'file', 0), key('unavailable'));
    await save(point);
  };
  await s.seal(2);
  assert.equal(looked, 1);
  assert.equal(s.history.list(CONVERSATION)[0]!.sealed, true);
  assert.ok((await s.history.reviewPatch(CONVERSATION, 'm1', 'file', 0)).lines.includes('+after'));
});

test('undoing a restore brings back the choices the shortened conversation had dropped', async () => {
  const s = await Desk.start();
  const value = (messageId: string) => ({ messageId, block: 0, source: 'digest', value: [true] });
  s.saved.messages.push(message('a', { role: 'assistant' }), message('cut'), message('b', { role: 'assistant' }));
  s.saved.piece_values = [value('a'), value('b')];
  const { id } = await s.restore('cut', 'conversation', 2);
  assert.deepEqual(s.saved.piece_values, [value('a')]);
  await s.redo(id, 3);
  assert.deepEqual(s.saved.piece_values, [value('a'), value('b')]);
});

test('a point of the files never keeps the choices, and a journal of an earlier version, with none, still loads and undoes', async () => {
  const s = await captured();
  const value = { messageId: 'm1', block: 0, source: 'digest', value: [true] };
  const saved = { sessions: {}, tentative: {}, choice: null, plan: null, context: null, summary: null, piece_values: [value] };
  const point = await s.history.capture({ root: s.folder, conversation: CONVERSATION, saved, message: 'm2', turn: 't2', at: 2, unknownAuthor: false });
  assert.deepEqual(s.history.points.get(point.id)!.saved.piece_values, []);
  s.saved.messages.push(message('a', { role: 'assistant' }), message('cut'));
  const { id } = await s.restore('cut', 'conversation', 3);
  const found = [...s.history.journals.values()].find((journal) => journal.id === id)!;
  const path = join(s.data, 'rewind', found.folder, 'journals', `${id}.json`);
  const record = json(path);
  delete record.before.piece_values;
  delete record.after.piece_values;
  writeFileSync(path, JSON.stringify(record));
  await s.reopen(4);
  await s.redo(id, 5);
  assert.deepEqual([s.saved.messages.map((m) => m.id), s.saved.piece_values], [['m1', 'a', 'cut'], []]);
});
