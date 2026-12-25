import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { after } from 'node:test';
import { allowedFolder, openChoice } from '../../../src/host/storage_choice.ts';
import { workers } from '../../../src/lib/workers.ts';
import { CHOICE_FILE } from '../../../src/store/storage.ts';
import { AnotherFaber, atStart, cancelMove, FOLDER, type Hold, lastOutcome, type Mover, moveStatus, removeOld, requestMove } from '../../../src/host/storage_choice/storage_move.ts';
import { holdWith } from '../../../src/host/storage_choice/hold.ts';
import { localFolder } from '../../../src/host/folder.ts';
import type { StorageMoveProgress } from '../../../src/shared/host.ts';

/** A chosen folder may stand in no repository, so these stand outside the checkout; on unix not under `/tmp` either. */
const outside = process.platform !== 'win32' ? homedir() : existsSync('F:/wt/ts-tmp') ? 'F:\\wt\\ts-tmp' : tmpdir();
const temporaryFolder = (name: string): string => {
  const folder = mkdtempSync(join(outside, `.faber-${name}-`));
  after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));
  return folder;
};

const profile = () => {
  const root = temporaryFolder('storage');
  const data = join(root, 'Faber');
  const chosen = join(root, 'Chosen');
  mkdirSync(data);
  mkdirSync(chosen);
  writeFileSync(join(data, 'settings.json'), '{}');
  return { root, data, chosen, file: join(root, 'Faber-storage.json') };
};

test('a folder is shown only when it is a real local one', async () => {
  const { root, data } = profile();
  assert.equal((await localFolder(data)).toLowerCase(), data.toLowerCase());
  writeFileSync(join(root, 'demo.exe'), 'MZ');
  for (const [saved, key] of [[join(root, 'demo.exe'), 'missing'], [join(root, 'gone'), 'missing'], ['https://example.com/d', 'notLocal'], ['\\\\server\\share', 'notLocal'], ['//server/share', 'notLocal'], ['demo', 'notLocal'], [`${data}/../x`, 'notLocal'], ['', 'notLocal']] as const) {
    await assert.rejects(localFolder(saved), { key: `error.folder.${key}` }, saved);
  }
  if (process.platform === 'win32') await assert.rejects(localFolder('Q:\\projects\\demo', (letter) => letter === 'Q'), { key: 'error.folder.notLocal' });
});

test('the choice is kept beside the data, owned by this profile, and never inside a repository', async () => {
  const { data, chosen, file } = profile();
  const choice = await openChoice(data, false);
  assert.deepEqual(choice.status(), { folder: data, custom: false, locked: false, notice: null, ask: false });
  const saved = await choice.save(chosen);
  assert.equal(saved.folder, join(chosen, 'Faber-storage'));
  assert.equal(readFileSync(join(saved.folder, '.faber-owner'), 'utf8'), data);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { folder: chosen, roots: [saved.folder] });
  assert.deepEqual(choice.configuration(), { fresh: saved.folder, roots: [saved.folder] });
  assert.equal((await openChoice(data, false)).status().folder, saved.folder);
  mkdirSync(join(chosen, '.git'));
  assert.deepEqual([(await openChoice(data, false)).status().folder, (await openChoice(data, false)).status().notice], [data, 'reason.storage.default']);
  await assert.rejects(choice.save(chosen), { key: 'error.storage.choice' });
  const back = await choice.save(null);
  assert.deepEqual([back.folder, back.custom], [data, false]);
  assert.deepEqual(choice.configuration().roots, [saved.folder], 'a place once chosen stays protected');
});

