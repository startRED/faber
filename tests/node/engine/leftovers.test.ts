// What a deletion could not finish: the folders of a deleted conversation that were in use, or on their way when Faber closed.
import assert from 'node:assert/strict';
import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import disk from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { type Leftovers, leftoversOf } from '../../../src/engine/conversations/leftovers.ts';
import { testClock } from '../../../src/lib/clock.ts';
import type { Conversation, Project } from '../../../src/shared/model.ts';
import { allowRemovals, endRemovals } from '../../../src/store/removal.ts';
import { workIn } from '../projects/git_support.ts';
import { temporaryFolder } from '../temp.ts';

const root = temporaryFolder('leftovers');
const windows = process.platform === 'win32';
const MINUTE = 60_000;
let worlds = 0;
const world = (t: TestContext) => {
  const base = join(root, `w${++worlds}`);
  const [dataDir, chatDir] = [join(base, 'data'), join(base, 'chats')];
  const clock = testClock(Date.now());
  const logged: string[] = [];
  const projects: string[] = [];
  const loaded: Pick<Conversation, 'id' | 'workingFolder'>[] = [];
  const store = {
    projects: { checked: async () => projects.map((path): Project => ({ id: path, name: path, path })) },
    conversations: {
      head: async (id: string): Promise<Conversation | null> => {
        try {
          return JSON.parse(readFileSync(join(dataDir, 'conversations', `${id}.json`), 'utf8')) as Conversation;
        } catch {
          return null;
        }
      },
    },
  };
  const run = (limit?: number) => leftoversOf({ dataDir, chatDir, clock, store, log: (line) => void logged.push(line) }, () => loaded, limit);
  const put = (...path: string[]): string => {
    const file = join(base, ...path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, 'words');
    return file;
  };
  const saved = (id: string, workingFolder?: string): void => writeFileSync(put('data', 'conversations', `${id}.json`), JSON.stringify({ id, workingFolder, sessions: {} }));
  /** The clock of the test stands still, and the files have the time of the disk. */
  const now = (): void => clock.tick(Math.max(0, Date.now() - clock.now()));
  const remove = async (leftovers: Leftovers, id: string): Promise<void> => {
    now();
    (await leftovers.leaving(id)).go();
  };
  /** A note of a deletion that happened now. */
  const noted = (id: string, more: object = {}): void => {
    // The time of the disk, as the engine takes it.
    const at = statSync(put('data', 'attachments', `.removing-${id}`)).mtimeMs;
    clock.tick(Math.max(0, Math.ceil(at) - clock.now()));
    writeFileSync(join(dataDir, 'attachments', `.removing-${id}`), JSON.stringify({ at, there: ['work', 'attached'], aside: [], seen: {}, ...more }));
  };
  t.after(allowRemovals);
  return {
    base, dataDir, chatDir, clock, logged, run, put, projects, loaded, store, saved, now, remove, noted,
    notes: () => readdirSync(join(dataDir, 'attachments')).filter((name) => name.startsWith('.removing-')),
  };
};
const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
const until = async (what: () => boolean, why: string): Promise<void> => {
  for (let i = 0; i < 1_000 && !what(); i++) await new Promise((done) => setTimeout(done, 5));
  assert.ok(what(), why);
};

test('both folders of a deleted conversation go, nothing is left of the note, and the others stay', async (t) => {
  const { chatDir, dataDir, run, put, notes, remove } = world(t);
  put('chats', 'one', 'deep', 'work.txt');
  put('data', 'attachments', 'one', 'picture.png');
  const others = [put('chats', 'two', 'work.txt'), put('data', 'attachments', 'two', 'picture.png')];
  const leftovers = run();
  await remove(leftovers, 'one');
  await remove(leftovers, 'never-had-any');
  await until(() => notes().length === 0, 'the note stayed');
  await leftovers.stop();
  assert.deepEqual([existsSync(join(chatDir, 'one')), existsSync(join(dataDir, 'attachments', 'one')), notes()], [false, false, []]);
  assert.ok(others.every((file) => existsSync(file)));
});

