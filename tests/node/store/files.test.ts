import assert from 'node:assert/strict';
import syncFs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import fs, { open } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { testClock } from '../../../src/lib/clock.ts';
import { type Disk, realDisk } from '../../../src/lib/files.ts';
import { keyedMutex } from '../../../src/lib/mutex.ts';
import { str } from '../../../src/shared/codec/codec.ts';
import { Fail } from '../../../src/shared/failure.ts';
import type { Conversation } from '../../../src/shared/model.ts';
import type { KeptDecision } from '../../../src/shared/kept.ts';
import type { ChatGroup, Lesson } from '../../../src/shared/store.ts';
import { MOVE_LOCK } from '../../../src/store/conversations.ts';
import { groupsFile } from '../../../src/store/groups.ts';
import { STORE_JOBS } from '../../../src/store/jobs.ts';
import { keptFile, readKept } from '../../../src/store/kept.ts';
import { file as methodFile, note } from '../../../src/store/method_log.ts';
import { storeRoots } from '../../../src/store/permissions/ports.ts';
import { bounded, recentsRules } from '../../../src/store/recents.ts';
import { protectExternalStorage } from '../../../src/store/roots.ts';
import { sanitizeLedger } from '../../../src/store/ledger.ts';
import { type Store, type StoreParts, openStore } from '../../../src/store/store.ts';
import { SKILL_HASHES } from '../../../src/store/trust.ts';
import { temporaryFolder } from '../temp.ts';
import { failingDisk, failure, recorded, said } from './support.ts';

const base = temporaryFolder('store-files');
let folders = 0;
const root = (): string => {
  const dir = join(base, String(folders++));
  mkdirSync(dir);
  return dir;
};
const rejects = (work: Promise<unknown>, key: string): Promise<void> => assert.rejects(work, (e) => e instanceof Fail && e.key === key);

const parts: StoreParts = { sanitizeLedger };
type Opened = Store;
const opened = (dir: string, disk?: Disk): Promise<Opened> => openStore(dir, { parts, ...(disk ? { disk } : {}) });
const text = (dir: string, name: string): string => readFileSync(join(dir, name), 'utf8');
const chat = (change: Partial<Conversation> = {}): Conversation => {
  const { projectId: _, queued: _none, ...c } = recorded({ id: randomUUID(), area: 'chat' });
  return { ...c, ...change };
};
const group = (...conversationIds: string[]): ChatGroup => ({ id: randomUUID(), name: 'Work', instructions: '', files: [], conversationIds });
/** Refuses the last step of every write. */
const noReplace: Disk = {
  ...realDisk,
  rename: async () => {
    throw Object.assign(new Error('full'), { code: 'ENOSPC' });
  },
};

describe('the store of the contract', () => {
  test('startup skips a timed out row even if its file changes', async () => {
    const dir = root();
    const clock = testClock();
    const file = join(dir, 'conversations', 'slow.json');
    mkdirSync(join(dir, 'conversations'));
    writeFileSync(file, '{');
    let reads = 0;
    const store = await openStore(dir, { parts, clock, jobs: { ...STORE_JOBS, rowOf(folder, id) {
      if (++reads > 1) return STORE_JOBS.rowOf(folder, id);
      writeFileSync(file, JSON.stringify(chat({ id })));
      clock.tick(300_000);
      return Promise.withResolvers<never>().promise;
    } } });
    assert.equal(reads, 1);
    assert.equal(store.conversations.list()[0]?.reason, 'reason.conversation_unreadable');
    assert.ok(!existsSync(`${file}.damaged`));
    await store.close();
  });

  test('startup writes the list only after retrying a passing read failure', async () => {
    const dir = root();
    const file = join(dir, 'conversation-list.json');
    mkdirSync(join(dir, 'conversations'));
    for (const id of ['a', 'b']) writeFileSync(join(dir, 'conversations', `${id}.json`), JSON.stringify({ id, title: id, area: 'chat', createdAt: 1, updatedAt: 2, messages: [] }));
    const reads: string[] = [];
    const early: boolean[] = [];
    const store = await openStore(dir, { parts, jobs: { ...STORE_JOBS, async rowOf(folder, id) {
      early.push(existsSync(file));
      const locked = id === 'a' && !reads.includes(id);
      reads.push(id);
      if (locked) throw new Fail('error.store.read');
      return STORE_JOBS.rowOf(folder, id);
    } } });
    assert.deepEqual(reads.sort(), ['a', 'a', 'b']);
    assert.deepEqual(early, [false, false, false]);
    assert.deepEqual(store.conversations.list().map((r) => r.id).sort(), ['a', 'b']);
    assert.equal((JSON.parse(text(dir, 'conversation-list.json')) as { rows: unknown[] }).rows.length, 2);
    assert.ok(!existsSync(join(dir, 'conversations', 'a.json.damaged')));
    await store.close();
  });

  test('writes, lists, reads and removes, and tells one that is damaged from one that is not there', async () => {
    const dir = root();
    const store = await opened(dir);
    const files = store.conversations;
    const c = chat({ title: 'One' });
    await files.write(c);
    assert.deepEqual(files.list().map((r) => r.title), ['One']);
    assert.ok(files.exists(c.id));
    const { conversation, version } = (await files.read(c.id))!;
    assert.deepEqual(conversation, c);
    assert.ok(await files.current(c.id, version));
    conversation.title = 'Two';
    await files.write(conversation);
    assert.ok(!(await files.current(c.id, version)));
    assert.equal((await files.head(c.id))?.title, 'Two');
    const page = (await files.page(c.id, -1, 5))!;
    assert.deepEqual([page.start, page.total, page.messages], [c.messages.length - 1, c.messages.length, c.messages.slice(-1)]);
    assert.ok(await files.current(c.id, page.version));
    assert.equal((await files.page(c.id, 900, 5))!.start, c.messages.length);
    assert.equal((await files.headers(c.id, 0, 1))?.id, c.id);

    writeFileSync(join(dir, 'conversations', `${c.id}.json`), '{');
    await rejects(files.read(c.id), 'error.conversationDamaged');
    assert.equal(await files.read(randomUUID()), null);
    assert.equal(await files.head(randomUUID()), null);
    await files.remove(c.id);
    assert.ok(!files.exists(c.id) && !files.list().length);
  });

  test('answers from memory what the files said at the start', async () => {
    const dir = root();
    const first = await opened(dir);
    const [parent, child] = [chat({ title: 'Parent' }), chat({ title: 'Child' })];
    child.branchOf = { conversationId: parent.id, messageId: 'm1' };
    // The words name the field too, in a conversation that branches from none.
    parent.messages[0] = said('m1', '"branchOf":{"conversationId":"other"}');
    await first.conversations.write(parent);
    await first.conversations.write(child);
    assert.deepEqual(first.conversations.branches(), [[child.id, parent.id]]);
    await first.close();
    writeFileSync(join(dir, 'conversations', 'broken.json'), '{');

    const store = await opened(dir);
    assert.deepEqual(store.conversations.branches(), [[child.id, parent.id]]);
    assert.deepEqual(store.conversations.list().map((r) => r.title).sort(), ['Child', 'Parent', 'broken']);
    assert.equal(await store.conversations.damaged('broken'), join(dir, 'conversations', 'broken.json.damaged'));
    await store.conversations.remove(child.id);
    assert.deepEqual(store.conversations.branches(), []);
  });

  test('many writes at once make one of the newest, and each caller hears how it went', async () => {
    const dir = root();
    let writes = 0;
    let broken = false;
    const store = await opened(dir, {
      ...realDisk,
      async write(path, bytes) {
        writes++;
        if (broken) throw Object.assign(new Error('full'), { code: 'ENOSPC' });
        await realDisk.write(path, bytes);
      },
    });
    const c = chat();
    const asked = Array.from({ length: 20 }, (_, i) => {
      c.title = `title ${i}`;
      return store.conversations.write(c);
    });
    await Promise.all(asked);
    assert.equal(writes, 1, 'the later ones took the place of the one that waited');
    assert.equal((await store.conversations.read(c.id))!.conversation.title, 'title 19');
    broken = true;
    const failed = await Promise.allSettled([store.conversations.write(c), store.conversations.write(c)]);
    assert.ok(failed.every((r) => r.status === 'rejected' && (r.reason as Fail).key === 'error.store.full'));
    broken = false;
    void store.conversations.write(c).catch(() => {});
    await store.settled();
    assert.equal((await store.conversations.read(c.id))!.conversation.title, 'title 19');
  });

  test('a removed conversation is not made again by a write that waited', async () => {
    const dir = root();
    const store = await opened(dir);
    const c = chat();
    await store.conversations.write(c);
    const writing = store.conversations.write(c);
    const removing = store.conversations.remove(c.id);
    const late = store.conversations.write(c);
    await Promise.all([writing, removing, late]);
    assert.ok(!existsSync(join(dir, 'conversations', `${c.id}.json`)));
    assert.ok(!store.conversations.exists(c.id));
  });

  test('finds words with the message that has them', async () => {
    const store = await opened(root());
    const one = chat({ messages: [said('a', 'nothing here', 1), said('b', 'the lighthouse keeper', 7)] });
    const two = chat({ area: 'project', projectId: 'p', messages: [said('c', 'another lighthouse', 9)], updatedAt: one.updatedAt + 1 });
    await store.conversations.write(one);
    await store.conversations.write(two);
    await store.search.start();
    const { signal } = new AbortController();
    assert.deepEqual(await store.conversations.search({ text: 'lighthouse', limit: 5 }, signal), [
      { conversation: two.id, message: 'c', at: 9 },
      { conversation: one.id, message: 'b', at: 7 },
    ]);
    assert.deepEqual(await store.conversations.search({ text: 'lighthouse', projectId: 'p', limit: 5 }, signal), [{ conversation: two.id, message: 'c', at: 9 }]);
    assert.deepEqual(await store.conversations.search({ text: 'lighthouse', limit: 5 }, AbortSignal.abort()), []);
    store.search.stop();
  });

  test('keeps files with a shape of their own under plain names alone', async () => {
    const dir = root();
    const store = await opened(dir);
    await store.writeJson('drafts/one.json', { size: 1 });
    assert.deepEqual(await store.readJson('drafts/one.json'), { size: 1 });
    assert.equal(await store.readJson('none.json'), null);
    for (const name of ['../out.json', 'a/../../out.json', 'C:/out.json', '/out.json', 'a\\b.json', '', 'a//b', '.hidden', 'file:stream']) {
      await rejects(store.writeJson(name, {}), 'error.store.read');
      await rejects(store.readJson(name), 'error.store.read');
    }
  });
});

