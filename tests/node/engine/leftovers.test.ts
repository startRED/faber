import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { type Leftovers, leftoversOf } from '../../../src/engine/conversations/leftovers.ts';
import type { Conversation, Project } from '../../../src/shared/model.ts';
import { allowRemovals, endRemovals } from '../../../src/store/removal.ts';
import { workIn } from '../projects/git_support.ts';
import { temporaryFolder } from '../temp.ts';
import { windowWorld } from './window-world.ts';

const root = temporaryFolder('leftovers');
const windows = process.platform === 'win32';
const TAG = '0123456789ab';
let worlds = 0;
const world = (t: TestContext) => {
  const base = join(root, `w${++worlds}`);
  const [dataDir, chatDir] = [join(base, 'data'), join(base, 'chats')];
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
  const run = (memory = () => loaded): Leftovers => leftoversOf({ dataDir, chatDir, store, log: (line) => void logged.push(line) }, memory);
  const put = (...path: string[]): string => {
    const file = join(base, ...path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, 'words');
    return file;
  };
  const saved = (id: string, workingFolder?: string): void => writeFileSync(put('data', 'conversations', `${id}.json`), JSON.stringify({ id, workingFolder, sessions: {} }));
  /** What is left among the chats and what was attached, by name. */
  const left = (): string[] => [chatDir, join(dataDir, 'attachments')].flatMap((top) => (existsSync(top) ? readdirSync(top) : [])).sort();
  const asides = (): string[] => left().filter((name) => name.startsWith('.faber-gone-'));
  t.after(allowRemovals);
  return { base, dataDir, chatDir, logged, run, put, projects, loaded, store, saved, left, asides };
};
type World = ReturnType<typeof world>;
const until = async (what: () => boolean, why: string): Promise<void> => {
  const end = performance.now() + 10_000;
  while (!what() && performance.now() < end) await new Promise((done) => setTimeout(done, 5));
  assert.ok(what(), why);
};
/** The next start of Faber, until it has nothing more to remove. */
const nextStart = async (w: World, gone: () => boolean = () => w.asides().length === 0): Promise<void> => {
  const next = w.run();
  await next.resume();
  await until(gone, 'the next start left something');
  await next.stop();
};

test('both folders of a deleted conversation leave their place before the answer, then go, and the others stay', async (t) => {
  const w = world(t);
  w.put('chats', 'one', 'deep', 'work.txt');
  w.put('data', 'attachments', 'one', 'picture.png');
  const others = [w.put('chats', 'two', 'work.txt'), w.put('data', 'attachments', 'two', 'picture.png')];
  const leftovers = w.run();
  await leftovers.remove('one');
  assert.deepEqual([existsSync(join(w.chatDir, 'one')), existsSync(join(w.dataDir, 'attachments', 'one'))], [false, false]);
  await leftovers.remove('never-had-any');
  await until(() => w.asides().length === 0, 'the renamed folders stayed');
  await leftovers.stop();
  assert.deepEqual([w.left(), w.logged, others.every((file) => existsSync(file))], [['two', 'two'], [], true]);
});

test('concurrent deletions share one answer through folder cleanup', async (t) => {
  const { s, engine } = await windowWorld(join(root, 'concurrent'));
  t.after(() => engine.stop());
  const { id } = s.conversations.create({ area: 'chat', title: 'One' });
  await s.conversations.saved(id);
  const folder = await s.conversations.folder(id);
  const first = s.conversations.remove(id);
  const second = s.conversations.remove(id);
  await Promise.all([first, second]);
  assert.ok(first === second);
  assert.ok(!existsSync(folder));
});

test('a chat that takes the folder during rename retries keeps its files', { skip: !windows }, async (t) => {
  const w = world(t);
  const file = w.put('chats', 'one', 'work.txt');
  t.after(workIn(dirname(file)));
  let checks = 0;
  const leftovers = w.run(() => checks++ ? [{ id: 'two', workingFolder: dirname(file) }] : []);
  await leftovers.remove('one');
  assert.ok(existsSync(file));
});

test('a page saved right after the answer stays, also over the next start', async (t) => {
  const w = world(t);
  for (let i = 0; i < 1_000; i++) w.put('chats', 'one', `d${i % 10}`, `f${i}`);
  const leftovers = w.run();
  await leftovers.remove('one');
  const page = w.put('chats', 'one', 'page.txt');
  await until(() => w.asides().length === 0, 'the removal did not end');
  await leftovers.stop();
  await nextStart(w);
  assert.deepEqual([existsSync(page), readdirSync(w.chatDir)], [true, ['one']]);
});