test('a folder in use is tried again in the same run, later each time', { skip: !windows }, async (t) => {
  const { chatDir, clock, logged, run, put, notes, remove } = world(t);
  put('chats', 'one', 'busy', 'work.txt');
  const free = workIn(join(chatDir, 'one', 'busy'));
  try {
    const leftovers = run(50);
    await remove(leftovers, 'one');
    await until(() => logged.length === 1, 'the first try did not end');
    assert.deepEqual([existsSync(join(chatDir, 'one', 'busy', 'work.txt')), notes()], [true, ['.removing-one']], 'nothing is deleted at its place');
    clock.tick(10 * MINUTE);
    await until(() => logged.length === 2, 'no second try');
    clock.tick(19 * MINUTE);
    free();
    await new Promise((done) => setTimeout(done, 50));
    assert.ok(existsSync(join(chatDir, 'one')), 'the third try comes after twice as long');
    clock.tick(MINUTE);
    await until(() => !existsSync(join(chatDir, 'one')) && notes().length === 0, 'it never went');
  } finally {
    free();
  }
});

test('closing does not wait for a folder in use, and the next start finishes it', { skip: !windows }, async (t) => {
  const { chatDir, run, put, notes, clock, logged, remove } = world(t);
  put('chats', 'one', 'busy', 'work.txt');
  const free = workIn(join(chatDir, 'one', 'busy'));
  try {
    const first = run(60_000);
    await remove(first, 'one');
    await wait(300);
    const from = performance.now();
    endRemovals();
    await first.stop();
    assert.ok(performance.now() - from < 5_000, `closing waited ${performance.now() - from} ms`);
    assert.deepEqual([existsSync(join(chatDir, 'one')), notes(), logged], [true, ['.removing-one'], []]);
    clock.tick(60 * MINUTE);
    assert.ok(existsSync(join(chatDir, 'one')), 'nothing goes on in a Faber that closed');
  } finally {
    free();
  }
  allowRemovals();
  const second = run();
  await second.resume();
  await until(() => !existsSync(join(chatDir, 'one')) && notes().length === 0, 'the next start left it');
  await second.stop();
});

test('a start removes only what a note names and no conversation has', async (t) => {
  const { chatDir, run, put, notes, noted, saved } = world(t);
  noted('back');
  saved('back');
  put('data', 'attachments', '.removing-..');
  const kept = [put('chats', 'back', 'work.txt'), put('chats', 'unnamed', 'work.txt'), put('data', 'attachments', 'back', 'picture.png'), put('data', 'keep.txt')];
  put('chats', 'gone', 'work.txt');
  noted('gone');
  const leftovers = run();
  await leftovers.resume();
  await until(() => notes().length === 1, 'the notes stayed');
  await leftovers.stop();
  assert.ok(kept.every((file) => existsSync(file)), 'a conversation that is there again keeps its folders, and a folder nobody noted stays');
  assert.deepEqual([existsSync(join(chatDir, 'gone')), notes()], [false, ['.removing-..']]);
});

test('a folder that a project or another chat works in stays, and what was attached goes all the same', async (t) => {
  const ways: Record<string, (w: ReturnType<typeof world>, folder: string) => void> = {
    'a project': (w, folder) => void w.projects.push(folder),
    'a project inside it': (w, folder) => void w.projects.push(join(folder, 'deep')),
    'a project by a link': (w, folder) => {
      symlinkSync(folder, join(w.base, 'link'), 'junction');
      w.projects.push(join(w.base, 'link', 'deep'));
    },
    'a chat in memory': (w, folder) => void w.loaded.push({ id: 'two', workingFolder: folder }),
    'a saved chat': (w, folder) => w.saved('two', join(folder, 'deep')),
    ...(windows && { 'another spelling': (w: ReturnType<typeof world>, folder: string) => w.saved('two', `\\\\?\\${folder.toUpperCase()}`) }),
  };
  for (const [name, use] of Object.entries(ways)) {
    const w = world(t);
    const file = w.put('chats', 'one', 'deep', 'work.txt');
    w.put('data', 'attachments', 'one', 'picture.png');
    use(w, join(w.chatDir, 'one'));
    const leftovers = w.run();
    await w.remove(leftovers, 'one');
    await until(() => w.notes().length === 0, name);
    await leftovers.stop();
    assert.deepEqual([existsSync(file), existsSync(join(w.dataDir, 'attachments', 'one'))], [true, false], name);
  }
});

