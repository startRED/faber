// The conversations in memory over the real store: what a refused deletion, a deletion during an opening and a full disk
// leave behind. The clock is the test's own, and so is the disk's bad day.
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import type { EngineNews } from '../../../src/contract/news.ts';
import type { ModuleFactory } from '../../../src/contract/ports.ts';
import { buildModules } from '../../../src/engine/build.ts';
import { conversations } from '../../../src/engine/conversations.ts';
import { copiesWith } from '../../../src/engine/copies.ts';
import { siblings } from '../../../src/engine/siblings.ts';
import { waits } from '../../../src/engine/waits.ts';
import { saveAttachments } from '../../../src/engine/conversations/attachments.ts';
import { savedFirst } from '../../../src/host/access.ts';
import { eventBus } from '../../../src/lib/bus.ts';
import { testClock } from '../../../src/lib/clock.ts';
import { newId } from '../../../src/lib/ids.ts';
import * as native from '../../../src/native/index.ts';
import { Fail } from '../../../src/shared/failure.ts';
import { decode } from '../../../src/shared/codec/json.ts';
import { listFile } from '../../../src/shared/codec/store.ts';
import type { Conversation, Message } from '../../../src/shared/model.ts';
import { sanitizeLedger } from '../../../src/store/ledger.ts';
import { openStore } from '../../../src/store/store.ts';
import { workIn } from '../projects/git_support.ts';
import { temporaryFolder } from '../temp.ts';
import { quietChanges, quietSessions } from './support/quiet.ts';

const root = temporaryFolder('conversations');
let worlds = 0;
const fixed = (port: object) => (() => ({ port })) as unknown as ModuleFactory<never>;
const opened = async (t: TestContext, dataDir = join(root, `w${++worlds}`), more: Parameters<typeof buildModules>[1] = {}, now = 1_000_000) => {
  const store = await openStore(dataDir, { parts: { sanitizeLedger } });
  const clock = testClock(now);
  const told: { type: string }[] = [];
  const shell: unknown[] = [];
  const engine = buildModules(
    {
      dataDir, chatDir: `${dataDir}-chat`, installedDataDir: null, test: true, version: '1', clock, newId, native, store,
      news: eventBus<EngineNews>((name, error) => { throw new Error(`the news ${name}`, { cause: error }); }),
      tell: (event) => void told.push(event),
      log: () => {},
      shell: (async (name: string, args: unknown) => void shell.push([name, args])) as never,
    },
    { conversations, turns: fixed({ shrink: () => {}, busy: () => false, current: () => undefined, needsYou: () => false, running: () => ({ items: [], revision: 0 }) }), sessions: fixed({ ...quietSessions, retire: () => {}, live: () => undefined }), helpers: fixed({ leave: () => {}, running: () => [], asking: () => false }), changes: fixed({ ...quietChanges, mayRemove: async () => {}, blocked: () => false }), ...more },
  );
  t.after(async () => {
    await engine.stop();
    await store.close();
  });
  const saved = (id: string): Conversation => JSON.parse(readFileSync(join(dataDir, 'conversations', `${id}.json`), 'utf8'));
  return { engine, store, files: store.conversations as { -readonly [K in keyof typeof store.conversations]: (typeof store.conversations)[K] }, clock, told, shell, port: engine.services.conversations, saved, dataDir };
};
const says = (id: string): Message => ({ id, role: 'user', text: id, at: 1 });
const busy = (): Promise<never> => Promise.reject(new Fail('error.store.write'));
/** The folders of deleted chats that still go. */
const going = (dataDir: string): string[] => [`${dataDir}-chat`, join(dataDir, 'attachments')].flatMap((top) => (existsSync(top) ? readdirSync(top).filter((name) => name.startsWith('.faber-gone-')) : []));
const until = async (what: () => unknown): Promise<void> => {
  // On the real clock: a test here puts its own in place of `setTimeout`, and a busy machine needs the time.
  const end = performance.now() + 10_000;
  while (!what() && performance.now() < end) await pause(5);
  assert.ok(what(), 'it never came');
};

test('a blank chat leaves before disk cleanup and returns if it fails', async (t) => {
  const { files, port } = await opened(t);
  const draft = port.create({ area: 'chat' });
  let absent = false;
  files.remove = () => {
    absent = port.get(draft.id) === undefined;
    return busy();
  };
  await assert.rejects(port.remove(draft.id), { key: 'error.chat.deleteFailed' });
  assert.ok(absent);
  assert.equal(port.get(draft.id), draft);
});
test('a surviving copy works without the original checkout', async (t) => {
  const { port, store, dataDir } = await opened(t, undefined, {
    copies: copiesWith(() => ({})),
    projects: fixed({ folder: async () => { throw new Fail('error.project.missing'); } }),
  });
  const original = join(dataDir, 'offline');
  await store.projects.change(() => [{ id: 'p', name: 'Project', path: original }]);
  const path = join(dataDir, 'copies', 'work');
  const folder = join(path, 'apps', 'web');
  mkdirSync(folder, { recursive: true });
  port.create({ id: 'work', area: 'project', projectId: 'p', copy: { path, root: original, branch: 'b', sub: 'apps/web' } });
  assert.equal(await port.folder('work'), folder);
  await store.projects.change(() => []);
  await assert.rejects(port.folder('work'), { key: 'error.projectGone' });
});

test('a deletion that is refused still saves what was not saved yet', async (t) => {
  const { engine, files, port, saved } = await opened(t);
  const { id } = port.create({ area: 'chat', title: 'Kept' });
  await port.appendSaved(id, [says('one')]);
  port.append(id, [says('two')]);
  const { remove } = files;
  files.remove = busy;
  await assert.rejects(port.remove(id), { key: 'error.chat.deleteFailed' });
  files.remove = remove;
  await engine.stop();
  assert.deepEqual(saved(id).messages.map((m) => m.id), ['one', 'two']);
});