describe('settings', () => {
  test('an expired change skips both preparation and rereading', async (t) => {
    let now = 0;
    t.mock.method(performance, 'now', () => now);
    const locks = keyedMutex();
    const path = join(root(), 'blocked.json');
    const before = t.mock.fn(async () => {});
    const read = t.mock.fn(async () => { throw new Fail('error.store.read'); });
    const file = await keptFile({ path, locks, before, read, none: () => false, write: async () => {} });
    t.after(file.stop);
    const ahead = locks.run(path, () => { now = 1_100; });
    const changing = file.change(() => true);
    await ahead;
    await rejects(changing, 'error.store.read');
    assert.deepEqual([before.mock.callCount(), read.mock.callCount()], [0, 1]);
  });

  test('a queued change shares the first failed read', async (t) => {
    let reads = 0;
    const path = join(root(), 'queued.json');
    const file = await keptFile({
      path, locks: keyedMutex(), none: () => false,
      async read() {
        if (++reads === 2) throw new Fail('error.store.read');
        return true;
      },
      write: async () => assert.fail('the queued change reached the disk'),
    });
    t.after(file.stop);
    writeFileSync(path, '{}');
    const checking = rejects(file.checked(), 'error.store.read');
    await rejects(file.change(() => false), 'error.store.read');
    await checking;
    assert.equal(reads, 2);
  });

  test('a queued change cannot outlive a blocked read', async (t) => {
    let now = 0;
    t.mock.method(performance, 'now', () => now);
    const file = await keptFile({
      path: join(root(), 'budget.json'), locks: keyedMutex(), none: () => false,
      async read() {
        if (!now) throw new Fail('error.store.read');
        return true;
      },
      write: async () => assert.fail('the blocked change reached the disk'),
    });
    try {
      const changing = file.change(() => false);
      now = 1_300;
      await rejects(changing, 'error.store.read');
      assert.equal(await file.checked(), true);
    } finally {
      file.stop();
    }
  });

  test('a late retry cannot turn a blocked read into a save', { skip: process.platform !== 'win32' }, async (t) => {
    const path = join(root(), 'settings.json');
    writeFileSync(path, '"original"');
    let now = 0;
    t.mock.method(performance, 'now', () => now);
    const read = t.mock.method(fs, 'readFile');
    read.mock.mockImplementationOnce(async () => {
      now = 1_300;
      throw failure('EBUSY');
    });
    syncBuiltinESMExports();
    try {
      await rejects(readKept(path, str), 'error.store.read');
    } finally {
      read.mock.restore();
      syncBuiltinESMExports();
    }
  });

  test('a stamp change after a failed read does not give a save two retries', async () => {
    const path = join(root(), 'settings.json');
    let reads = 0;
    const file = await keptFile({
      path, locks: keyedMutex(), none: () => false, meanwhile: () => false,
      async read() {
        if (++reads <= 2) throw new Fail('error.store.read');
        return true;
      },
      write: async () => {},
    });
    try {
      writeFileSync(path, '{}');
      assert.equal(file.now(), false);
      await rejects(file.change(() => false), 'error.store.read');
      assert.equal(await file.checked(), true);
    } finally {
      file.stop();
    }
  });

  test('restricted settings and failed reads skip synchronous stamps', async (t) => {
    const dir = root();
    writeFileSync(join(dir, 'settings.json'), '{"permissions":"ask"}');
    const store = await opened(dir);
    const failed = await keptFile({
      path: join(dir, 'blocked.json'), locks: keyedMutex(), none: () => false, meanwhile: () => false,
      async read() { throw new Fail('error.store.read'); },
      write: async () => {},
    });
    const stat = t.mock.method(syncFs, 'statSync');
    syncBuiltinESMExports();
    try {
      assert.equal(failed.now(), false);
      assert.equal(store.settings.now().permissions, 'ask');
      assert.equal(stat.mock.callCount(), 0);
    } finally {
      stat.mock.restore();
      syncBuiltinESMExports();
      failed.stop();
      await store.close();
    }
  });

  test('an outside switch to Plan immediately stops automatic edits', async () => {
    const dir = root();
    const path = join(dir, 'settings.json');
    writeFileSync(path, '{"permissions":"acceptEdits","grantsEpoch":"old","seeOtherWindows":true,"faberTrust":true}');
    const store = await opened(dir);
    try {
      writeFileSync(path, '{"permissions":"plan"}');
      const pending = store.settings.now();
      assert.deepEqual([pending.permissions, pending.seeOtherWindows, pending.faberTrust], ['ask', false, false]);
      assert.notEqual(pending.grantsEpoch, 'old');
      await store.settled();
      assert.equal(store.settings.now().permissions, 'plan');
    } finally {
      await store.close();
    }
  });

  test('an unreadable settings stamp immediately withholds full access', async (t) => {
    const dir = root();
    writeFileSync(join(dir, 'settings.json'), '{"permissions":"dontAsk"}');
    const store = await opened(dir);
    const stat = t.mock.method(syncFs, 'statSync', () => { throw Object.assign(new Error(), { code: 'EACCES' }); });
    syncBuiltinESMExports();
    try {
      assert.equal(store.settings.now().permissions, 'ask');
    } finally {
      stat.mock.restore();
      syncBuiltinESMExports();
      await store.close();
    }
  });

  test('none is full access; what cannot be read asks before every change', async () => {
    const cases: [string | undefined, string | undefined][] = [
      [undefined, undefined],
      ['{"language":"de"}', undefined],
      ['{"permissions":"acceptEdits"}', 'acceptEdits'],
      ['{ this is not json', 'ask'],
      ['{"permissions":"someModeANewerBuildWrote"}', 'ask'],
      ['{"permissions":"plan","webSearch":"somethingNew"}', 'ask'],
      ['', 'ask'],
      ['{"verbosity":"typo"}', 'ask'],
      ['{"verbosity":42}', 'ask'],
      ['{"permissions":"ask","permissions":"dontAsk"}', 'ask'],
      ['{"verbosity":"low","verbosity":"high"}', 'ask'],
      ['{"replyStyle":"short","replyStyle":"explained","verbosity":"high"}', 'ask'],
    ];
    for (const [said, expected] of cases) {
      const dir = root();
      if (said !== undefined) writeFileSync(join(dir, 'settings.json'), said);
      const { settings } = await opened(dir);
      assert.equal(settings.now().permissions, expected, String(said));
      assert.equal(settings.now().grantsEpoch !== undefined, expected === 'ask', 'a grant of before is worth nothing then');
      if (expected === 'ask') assert.equal(text(dir, 'settings.json'), said, 'what is not understood is never rewritten');
    }
  });

  test('the length of an older Faber becomes a style, unless one was chosen', async () => {
    for (const [said, style] of [['{"verbosity":"high"}', 'explained'], ['{"verbosity":"low","userName":"A"}', 'short'], ['{"verbosity":"high","replyStyle":"own","replyStyleText":"  My words.  "}', 'own']] as const) {
      const dir = root();
      writeFileSync(join(dir, 'settings.json'), said);
      const { settings } = await opened(dir);
      assert.equal(settings.now().replyStyle, style);
      if (style === 'own') assert.equal(settings.now().replyStyleText, 'My words.');
      const kept = JSON.parse(text(dir, 'settings.json')) as Record<string, unknown>;
      assert.deepEqual([kept['verbosity'], kept['replyStyle']], [undefined, style]);
    }
  });

  test('the epoch given while the file could not be read stays when it reads again', async () => {
    const dir = root();
    writeFileSync(join(dir, 'settings.json'), '{');
    const { settings } = await opened(dir);
    const { grantsEpoch, permissionsRevision } = settings.now();
    writeFileSync(join(dir, 'settings.json'), '{"verbosity":"high","permissions":"ask"}');
    const read = await settings.checked();
    assert.deepEqual([read.grantsEpoch, read.permissionsRevision, read.replyStyle], [grantsEpoch, permissionsRevision, 'explained']);
    const again = (await opened(dir)).settings.now();
    assert.deepEqual([again.grantsEpoch, again.permissionsRevision], [grantsEpoch, permissionsRevision]);
  });

  test('a change that cannot be written changes nothing', async () => {
    const dir = root();
    writeFileSync(join(dir, 'settings.json'), '{"permissions":"plan","language":"de"}');
    const before = text(dir, 'settings.json');
    const failing = await opened(dir, noReplace);
    await rejects(failing.settings.change((s) => ({ ...s, permissions: 'auto' })), 'error.store.full');
    assert.equal(failing.settings.now().permissions, 'plan');
    assert.equal(text(dir, 'settings.json'), before);
    assert.ok(!existsSync(join(dir, 'settings.json.tmp')));
    const { settings } = await opened(dir);
    await settings.change((s) => ({ ...s, permissions: 'auto' }));
    assert.match(text(dir, 'settings.json'), /"permissions": "auto"/);
  });

  test('a change sees what another program wrote since', async () => {
    const dir = root();
    const { settings } = await opened(dir);
    writeFileSync(join(dir, 'settings.json'), '{"userName":"Someone else"}');
    await Promise.all([settings.change((s) => ({ ...s, permissions: 'plan' })), settings.change((s) => ({ ...s, language: 'de' }))]);
    const { userName, permissions, language } = settings.now();
    assert.deepEqual([userName, permissions, language], ['Someone else', 'plan', 'de']);
  });
});