test('who works beside the folder or around all of Faber does not keep it', async (t) => {
  const { base, chatDir, run, put, projects, loaded, saved, remove, notes } = world(t);
  put('chats', 'one', 'work.txt');
  // Somebody's home folder as a project is around everything Faber has.
  projects.push(join(chatDir, 'one-more'), join(chatDir, 'on'), base, chatDir);
  loaded.push({ id: 'one', workingFolder: join(chatDir, 'one') }, { id: 'two' });
  saved('three', join(chatDir, 'three'));
  const leftovers = run();
  await remove(leftovers, 'one');
  await until(() => !existsSync(join(chatDir, 'one')) && notes().length === 0, 'it stayed');
  await leftovers.stop();
});

test('a folder that leads out of Faber stays for a project around where it leads', { skip: !windows }, async (t) => {
  const { base, chatDir, run, put, projects, remove, logged } = world(t);
  put('project', 'part', 'work.txt');
  mkdirSync(chatDir, { recursive: true });
  symlinkSync(join(base, 'project', 'part'), join(chatDir, 'one'), 'junction');
  projects.push(join(base, 'project'));
  const leftovers = run();
  await remove(leftovers, 'one');
  await until(() => logged.length === 1, 'it went');
  await leftovers.stop();
  assert.ok(existsSync(join(chatDir, 'one', 'work.txt')));
});

test('the files of a folder the person chose for the chat itself stay', async (t) => {
  for (const inside of ['', 'deep']) {
    const w = world(t);
    const file = w.put('chats', 'one', 'deep', 'work.txt');
    w.put('data', 'attachments', 'one', 'picture.png');
    const leftovers = w.run();
    (await leftovers.leaving('one', join(w.chatDir, 'one', inside))).go();
    await until(() => w.notes().length === 0, 'the note stayed');
    await leftovers.stop();
    assert.deepEqual([existsSync(file), existsSync(join(w.dataDir, 'attachments', 'one'))], [true, false]);
  }
});

test('in doubt about who works there the folder stays, and goes once that is known', async (t) => {
  const doubts: Record<string, (w: ReturnType<typeof world>) => () => void> = {
    'the projects cannot be read': (w) => {
      const { checked } = w.store.projects;
      w.store.projects.checked = () => Promise.reject(new Error('damaged'));
      return () => void (w.store.projects.checked = checked);
    },
    ...Object.fromEntries(['', '\0'.repeat(300), '{"id":"two","title":"T', '{"id":"two","choice":{}'].map((text) => [`a chat is ${JSON.stringify(text).slice(0, 30)}`, (w: ReturnType<typeof world>) => {
      const file = w.put('data', 'conversations', 'two.json');
      writeFileSync(file, text);
      return () => unlinkSync(file);
    }])),
  };
  for (const [name, doubt] of Object.entries(doubts)) {
    const w = world(t);
    const file = w.put('chats', 'one', 'work.txt');
    const repair = doubt(w);
    const leftovers = w.run();
    await w.remove(leftovers, 'one');
    await until(() => w.logged.length === 1, name);
    assert.deepEqual([existsSync(file), w.notes()], [true, ['.removing-one']], name);
    repair();
    w.clock.tick(10 * MINUTE);
    await until(() => !existsSync(file) && w.notes().length === 0, name);
    await leftovers.stop();
  }
});

test('a damaged chat keeps the folder it names, and no other', async (t) => {
  const { chatDir, run, put, remove, notes } = world(t);
  const [one, two] = [put('chats', 'one', 'work.txt'), put('chats', 'two', 'work.txt')];
  writeFileSync(put('data', 'conversations', 'three.json'), `{"id":"three","workingFolder":${JSON.stringify(join(chatDir, 'two'))},"sess`);
  const leftovers = run();
  await remove(leftovers, 'one');
  await remove(leftovers, 'two');
  await until(() => !existsSync(one) && notes().length === 0, 'it stayed');
  await leftovers.stop();
  assert.ok(existsSync(two));
});

test('a record that cannot be seen is not taken for a deleted one', async (t) => {
  const { dataDir, run, put, notes, noted } = world(t);
  const file = put('chats', 'one', 'work.txt');
  noted('one');
  const { lstat } = disk;
  t.mock.method(disk, 'lstat', (async (path: string) => {
    if (path === join(dataDir, 'conversations', 'one.json')) throw Object.assign(new Error('refused'), { code: 'EACCES' });
    return lstat(path);
  }) as typeof lstat);
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  const leftovers = run();
  await leftovers.resume();
  await until(() => notes().length === 0, 'the note stayed');
  await leftovers.stop();
  assert.ok(existsSync(file));
});