test('a chat whose folder is in use is deleted all the same, closing does not wait for it, and what is there after the answer stays', { skip: process.platform !== 'win32' }, async (t) => {
  const { engine, store, port, dataDir } = await opened(t);
  await engine.start();
  const { id } = port.create({ area: 'chat', title: 'Busy' });
  await port.appendSaved(id, [says('one')]);
  const folder = await port.folder(id);
  mkdirSync(join(folder, 'busy'));
  writeFileSync(join(folder, 'work.txt'), 'words');
  const free = workIn(join(folder, 'busy'));
  try {
    await port.remove(id);
    assert.deepEqual(readdirSync(folder), ['busy']);
    writeFileSync(join(folder, 'page.txt'), 'mine');
    const from = performance.now();
    await engine.stop();
    assert.ok(performance.now() - from < 5_000, `closing waited ${performance.now() - from} ms`);
  } finally {
    free();
  }
  await store.close();
  const next = await opened(t, dataDir);
  await next.engine.start();
  await next.engine.stop();
  assert.deepEqual([next.port.listed(), readdirSync(folder)], [[], ['busy', 'page.txt']]);
});

test('deleting a chat leaves its folder to another chat that works there, also one that is only saved', async (t) => {
  const { engine, store, port, dataDir } = await opened(t);
  const [one, two] = ['One', 'Two'].map((title) => port.create({ area: 'chat', title }).id) as [string, string];
  await port.appendSaved(one, [says('one')]);
  await port.appendSaved(two, [says('two')]);
  const folder = await port.folder(one);
  const page = join(folder, 'page.txt');
  writeFileSync(page, 'of the second chat');
  port.edit(two, 'conversations', (c) => void (c.workingFolder = folder));
  await port.saved(two);
  await engine.stop();
  await store.close();
  const next = await opened(t, dataDir);
  await next.port.remove(one);
  await until(() => going(dataDir).length === 0);
  assert.ok(existsSync(page));
  await next.port.remove(two);
  await until(() => going(dataDir).length === 0);
  assert.ok(existsSync(page), 'a chosen folder stays with its files');
});

test('a page written right after a deletion was answered stays, however long it takes to ask the other chats', async (t) => {
  for (const later of [0, 100]) {
    const { port, dataDir } = await opened(t, undefined, {}, Date.now());
    const { id } = port.create({ area: 'chat', title: 'One' });
    await port.appendSaved(id, [says('one')]);
    const folder = await port.folder(id);
    writeFileSync(join(folder, 'work.txt'), 'words');
    for (let i = 0; i < 300; i++) writeFileSync(join(dataDir, 'conversations', `other-${i}.json`), JSON.stringify({ id: `other-${i}`, title: 'x'.repeat(60_000), sessions: {} }));
    await port.remove(id);
    if (later) await new Promise((done) => setTimeout(done, later));
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'page.txt'), 'mine');
    await until(() => going(dataDir).length === 0);
    assert.equal(readFileSync(join(folder, 'page.txt'), 'utf8'), 'mine', `${later} ms later`);
  }
});

test('Faber ends in the middle of a deletion, before the record goes: nothing is lost', async (t) => {
  const { files, port, dataDir } = await opened(t);
  const { id } = port.create({ area: 'chat', title: 'One' });
  await port.appendSaved(id, [says('one')]);
  writeFileSync(join(await port.folder(id), 'page.txt'), 'words');
  let reached = false;
  files.remove = () => {
    reached = true;
    return new Promise<never>(() => {});
  };
  void port.remove(id);
  await until(() => reached);
  const second = join(root, `killed${worlds}`);
  cpSync(dataDir, second, { recursive: true, preserveTimestamps: true });
  renameSync(`${dataDir}-chat`, `${second}-chat`);
  const next = await opened(t, second);
  await next.engine.start();
  await next.engine.stop();
  assert.deepEqual([next.port.listed().map((row) => row.id), existsSync(join(`${second}-chat`, id, 'page.txt'))], [[id], true]);
});

test('a streaming reply is written a tenth of a second after it changed, and once more for all that came during a write', async (t) => {
  const { files, clock, port, saved } = await opened(t);
  const { id } = port.create({ area: 'chat', title: 'Streams' });
  await port.appendSaved(id, [says('q'), { ...says('r'), role: 'assistant', text: '', status: 'streaming' }]);
  const { write } = files;
  let writes = 0;
  let release = (): void => {};
  files.write = async (...args) => {
    writes += 1;
    await new Promise<void>((done) => (release = done));
    return write(...args);
  };
  try {
    const adds = (text: string): void => void port.message(id, 'r', (m) => void (m.text += text));
    adds('One');
    clock.tick(99);
    await new Promise((done) => setImmediate(done));
    assert.equal(writes, 0);
    clock.tick(1);
    await until(() => writes === 1);
    for (const text of [' two', ' three']) {
      adds(text);
      clock.tick(100);
    }
    await new Promise((done) => setImmediate(done));
    assert.equal(writes, 1, 'one write at a time');
    release();
    await until(() => writes === 2);
    release();
    await until(() => saved(id).messages[1]?.text === 'One two three');
  } finally {
    // Before the engine stops, which waits for the write under way.
    files.write = write;
    release();
  }
});