describe('projects and the other small files', () => {
  test('checking the groups stamp leaves the move lock free', async () => {
    const dir = root();
    const locks = keyedMutex();
    const groups = await groupsFile(dir, join(dir, 'conversations'), realDisk, locks);
    groups.now();
    assert.equal(locks.busy(MOVE_LOCK), false);
    groups.stop();
  });

  test('project order refreshes without a synchronous stat', async (t) => {
    const dir = root();
    const store = await opened(dir);
    const file = join(dir, 'projects.json');
    writeFileSync(file, '[{"id":"a","name":"A","path":"a"}]');
    const stat = t.mock.method(syncFs, 'statSync');
    syncBuiltinESMExports();
    try {
      assert.deepEqual(store.projects.now(), []);
      assert.ok(!stat.mock.calls.some((call) => call.arguments[0] === file));
      await store.settled();
      assert.equal(store.projects.now()[0]?.id, 'a');
    } finally {
      stat.mock.restore();
      syncBuiltinESMExports();
      await store.close();
    }
  });

  test('a damaged project list shows none and takes no change', async () => {
    const dir = root();
    writeFileSync(join(dir, 'projects.json'), '[{');
    const { projects } = await opened(dir);
    assert.deepEqual(projects.now(), []);
    await rejects(projects.checked(), 'error.store.corrupt');
    await rejects(projects.change(() => []), 'error.store.corrupt');
    assert.equal(text(dir, 'projects.json'), '[{');
  });

  test('a project is kept without what its folder says now, and the ones that are gone are forgotten', async () => {
    const dir = root();
    writeFileSync(join(dir, 'projects.json'), '[{"id":"a","name":"A","path":"F:/a","fromTomorrow":1},{"id":"b","name":"B","path":"F:/b"}]');
    const store = await opened(dir);
    for (const id of ['a', 'b']) await note(dir, id, 1_000, 'closed', 60);
    await store.projects.change(([a]) => [{ ...a!, state: 'present' }]);
    const saved = JSON.parse(text(dir, 'projects.json')) as Record<string, unknown>[];
    assert.deepEqual([saved.length, saved[0]!['state'], saved[0]!['fromTomorrow']], [1, undefined, 1]);
    assert.deepEqual([existsSync(methodFile(dir, 'a')!), existsSync(methodFile(dir, 'b')!)], [true, false]);
  });

  test('own servers and local models refuse a change over a damaged file; what was learned starts again', async () => {
    const dir = root();
    mkdirSync(join(dir, 'faber-trust/own-mcp'), { recursive: true });
    for (const name of ['faber-trust/own-mcp/servers.json', 'local-models.json', 'auto-learned.json', 'tool-checks.json', 'recents.json']) writeFileSync(join(dir, name), '{"');
    const store = await opened(dir);
    await rejects(store.ownServers.change((s) => [...s]), 'error.store.corrupt');
    await rejects(store.localModels.change((m) => ({ ...m })), 'error.store.corrupt');
    await store.learned.change((l) => ({ ...l }));
    await store.toolChecks.change((c) => ({ ...c }));
    await store.recents.change((r) => ({ ...r, folders: ['F:/a'] }));
    assert.deepEqual((await opened(dir)).recents.now(), { folders: ['F:/a'], environments: [] });
  });

  test('a failed side read blocks writes until reload', async () => {
    const dir = root();
    const store = await opened(dir);
    const file = join(dir, 'side-chats', 'c.json');
    await store.saveSideChat('c', str, ['old']);
    renameSync(file, file + '.saved');
    mkdirSync(file);
    await rejects(store.sideChat('c', str), 'error.store.read');
    rmSync(file, { recursive: true });
    renameSync(file + '.saved', file);
    await rejects(store.saveSideChat('c', str, ['new']), 'error.store.read');
    assert.deepEqual(await store.sideChat('c', str), ['old']);
    await store.saveSideChat('c', str, ['old', 'new']);
    await store.close();
  });

  test('a side chat is kept beside its conversation, goes when empty and with it', async () => {
    const dir = root();
    const store = await opened(dir);
    const c = chat();
    await store.conversations.write(c);
    await store.saveSideChat(c.id, str, ['one', 'two']);
    assert.deepEqual(await store.sideChat(c.id, str), ['one', 'two']);
    const file = join(dir, 'side-chats', `${c.id}.json`);
    await store.saveSideChat(c.id, str, []);
    assert.ok(!existsSync(file));
    await store.saveSideChat(c.id, str, ['three']);
    await store.conversations.remove(c.id);
    assert.ok(!existsSync(file));
    await store.saveSideChat('../out', str, ['x']);
    assert.ok(!existsSync(join(dir, 'out.json')));
    writeFileSync(file, '["old", ');
    assert.deepEqual(await store.sideChat(c.id, str), []);
    await store.saveSideChat(c.id, str, ['new']);
    assert.equal(readFileSync(`${file}.damaged`, 'utf8'), '["old", ', 'what a damaged file held is not written over');
    await store.saveSideChat(c.id, str, []);
    assert.ok(!existsSync(`${file}.damaged`), 'it goes with its side chat');
  });

  test('reviews are kept under a name of their own and say when they could not be', async () => {
    const dir = root();
    const store = await opened(dir);
    const value = { first: '../outside', reason: 'Full reason' };
    const [one, two] = [await store.saveCreativeReview(value), await store.saveCreativeReview(value)];
    assert.notEqual(one, two);
    assert.match(one, /^[0-9a-f-]{36}$/);
    assert.deepEqual(JSON.parse(text(dir, `creative-reviews/${one}.json`)), value);
    const blocked = root();
    writeFileSync(join(blocked, 'creative-reviews'), 'a file, not a folder');
    await rejects((await opened(blocked)).saveCreativeReview({}), 'error.store.write');
  });

  test('grants for always are taken back from every closed conversation without a level of its own', async () => {
    const dir = root();
    const store = await opened(dir);
    const granted = { allowAlways: ['Bash(ls)'], allowAlwaysEpochs: { 'Bash(ls)': 'e' } };
    const [plain, open, levelled] = [chat(granted), chat(granted), chat({ ...granted, access: { level: 'ask' } } as Partial<Conversation>)];
    for (const c of [plain, open, levelled]) await store.conversations.write(c);
    await store.archive.clearGrants((id) => id === open.id);
    const left = await Promise.all([plain, open, levelled].map(async (c) => (await store.conversations.read(c.id))!.conversation));
    assert.deepEqual(left.map((c) => c.allowAlways?.length), [undefined, 1, 1]);
    assert.equal(left[0]!.allowAlwaysEpochs, undefined);
  });

  test('the checks of permissions know every folder open now', async () => {
    const dir = root();
    const store = await opened(dir);
    const real = realpathSync.native(dir);
    assert.ok(storeRoots().profileDataRoots().includes(real));
    const release = protectExternalStorage('X:/gone');
    assert.ok(storeRoots().dataRoots().includes('X:/gone') && storeRoots().dataRoots().includes(real));
    release();
    await store.close();
    assert.ok(!storeRoots().dataRoots().includes(real) && !storeRoots().externalDataRoots().includes('X:/gone'));
  });
});

