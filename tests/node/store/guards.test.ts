// What keeps words from being lost or read as something they are not: files that vanish, are held, damaged or cut halfway,
// two programs on one folder, and a conversation that changes while it is saved.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { type FileHandle, constants, open } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { type Disk, realDisk } from '../../../src/lib/files.ts';
import { Fail } from '../../../src/shared/failure.ts';
import type { Conversation } from '../../../src/shared/model.ts';
import type { ChatGroup } from '../../../src/shared/store.ts';
import { openArchive } from '../../../src/store/archive.ts';
import { windowOf } from '../../../src/store/conversations.ts';
import { sanitizeLedger } from '../../../src/store/ledger.ts';
import { editable, share } from '../../../src/store/messages.ts';
import { type Store, openStore } from '../../../src/store/store.ts';
import { temporaryFolder } from '../temp.ts';
import { failure, long, partFiles, recorded, said } from './support.ts';

const base = temporaryFolder('store-guards');
let folders = 0;
const root = (): string => {
  const dir = join(base, String(folders++));
  mkdirSync(dir);
  return dir;
};
const rejects = (work: Promise<unknown>, key: string): Promise<void> => assert.rejects(work, (e) => e instanceof Fail && e.key === key);
const opened = (dir: string, more: { disk?: Disk; claim?: boolean } = {}): Promise<Store> => openStore(dir, { parts: { sanitizeLedger }, ...more });
const chat = (change: Partial<Conversation> = {}): Conversation => {
  const { projectId: _, queued: _none, ...c } = recorded({ id: randomUUID(), area: 'chat' });
  return { ...c, ...change };
};
const group = (...conversationIds: string[]): ChatGroup => ({ id: randomUUID(), name: 'Work', instructions: '', files: [], conversationIds });
const put = (dir: string, name: string, value: unknown): void => {
  mkdirSync(join(dir, name, '..'), { recursive: true });
  writeFileSync(join(dir, name), typeof value === 'string' ? value : JSON.stringify(value));
};
const get = (dir: string, name: string): any => JSON.parse(readFileSync(join(dir, name), 'utf8'));
const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
const until = async (what: () => boolean, ms = 8000): Promise<void> => {
  for (const end = Date.now() + ms; !what() && Date.now() < end; ) await pause(20);
  assert.ok(what());
};
const windowsOnly = { skip: process.platform !== 'win32' && 'only Windows refuses a file in use' };
/** Another program that lets nobody else open the file. */
const hold = (path: string): Promise<FileHandle> => open(path, constants.O_RDWR | 0x1000_0000);

test('a locked side chat or transcript leaves temporary pages intact for retry', windowsOnly, async (t) => {
  const dir = root();
  const store = await opened(dir);
  t.after(() => store.close());
  const id = 'locked';
  put(dir, 'conversations/locked.json', { id, temporary: true, area: 'chat', title: '', createdAt: 1, updatedAt: 1, messages: [] });
  put(dir, 'side-chats/locked.json', []);
  const pages = store.archive.transcripts;
  await pages.appendDetail(id, 'call', 'private');
  const last = join(dir, 'child-transcripts', id, 'last.json');
  writeFileSync(last, 'private');
  for (const path of [join(dir, 'side-chats/locked.json'), last]) {
    const held = await hold(path);
    try {
      await assert.rejects(store.conversations.remove(id, true));
      assert.equal(await pages.readDetail(id, 'call', 1, 7), 'private');
    } finally {
      await held.close();
    }
  }
  await store.conversations.remove(id, true);
  assert.equal(existsSync(join(dir, 'conversations/locked.json')), false);
});