test('the list and its rows are built once until something changes, and every change shows at once', async (t) => {
  const items: { conversationId: string; state: string }[] = [];
  const { engine, port, files, clock } = await opened(t, undefined, { turns: fixed({ shrink: () => {}, current: (id: string) => items.find((item) => item.conversationId === id), running: () => ({ items, revision: 0 }), needsYou: () => false }) });
  const rows = (filter = {}) => engine.handlers.conversations!(filter, { outside: true, checkRevoked: () => {} }) as readonly { id: string; title: string; state: string; pinned: boolean }[];
  const { id } = port.create({ area: 'chat', title: 'One' });
  await port.appendSaved(id, [says('q')]);
  const { list, write } = files;
  let builds = 0;
  files.list = () => (builds++, list());
  const before = [port.listed(), rows()] as const;
  assert.ok(port.listed() === before[0] && rows() === before[1]);
  assert.equal(builds, 1);
  assert.deepEqual(rows({ query: 'other' }), [], 'another question has its own rows');

  port.edit(id, 'conversations', (c) => void (c.pinnedAt = 1));
  assert.equal(rows()[0]?.pinned, true);
  port.title(id, 'Two', 'first');
  assert.deepEqual([rows()[0]?.title, port.listed()[0]?.title], ['Two', 'Two']);
  items.push({ conversationId: id, state: 'working' });
  assert.equal(rows()[0]?.state, 'working', 'what runs is read at each call');
  engine.services.news.say('running', { items: [], moved: [id] });
  assert.equal(port.listed()[0]?.state, 'working');
  items.pop();
  const other = port.create({ area: 'chat', title: 'Other' });
  port.append(other.id, [says('o')]);
  assert.equal(rows().length, 2);
  let left: number | undefined;
  engine.services.news.on('gone', () => void (left ??= port.listed().length));
  await port.remove(other.id);
  assert.equal(left, 1, 'whoever hears that it is gone no longer finds it');
  assert.deepEqual(rows().map((row) => row.id), [id]);
  const empty = port.create({ area: 'chat', title: 'Empty' });
  assert.equal(port.listed().length, 1);
  const saving = port.saved(empty.id);
  assert.equal(port.listed().length, 2);
  await saving;
  await port.remove(empty.id);
  port.edit(id, 'conversations', (c) => void (c.archivedAt = 5));
  assert.deepEqual([rows(), port.listed()[0]?.archived], [[], true]);
  files.write = busy;
  const refused = port.appendSaved(id, [says('late')]);
  assert.deepEqual([rows().length, port.listed()[0]?.archived ?? false], [1, false]);
  await assert.rejects(refused);
  files.write = write;
  assert.deepEqual([rows(), port.listed()[0]?.archived], [[], true], 'a message that was not saved leaves the row as it was');

  port.listed();
  const last = builds;
  clock.tick(999);
  port.listed();
  assert.equal(builds, last);
  clock.tick(1);
  port.listed();
  assert.equal(builds, last + 1, 'the clock alone also changes a row');
});

test('a conversation deleted while it opens does not come back', async (t) => {
  const dataDir = join(root, `w${++worlds}`);
  const first = await opened(t, dataDir);
  const { id } = first.port.create({ area: 'chat', title: 'Gone' });
  await first.port.appendSaved(id, [says('one')]);
  await first.engine.stop();
  await first.store.close();

  const { files, port } = await opened(t, dataDir);
  const { read } = files;
  let letGo = (): void => {};
  const held = new Promise<void>((done) => { letGo = done; });
  files.read = async (asked) => {
    const found = await read(asked);
    await held;
    return found;
  };
  const opening = port.open(id);
  await port.remove(id);
  letGo();
  await assert.rejects(opening, { key: 'error.conversationGone' });
  assert.equal(port.get(id), undefined);
  assert.deepEqual(port.listed(), []);
});

test('opening retries a replaced record', async (t) => {
  const { files, port } = await opened(t);
  const id = newId();
  await files.write({ id, area: 'chat', title: 'Old', sessions: {}, createdAt: 1, updatedAt: 1, messages: [] });
  const { read } = files;
  files.read = async (asked) => {
    const found = await read(asked);
    files.read = read;
    await files.write({ ...found!.conversation, messages: [says('restored')] });
    return found;
  };
  assert.equal((await port.open(id)).messages[0]?.id, 'restored');
});

test('a save of a chat that is being deleted is refused, not passed over', async (t) => {
  const { files, port } = await opened(t);
  const { id } = port.create({ area: 'chat', title: 'Going' });
  await port.appendSaved(id, [says('one')]);
  const held = Promise.withResolvers<void>();
  const { remove } = files;
  files.remove = async (...args) => {
    await held.promise;
    await remove(...args);
  };
  const removed = port.remove(id);
  await assert.rejects(port.appendSaved(id, [says('two')]), { key: 'error.conversationGone' });
  held.resolve();
  await removed;
});

test('the end of a reply is on the disk at once', async (t) => {
  const { engine, port, saved } = await opened(t);
  const { id } = port.create({ area: 'chat', title: 'Ended' });
  await port.appendSaved(id, [says('one')]);
  port.append(id, [says('two')]);
  engine.services.news.say('turnEnded', { conversation: id, reply: 'two', sid: 1, ok: true, stopped: false, end: null });
  await until(() => saved(id).messages.length === 2);
});

test('a save that failed is tried again by itself, and the screen hears of it once', async (t) => {
  const { files, port, clock, told, saved } = await opened(t);
  const { id } = port.create({ area: 'chat', title: 'Late' });
  await port.appendSaved(id, [says('one')]);
  const { write } = files;
  const tries: (boolean | undefined)[] = [];
  files.write = (_, patient) => (tries.push(patient), busy());
  port.append(id, [says('two')]);
  clock.tick(100);
  await until(() => told.some((e) => e.type === 'saveFailed'));
  clock.tick(5_100);
  await until(() => tries.length === 2);
  let written = false;
  files.write = async (...args) => {
    await write(...args);
    written = true;
  };
  clock.tick(5_100);
  await until(() => written);
  assert.deepEqual(tries, [true, true]);
  assert.deepEqual(saved(id).messages.map((m) => m.id), ['one', 'two']);
  assert.equal(told.filter((e) => e.type === 'saveFailed').length, 1);
});

test('a change that cannot be saved is no failure of the command: the screen hears of it, and it is tried again', async (t) => {
  const { files, port, clock, told, saved } = await opened(t);
  const { id } = port.create({ area: 'chat', title: 'Full' });
  await port.appendSaved(id, [says('one')]);
  const { write } = files;
  files.write = busy;
  await port.savedBy(async () => port.edit(id, 'conversations', (c) => void (c.pinnedAt = 1)));
  assert.equal(told.filter((e) => e.type === 'saveFailed').length, 1);
  files.write = write;
  clock.tick(5_100);
  await until(() => saved(id).pinnedAt === 1);
});