describe('the ledger', () => {
  const spent = (l: ReturnType<Opened['ledger']['now']>, usd: number): typeof l => ({ ...l, claude: { ...l.claude, own_spend: { '1': usd } } });

  test('one that is damaged blocks spending for good and its copy is kept', async () => {
    for (const said of ['{"claude": {"readings": ', '{"missionBudget":"broken"}', '{"claude":{"own_spend":{"1":-3}}}']) {
      const dir = root();
      writeFileSync(join(dir, 'budget.json'), said);
      const { ledger } = await opened(dir);
      assert.deepEqual(ledger.now().claude.own_spend, {});
      await rejects(ledger.forSpending(), 'error.store.corrupt');
      await ledger.change((l) => spent(l, 1));
      assert.equal((await opened(dir)).ledger.now().claude.own_spend['1'], 1);
      await rejects(ledger.forSpending(), 'error.store.corrupt');
      assert.equal(text(dir, 'budget.json.quarantine'), said);
    }
  });

  test('a missing one is empty, a good one reads back, and a full disk keeps the old file', async () => {
    const dir = root();
    const { ledger } = await opened(dir);
    assert.deepEqual((await ledger.forSpending()).claude.readings, {});
    await ledger.change((l) => spent(l, 0.5));
    const full = (await opened(dir, failingDisk(1))).ledger;
    await rejects(full.change((l) => spent(l, 9)), 'error.store.full');
    assert.equal((await full.forSpending()).claude.own_spend['1'], 0.5);
    assert.ok(!existsSync(join(dir, 'budget.json.tmp')));
  });

  test('one engine at a time holds it, until it lets go', { skip: process.platform === 'linux' && 'Node has no file lock on Linux' }, async () => {
    const dir = root();
    const [first, second] = [await opened(dir), await opened(dir)];
    await first.ledger.claim();
    await first.ledger.claim();
    await rejects(second.ledger.claim(), 'error.store.otherFaber');
    await rejects(second.ledger.change((l) => spent(l, 1)), 'error.store.write');
    await first.ledger.change((l) => spent(l, 2));
    await first.close();
    await rejects(first.ledger.change((l) => spent(l, 3)), 'error.store.write');
    await second.ledger.claim();
    await second.ledger.change((l) => spent(l, l.claude.own_spend['1']! + 1));
    assert.equal(second.ledger.now().claude.own_spend['1'], 3);
    await second.close();
  });
});