test('a later try keeps a folder with anything in it that came after the deletion', async (t) => {
  const ways: Record<string, (folder: string, outside: string) => void> = {
    'a new file': (folder) => writeFileSync(join(folder, 'deep', 'page.txt'), 'mine'),
    'a new folder': (folder) => mkdirSync(join(folder, 'deep', 'empty')),
    'an old file changed': (folder) => writeFileSync(join(folder, 'deep', 'work.txt'), 'mine'),
    'an old file moved in': (folder, outside) => renameSync(join(outside, 'old', 'letter.txt'), join(folder, 'letter.txt')),
    'an old folder moved in': (folder, outside) => renameSync(join(outside, 'old'), join(folder, 'deep', 'old')),
    'an old folder moved in, and something in it deleted': (folder, outside) => {
      renameSync(join(outside, 'old'), join(folder, 'deep', 'old'));
      unlinkSync(join(folder, 'deep', 'old', 'letter.txt'));
    },
    'a page with its time put back': (folder) => {
      writeFileSync(join(folder, 'page.txt'), 'mine');
      utimesSync(join(folder, 'page.txt'), 1, 1);
    },
  };
  for (const [name, change] of Object.entries(ways)) {
    const w = world(t);
    w.put('outside', 'old', 'letter.txt');
    w.put('outside', 'old', 'picture.png');
    const file = w.put('chats', 'one', 'deep', 'work.txt');
    await wait(60);
    w.noted('one');
    await wait(60);
    change(join(w.chatDir, 'one'), join(w.base, 'outside'));
    w.now();
    const leftovers = w.run();
    await leftovers.resume();
    await until(() => w.notes().length === 0, name);
    await leftovers.stop();
    assert.ok(existsSync(file), name);
  }
});

test('the next try of the same run keeps what the person did meanwhile', { skip: !windows }, async (t) => {
  const { chatDir, clock, logged, run, put, notes, remove, now } = world(t);
  put('chats', 'one', 'busy', 'work.txt');
  const free = workIn(join(chatDir, 'one', 'busy'));
  try {
    const leftovers = run(50);
    await remove(leftovers, 'one');
    await until(() => logged.length === 1, 'the first try did not end');
    await wait(60);
    const page = put('chats', 'one', 'page.txt');
    now();
    free();
    clock.tick(10 * MINUTE);
    await until(() => notes().length === 0, 'the note stayed');
    await leftovers.stop();
    assert.ok(existsSync(page));
  } finally {
    free();
  }
});

test('what is done in the folder while a try waits for it keeps it', { skip: !windows }, async (t) => {
  const ways: Record<string, (w: ReturnType<typeof world>) => void> = {
    'a page': (w) => void w.put('chats', 'one', 'page.txt'),
    'the chat is back': (w) => w.saved('one'),
    'a project': (w) => void w.projects.push(join(w.chatDir, 'one')),
    'a project by a link': (w) => {
      symlinkSync(join(w.chatDir, 'one'), join(w.base, 'link'), 'junction');
      w.projects.push(join(w.base, 'link'));
    },
    'a chat': (w) => void w.loaded.push({ id: 'two', workingFolder: join(w.chatDir, 'one') }),
  };
  for (const [name, use] of Object.entries(ways)) {
    const w = world(t);
    const file = w.put('chats', 'one', 'busy', 'work.txt');
    const free = workIn(join(w.chatDir, 'one', 'busy'));
    try {
      const leftovers = w.run(60_000);
      await w.remove(leftovers, 'one');
      await wait(250);
      use(w);
      await wait(150);
      free();
      await until(() => w.notes().length === 0, name);
      await leftovers.stop();
      assert.deepEqual([existsSync(file), readdirSync(w.chatDir)], [true, ['one']], name);
    } finally {
      free();
    }
  }
});