describe('a conversation that changes while it is saved', () => {
  /** A disk that stops at the first part until it is told to go on. */
  const stopping = (): { disk: Disk; reached: Promise<void>; goOn(): void } => {
    let reach = (): void => {};
    let goOn = (): void => {};
    const reached = new Promise<void>((done) => (reach = done));
    const gate = new Promise<void>((done) => (goOn = done));
    const disk: Disk = {
      ...realDisk,
      async write(path, bytes) {
        if (path.includes('.parts')) {
          reach();
          await gate;
        }
        await realDisk.write(path, bytes);
      },
    };
    return { disk, reached, goOn };
  };
  /** Long, with an answer still being written among the messages that go to parts. */
  const answering = (): Conversation => {
    const c = long(12);
    c.messages[2] = { id: 'm2', role: 'assistant', text: 'half', at: 2, status: 'streaming' };
    return c;
  };
  const end = (c: Conversation): void => void Object.assign(editable(c, 2), { text: 'THE WHOLE ANSWER', status: 'done' });
  const ended = async (dir: string): Promise<void> => {
    const { text, status } = (await openArchive(dir).get('long'))!.messages[2]!;
    assert.equal(text, 'THE WHOLE ANSWER');
    assert.notEqual(status, 'streaming');
  };

  test('an answer that ends during a save is whole after the next one', async () => {
    const dir = root();
    const { disk, reached, goOn } = stopping();
    const store = openArchive(dir, { disk });
    const c = answering();
    const first = store.saveChecked(c);
    await reached;
    end(c);
    const second = store.saveChecked(c);
    goOn();
    await Promise.all([first, second]);
    await ended(dir);
  });

  test('also when a branch took the messages meanwhile', async () => {
    const dir = root();
    const { disk, reached, goOn } = stopping();
    const store = openArchive(dir, { disk });
    const c = answering();
    const first = store.saveChecked(c);
    await reached;
    end(c);
    share(c.messages);
    goOn();
    await first;
    await store.saveChecked(c);
    await ended(dir);
  });
});

test('a conversation without its earlier messages never takes the place of the whole one', async () => {
  const dir = root();
  const store = await opened(dir);
  const whole = long(12, { area: 'chat' });
  await store.archive.saveChecked(whole);
  const head = (await store.archive.head('long'))!;
  assert.ok(head.messages.length < 12);
  await rejects(store.archive.saveChecked(head), 'error.store.corrupt');
  const many = chat({ messages: Array.from({ length: 100 }, (_, n) => said(`m${n}`, 'x', n)) });
  await store.archive.saveChecked(many);
  await rejects(store.archive.saveChecked(windowOf(many)), 'error.store.corrupt');
  await rejects(store.moveChatToProject({ ...windowOf(many), area: 'project', projectId: 'p' }, store.archive.nextGeneration(many.id)), 'error.store.corrupt');
  assert.equal((await store.archive.get('long'))!.messages.length, 12);
  assert.equal((await store.archive.get(many.id))!.messages.length, 100);
  await store.close();
});

test('the next start removes what a cut engine or a deletion left, and nothing else', async () => {
  const dir = root();
  const first = await opened(dir);
  await first.archive.saveChecked(long(12));
  await first.close();
  const parts = partFiles(dir);
  put(dir, 'conversations/gone.parts/0-1.json', '["the words of a deleted conversation"]');
  const left = ['settings.json', 'conversations/long.json', `conversations/long.parts/${parts[0]}`].map((name) => `${name}.0123456789ab.tmp`);
  for (const name of [...left, 'notes.tmp']) put(dir, name, 'x');

  // A store that only borrows the folder may be beside an engine at work.
  await (await opened(dir)).close();
  assert.ok(left.every((name) => existsSync(join(dir, name))));
  const next = await opened(dir, { claim: true });
  assert.deepEqual(left.filter((name) => existsSync(join(dir, name))), []);
  assert.ok(!existsSync(join(dir, 'conversations/gone.parts')) && existsSync(join(dir, 'notes.tmp')));
  assert.deepEqual(partFiles(dir), parts);
  assert.equal((await next.archive.get('long'))!.messages.length, 12);
  await next.close();
});

test('what 2.0 left half written goes a day later, unread, and never beside an engine at work', async () => {
  const dir = root();
  await (await opened(dir)).close();
  const half = ['settings.json.tmp', 'conversations/gone.json.tmp', 'conversations/long.parts/0-1.json.tmp', 'side-chats/one.json.tmp', 'faber-trust/own-mcp/servers.json.tmp', 'method/one.jsonl.tmp'];
  const others = ['conversations/today.json.tmp', 'notes.tmp', 'conversations/words.json'];
  for (const name of [...half, ...others]) put(dir, name, '{"title":"Half wri');
  const old = Date.now() / 1000 - 25 * 60 * 60;
  for (const name of [...half, 'notes.tmp', 'conversations/words.json']) utimesSync(join(dir, name), old, old);
  await (await opened(dir)).close();
  assert.ok(half.every((name) => existsSync(join(dir, name))), 'a store that only borrows the folder removes nothing');
  await (await opened(dir, { claim: true })).close();
  assert.deepEqual([...half, ...others].filter((name) => existsSync(join(dir, name))), others);
});