describe('the last folders', () => {
  const setup = (n: number) => {
    const dir = root();
    const paths = Array.from({ length: n }, (_, i) => join(dir, `p${i}`));
    for (const p of [...paths, join(dir, 'refused')]) mkdirSync(p);
    const rules = recentsRules(async (path) => {
      if (path.includes('refused')) return null;
      try {
        return realpathSync.native(path);
      } catch {
        return path;
      }
    });
    return { dir, paths, rules, none: { folders: [], environments: [] } };
  };

  test('five at most, the newest first, one entry for every spelling', async () => {
    const { dir, paths, rules, none } = setup(7);
    let recents = { ...none, folders: [join(dir, 'p6', '..', 'p6') + '/../p6'] };
    for (const p of paths) recents = (await rules.used(recents, p))!.recents as typeof recents;
    assert.deepEqual((await rules.view(recents)).folders.map((f) => f.name), ['p6', 'p5', 'p4', 'p3', 'p2']);
    recents = (await rules.used(recents, `${paths[3]}/.`))!.recents as typeof recents;
    assert.deepEqual((await rules.view(recents)).folders.map((f) => f.name), ['p3', 'p6', 'p5', 'p4', 'p2']);
    recents = (await rules.forget(recents, paths[3]!)) as typeof recents;
    assert.equal(recents.folders.length, 4);
  });

  test('one that is gone is marked and one that is refused never kept', async () => {
    const { dir, paths, rules, none } = setup(1);
    const { recents } = (await rules.used(none, paths[0]!))!;
    rmSync(paths[0]!, { recursive: true });
    assert.equal((await rules.view(recents)).folders[0]!.reason, 'reason.recents.gone');
    assert.equal(await rules.used(recents, join(dir, 'refused')), undefined);
    const older = { ...recents, folders: [join(dir, 'refused'), ...recents.folders] };
    assert.equal((await rules.view(older)).folders[0]!.reason, 'reason.recents.refused');
  });

  test('what a file says is cut to the limits', () => {
    const many = (n: number): string[] => Array.from({ length: n }, (_, i) => `F:/${i}`);
    const environments = Array.from({ length: 15 }, (_, i) => ({ id: `e${i}`, name: `n${i}`, folders: many(12) }));
    const cut = bounded({ folders: many(9), environments: [{ id: 'x', name: '  ', folders: many(2) }, { id: 'y', name: 'none', folders: [] }, ...environments] });
    assert.deepEqual([cut.folders.length, cut.environments.length, cut.environments[0]!.id], [5, 12, 'e0']);
    assert.ok(cut.environments.every((e) => e.folders.length === 8));
  });

  test('environments check their name and folders, replace by name and follow a folder that moved', async () => {
    const { dir, paths, rules, none } = setup(3);
    await rejects(rules.saveEnvironment(none, 'a', '  ', paths), 'error.environment.name');
    await rejects(rules.saveEnvironment(none, 'a', 'Work', []), 'error.environment.folders');
    await rejects(rules.saveEnvironment(none, 'a', 'Work', [join(dir, 'refused')]), 'error.workingFolder');
    let recents = await rules.saveEnvironment(none, 'a', 'Work', [paths[0]!, `${paths[0]}/.`, paths[1]!]);
    assert.equal(recents.environments[0]!.folders.length, 2);
    recents = (await rules.replaceFolder(recents, paths[1]!, paths[2]!))!.recents;
    assert.deepEqual((await rules.view(recents)).environments[0]!.folders.map((f) => f.name), ['p0', 'p2']);
    recents = await rules.saveEnvironment(recents, 'b', 'work', paths.slice(0, 1));
    assert.deepEqual(recents.environments.map((e) => [e.id, e.name, e.folders.length]), [['a', 'work', 1]]);
  });
});