test('closing at once keeps the time the disk gave the deletion, so the next start does not take its last file for a new one', { skip: !windows }, async (t) => {
  const { chatDir, dataDir, run, put, clock, remove, notes } = world(t);
  put('chats', 'one', 'busy', 'work.txt');
  const free = workIn(join(chatDir, 'one', 'busy'));
  try {
    const first = run();
    await remove(first, 'one');
    const [, written] = [await first.stop(), JSON.parse(readFileSync(join(dataDir, 'attachments', '.removing-one'), 'utf8')) as { at: number }];
    assert.notEqual(written.at, clock.now(), 'the time of the clock');
  } finally {
    free();
  }
  clock.tick(MINUTE);
  const second = run();
  await second.resume();
  await until(() => !existsSync(join(chatDir, 'one')) && notes().length === 0, 'the next start left it');
  await second.stop();
});

test('what is put at the old place while the folder goes is never touched', async (t) => {
  const { chatDir, run, put, remove, notes } = world(t);
  for (let i = 0; i < 3_000; i++) {
    if (i % 100 === 0) mkdirSync(join(chatDir, 'one', `d${i / 100}`), { recursive: true });
    writeFileSync(join(chatDir, 'one', `d${Math.floor(i / 100)}`, `f${i}`), '');
  }
  const leftovers = run();
  await remove(leftovers, 'one');
  await until(() => Array.from({ length: 30 }, (_, i) => join(chatDir, 'one', `d${i}`)).some((folder) => !existsSync(folder)), 'nothing went');
  const page = put('chats', 'one', 'page.txt');
  await until(() => notes().length === 0, 'the removal did not end');
  await leftovers.stop();
  assert.deepEqual([existsSync(page), readdirSync(chatDir)], [true, ['one']]);
});

test('a chat that comes back while its folder goes has what is left of it', { skip: !windows }, async (t) => {
  const { chatDir, run, put, saved, noted, notes } = world(t);
  put('chats', '.faber-gone-one', 'busy', 'work.txt');
  noted('one', { there: [], aside: ['work'] });
  const free = workIn(join(chatDir, '.faber-gone-one', 'busy'));
  const leftovers = run(60_000);
  try {
    await leftovers.resume();
    await until(() => !existsSync(join(chatDir, '.faber-gone-one', 'busy', 'work.txt')), 'the removal did not begin');
    saved('one');
    await wait(150);
    free();
    await until(() => notes().length === 0, 'the note stayed');
  } finally {
    free();
  }
  await leftovers.stop();
  assert.deepEqual(readdirSync(chatDir), ['one']);
});

test('a folder that was called like a renamed one before the deletion stays', async (t) => {
  const { chatDir, run, put, remove, notes } = world(t);
  const theirs = put('chats', '.faber-gone-one', 'letter.txt');
  put('chats', 'one', 'work.txt');
  const leftovers = run();
  await remove(leftovers, 'one');
  await until(() => notes().length === 0, 'the note stayed');
  await leftovers.stop();
  assert.deepEqual([existsSync(theirs), readdirSync(chatDir)], [true, ['.faber-gone-one']]);
});

test('Faber ended right after the rename: the next start looks at the folder before it deletes anything', async (t) => {
  const states = { nothing: ['gone'], 'a page': ['one'], 'a page, and another folder there': ['one', 'one-kept'] };
  for (const [name, left] of Object.entries(states)) {
    const w = world(t);
    w.put('chats', '.faber-gone-one', 'work.txt');
    w.put('chats', 'gone', 'x');
    await wait(60);
    w.noted('one');
    await wait(60);
    if (name !== 'nothing') w.put('chats', '.faber-gone-one', 'page.txt');
    if (left.length === 2) w.put('chats', 'one', 'new.txt');
    w.now();
    const leftovers = w.run();
    await leftovers.resume();
    await until(() => w.notes().length === 0, name);
    await leftovers.stop();
    assert.deepEqual(readdirSync(w.chatDir).filter((entry) => entry !== 'gone'), left.filter((entry) => entry !== 'gone'), name);
    if (left.length === 2) assert.ok(existsSync(join(w.chatDir, 'one-kept', 'page.txt')) && existsSync(join(w.chatDir, 'one', 'new.txt')));
  }
});