test('a clean save waits for a queued choice without writing twice', async (t) => {
  const { files, port } = await opened(t);
  const { id } = port.create({ area: 'chat' });
  await port.appendSaved(id, [says('one')]);
  const held = Promise.withResolvers<void>();
  let writes = 0;
  files.write = () => (++writes, held.promise);
  const choice = port.saved(id, []);
  let answered = false;
  const saved = port.saved(id).then(() => (answered = true));
  await new Promise(setImmediate);
  const early = answered;
  held.resolve();
  await Promise.all([choice, saved]);
  assert.deepEqual([early, writes], [false, 1]);
  await assert.rejects(port.saved('missing', []), { key: 'error.conversationGone' });
});

test('a draft waits for a slow piece choice and keeps it', async (t) => {
  const { files, port, clock } = await opened(t);
  const { id } = port.create({ area: 'chat' });
  await port.appendSaved(id, [says('one')]);
  const held = Promise.withResolvers<void>();
  const snapshots: Conversation['pieceValues'][] = [];
  files.write = (c) => (snapshots.push(c.pieceValues), held.promise);
  const choice = port.saved(id, []);
  await new Promise(setImmediate);
  const edit = port.savedBy(() => port.saveDraft(id, (c) => void (c.queued = [])), undefined, true);
  clock.tick(12_000);
  held.resolve();
  await Promise.all([choice, edit]);
  assert.deepEqual(snapshots, [[], []]);
});

for (const pending of ['draft', 'choice', 'flush']) {
  test(`shutdown bounds each save pass with a stalled ${pending}`, async (t) => {
    const { files, port, clock, engine } = await opened(t);
    const { id } = port.create({ area: 'chat' });
    await port.appendSaved(id, [says('one')]);
    const held = Promise.withResolvers<void>();
    files.write = () => held.promise;
    files.keepList = async () => {};
    const saving = pending === 'choice' ? port.saved(id, []) : port.savedBy(() => port.saveDraft(id, (c) => void (c.queued = [])), undefined, true);
    await new Promise(setImmediate);
    if (pending === 'flush') port.append(id, [says('two')]);
    let over = false;
    const stop = engine.stop().then(() => (over = true));
    await new Promise(setImmediate);
    clock.tick(3_000);
    await new Promise(setImmediate);
    clock.tick(1_000);
    await new Promise(setImmediate);
    clock.tick(3_000);
    await new Promise(setImmediate);
    const bounded = over;
    held.resolve();
    await Promise.all([saving, stop]);
    assert.ok(bounded);
  });
}

for (const next of ['pin', 'delete']) {
  test(`a draft finishes before a later ${next}`, async (t) => {
    const { files, port, saved } = await opened(t);
    const { id } = port.create({ area: 'chat', title: 'Queue' });
    await port.appendSaved(id, [says('one')]);
    const { write, remove } = files;
    const held = Promise.withResolvers<void>();
    const order: string[] = [];
    files.write = async (c) => {
      order.push(c.pinnedAt ? 'pin' : 'edit');
      await held.promise;
      await write(c);
    };
    files.remove = async (...args) => {
      order.push('delete');
      await remove(...args);
    };
    const edit = port.savedBy(() => port.saveDraft(id, (c) => {
      c.queued = [{ id: 'later', text: 'edited', at: 1, choice: { vendor: 'claude' } }];
    }), undefined, true);
    await new Promise(setImmediate);
    if (next === 'pin') port.edit(id, 'conversations', (c) => void (c.pinnedAt = 1));
    const later = next === 'pin' ? port.saved(id) : port.remove(id);
    await new Promise(setImmediate);
    const during = order.slice();
    held.resolve();
    await Promise.all([edit, later]);
    assert.deepEqual(during, ['edit']);
    assert.deepEqual(order, ['edit', next]);
    if (next === 'pin') assert.deepEqual([saved(id).queued?.[0]?.text, saved(id).pinnedAt], ['edited', 1]);
    else assert.equal(await files.read(id), null);
  });
}

test('a queued edit reports a full disk so the editor keeps its draft', async (t) => {
  const { files, port } = await opened(t);
  const { id } = port.create({ area: 'chat', title: 'Full' });
  await port.appendSaved(id, [says('one')]);
  const { write } = files;
  files.write = async () => { throw new Fail('error.store.full'); };
  const run = savedFirst({ conversations: port }, async () => port.edit(id, 'turns', (c) => void (c.updatedAt = 42)));
  await assert.rejects(run({ kind: 'screen' }, 'edit_queued', { id }), { key: 'error.chat.saveFull' });
  files.write = write;
});

test('a command waits for what it changed itself, named or not, and for nothing else', async (t) => {
  const { files, port, clock, saved } = await opened(t);
  const [writing, lead] = ['Writing', 'Lead'].map((title) => port.create({ area: 'chat', title }).id) as [string, string];
  for (const id of [writing, lead]) await port.appendSaved(id, [says('one')]);
  const { write } = files;
  const disk: (() => void)[] = [];
  files.write = async (c) => (await new Promise<void>((go) => disk.push(go)), write(c));
  const run = savedFirst({ conversations: port }, async (_caller, command) => {
    await new Promise(setImmediate);
    if (command === 'rename') port.edit(lead, 'conversations', (c) => void (c.title = 'Changed'));
    if (command === 'interrupt') port.edit(writing, 'waits', (c) => void delete c.keepGoing);
    if (command === 'archive') throw new Fail('error.projectGone');
    return command;
  });
  const command = (name: string): Promise<unknown> => run({ kind: 'screen' }, name, { id: writing, conversationId: writing });
  const early = (work: Promise<unknown>): Promise<unknown> => Promise.race([work, new Promise((done) => setTimeout(done, 200, 'waits'))]);
  // A reply is being written, and the disk is slow.
  port.append(writing, [says('two')]);
  assert.equal(await early(command('terminal_write')), 'terminal_write', 'a key changes no conversation');
  await assert.rejects(command('archive'), { key: 'error.projectGone' });
  assert.equal(disk.length, 0);
  const stop = command('interrupt');
  assert.equal(await early(stop), 'waits', 'Stop is lost with Faber until it is on the disk');
  clock.tick(249);
  assert.equal(await early(stop), 'waits');
  clock.tick(1);
  assert.equal(await early(stop), 'interrupt', 'a slow disk holds it no longer');
  disk.shift()?.();
  await until(() => saved(writing).messages.length === 2);
  const rename = command('rename');
  assert.equal(await early(rename), 'waits', 'it changed a conversation that no argument names');
  assert.equal(disk.length, 1);
  disk[0]?.();
  assert.equal(await rename, 'rename');
  files.write = write;
  port.edit(writing, 'waits', (c) => void (c.keepGoing = { turns: 1, failed: 0 } as never));
  await port.saved(writing);
  assert.ok(saved(writing).keepGoing);
  assert.equal(await command('interrupt'), 'interrupt');
  assert.equal(saved(writing).keepGoing, undefined, 'a disk that answers has it before the person does');
});