describe('a move of a chat that was cut', () => {
  for (const [what, prepare] of [
    ['whose journal is damaged', (dir: string) => put(dir, 'chat-group-move.json', '{')],
    ['whose conversation is gone', (dir: string) => put(dir, 'chat-group-move.json', { conversationId: randomUUID(), groups: [] })],
    [
      'whose conversation is damaged',
      (dir: string) => {
        const id = randomUUID();
        put(dir, `conversations/${id}.json`, '{');
        put(dir, 'chat-group-move.json', { conversationId: id, groups: [] });
        return id;
      },
    ],
  ] as const) {
    test(`${what} stops no save and hides no group`, async () => {
      const dir = root();
      const [c, other] = [chat(), chat()];
      const before = await opened(dir);
      await before.archive.saveChecked(c);
      await before.groups.change(() => [group(c.id)]);
      const damaged = prepare(dir);
      // The engine that is running, and the next one.
      await before.archive.saveChecked(other);
      await before.close();
      const next = await opened(dir);
      assert.deepEqual(next.groups.now().map((g) => g.conversationIds), [[c.id]]);
      await next.archive.saveChecked({ ...other, title: 'Again' });
      await next.groups.change((now) => [...now, group(other.id)]);
      if (damaged) await next.archive.removeDamaged(damaged);
      await next.archive.removeChecked(other.id);
      assert.equal(next.groups.now().length, 2);
      await next.close();
    });
  }
});

describe('settings', () => {
  test('that vanish while the engine runs ask before every change', async () => {
    const dir = root();
    put(dir, 'settings.json', { permissions: 'ask', userName: 'Ann', grantsEpoch: 'old' });
    const { settings } = await opened(dir);
    assert.equal(settings.now().permissions, 'ask');
    rmSync(join(dir, 'settings.json'));
    await pause(60);
    assert.equal(settings.now().permissions, 'ask');
    const next = await settings.change((s) => ({ ...s, language: 'pt-BR' }));
    assert.deepEqual([next.permissions, next.userName], ['ask', 'Ann']);
    assert.notEqual(next.grantsEpoch, 'old');
    assert.equal(get(dir, 'settings.json').permissions, 'ask');
  });

  test('that were stricter stay so', async () => {
    const dir = root();
    put(dir, 'settings.json', { permissions: 'plan' });
    const { settings } = await opened(dir);
    rmSync(join(dir, 'settings.json'));
    assert.equal((await settings.checked()).permissions, 'plan');
  });

  test('made stricter by another program hold without a save', async () => {
    const dir = root();
    put(dir, 'settings.json', { userName: 'Bob' });
    const { settings } = await opened(dir);
    assert.equal(settings.now().permissions, undefined, 'full access');
    put(dir, 'settings.json', { permissions: 'ask', userName: 'Ann' });
    await pause(60);
    // At once, before the file was read again.
    assert.equal(settings.now().permissions, 'ask');
    await until(() => settings.now().userName === 'Ann');
  });

  test('that are damaged are copied before the first save over them, and stay when the copy fails', async () => {
    const dir = root();
    const damaged = JSON.stringify({ userName: 'Ann', terminalFontSize: 300 });
    put(dir, 'settings.json', damaged);
    const refusing: Disk = {
      ...realDisk,
      async rename(from, to) {
        if (to.endsWith('.damaged')) throw failure('ENOSPC');
        await realDisk.rename(from, to);
      },
    };
    const blocked = await opened(dir, { disk: refusing });
    await rejects(blocked.settings.change((s) => ({ ...s, userName: 'Bob' })), 'error.store.full');
    assert.equal(readFileSync(join(dir, 'settings.json'), 'utf8'), damaged);
    await blocked.close();
    const { settings } = await opened(dir);
    await settings.change((s) => ({ ...s, userName: 'Bob' }));
    const copy = readdirSync(dir).find((name) => /^settings\.json\.\d+\.damaged$/.test(name));
    assert.equal(copy && readFileSync(join(dir, copy), 'utf8'), damaged);
    assert.equal(get(dir, 'settings.json').userName, 'Bob');
  });
});