test('a folder in use loses what will go before the answer, and what is left or put there after it stays for good', { skip: !windows }, async (t) => {
  const w = world(t);
  w.put('chats', 'one', 'busy', 'work.txt');
  w.put('chats', 'one', 'deep', 'work.txt');
  w.put('data', 'attachments', 'one', 'picture.png');
  const free = workIn(join(w.chatDir, 'one', 'busy'));
  const leftovers = w.run();
  let page = '';
  try {
    const from = performance.now();
    await leftovers.remove('one');
    assert.ok(performance.now() - from < 8_000, `the answer took ${performance.now() - from} ms`);
    assert.deepEqual([readdirSync(join(w.chatDir, 'one')), readdirSync(join(w.chatDir, 'one', 'busy')), w.logged.length], [['busy'], [], 1]);
    page = w.put('chats', 'one', 'page.txt');
  } finally {
    free();
  }
  await until(() => w.asides().length === 0, 'what was attached stayed');
  await leftovers.stop();
  w.put('chats', `.faber-gone-other-${TAG}`, 'work.txt');
  await nextStart(w);
  assert.deepEqual([existsSync(page), readdirSync(w.chatDir)], [true, ['one']]);
});

test('closing does not wait for a large removal, and the next start finishes it', async (t) => {
  const w = world(t);
  for (let i = 0; i < 3_000; i++) w.put('chats', 'one', `d${i % 30}`, `f${i}`);
  const leftovers = w.run();
  await leftovers.remove('one');
  const from = performance.now();
  endRemovals();
  await leftovers.stop();
  assert.ok(performance.now() - from < 5_000, `closing waited ${performance.now() - from} ms`);
  allowRemovals();
  // One that was renamed right before Faber ended.
  w.put('data', 'attachments', `.faber-gone-two-${TAG}`, 'picture.png');
  await nextStart(w);
  assert.deepEqual(w.left(), []);
});

test('a start removes only the names a deletion gives', async (t) => {
  const w = world(t);
  const names = ['.faber-gone-one', `.faber-gone-${TAG}`, '.faber-gone-one-0123456789a', `.faber-gone-one-${TAG}0`, `.faber-gone-one-${TAG.toUpperCase()}`, `.faber-gone-o.e-${TAG}`, `faber-gone-one-${TAG}`, `.faber-gone-one-${TAG}.old`, 'one'];
  const kept = names.map((name) => w.put('chats', name, 'letter.txt'));
  kept.push(w.put('data', 'attachments', 'one', 'picture.png'));
  w.put('chats', `.faber-gone-a-b_c-${TAG}`, 'deep', 'work.txt');
  await nextStart(w, () => !existsSync(join(w.chatDir, `.faber-gone-a-b_c-${TAG}`)));
  assert.deepEqual(kept.filter((file) => !existsSync(file)), []);
  assert.deepEqual(w.left(), [...names, 'one'].sort());
});

test('a link is removed itself, and what it leads to stays', async (t) => {
  const w = world(t);
  const file = w.put('outside', 'letter.txt');
  w.put('chats', 'one', 'work.txt');
  for (const name of ['two', `.faber-gone-three-${TAG}`, join('one', 'link')]) symlinkSync(join(w.base, 'outside'), join(w.chatDir, name), 'junction');
  const leftovers = w.run();
  await Promise.all(['one', 'two'].map((id) => leftovers.remove(id)));
  await leftovers.resume();
  await until(() => w.left().length === 0, 'something stayed');
  await leftovers.stop();
  assert.ok(existsSync(file));
});