test('a file that already failed is not waited for at each change, and is again once it was saved', async (t) => {
  const dataDir = join(root, 'held');
  const { port, clock, saved } = await opened(t, dataDir);
  const { id } = port.create({ area: 'chat', title: 'Held' });
  await port.appendSaved(id, [says('one')]);
  const waits: number[] = [];
  const { setTimeout: real } = globalThis;
  t.mock.method(globalThis, 'setTimeout', ((work: () => void, ms: number) => (waits.push(ms), real(work, 1))) as never);
  // Another program holds the file: here a folder in its place, which nothing replaces.
  const file = join(dataDir, 'conversations', `${id}.json`);
  const text = readFileSync(file);
  rmSync(file);
  mkdirSync(file);
  const change = async (at: number): Promise<number> => {
    waits.length = 0;
    await port.savedBy(async () => port.edit(id, 'conversations', (c) => void (c.pinnedAt = at)));
    return waits.length;
  };
  const patient = process.platform === 'win32' ? 8 : 0;
  assert.deepEqual([await change(1), await change(2), await change(3)], [patient, 0, 0]);
  rmdirSync(file);
  writeFileSync(file, text);
  clock.tick(5_100);
  await until(() => saved(id).pinnedAt === 3);
  await port.saved(id);
  rmSync(file);
  mkdirSync(file);
  assert.equal(await change(4), patient);
  rmdirSync(file);
});

test('a chat whose file is damaged opens as none, and its file stays for the person to decide', async (t) => {
  const dataDir = join(root, 'damaged');
  mkdirSync(join(dataDir, 'conversations'), { recursive: true });
  const file = join(dataDir, 'conversations', 'broken.json');
  writeFileSync(file, '{"id":"broken","title":"Damaged');
  const { engine } = await opened(t, dataDir);
  assert.equal(await engine.handlers.open?.({ id: 'broken' }, { by: undefined } as never), null);
  assert.equal(readFileSync(file, 'utf8'), '{"id":"broken","title":"Damaged');
});

test('a chat nobody changed is not written again, so what a later Faber put in its file stays', async (t) => {
  const dataDir = join(root, 'later');
  mkdirSync(join(dataDir, 'conversations'), { recursive: true });
  const [id, file] = ['11111111-1111-4111-8111-111111111111', join(dataDir, 'conversations', '11111111-1111-4111-8111-111111111111.json')];
  const written = JSON.stringify({ id, title: 'Later', area: 'chat', createdAt: 1, updatedAt: 1, fromTheFuture: true, messages: [{ ...says('one'), alsoNew: 1 }] });
  writeFileSync(file, written);
  const { port, saved } = await opened(t, dataDir);
  await port.open(id);
  await port.saved(id);
  assert.equal(readFileSync(file, 'utf8'), written);
  port.append(id, [says('two')]);
  await port.saved(id);
  assert.deepEqual(saved(id).messages.map((m) => m.id), ['one', 'two'], 'a change is still written at once');
});

test('an id in other letters opens and removes nothing', async (t) => {
  const { store, port, dataDir } = await opened(t);
  const { id } = port.create({ id: 'abc-def', area: 'chat', title: 'Small letters' });
  await port.appendSaved(id, [says('one')]);
  await assert.rejects(port.open('ABC-DEF'), { key: 'error.conversationGone' });
  assert.equal(await store.conversations.head('ABC-DEF'), null);
  await port.remove('ABC-DEF').catch(() => {});
  assert.ok(existsSync(join(dataDir, 'conversations/abc-def.json')));
  assert.equal((await store.conversations.read(id))?.conversation.id, id);
});

test('a refused deletion puts the chat back in its group and keeps what changed there meanwhile', async (t) => {
  const { store, files, port } = await opened(t);
  const { id } = port.create({ area: 'chat', title: 'Grouped' });
  await port.appendSaved(id, [says('one')]);
  const group = (name: string, conversationIds: string[]) => ({ id: newId(), name, instructions: '', files: [], conversationIds });
  const [work, home] = [group('Work', ['a', id, 'b']), group('Home', [])];
  await store.groups.change(() => [work, home]);
  files.remove = async () => {
    await store.groups.change((all) => [...all.map((g) => (g.id === work.id ? { ...g, name: 'New name', conversationIds: [...g.conversationIds, 'c'] } : g)), group('Made meanwhile', [])]);
    return busy();
  };
  await assert.rejects(port.remove(id));
  assert.deepEqual(store.groups.now().map((g) => [g.name, g.conversationIds]), [['New name', ['a', id, 'b', 'c']], ['Home', []], ['Made meanwhile', []]]);
});

const NOTE = { name: 'private.txt', base64: Buffer.from('private').toString('base64') };

test('attachments report a chat folder creation failure', async (t) => {
  const { engine, port } = await opened(t);
  const { id } = port.create({ area: 'chat' });
  writeFileSync(engine.services.chatDir, 'blocked');
  await assert.rejects(saveAttachments(engine.services, id, [NOTE]), { key: 'error.projectSandbox' });
});
const temporaryChat = async ({ port }: Awaited<ReturnType<typeof opened>>, more: Partial<Conversation> = {}) => {
  const { id } = port.create({ area: 'chat', temporary: true, ...more });
  await port.saved(id);
  return id;
};