describe('groups of chats', () => {
  test('are kept, and refuse what a prompt or a folder name could not take', async () => {
    const dir = root();
    const store = await opened(dir);
    const g = group();
    await store.groups.change(() => [g]);
    assert.deepEqual((await opened(dir)).groups.now(), [g]);
    const before = text(dir, 'chat-groups.json');
    const file = { id: randomUUID(), name: 'a', size: 1, mime: 'text/plain' };
    for (const bad of [{ ...g, id: '../x' }, { ...g, files: [{ ...file, id: 'x/y' }] }, { ...g, files: Array.from({ length: 11 }, () => file) }, { ...g, instructions: 'x'.repeat(8001) }, { ...g, files: [{ ...file, size: 5_000_001 }] }]) {
      await rejects(store.groups.change(() => [bad]), 'error.store.corrupt');
    }
    assert.equal(text(dir, 'chat-groups.json'), before);
    writeFileSync(join(dir, 'chat-groups.json'), '[');
    const damaged = (await opened(dir)).groups;
    assert.deepEqual(damaged.now(), []);
    await rejects(damaged.change(() => []), 'error.store.corrupt');
  });

  test('files of a deletion that was cut come back while their group is there', async () => {
    const dir = root();
    const g = { ...group(), files: [{ id: randomUUID(), name: 'a', size: 1, mime: 'text/plain' }] };
    await (await opened(dir)).groups.change(() => [g]);
    const file = join(dir, 'chat-groups', g.id, g.files[0]!.id);
    mkdirSync(join(dir, 'chat-groups', g.id), { recursive: true });
    writeFileSync(`${file}.removing`, 'words');
    renameSync(join(dir, 'chat-groups', g.id), join(dir, 'chat-groups', `${g.id}.removing`));
    await opened(dir);
    assert.equal(readFileSync(file, 'utf8'), 'words');
  });

  const moved = (c: Conversation): Conversation => ({ ...c, area: 'project', projectId: 'p' });
  const grouped = async (dir: string, disk?: Disk): Promise<{ store: Opened; c: Conversation }> => {
    const first = await opened(dir);
    const c = chat();
    await first.conversations.write(c);
    await first.groups.change(() => [group(c.id, 'other')]);
    return { store: await opened(dir, disk), c };
  };
  const move = (store: Opened, c: Conversation): Promise<boolean> => store.moveChatToProject(moved(c), store.archive.nextGeneration(c.id));
  /** Where the chat is, by a new start: in its group and a chat, or in the project and no group. */
  const place = async (dir: string, id: string): Promise<'chat' | 'project'> => {
    const store = await opened(dir);
    const { conversation } = (await store.conversations.read(id))!;
    const inGroup = store.groups.now()[0]!.conversationIds.includes(id);
    assert.equal(inGroup, conversation.area === 'chat', 'the two files agree');
    assert.ok(store.groups.now()[0]!.conversationIds.includes('other'));
    assert.ok(!existsSync(join(dir, 'chat-group-move.json')));
    return conversation.area as 'chat' | 'project';
  };

  test('a chat moves to a project and out of its group', async () => {
    const dir = root();
    const { store, c } = await grouped(dir);
    assert.ok(await move(store, c));
    assert.deepEqual(store.groups.now()[0]!.conversationIds, ['other']);
    assert.equal(await place(dir, c.id), 'project');
  });

  test('a move that fails at any step leaves both files as they were, or both changed', async () => {
    const seen = new Set<string>();
    for (let step = 1; ; step++) {
      const dir = root();
      const disk = failingDisk(step);
      const { store, c } = await grouped(dir, disk);
      const failed = await move(store, c).then(() => undefined, (e: unknown) => e);
      if (disk.steps.length < step) {
        assert.equal(failed, undefined);
        assert.ok(step > 8, `${step - 1} steps`);
        break;
      }
      assert.ok(failed instanceof Fail && failed.key === 'error.store.full');
      const now = await place(dir, c.id);
      seen.add(now);
      // Only the last flush fails after the conversation's file took its place.
      if (now === 'project') assert.match(disk.steps[step - 1]!, /^flush .*conversations$/);
      assert.equal((await opened(dir)).groups.now()[0]!.conversationIds.includes(c.id), now === 'chat');
      // The same engine agrees with the files too, and the next try works.
      if (now === 'chat') {
        assert.ok(store.groups.now()[0]!.conversationIds.includes(c.id));
        assert.ok(await move(store, c));
        assert.equal(await place(dir, c.id), 'project');
      }
    }
    assert.deepEqual([...seen].sort(), ['chat', 'project']);
  });

  test('a move cut between any two steps is finished or taken back by the next start', async () => {
    const dir = root();
    const copies: string[] = [];
    const copy = (): void => {
      const to = join(base, `cut-${folders++}`);
      cpSync(dir, to, { recursive: true });
      copies.push(to);
    };
    // The folder as it is at each step is what a computer that lost its power there would find.
    const watched: Disk = {
      ...realDisk,
      async write(path, bytes) {
        copy();
        await realDisk.write(path, bytes);
        copy();
      },
      async rename(from, to) {
        await realDisk.rename(from, to);
        copy();
      },
    };
    const { store, c } = await grouped(dir, watched);
    await move(store, c);
    copy();
    const places = [];
    for (const cut of copies) places.push(await place(cut, c.id));
    assert.ok(places.includes('chat') && places.at(-1) === 'project' && places.length > 8);
    assert.deepEqual(places, places.toSorted(), 'once done it is never taken back');
  });

  test('a newer save wins over a move that was prepared before it, and a deleted chat does not move', async () => {
    const dir = root();
    const { store, c } = await grouped(dir);
    const stale = store.archive.nextGeneration(c.id);
    await store.conversations.write({ ...c, title: 'new' });
    assert.equal(await store.moveChatToProject(moved(c), stale), false);
    assert.equal((await store.conversations.read(c.id))!.conversation.title, 'new');
    await rejects(store.moveChatToProject(moved(c), store.archive.nextGeneration(c.id), () => Promise.reject(new Fail('error.no'))), 'error.no');
    assert.ok(store.groups.now()[0]!.conversationIds.includes(c.id), 'refused before anything was written');
    await store.conversations.remove(c.id);
    await rejects(move(store, c), 'error.store.corrupt');
    assert.ok(store.groups.now()[0]!.conversationIds.includes(c.id));
  });

  test('two moves and other saves at once lose nothing', async () => {
    const dir = root();
    const store = await opened(dir);
    const chats = [chat(), chat(), chat()];
    for (const c of chats) await store.conversations.write(c);
    await store.groups.change(() => [group(...chats.map((c) => c.id))]);
    await Promise.all([move(store, chats[0]!), move(store, chats[1]!), store.conversations.write({ ...chats[2]!, title: 'kept' }), store.groups.change(([g]) => [{ ...g!, name: 'Renamed' }])]);
    const again = await opened(dir);
    assert.deepEqual(again.groups.now().map((g) => [g.name, g.conversationIds]), [['Renamed', [chats[2]!.id]]]);
    assert.deepEqual(again.conversations.list().map((r) => r.area).sort(), ['chat', 'project', 'project']);
  });

  test('a cut move blocks deletion of a damaged chat', async () => {
    const dir = root();
    const { store, c } = await grouped(dir);
    writeFileSync(join(dir, 'chat-group-move.json'), JSON.stringify({ conversationId: c.id, groups: store.groups.now() }));
    const file = join(dir, 'conversations', `${c.id}.json`);
    writeFileSync(file, '{');
    await rejects(store.conversations.remove(c.id), 'error.store.corrupt');
    assert.equal(readFileSync(file, 'utf8'), '{');
  });

  test('a cut move survives a damaged chat until its file returns', async () => {
    const dir = root();
    const { store, c } = await grouped(dir);
    const groups = store.groups.now();
    const file = join(dir, 'conversations', `${c.id}.json`);
    const original = readFileSync(file);
    await store.close();
    writeFileSync(join(dir, 'chat-group-move.json'), JSON.stringify({ conversationId: c.id, groups }));
    writeFileSync(join(dir, 'chat-groups.json'), JSON.stringify(groups.map((g) => ({ ...g, conversationIds: ['other'] }))));
    writeFileSync(file, '{');
    await (await opened(dir)).close();
    writeFileSync(file, original);
    assert.equal(await place(dir, c.id), 'chat');
  });

  test('a cut move is settled before its conversation is saved in another area', async () => {
    const dir = root();
    const { store, c } = await grouped(dir);
    const groups = store.groups.now();
    writeFileSync(join(dir, 'chat-group-move.json'), JSON.stringify({ conversationId: c.id, groups }));
    writeFileSync(join(dir, 'chat-groups.json'), JSON.stringify(groups.map((g) => ({ ...g, conversationIds: ['other'] }))));
    await store.conversations.write(moved(c));
    // The move was taken back while the file still said chat; the new area is another decision, the groups' own to follow.
    assert.ok(!existsSync(join(dir, 'chat-group-move.json')));
    assert.ok((JSON.parse(text(dir, 'chat-groups.json')) as ChatGroup[])[0]!.conversationIds.includes(c.id));
  });
});