test('a folder that a project or another chat works in stays, and what was attached goes all the same', async (t) => {
  const ways: Record<string, (w: World, folder: string) => void> = {
    'a project': (w, folder) => void w.projects.push(folder),
    'a project inside it': (w, folder) => void w.projects.push(join(folder, 'deep')),
    'a project by a link': (w, folder) => {
      symlinkSync(folder, join(w.base, 'link'), 'junction');
      w.projects.push(join(w.base, 'link', 'deep'));
    },
    'a chat in memory': (w, folder) => void w.loaded.push({ id: 'two', workingFolder: folder }),
    'a saved chat': (w, folder) => w.saved('two', join(folder, 'deep')),
    'a damaged chat that names it': (w, folder) => writeFileSync(w.put('data', 'conversations', 'two.json'), `{"id":"two","workingFolder":${JSON.stringify(folder)},"sess`),
    ...(windows && { 'another spelling': (w: World, folder: string) => w.saved('two', `\\\\?\\${folder.toUpperCase()}`) }),
  };
  for (const [name, use] of Object.entries(ways)) {
    const w = world(t);
    const file = w.put('chats', 'one', 'deep', 'work.txt');
    const free = w.put('chats', 'three', 'work.txt');
    w.put('data', 'attachments', 'one', 'picture.png');
    use(w, join(w.chatDir, 'one'));
    const leftovers = w.run();
    await leftovers.remove('one');
    await leftovers.remove('three');
    await until(() => w.asides().length === 0, name);
    await leftovers.stop();
    assert.deepEqual([existsSync(file), existsSync(free), existsSync(join(w.dataDir, 'attachments', 'one'))], [true, false, false], name);
  }
});

test('who works beside the folder or around all of Faber does not keep it', async (t) => {
  const { base, chatDir, run, put, projects, loaded, saved, left } = world(t);
  put('chats', 'one', 'work.txt');
  // Somebody's home folder as a project is around everything Faber has.
  projects.push(join(chatDir, 'one-more'), join(chatDir, 'on'), base, chatDir);
  loaded.push({ id: 'one', workingFolder: join(chatDir, 'one') }, { id: 'two' });
  saved('three', join(chatDir, 'three'));
  const leftovers = run();
  await leftovers.remove('one');
  await until(() => left().length === 0, 'it stayed');
  await leftovers.stop();
});

test('a folder that leads out of Faber stays for a project around where it leads', { skip: !windows }, async (t) => {
  const { base, chatDir, run, put, projects } = world(t);
  put('project', 'part', 'work.txt');
  mkdirSync(chatDir, { recursive: true });
  symlinkSync(join(base, 'project', 'part'), join(chatDir, 'one'), 'junction');
  projects.push(join(base, 'project'));
  const leftovers = run();
  await leftovers.remove('one');
  await leftovers.stop();
  assert.ok(existsSync(join(chatDir, 'one', 'work.txt')));
});

test('a folder given by the network name of this PC is the same one', { skip: !windows }, async (t) => {
  const { chatDir, run, put, projects } = world(t);
  const file = put('chats', 'one', 'deep', 'work.txt');
  const shared = join(chatDir, 'one', 'deep').replace(/^([a-z]):/i, '\\\\localhost\\$1$');
  if (!existsSync(shared)) return t.skip('this account does not see the shares of its drives');
  projects.push(shared);
  const leftovers = run();
  await leftovers.remove('one');
  await leftovers.stop();
  assert.ok(existsSync(file));
});

test('the files of a folder the person chose for the chat itself stay', async (t) => {
  for (const inside of ['', 'deep']) {
    const w = world(t);
    const file = w.put('chats', 'one', 'deep', 'work.txt');
    w.put('data', 'attachments', 'one', 'picture.png');
    const leftovers = w.run();
    await leftovers.remove('one', join(w.chatDir, 'one', inside));
    await leftovers.stop();
    assert.deepEqual([existsSync(file), existsSync(join(w.dataDir, 'attachments', 'one'))], [true, false]);
  }
});

test('in doubt about who works there the folder stays', async (t) => {
  const doubts: Record<string, (w: World) => void> = {
    'the projects cannot be read': (w) => void (w.store.projects.checked = () => Promise.reject(new Error('damaged'))),
    ...Object.fromEntries(['', '\0'.repeat(300), '{"id":"two","title":"T', '{"id":"two","choice":{}'].map((text) => [
      `a chat is ${JSON.stringify(text).slice(0, 30)}`,
      (w: World) => writeFileSync(w.put('data', 'conversations', 'two.json'), text),
    ])),
  };
  for (const [name, doubt] of Object.entries(doubts)) {
    const w = world(t);
    const files = [w.put('chats', 'one', 'work.txt'), w.put('chats', `.faber-gone-two-${TAG}`, 'work.txt')];
    doubt(w);
    const leftovers = w.run();
    await leftovers.remove('one');
    await leftovers.resume();
    await until(() => w.asides().length === 0, name);
    await leftovers.stop();
    assert.equal(w.logged.length, 1, name);
    assert.deepEqual(files.map((file) => existsSync(file)), [true, false], name);
  }
});