test('a damaged choice falls back, is never written over, and a test run has none', async () => {
  const { data, chosen, file } = profile();
  writeFileSync(file, '{');
  const choice = await openChoice(data, false);
  assert.equal(choice.status().notice, 'reason.storage.unreadable');
  await assert.rejects(choice.save(chosen), { key: 'error.storage.unreadable' });
  assert.equal(readFileSync(file, 'utf8'), '{');
  const isolated = await openChoice(data, true);
  assert.equal(isolated.status().locked, true);
  await assert.rejects(isolated.writable(), { key: 'error.storage.choice' });
  assert.equal(allowedFolder(join(data, 'x'), data, undefined, false), false);
  assert.equal(allowedFolder('/run/media/me/disk', '/home/me/Faber', '/home/me', true), true);
  assert.equal(allowedFolder('/etc/x', '/home/me/Faber', '/home/me', true), false);
});

const fakeMover = (moved: string[], over: Partial<Mover> = {}): Mover => ({
  plan: async () => [{ id: 'notes', folder: 'plugin/skills/notes', bytes: 5 }],
  recover: async () => undefined,
  run: async (_, root, step) => {
    await step({ at: 'item', id: 'notes', number: 1, total: 1, bytes: 5 });
    await step({ at: 'copied', bytes: 5 });
    moved.push(root);
    return { moved: ['notes'], bytes: 5, left: [], stopped: null };
  },
  oldBytes: async () => 0,
  heldBytes: async () => 0,
  removeOld: async () => {},
  ...over,
});
const held: Hold = async () => ({ close: () => {} });

test('a move runs at a start, once, only for the folder still chosen and outside every project', async () => {
  const { root, data, chosen } = profile();
  const choice = await openChoice(data, false);
  const target = (await choice.save(chosen)).folder;
  const moved: string[] = [];
  const shown: StorageMoveProgress[] = [];
  const shell = { storageMove: (p: StorageMoveProgress) => void shown.push(p) };
  const request = join(data, FOLDER, 'request.json');
  await requestMove(data, choice, true, fakeMover(moved));
  assert.equal((await moveStatus(data, choice, true, fakeMover(moved))).pending, true);
  await atStart(data, choice, undefined, held, fakeMover(moved));
  assert.ok(existsSync(request), 'a shell that cannot show it leaves the request');
  writeFileSync(join(data, 'projects.json'), JSON.stringify([{ path: dirname(target) }]));
  await atStart(data, choice, shell, held, fakeMover(moved));
  assert.deepEqual([moved, (await lastOutcome(data))?.stopped, existsSync(request)], [[], 'error.storage.moveTarget', false]);
  writeFileSync(join(data, 'projects.json'), '{');
  await requestMove(data, choice, true, fakeMover(moved));
  await atStart(data, choice, shell, held, fakeMover(moved));
  assert.deepEqual(moved, [], 'an unreadable list of projects refuses rather than guesses');
  writeFileSync(join(data, 'projects.json'), JSON.stringify([{ path: join(root, 'elsewhere') }]));
  await requestMove(data, choice, true, fakeMover(moved));
  await atStart(data, choice, shell, held, fakeMover(moved));
  assert.deepEqual([moved, (await lastOutcome(data))?.moved, shown[0]?.total, shown.at(-1)?.done], [[target], ['notes'], 1, true]);
  await requestMove(data, choice, true, fakeMover(moved));
  await atStart(data, choice, shell, held, fakeMover(moved, { recover: async () => Promise.reject(new Error('cut')) }));
  assert.deepEqual([moved.length, (await lastOutcome(data))?.stopped], [1, 'error.storage.moveUnrecovered']);
  await requestMove(data, choice, true, fakeMover(moved));
  await atStart(data, choice, shell, held, fakeMover(moved, { run: async () => Promise.reject(new Error('the disk is full')) }));
  assert.equal((await lastOutcome(data))?.stopped, 'error.storage.moveStopped', 'nothing was interrupted, so nothing is said to be');
  const before = moved.length;
  await requestMove(data, choice, true, fakeMover(moved));
  await assert.rejects(atStart(data, choice, shell, async () => undefined, fakeMover(moved)), AnotherFaber);
  assert.deepEqual([moved.length, existsSync(request)], [before, true], 'without the lock nothing is touched');
});