test('the files of a message go where its agent can open them, and leave with the conversation', async (t) => {
  const w = await opened(t);
  const { id } = w.port.create({ area: 'chat', title: 'Files' });
  assert.deepEqual(await saveAttachments(w.engine.services, id, [NOTE, NOTE]), ['private.txt', 'private-1.txt']);
  const folder = join(await w.port.folder(id), 'attachments');
  assert.equal(readFileSync(join(folder, 'private-1.txt'), 'utf8'), 'private');
  const project = w.port.create({ area: 'project', projectId: 'p', title: 'Project' });
  assert.deepEqual(await saveAttachments(w.engine.services, project.id, [NOTE]), ['private.txt']);
  const kept = join(w.dataDir, 'attachments', project.id);
  assert.ok(existsSync(join(kept, 'private.txt')));
  await assert.rejects(saveAttachments(w.engine.services, id, [{ name: 'broken', base64: 'not base64' }]), { key: 'error.projectSandbox' });
  await Promise.all([id, project.id].map((one) => w.port.remove(one)));
  await until(() => !existsSync(folder) && !existsSync(kept));
});

test('a temporary attachment fits even when its original extension fills the name', async (t) => {
  const w = await opened(t);
  const id = await temporaryChat(w);
  const [name] = await saveAttachments(w.engine.services, id, [{ ...NOTE, name: 'a.' + 'x'.repeat(253) }]);
  assert.ok(name?.startsWith(id + '-') && name.length <= 255);
  assert.equal(readFileSync(w.port.get(id)!.temporaryAttachments![0]!, 'utf8'), 'private');
});

test('a temporary chat owns its files on the disk before they hold anything, and takes only those with it', async (t) => {
  const w = await opened(t);
  const shared = join(root, `shared${worlds}`);
  mkdirSync(shared);
  const ordinary = w.port.create({ area: 'chat', title: 'Ordinary', workingFolder: shared });
  await saveAttachments(w.engine.services, ordinary.id, [NOTE]);
  const id = await temporaryChat(w, { workingFolder: shared });
  const { write } = w.files;
  const seen: string[] = [];
  w.files.write = async (c) => {
    await write(c);
    for (const path of c.id === id ? (c.temporaryAttachments ?? []) : []) seen.push(readFileSync(path, 'utf8'));
  };
  const [name] = await saveAttachments(w.engine.services, id, [NOTE]);
  assert.match(name ?? '', new RegExp(`^${id}-[0-9a-f-]+\\.txt$`));
  assert.deepEqual(seen, [''], 'its owner is on the disk first');
  const own = join(shared, 'attachments', name as string);
  assert.equal(readFileSync(own, 'utf8'), 'private');

  w.files.write = () => busy();
  await assert.rejects(saveAttachments(w.engine.services, id, [NOTE]));
  w.files.write = write;
  const left = readdirSync(join(shared, 'attachments')).filter((file) => file !== name && file !== 'private.txt');
  assert.deepEqual(left.map((file) => readFileSync(join(shared, 'attachments', file), 'utf8')), [''], 'no private contents without an owner');

  await w.port.remove(id);
  assert.deepEqual(readdirSync(join(shared, 'attachments')), ['private.txt']);
  assert.ok(!existsSync(join(w.dataDir, 'conversations', `${id}.json`)));
});

test('a temporary chat with a file that is not as Faber left it stays, and nothing outside is touched', async (t) => {
  const w = await opened(t);
  const id = await temporaryChat(w);
  const folder = await w.port.folder(id);
  const [attached, outside] = [join(folder, 'attachments'), join(folder, 'ordinary')];
  mkdirSync(attached);
  mkdirSync(outside);
  const other = join(outside, `${id}-keep.txt`);
  writeFileSync(other, 'keep');
  symlinkSync(outside, join(attached, 'linked'), 'junction');
  writeFileSync(join(attached, 'ordinary.txt'), 'keep');
  const refused = async (path: string): Promise<void> => {
    w.port.edit(id, 'conversations', (c) => void (c.temporaryAttachments = [path]));
    await assert.rejects(w.port.remove(id), { key: 'error.chat.deleteFailed' }, path);
    assert.equal(readFileSync(other, 'utf8'), 'keep');
    assert.ok((await w.store.conversations.head(id))?.temporary, 'its record stays, so the clean-up is tried again');
  };
  await refused(other);
  await refused(`${attached}\\..\\ordinary\\${id}-keep.txt`);
  await refused(join(attached, 'linked', `${id}-keep.txt`));
  await refused(join(attached, 'ordinary.txt'));
  renameSync(attached, join(folder, 'moved'));
  symlinkSync(outside, attached, 'junction');
  await refused(join(attached, `${id}-keep.txt`));
  w.port.edit(id, 'conversations', (c) => void (c.temporaryAttachments = []));
  await w.port.remove(id);
  assert.equal(readFileSync(other, 'utf8'), 'keep', 'another chat may work in that folder');
});