describe('a file that another program holds', windowsOnly, () => {
  test('is not taken for a damaged one and written over', { timeout: 15_000 }, async (t) => {
    const dir = root();
    put(dir, 'settings.json', { userName: 'Ann' });
    put(dir, 'budget.json', { claude: { at: 5 } });
    const before = ['settings.json', 'budget.json'].map((name) => readFileSync(join(dir, name), 'utf8'));
    const held = await Promise.all(['settings.json', 'budget.json'].map((name) => hold(join(dir, name))));
    let store: Store;
    try {
      const disk = { ...realDisk };
      store = await opened(dir, { disk });
      t.after(() => store.close());
      const { settings, ledger } = store;
      const writes = t.mock.method(disk, 'write');
      assert.equal(settings.now().permissions, 'ask');
      const changes = [settings.change((s) => ({ ...s, userName: 'Bob' })), ledger.change((l) => ({ ...l }))].map((work) => rejects(work, 'error.store.read'));
      await Promise.all(changes);
      assert.equal(writes.mock.callCount(), 0, 'neither file reached the write step');
    } finally {
      await Promise.all(held.map((h) => h.close()));
    }
    assert.deepEqual(['settings.json', 'budget.json'].map((name) => readFileSync(join(dir, name), 'utf8')), before);
    assert.equal((await store.settings.change((s) => ({ ...s, language: 'pt-BR' }))).userName, 'Ann');
  });

  test('is read by itself once it is free', async () => {
    const dir = root();
    put(dir, 'projects.json', [{ id: 'p1', name: 'Garden', path: 'D:/Garden' }]);
    const held = await hold(join(dir, 'projects.json'));
    const { projects } = await opened(dir);
    assert.deepEqual(projects.now(), []);
    await held.close();
    await until(() => projects.now().length === 1);
  });
});

describe('two programs on one folder', () => {
  test('never share the file that is to replace another', async () => {
    const dir = root();
    const names = new Set<string>();
    const watching: Disk = {
      ...realDisk,
      async write(path, bytes) {
        names.add(path);
        await realDisk.write(path, bytes);
      },
    };
    const [one, two] = [await opened(dir, { disk: watching }), await opened(dir, { disk: watching })];
    await one.settings.change((s) => ({ ...s, userName: 'Ann' }));
    await two.settings.change((s) => ({ ...s, userName: 'Bob' }));
    assert.equal(names.size, 2);
  });

  test('the second engine is refused until the first closes', { skip: process.platform === 'linux' && 'Node has no file lock on Linux' }, async () => {
    const dir = root();
    const first = await opened(dir, { claim: true });
    await rejects(opened(dir, { claim: true }), 'error.store.otherFaber');
    // Refusing the second took nothing from the first.
    await first.ledger.change((l) => ({ ...l }));
    await first.close();
    await (await opened(dir, { claim: true })).close();
  });
});

test('what a newer Faber wrote stays through a change', async () => {
  const dir = root();
  const news = { fromLater: { deep: [1] } };
  put(dir, 'settings.json', { userName: 'Ann', ...news });
  put(dir, 'chat-groups.json', [{ ...group(), ...news }]);
  put(dir, 'local-models.json', { ...news });
  put(dir, 'recents.json', { folders: [], environments: [], ...news });
  put(dir, 'projects.json', [{ id: 'p1', name: 'Garden', path: 'D:/Garden', limits: { ...news } }]);
  const store = await opened(dir);
  await store.settings.change((s) => ({ ...s, userName: 'Bob' }));
  await store.groups.change((all) => all.map((g) => ({ ...g, name: 'Other' })));
  await store.localModels.change((m) => ({ ...m }));
  await store.recents.change((r) => ({ ...r }));
  await store.projects.change((all) => all.map((p) => ({ ...p, name: 'Yard' })));
  await store.close();
  assert.deepEqual(get(dir, 'settings.json'), { userName: 'Bob', ...news });
  assert.deepEqual(get(dir, 'chat-groups.json')[0].fromLater, news.fromLater);
  assert.equal(get(dir, 'chat-groups.json')[0].name, 'Other');
  assert.deepEqual(get(dir, 'local-models.json').fromLater, news.fromLater);
  assert.deepEqual(get(dir, 'recents.json').fromLater, news.fromLater);
  assert.deepEqual([get(dir, 'projects.json')[0].name, get(dir, 'projects.json')[0].limits], ['Yard', news]);
});

test('a damaged ledger that could not be copied is not written over', async () => {
  const dir = root();
  put(dir, 'budget.json', '{');
  const refusing: Disk = {
    ...realDisk,
    async rename(from, to) {
      if (to.endsWith('.quarantine')) throw failure('ENOSPC');
      await realDisk.rename(from, to);
    },
  };
  const { ledger } = await opened(dir, { disk: refusing });
  await rejects(ledger.change((l) => ({ ...l })), 'error.store.full');
  await rejects(ledger.forSpending(), 'error.store.corrupt');
  assert.equal(readFileSync(join(dir, 'budget.json'), 'utf8'), '{');
});
