// The conversations in memory over the real store: what a refused deletion, a deletion during an opening and a full disk
// leave behind. The clock is the test's own, and so is the disk's bad day.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import type { EngineNews } from '../../../src/contract/news.ts';
import type { ModuleFactory } from '../../../src/contract/ports.ts';
import { buildModules } from '../../../src/engine/build.ts';
import { conversations } from '../../../src/engine/conversations.ts';
import { eventBus } from '../../../src/lib/bus.ts';
import { testClock } from '../../../src/lib/clock.ts';
import { newId } from '../../../src/lib/ids.ts';
import * as native from '../../../src/native/index.ts';
import { Fail } from '../../../src/shared/failure.ts';
import type { Conversation, Message } from '../../../src/shared/model.ts';
import { sanitizeLedger } from '../../../src/store/ledger.ts';
import { openStore } from '../../../src/store/store.ts';
import { temporaryFolder } from '../temp.ts';

const root = temporaryFolder('conversations');
let worlds = 0;
const fixed = (port: object) => (() => ({ port })) as unknown as ModuleFactory<never>;
const opened = async (t: TestContext, dataDir = join(root, `w${++worlds}`)) => {
  const store = await openStore(dataDir, { parts: { sanitizeLedger } });
  const clock = testClock(1_000_000);
  const told: { type: string }[] = [];
  const engine = buildModules(
    {
      dataDir, chatDir: `${dataDir}-chat`, test: true, version: '1', clock, newId, native, store,
      news: eventBus<EngineNews>((name, error) => { throw new Error(`the news ${name}`, { cause: error }); }),
      tell: (event) => void told.push(event),
      log: () => {},
    },
    { conversations, turns: fixed({ busy: () => false, running: () => ({ items: [], revision: 0 }) }), sessions: fixed({ retire: () => {}, live: () => undefined }) },
  );
  t.after(async () => {
    await engine.stop();
    await store.close();
  });
  const saved = (id: string): Conversation => JSON.parse(readFileSync(join(dataDir, 'conversations', `${id}.json`), 'utf8'));
  return { engine, store, files: store.conversations as { -readonly [K in keyof typeof store.conversations]: (typeof store.conversations)[K] }, clock, told, port: engine.services.conversations, saved, dataDir };
};
const says = (id: string): Message => ({ id, role: 'user', text: id, at: 1 });
const busy = (): Promise<never> => Promise.reject(new Fail('error.store.write'));
const until = async (what: () => unknown): Promise<void> => {
  for (let i = 0; i < 400 && !what(); i++) await new Promise((done) => setTimeout(done, 5));
  assert.ok(what(), 'it never came');
};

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

test('a save that failed is tried again by itself, and the screen hears of it once', async (t) => {
  const { files, port, clock, told, saved } = await opened(t);
  const { id } = port.create({ area: 'chat', title: 'Late' });
  await port.appendSaved(id, [says('one')]);
  const { write } = files;
  let tries = 0;
  files.write = () => (tries++, busy());
  port.append(id, [says('two')]);
  clock.tick(100);
  await until(() => told.some((e) => e.type === 'saveFailed'));
  clock.tick(5_100);
  await until(() => tries === 2);
  await new Promise((done) => setTimeout(done, 20));
  files.write = write;
  clock.tick(5_100);
  await until(() => saved(id).messages.length === 2);
  assert.equal(told.filter((e) => e.type === 'saveFailed').length, 1);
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