test('the screen and recovery see the same verified rows before cleanup', async (t) => {
  const dataDir = join(root, `w${++worlds}`);
  const first = await openStore(dataDir, { parts: { sanitizeLedger }, build: '2.0.0-123-456' });
  const chat = (id: string): Conversation => ({ id, title: id, area: 'chat', sessions: {}, createdAt: 1, updatedAt: 2, messages: [] });
  await first.conversations.write({ ...chat('private'), temporary: true });
  await first.conversations.write({ ...chat('member'), startedBy: 'lead' });
  await first.conversations.write({ ...chat('lead'), waitingOn: { since: 1, until: 2_000_000 } });
  await first.close();
  const file = join(dataDir, 'conversation-list.json');
  const saved = decode(listFile, readFileSync(file, 'utf8'));
  for (const row of saved.rows) {
    row.temporary = row.index.row.id === 'member';
    row.index.row = { id: row.index.row.id, area: 'chat', updatedAt: 2, title: 'Old', startedBy: 'wrong', keepGoing: true };
  }
  writeFileSync(file, JSON.stringify(saved));
  const restored: string[] = [];
  const { engine, port, told, files, clock } = await opened(t, dataDir, { siblings, waits, copies: copiesWith(() => ({})), pulls: fixed({ waitRestored: (id: string) => restored.push(id) }) });
  let sweeps = 0;
  Object.assign(engine.services, { git: { missing: () => (++sweeps, true) } });
  assert.equal(sweeps, 0);
  assert.deepEqual(restored, []);
  assert.deepEqual(port.listed().map((r) => r.title).sort(), ['lead', 'member']);
  assert.deepEqual(files.list().map((r) => r.title).sort(), ['lead', 'member']);
  assert.deepEqual([...port.loaded()], []);
  assert.ok(files.exists('private'));
  await engine.start();
  clock.tick(0);
  assert.equal(sweeps, 1);
  assert.ok(told.some((e) => e.type === 'list'));
  assert.deepEqual(restored, ['lead']);
  assert.deepEqual([...engine.services.siblings.quietTeams()], [['lead', ['member']]]);
  assert.deepEqual(port.listed().map((r) => r.title).sort(), ['lead', 'member']);
  assert.ok(!files.exists('private'));
});

test('what a crash left of a temporary chat goes at the next start, transcripts first', async (t) => {
  const dataDir = join(root, `w${++worlds}`);
  const first = await opened(t, dataDir);
  const id = await temporaryChat(first);
  const [name] = await saveAttachments(first.engine.services, id, [NOTE]);
  const own = join(await first.port.folder(id), 'attachments', name as string);
  const record = readFileSync(join(dataDir, 'conversations', `${id}.json`));
  await first.engine.stop();
  await first.store.close();
  writeFileSync(join(dataDir, 'conversations', `${id}.json`), record);
  writeFileSync(own, 'private');
  mkdirSync(join(dataDir, 'child-transcripts', id), { recursive: true });
  writeFileSync(join(dataDir, 'child-transcripts', id, 'private.json'), 'private');

  const again = await opened(t, dataDir);
  await again.engine.start();
  assert.deepEqual([own, join(dataDir, 'conversations', `${id}.json`), join(dataDir, 'child-transcripts', id)].map(existsSync), [false, false, false]);
});

test('a known temporary chat keeps an unreadable record', async (t) => {
  const w = await opened(t);
  const id = await temporaryChat(w);
  const file = join(w.dataDir, 'conversations', `${id}.json`);
  writeFileSync(file, '{');
  await assert.rejects(w.port.remove(id), { key: 'error.chat.deleteFailed' });
  assert.ok(existsSync(file));
});

test('closing a temporary chat never deletes a record another program put in its place, and the screen hears why it stayed', async (t) => {
  const w = await opened(t);
  const id = await temporaryChat(w);
  const file = join(w.dataDir, 'conversations', `${id}.json`);
  writeFileSync(file, JSON.stringify({ ...w.saved(id), temporary: undefined, title: 'Kept' }));
  await assert.rejects(async () => w.engine.handlers.close_chat?.({ id }, { by: undefined } as never), { key: 'error.chat.deleteFailed' });
  await w.port.closeOtherTemporary();
  assert.deepEqual([w.told.filter((e) => e.type === 'saveFailed'), w.saved(id).title], [[{ type: 'saveFailed', key: 'error.chat.deleteFailed' }], 'Kept']);
});

test('a temporary chat does not begin while an update installs', async (t) => {
  const w = await opened(t);
  const start = async (): Promise<unknown> => w.engine.handlers.start_temporary_chat?.({}, { by: undefined } as never);
  w.engine.services.news.say('held', { on: true });
  await assert.rejects(start(), { key: 'error.update.activeOperations' });
  assert.deepEqual([...w.port.loaded()], []);
  w.engine.services.news.say('held', { on: false });
  assert.equal(typeof (await start()), 'string');
});

test('a conversation nobody uses goes back to its file, and comes again with the commands its CLI named', async (t) => {
  const w = await opened(t);
  const { id } = w.port.create({ area: 'chat', title: 'Quiet' });
  await w.port.appendSaved(id, [says('one')]);
  const commands = { claude: [{ name: 'review', skill: false } as never] };
  w.port.edit(id, 'sessions', (c) => void (c.commands = commands));
  await w.engine.start();
  w.clock.tick(20 * 60_000);
  await until(() => w.port.get(id) === undefined);
  assert.equal('commands' in w.saved(id), false, 'only memory ever has them');
  assert.deepEqual((await w.port.open(id)).commands, commands);
});

test('a conversation that leaves memory never writes over a file another program changed meanwhile, and comes back as that file says', async (t) => {
  const w = await opened(t);
  const { id } = w.port.create({ area: 'chat', title: 'Ours' });
  await w.port.appendSaved(id, [says('one')]);
  const file = join(w.dataDir, 'conversations', `${id}.json`);
  writeFileSync(file, JSON.stringify({ ...w.saved(id), title: 'Written by another program meanwhile' }));
  await w.engine.start();
  w.clock.tick(20 * 60_000);
  await until(() => w.port.get(id) === undefined);
  assert.equal(w.saved(id).title, 'Written by another program meanwhile');
  assert.equal((await w.port.open(id)).title, 'Written by another program meanwhile');
});

test('a copy with work found nowhere else keeps its conversation until the person says so', async (t) => {
  const asked: boolean[] = [];
  const dropped: string[] = [];
  let stands = true;
  const release = async (id: string, discard: boolean) => {
    asked.push(discard);
    if (!discard && asked.length === 1) throw new Fail('error.copy.unsaved', 'notes.md');
    return { stands: () => stands, drop: () => void dropped.push(id) };
  };
  const { port } = await opened(t, undefined, { copies: fixed({ release }) });
  const { id } = port.create({ area: 'project', projectId: 'p', title: 'Copy', copy: { path: 'x', branch: 'b', root: 'r' } });
  await port.appendSaved(id, [says('one')]);
  await assert.rejects(port.remove(id), { key: 'error.copy.unsaved', detail: 'notes.md' });
  stands = false;
  await assert.rejects(port.remove(id), { key: 'error.copy.unsaved' }, 'something was said there since the look');
  assert.deepEqual([port.get(id)?.id, dropped], [id, []]);
  stands = true;
  await port.remove(id);
  assert.deepEqual([port.get(id), dropped], [undefined, [id]]);
});