test('a clock that was hours ahead at the deletion does not hide what was done since', { skip: !windows }, async (t) => {
  const { chatDir, dataDir, clock, run, put, logged, notes, remove } = world(t);
  put('chats', 'one', 'busy', 'work.txt');
  const free = workIn(join(chatDir, 'one', 'busy'));
  try {
    const first = run(50);
    await remove(first, 'one');
    await until(() => logged.length === 1, 'the first try did not end');
    await first.stop();
    const note = join(dataDir, 'attachments', '.removing-one');
    const written = JSON.parse(readFileSync(note, 'utf8')) as { at: number };
    writeFileSync(note, JSON.stringify({ ...written, at: written.at + 180 * MINUTE }));
    const page = put('chats', 'one', 'page.txt');
    free();
    clock.tick(181 * MINUTE);
    const second = run();
    await second.resume();
    await until(() => notes().length === 0, 'the note stayed');
    await second.stop();
    assert.ok(existsSync(page));
  } finally {
    free();
  }
});

test('a folder given by the network name of this PC is the same one', { skip: !windows }, async (t) => {
  const { chatDir, run, put, projects, remove, notes } = world(t);
  const file = put('chats', 'one', 'deep', 'work.txt');
  const shared = join(chatDir, 'one', 'deep').replace(/^([a-z]):/i, '\\\\localhost\\$1$');
  if (!existsSync(shared)) return t.skip('this account does not see the shares of its drives');
  projects.push(shared);
  const leftovers = run();
  await remove(leftovers, 'one');
  await until(() => notes().length === 0, 'the note stayed');
  await leftovers.stop();
  assert.ok(existsSync(file));
});

test('Faber ends at any step of a deletion: with the record there the folders stay, without it the next start removes them', async (t) => {
  const { chatDir, dataDir, run, put, notes, saved, now } = world(t);
  const file = put('chats', 'one', 'work.txt');
  put('data', 'attachments', 'one', 'picture.png');
  saved('one');
  await wait(60);
  now();
  await run().leaving('one');
  assert.deepEqual(notes(), ['.removing-one'], 'written before the record goes');
  const second = run();
  await second.resume();
  await until(() => notes().length === 0, 'the note stayed');
  await second.stop();
  assert.ok(existsSync(file) && existsSync(join(dataDir, 'attachments', 'one')));
  now();
  await run().leaving('one');
  await disk.unlink(join(dataDir, 'conversations', 'one.json'));
  const third = run();
  await third.resume();
  await until(() => notes().length === 0, 'the folders stayed');
  await third.stop();
  assert.ok(!existsSync(join(chatDir, 'one')) && !existsSync(join(dataDir, 'attachments', 'one')));
});

test('a deletion that failed leaves no note', async (t) => {
  const { run, put, notes } = world(t);
  const file = put('chats', 'one', 'work.txt');
  put('data', 'attachments', 'keep.txt');
  await (await run().leaving('one')).stay();
  assert.deepEqual([notes(), existsSync(file)], [[], true]);
});

test('a note nobody can read keeps the folder, as does one from a time that is still to come', async (t) => {
  const { chatDir, run, put, notes, clock } = world(t);
  const all = { there: ['work'], aside: [], seen: {} };
  for (const [id, note] of [['empty', ''], ['cut', '{"at":1'], ['odd', JSON.stringify({ ...all, at: '1' })], ['ahead', JSON.stringify({ ...all, at: clock.now() + MINUTE })]] as const) {
    put('chats', id, 'work.txt');
    writeFileSync(put('data', 'attachments', `.removing-${id}`), note);
  }
  put('data', 'attachments', '.removing-cut.0123456789ab.tmp');
  const leftovers = run();
  await leftovers.resume();
  await until(() => notes().length === 0, 'the notes stayed');
  await leftovers.stop();
  assert.deepEqual(readdirSync(chatDir).sort(), ['ahead', 'cut', 'empty', 'odd']);
});

test('the note never writes into a file it is a second name of', async (t) => {
  const { base, dataDir, run, put, remove, notes } = world(t);
  put('chats', 'one', 'work.txt');
  const other = put('letter.txt');
  mkdirSync(join(dataDir, 'attachments'), { recursive: true });
  linkSync(other, join(dataDir, 'attachments', '.removing-one'));
  const leftovers = run();
  await remove(leftovers, 'one');
  await until(() => notes().length === 0, 'the note stayed');
  await leftovers.stop();
  assert.equal(readFileSync(join(base, 'letter.txt'), 'utf8'), 'words');
});