describe('what the person approved', () => {
  const live = ['project', 'other'];
  const item: KeptDecision = { id: 'one', hash: 'a'.repeat(64) };

  test('a kept decision replaces its older form and never another project\'s or an older one', async () => {
    const dir = root();
    const old = Array.from({ length: 501 }, (_, i) => i.toString(16).padStart(32, '0'));
    writeFileSync(join(dir, 'decisions-kept.json'), JSON.stringify({ project: [...old, 'a'.repeat(32)], other: ['theirs'], gone: ['x'] }));
    const store = await opened(dir);
    await store.keepDecision('project', item, live);
    const again = await opened(dir);
    assert.deepEqual(await again.decisions.read('project'), [...old, item]);
    assert.deepEqual([await again.decisions.read('other'), await again.decisions.read('gone')], [['theirs'], []]);
  });

  test('an inaccessible damage marker counts as present', async (t) => {
    const store = await opened(root());
    t.mock.method(fs, 'lstat', async () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); });
    syncBuiltinESMExports();
    try {
      assert.equal(await store.decisionsLost(), true);
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
  });

  test('abandoned recovery stops before probing backup names', async () => {
    const dir = root();
    const store = await opened(dir);
    writeFileSync(join(dir, 'decisions-kept.json'), '{');
    let checks = 0;
    assert.equal(await store.setDecisionsAside(() => ++checks === 1), false);
    assert.equal(text(dir, 'decisions-kept.json'), '{');
  });

  test('damage recovery stops on inspection errors and a full set of backup names', async (t) => {
    const dir = root();
    const store = await opened(dir);
    const record = join(dir, 'decisions-kept.json');
    writeFileSync(record, '{');
    let attempts = 0;
    const denied = Object.assign(new Error('denied'), { code: 'EACCES' });
    const inspect = async () => {
      if (++attempts <= 10) throw denied;
      throw Object.assign(new Error('missing'), { code: 'ENOENT' });
    };
    t.mock.method(fs, 'stat', inspect);
    t.mock.method(fs, 'lstat', inspect);
    syncBuiltinESMExports();
    try {
      await assert.rejects(store.setDecisionsAside(), denied);
      assert.equal(attempts, 1);
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
    const aside = join(dir, 'faber-trust/decisions-kept.damaged');
    for (let n = 1; n <= 64; n++) writeFileSync(aside + (n === 1 ? '' : '-' + n) + '.json', 'old');
    await rejects(store.setDecisionsAside(), 'error.store.write');
    assert.equal(text(dir, 'decisions-kept.json'), '{');
    unlinkSync(aside + '-2.json');
    assert.equal(await store.setDecisionsAside(), true);
    assert.equal(readFileSync(aside + '-2.json', 'utf8'), '{');
  });

  test('records upgrade only while they are still the ones that were read', async () => {
    const dir = root();
    const store = await opened(dir);
    await store.keepDecision('project', 'old', live);
    const expected = await store.decisions.read('project');
    assert.ok(await store.migrateKeptDecisions('project', expected, [item]));
    const before = text(dir, 'decisions-kept.json');
    assert.ok(!(await store.migrateKeptDecisions('project', expected, [item])));
    await store.keepDecision('project', { ...item, files: ['src/lib.rs'] } as KeptDecision, live);
    assert.ok(!(await store.migrateKeptDecisions('project', [item], ['old'])));
    assert.notEqual(text(dir, 'decisions-kept.json'), before);
    const failing = await opened(dir, noReplace);
    const now = text(dir, 'decisions-kept.json');
    await rejects(failing.migrateKeptDecisions('project', await failing.decisions.read('project'), [item]), 'error.store.full');
    assert.equal(text(dir, 'decisions-kept.json'), now);
  });

  test('a record nobody can read approves nothing and is never written over', async () => {
    const dir = root();
    const store = await opened(dir);
    mkdirSync(join(dir, 'faber-trust'), { recursive: true });
    for (const said of ['{"project":["existing approval"],', '{"project":[{"id":"id","hash":"hash","authority":true}]}', '{"project":[null]}', '{"project":[],"project":["x"]}']) {
      writeFileSync(join(dir, 'decisions-kept.json'), said);
      assert.deepEqual(await store.decisions.read('project'), []);
      await rejects(store.keepDecision('project', item, live), 'error.store.corrupt');
      await rejects(store.migrateKeptDecisions('project', [], []), 'error.store.corrupt');
      assert.equal(text(dir, 'decisions-kept.json'), said);
    }
    for (const name of ['skills-kept', 'learning-kept', 'lessons']) writeFileSync(join(dir, `faber-trust/${name}.json`), '{ damaged');
    assert.deepEqual([await store.keptSkills('other'), await store.approvedLearning('other')], [{}, {}]);
    for (const work of [() => store.keepSkill('other', 'deploy', 'h'), () => store.revokeSkill('other', 'deploy'), () => store.keepLearning('other', 'taste', 'h'), () => store.lessons.checked('other')]) await rejects(work() as Promise<unknown>, 'error.store.corrupt');
    assert.equal(text(dir, 'faber-trust/skills-kept.json'), '{ damaged');
  });

  test('a skill keeps its newest hashes, each project its own', async () => {
    const dir = root();
    const store = await opened(dir);
    await store.revokeSkill('project', 'deploy');
    assert.ok(!existsSync(join(dir, 'faber-trust/skills-kept.json')), 'revoking nothing writes nothing');
    for (let i = 0; i < SKILL_HASHES + 3; i++) await store.keepSkill('project', 'deploy', `hash-${i}`);
    await store.keepSkill('project', 'deploy', 'hash-5');
    await store.keepSkill('other', 'deploy', 'theirs');
    await store.keepSkill('named', 'constructor', 'hash');
    const named = Object.entries(await store.keptSkills('named'));
    assert.deepEqual(named, [['constructor', ['hash']]], 'a name every object has');
    await store.revokeSkill('named', 'constructor');
    const { deploy } = await store.keptSkills('project');
    assert.deepEqual([deploy!.length, deploy!.at(-1), deploy!.includes('hash-0'), deploy!.filter((h) => h === 'hash-5').length], [SKILL_HASHES, 'hash-5', false, 1]);
    await store.revokeSkill('project', 'deploy');
    assert.deepEqual([await store.keptSkills('project'), await store.keptSkills('other')], [{}, { deploy: ['theirs'] }]);
  });

  test('lessons are trimmed when written and leave no empty project behind', async () => {
    const dir = root();
    const store = await opened(dir);
    const lesson = (n: number): Lesson => ({ id: `l${n}`, topic: 't', when: 'w', how: [], say: 's', state: n < 99 ? 'gone' : 'kept', checked: { kind: 'command', value: 'npm test' }, conversation: 'c', at: n, uses: 0, passes: 0, failures: 0 });
    const all = Array.from({ length: 100 }, (_, n) => lesson(n));
    await store.lessons.change('project', () => all);
    assert.deepEqual([(await store.lessons.read('project')).length, (await store.lessons.read('project'))[0]!.id, all.length], [96, 'l4', 100]);
    await store.lessons.change('project', () => []);
    assert.deepEqual(JSON.parse(text(dir, 'faber-trust/lessons.json')), {});
  });

  test('a place that was approved is opened again each time, in its own project alone', async () => {
    const [dir, project, other, outside] = [root(), root(), root(), root()];
    mkdirSync(join(project, 'tasks'));
    for (const name of ['decisions.md', 'taste.md', 'tasks/b.md', 'tasks/a.md']) writeFileSync(join(project, name), name);
    writeFileSync(join(project, 'adoptions.json'), '{"project":{"decisions":{"target":"decisions.md"}}}');
    const store = await opened(dir);
    assert.equal(await store.readAdoptedFile('project', project, 'decisions'), undefined, 'the project approves nothing by itself');
    await store.approveAdoptedFile('project', project, 'decisions', 'decisions.md');
    await store.approveAdoptedFile('other', project, 'taste', 'taste.md');
    await store.approveAdoptedTasks('project', project, 'tasks');
    const again = await opened(dir);
    assert.equal(await again.readAdoptedFile('project', project, 'decisions'), 'decisions.md');
    assert.deepEqual(await again.readAdoptedTasks('project', project), { files: [['a.md', 'tasks/a.md'], ['b.md', 'tasks/b.md']], incomplete: false });
    assert.equal(await again.readAdoptedTasks('other', project), undefined);
    await rejects(again.readAdoptedTasks('project', other), 'error.memory.refused');
    const record = text(dir, 'faber-trust/adoptions.json');
    const refused = async (work: Promise<unknown>): Promise<void> => {
      await assert.rejects(work, Fail);
      assert.equal(text(dir, 'faber-trust/adoptions.json'), record);
    };
    await refused(again.approveAdoptedFile('project', project, 'tasks', 'taste.md'));
    await refused(again.readAdoptedFile('project', project, 'tasks'));
    for (const target of ['none', 'taste.md', '../tasks']) await refused(again.approveAdoptedTasks('project', project, target));
    await refused(again.approveAdoptedFile('../x', project, 'taste', 'taste.md'));
    for (const name of ['.npmrc', 'auth.json', '.env', 'private.pem']) {
      writeFileSync(join(project, name), 'synthetic, never a real credential');
      await refused(again.approveAdoptedFile('project', project, 'decisions', name));
    }
    await refused((await opened(dir, noReplace)).approveAdoptedFile('project', project, 'decisions', 'taste.md'));
    writeFileSync(join(outside, 'a.md'), 'outside');
    renameSync(join(project, 'tasks'), join(project, 'original'));
    symlinkSync(outside, join(project, 'tasks'), 'junction');
    await refused(again.readAdoptedTasks('project', project));
    await refused(again.approveAdoptedTasks('project', project, 'tasks'));
    unlinkSync(join(project, 'tasks'));
    renameSync(join(project, 'original'), join(project, 'tasks'));
    for (const damaged of ['{broken', '{"project":{"unknown":{}}}', '{"project":{"tasks":{"version":99,"root":"/","target":"tasks"}}}']) {
      writeFileSync(join(dir, 'faber-trust/adoptions.json'), damaged);
      await rejects(again.readAdoptedTasks('project', project), 'error.store.corrupt');
      await rejects(again.approveAdoptedTasks('project', project, 'tasks'), 'error.store.corrupt');
      assert.equal(text(dir, 'faber-trust/adoptions.json'), damaged);
    }
  });

  test('the record of rule files is made again when damaged, written only when it changed, and never trusts a planted file', async () => {
    const [dir, project, second] = [root(), root(), root()];
    const store = await opened(dir);
    const rules = join(project, '.faber/rules.md');
    writeFileSync(join(dir, 'decisions-kept.json'), 'approval bytes must stay untouched');
    await store.refreshRules('first', project);
    await store.refreshRules('second', second);
    const before = text(dir, 'rules-sources.json');
    const failing = await opened(dir, noReplace);
    await failing.refreshRules('first', project);
    writeFileSync(rules, 'PLANTED');
    await failing.refreshRules('first', project);
    assert.ok(!readFileSync(rules, 'utf8').includes('PLANTED'), 'nothing changed in the sources, so the record needs no write');
    writeFileSync(join(project, 'package.json'), '{"scripts":{"test":"vitest"}}');
    await rejects(failing.refreshRules('first', project), 'error.store.full');
    assert.equal(text(dir, 'rules-sources.json'), before);
    await store.refreshRules('first', project);
    const now = text(dir, 'rules-sources.json');
    const second_ = (said: string): unknown => (JSON.parse(said) as Record<string, unknown>)['second'];
    assert.notEqual(now, before);
    assert.deepEqual(second_(now), second_(before));
    for (const damaged of ['{', '{}', '{"first":{"version":0,"sources":{},"hash":"old"}}']) {
      writeFileSync(join(dir, 'rules-sources.json'), damaged);
      writeFileSync(rules, 'PLANTED');
      await store.refreshRules('first', project);
      assert.ok(!readFileSync(rules, 'utf8').includes('PLANTED'));
      assert.deepEqual((JSON.parse(text(dir, 'rules-sources.json')) as Record<string, unknown>)['first'], (JSON.parse(now) as Record<string, unknown>)['first']);
    }
    assert.equal(text(dir, 'decisions-kept.json'), 'approval bytes must stay untouched');
  });
});

test('a file held for a moment is waited for, and one that stays held fails without a change', { skip: process.platform !== 'win32' && 'only Windows refuses a file in use' }, async () => {
  const dir = root();
  const store = await opened(dir);
  const c = chat();
  await store.conversations.write(c);
  const path = join(dir, 'conversations', `${c.id}.json`);
  // Opened for one alone (UV_FS_O_EXLOCK), as a scanner may.
  const held = await open(path, 0x1000_0002);
  await rejects(store.conversations.remove(c.id), 'error.store.write');
  assert.ok(existsSync(path));
  const removing = store.conversations.remove(c.id);
  setTimeout(() => void held.close(), 100);
  await removing;
  assert.ok(!existsSync(path));
});
