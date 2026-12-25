// What a refused write, another program's write and Faber closing must never lose.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import type { EngineNews } from '../../../src/contract/news.ts';
import type { ModuleFactory } from '../../../src/contract/ports.ts';
import { buildModules } from '../../../src/engine/build.ts';
import { conversations } from '../../../src/engine/conversations.ts';
import { sessions } from '../../../src/engine/sessions.ts';
import { eventBus } from '../../../src/lib/bus.ts';
import { testClock } from '../../../src/lib/clock.ts';
import { newId } from '../../../src/lib/ids.ts';
import * as native from '../../../src/native/index.ts';
import { Fail } from '../../../src/shared/failure.ts';
import type { Conversation, Message } from '../../../src/shared/model.ts';
import { sanitizeLedger } from '../../../src/store/ledger.ts';
import { openStore } from '../../../src/store/store.ts';
import { temporaryFolder } from '../temp.ts';
import { quietChanges, quietSessions } from './support/quiet.ts';

const root = temporaryFolder('conversations-loss');
let worlds = 0;
const fixed = (port: object) => (() => ({ port })) as unknown as ModuleFactory<never>;
const opened = async (t: TestContext, dataDir = join(root, `w${++worlds}`), more: Parameters<typeof buildModules>[1] = {}, world: Parameters<typeof buildModules>[0] = {}) => {
  const store = await openStore(dataDir, { parts: { sanitizeLedger } });
  const clock = testClock(1_000_000);
  const told: { type: string }[] = [];
  const shell: unknown[] = [];
  const engine = buildModules(
    {
      dataDir, chatDir: `${dataDir}-chat`, installedDataDir: null, test: true, version: '1', clock, newId, native, store,
      news: eventBus<EngineNews>((name, error) => { throw new Error(`the news ${name}`, { cause: error }); }),
      tell: (event) => void told.push(event),
      log: () => {},
      shell: (async (name: string, args: unknown) => void shell.push([name, args])) as never,
      ...world,
    },
    { conversations, turns: fixed({ shrink: () => {}, busy: () => false, running: () => ({ items: [], revision: 0 }) }), sessions: fixed({ ...quietSessions, retire: () => {}, live: () => undefined }), helpers: fixed({ leave: () => {}, running: () => [], asking: () => false }), changes: fixed({ ...quietChanges, mayRemove: async () => {}, blocked: () => false }), ...more },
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
const until = async (what: () => unknown): Promise<void> => {
  for (let i = 0; i < 400 && !what(); i++) await new Promise((done) => setTimeout(done, 5));
  assert.ok(what(), 'it never came');
};

test('a conversation with a message waiting, or written to in the last fifteen minutes, stays in memory', async (t) => {
  const { port, clock, engine } = await opened(t);
  await engine.start();
  const make = async (id: string, at: number, more: Partial<Conversation> = {}) => {
    const made = port.create({ area: 'chat', title: id, ...more });
    await port.appendSaved(made.id, [{ ...says(id), at }]);
    return made.id;
  };
  clock.tick(3_600_000);
  const now = clock.now();
  const queued = await make('queued', now - 3_600_000, { queued: [{ id: 'turn', text: 'next', choice: { vendor: 'claude' }, at: 1 }] } as never);
  const recent = await make('recent', now + 5 * 60_000 - 14 * 60_000);
  const old = await make('old', now - 3_600_000);
  const held = () => [...port.loaded()].map((c) => c.id);
  clock.tick(5 * 60_000);
  await until(() => !held().includes(old));
  assert.deepEqual(held().sort(), [queued, recent].sort());
});

test('a file another program changed is not written over when its conversation leaves memory', async (t) => {
  const { port, clock, saved, dataDir, engine } = await opened(t);
  await engine.start();
  const { id } = port.create({ area: 'chat', title: 'Mine' });
  await port.appendSaved(id, [says('one')]);
  const file = join(dataDir, 'conversations', `${id}.json`);
  writeFileSync(file, JSON.stringify({ ...saved(id), title: 'Written by another program meanwhile' }));
  clock.tick(20 * 60_000);
  await until(() => [...port.loaded()].length === 0);
  await engine.stop();
  assert.equal(saved(id).title, 'Written by another program meanwhile');
});

test("another conversation saving fine does not end a failing one's run, and a later failure is told again", async (t) => {
  const { files, port, told } = await opened(t);
  const made = async (title: string) => {
    const { id } = port.create({ area: 'chat', title });
    await port.appendSaved(id, [says(title)]);
    return id;
  };
  const [a, b] = [await made('A'), await made('B')];
  const { write } = files;
  let broken = true;
  files.write = (c) => (broken && c.id === a ? busy() : write.call(files, c));
  const save = async (id: string) => void (await port.appendSaved(id, [says(newId())]).catch(() => {}));
  const notices = () => told.filter((e) => e.type === 'saveFailed').length;
  await save(a);
  await save(b);
  await save(a);
  assert.equal(notices(), 1, "B's good save does not end A's run of failures");
  broken = false;
  await save(a);
  broken = true;
  await save(a);
  assert.equal(notices(), 2, 'once A was saved, a new failure is told');
  broken = false;
});

test('closing Faber writes a conversation whose last save failed', async (t) => {
  const { files, port, saved, engine } = await opened(t);
  const { id } = port.create({ area: 'chat', title: 'Typed' });
  await port.appendSaved(id, [says('one')]);
  const { write } = files;
  files.write = busy;
  port.append(id, [says('typed while the disk failed')]);
  await port.saved(id).catch(() => {});
  assert.equal(saved(id).messages.length, 1);
  files.write = write;
  await engine.stop();
  assert.equal(saved(id).messages.length, 2);
});

test('deleting a chat after a cut move removes its recovered membership', async (t) => {
  const { store, port, dataDir } = await opened(t);
  const { id } = port.create({ area: 'chat' });
  await port.appendSaved(id, [says('one')]);
  const group = { id: newId(), name: 'Work', instructions: '', files: [], conversationIds: ['other'] };
  await store.groups.change(() => [group]);
  writeFileSync(join(dataDir, 'chat-group-move.json'), JSON.stringify({ conversationId: id, groups: [{ ...group, conversationIds: ['other', id] }] }));
  await port.remove(id);
  assert.deepEqual(store.groups.now()[0]!.conversationIds, ['other']);
  assert.deepEqual(JSON.parse(readFileSync(join(dataDir, 'chat-groups.json'), 'utf8')), [group]);
  assert.ok(!existsSync(join(dataDir, 'chat-group-move.json')));
});

test('a chat whose group cannot be written is not deleted at all', async (t) => {
  const { store, port, saved, dataDir } = await opened(t);
  const { id } = port.create({ area: 'chat', title: 'Grouped' });
  await port.appendSaved(id, [says('one')]);
  await store.groups.change(() => [{ id: newId(), name: 'Work', instructions: '', files: [], conversationIds: [id] }]);
  const notes = join(dataDir, 'attachments', id, 'notes.txt');
  mkdirSync(join(dataDir, 'attachments', id), { recursive: true });
  writeFileSync(notes, 'keep these notes');
  const groups = store.groups as { change: unknown };
  const { change } = groups;
  groups.change = busy;
  await assert.rejects(port.remove(id));
  groups.change = change;
  assert.deepEqual([saved(id).title, readFileSync(notes, 'utf8'), store.groups.now()[0]!.conversationIds], ['Grouped', 'keep these notes', [id]]);
});

test('a chat that could not be deleted keeps the versions that branched from it', async (t) => {
  const { files, port, saved } = await opened(t);
  const source = port.create({ area: 'chat', title: 'Source' }).id;
  await port.appendSaved(source, [says('one')]);
  const branch = port.create({ area: 'chat', title: 'Branch', branchOf: { conversationId: source, messageId: 'one' } }).id;
  await port.appendSaved(branch, [says('one')]);
  files.remove = busy;
  await assert.rejects(port.remove(source));
  await port.saved(branch);
  assert.equal(saved(branch).branchOf?.conversationId, source);
});

test('a chat deleted after its save failed does not hide the next failure', async (t) => {
  const { files, port, told } = await opened(t);
  const made = async (title: string) => {
    const { id } = port.create({ area: 'chat', title });
    await port.appendSaved(id, [says(title)]);
    return id;
  };
  const [a, b] = [await made('A'), await made('B')];
  const { write } = files;
  files.write = busy;
  await port.appendSaved(a, [says('two')]).catch(() => {});
  await port.remove(a);
  await port.appendSaved(b, [says('two')]).catch(() => {});
  assert.equal(told.filter((e) => e.type === 'saveFailed').length, 2);
  files.write = write;
});

test('a temporary chat goes when another conversation comes on screen or Faber closes, and ordinary files are left as they were', async (t) => {
  const { port, engine, dataDir } = await opened(t, undefined, { turns: fixed({ shrink: () => {}, busy: () => false, running: () => ({ items: [], revision: 0 }), needsYou: () => false }) });
  const file = (id: string) => join(dataDir, 'conversations', `${id}.json`);
  const ordinary = port.create({ area: 'chat', title: 'Ordinary' }).id;
  await port.appendSaved(ordinary, [says('one')]);
  const before = readFileSync(file(ordinary), 'utf8');
  const ask = async (name: 'open' | 'close_chat' | 'start_temporary_chat', args: object) => (engine.handlers[name] as (args: unknown, call: unknown) => unknown)(args, { outside: false, checkRevoked: () => {} });
  await ask('close_chat', { id: ordinary });
  assert.equal(readFileSync(file(ordinary), 'utf8'), before, 'closing writes and deletes nothing of an ordinary chat');

  const first = (await ask('start_temporary_chat', {})) as string;
  await ask('close_chat', { id: first });
  assert.ok(!existsSync(file(first)));

  const second = (await ask('start_temporary_chat', {})) as string;
  await ask('open', { id: 'missing' });
  assert.ok(existsSync(file(second)), 'an open that fails does not leave it');
  await ask('open', { id: ordinary });
  assert.ok(!existsSync(file(second)));

  const third = (await ask('start_temporary_chat', {})) as string;
  await engine.stop();
  assert.ok(!existsSync(file(third)));
  assert.equal(readFileSync(file(ordinary), 'utf8'), before);
});

/** Faber closes with a reply under way: the turn module cuts it, and only then may anything be waited for. */
const closing = async (t: TestContext, more: Parameters<typeof opened>[2], drivers: object = {}) => {
  let cut = (): void => {};
  const w = await opened(t, undefined, { turns: (() => ({ port: { busy: () => false, running: () => ({ items: [], revision: 0 }) }, stop: async () => cut() })) as never, ...more }, { drivers } as never);
  const { id } = w.port.create({ area: 'chat', title: 'Work' });
  await w.port.appendSaved(id, [says('q'), { ...says('r'), role: 'assistant', text: 'so far', status: 'streaming' }]);
  cut = () => w.port.message(id, 'r', (m) => Object.assign(m, { text: 'so far, and the last words', status: 'stopped' }));
  return { ...w, id, last: () => w.saved(id).messages.at(-1) };
};
const CUT = ['so far, and the last words', 'stopped'];

for (const vendor of ['claude', 'codex', 'gemini'] as const) {
  test(`a reply is on the disk before closing waits for ${vendor}, which may never answer`, async (t) => {
    const never = Promise.withResolvers<void>();
    const closed: string[] = [];
    const driver = (name: string) => ({ close: () => (closed.push(name), name === vendor ? never.promise : Promise.resolve()) });
    const w = await closing(t, { sessions }, { claude: driver('claude'), codex: driver('codex'), gemini: driver('gemini') });
    let over = false;
    const stopped = w.engine.stop().then(() => (over = true));
    await until(() => w.last()?.status === 'stopped');
    assert.deepEqual([w.last()?.text, w.last()?.status, over, closed.length], [...CUT, false, 3], 'no time passed on the clock');
    never.resolve();
    await stopped;
  });
}

test('a reply is on the disk before closing waits for a temporary chat to be deleted', async (t) => {
  const held = Promise.withResolvers<void>();
  let asked = false;
  const w = await closing(t, { changes: fixed({ ...quietChanges, mayRemove: () => ((asked = true), held.promise), blocked: () => false }) });
  w.port.create({ area: 'chat', temporary: true, title: 'Temporary' });
  const stopped = w.engine.stop();
  await until(() => asked);
  await until(() => w.last()?.status === 'stopped');
  assert.deepEqual([w.last()?.text, w.last()?.status], CUT);
  held.resolve();
  await stopped;
});

test('a save that fails as Faber closes is tried again at once, while a CLI still holds the close', async (t) => {
  const never = Promise.withResolvers<void>();
  const w = await closing(t, { sessions }, { claude: { close: () => never.promise }, codex: { close: async () => {} }, gemini: { close: async () => {} } });
  const { write } = w.files;
  let refused = 0;
  w.files.write = () => (refused++, busy());
  let over = false;
  const stopped = w.engine.stop().then(() => (over = true));
  try {
    await until(() => refused > 0);
    w.files.write = write;
    // Half a second, in the steps of the clock.
    for (let i = 0; i < 5 && w.last()?.status !== 'stopped'; i++) {
      await new Promise((done) => setTimeout(done, 40));
      w.clock.tick(100);
    }
    await until(() => w.last()?.status === 'stopped');
    assert.deepEqual([w.last()?.text, w.last()?.status, over], [...CUT, false]);
  } finally {
    never.resolve();
    await stopped;
  }
});