test('a shell that shows no move offers none, and nothing to move is refused', async () => {
  const { data, chosen } = profile();
  const choice = await openChoice(data, false);
  await assert.rejects(requestMove(data, choice, false), { key: 'error.storage.move' });
  await assert.rejects(requestMove(data, choice, true), { key: 'error.storage.moveTarget' });
  await choice.save(chosen);
  await assert.rejects(requestMove(data, choice, true), { key: 'error.storage.moveNothing' });
  await cancelMove(data);
  assert.deepEqual(await moveStatus(data, choice, false), { movable: 0, movableBytes: 0, pending: false, oldBytes: 0, last: null });
  await removeOld(data);
});

test('closing Faber stops a move at its next step, and ends the wait for another Faber', async () => {
  const { data, chosen } = profile();
  const choice = await openChoice(data, false);
  await choice.save(chosen);
  const moved: string[] = [];
  const quit = new AbortController();
  const shell = { storageMove: () => quit.abort() };
  await requestMove(data, choice, true, fakeMover(moved));
  await atStart(data, choice, shell, held, fakeMover(moved, { recover: async () => undefined }), quit.signal);
  assert.deepEqual(moved, [], 'the step after the quit is not taken');
  await requestMove(data, choice, true, fakeMover(moved));
  const asked: number[] = [];
  const busy: Hold = holdWith(async () => null);
  const started = performance.now();
  await assert.rejects(atStart(data, choice, shell, async (file, within, stop) => (asked.push(within), busy(file, within, stop)), fakeMover(moved), quit.signal), AnotherFaber);
  assert.ok(performance.now() - started < 5_000);
  assert.deepEqual(asked.slice(0, 2), [0, 120_000]);
});

test('"Don\'t move" pressed while the request is still measuring is not lost', async () => {
  const { data, chosen } = profile();
  const choice = await openChoice(data, false);
  await choice.save(chosen);
  const measured = Promise.withResolvers<void>();
  const slow = fakeMover([], { plan: async () => (await measured.promise, [{ id: 'notes', folder: 'plugin/skills/notes', bytes: 5 }]) });
  const asked = requestMove(data, choice, true, slow);
  const cancelled = cancelMove(data);
  setTimeout(measured.resolve, 20);
  await Promise.all([asked, cancelled]);
  assert.equal(existsSync(join(data, FOLDER, 'request.json')), false);
});

test('an unreadable choice has the conversations read off the loop, and finds the drive of a copy', async () => {
  const { data, chosen } = profile();
  const root = join(chosen, 'Faber-storage');
  mkdirSync(join(data, 'conversations'), { recursive: true });
  writeFileSync(join(data, 'conversations', 'abc.json'), JSON.stringify({ id: 'abc', copy: { path: join(root, 'copies', 'abc') } }));
  writeFileSync(join(dirname(data), CHOICE_FILE), '{');
  const ran: string[] = [];
  const real = workers();
  const choice = await openChoice(data, false, () => ({ run: (name, ...args) => (ran.push(name), real.run(name, ...args)), close: () => real.close() }));
  assert.deepEqual([ran, choice.configuration().roots], [['copyRoots'], [root]]);
});

test('the request stays until the move is written down, and never opens beside another Faber', async () => {
  const { data, chosen } = profile();
  const choice = await openChoice(data, false);
  const target = (await choice.save(chosen)).folder;
  const request = join(data, FOLDER, 'request.json');
  const shell = { storageMove: () => {} };
  const seen: boolean[] = [];
  const mover = fakeMover([], { run: async (_, __, step) => {
    seen.push(existsSync(request));
    await step({ at: 'item', id: 'notes', number: 1, total: 1, bytes: 5 });
    seen.push(existsSync(request));
    return { moved: ['notes'], bytes: 5, left: [], stopped: null };
  } });
  await requestMove(data, choice, true, mover);
  await assert.rejects(atStart(data, choice, shell, async () => undefined, mover), AnotherFaber);
  assert.ok(existsSync(request));
  await atStart(data, choice, shell, held, mover);
  assert.deepEqual([seen, existsSync(request), target.length > 0], [[true, false], false, true]);
});