test('a conversation somebody outside the window names is brought to the front by the desktop', async (t) => {
  const { engine, shell } = await opened(t);
  await engine.handlers.show_conversation?.({ id: 'one' }, { outside: true, checkRevoked: () => {} });
  assert.deepEqual(shell, [['showConversation', { id: 'one' }]]);
});

// The first engine's `engine/tests/evict.rs`. Its last case, a file another program wrote meanwhile, is here in what matters:
// letting go writes nothing over it.
test('a conversation nothing uses leaves memory, and comes back whole', async (t) => {
  const dataDir = join(root, `w${++worlds}`);
  mkdirSync(join(dataDir, 'conversations'), { recursive: true });
  // The clock starts at 1,000 seconds: a question at 1 ms was sixteen minutes ago.
  const now = 1_000_000;
  const row = (id: string, asked: number, more: object = {}): void =>
    writeFileSync(join(dataDir, 'conversations', `${id}.json`), JSON.stringify({
      id, title: id, area: 'chat', sessions: {}, createdAt: 1, updatedAt: 1,
      messages: [{ id: 'q', role: 'user', text: 'Question', at: asked }, { id: 'a', role: 'assistant', text: 'Answer', at: asked, status: 'done' }], ...more,
    }));
  row('idle', 1);
  row('other', 1);
  row('waits', 1, { queued: [{ id: 'turn', text: 'next, please', choice: { vendor: 'claude' }, at: 1 }] });
  row('recent', now - 60_000);
  const { engine, port, clock } = await opened(t, dataDir);
  await engine.start();
  const show = (id: string) => engine.handlers.open!({ id }, { outside: false, checkRevoked: () => {} } as never) as Promise<Conversation>;
  const inMemory = (): string[] => [...port.loaded()].map((c) => c.id).toSorted();
  await show('idle');
  assert.deepEqual(inMemory(), ['idle']);
  const file = join(dataDir, 'conversations', 'idle.json');
  const outside = readFileSync(file, 'utf8').replace('"title":"idle"', '"title":"Written meanwhile"');
  writeFileSync(file, outside);
  await show('other');
  await until(() => !inMemory().includes('idle'));
  assert.equal(readFileSync(file, 'utf8'), outside, 'nothing is written when it goes');
  assert.equal((await show('idle')).messages.length, 2);
  for (const id of ['waits', 'recent', 'other']) await show(id);
  await until(() => !inMemory().includes('idle'));
  assert.deepEqual(inMemory(), ['other', 'recent', 'waits'], 'a queue still has to be sent, and the person wrote in one a minute ago');
  // Nothing on the screen changes: Faber's own look lets it go.
  for (let i = 0; i < 4; i += 1) {
    clock.tick(5 * 60_000);
    await new Promise((done) => setTimeout(done, 20));
  }
  assert.deepEqual(inMemory(), ['other', 'waits']);
});

test('a long conversation shows its newest messages before the earlier ones are read, and the same ones as when it is whole', async (t) => {
  const chat = (last: Partial<Message> = {}): Conversation => {
    const messages = Array.from({ length: 130 }, (_, n): Message => ({ id: `m${n}`, role: n % 2 ? 'assistant' : 'user', text: `${n} ${'x'.repeat(100_000)}`, at: n, status: 'done', ...(n % 2 ? { tools: [{ id: `t${n}`, name: 'Bash', input: { command: `ls ${n}` }, ok: true, output: 'fine' }] } : {}) }));
    return { id: 'long', area: 'chat', title: 'Long', sessions: {}, createdAt: 1, updatedAt: 2, messages: [...messages.slice(0, -1), { ...messages.at(-1)!, ...last }] };
  };
  const world = async (last?: Partial<Message>, broken = false) => {
    const dataDir = join(root, `w${++worlds}`);
    const before = await openStore(dataDir, { parts: { sanitizeLedger } });
    await before.conversations.write(chat(last));
    await before.conversations.keepList(true);
    await before.close();
    const folder = join(dataDir, 'conversations/long.parts');
    const { parts } = JSON.parse(readFileSync(join(dataDir, 'conversations/long.json'), 'utf8')).earlierMessages as { parts: { file: string }[] };
    assert.ok(parts.length > 2, 'the test needs earlier parts');
    if (broken) writeFileSync(join(folder, parts[0]!.file), '[');
    const it = await opened(t, dataDir);
    const call = { outside: false, checkRevoked: () => {} };
    const open = async () => (await it.engine.handlers.open!({ id: 'long' }, call as never)) as Conversation | null;
    return { ...it, open };
  };
  const whole = await world();
  const early = (await whole.open())!;
  assert.equal(whole.port.get('long'), undefined, 'the answer does not wait for all of it');
  await whole.port.open('long');
  assert.deepEqual(early, await whole.open());
  assert.deepEqual([early.earlier, early.messages.length, early.messages[0]!.id], [90, 40, 'm90']);

  // What a reading would change, or asks the person, is never shown before it is known.
  const cut = await world({ status: 'streaming' });
  assert.equal((await cut.open())!.messages.at(-1)!.status, 'stopped');
  assert.ok(cut.port.get('long'));

  const damaged = await world(undefined, true);
  assert.equal((await damaged.open())!.messages.length, 40);
  await until(() => damaged.told.some((event) => event.type === 'lagged'));
  assert.equal(await damaged.open(), null, 'asked again, it says that it cannot be read');
  assert.equal(damaged.told.filter((event) => event.type === 'lagged').length, 1);
});
