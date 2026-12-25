// Temporary chats and deletions when the disk is in the way: nothing private is left without a record that owns it, and
// nothing an ordinary chat works in is taken.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import type { EngineNews } from '../../../src/contract/news.ts';
import type { ModuleFactory } from '../../../src/contract/ports.ts';
import { app } from '../../../src/engine/app.ts';
import { buildModules } from '../../../src/engine/build.ts';
import { conversations } from '../../../src/engine/conversations.ts';
import { saveAttachments } from '../../../src/engine/conversations/attachments.ts';
import { eventBus } from '../../../src/lib/bus.ts';
import { testClock } from '../../../src/lib/clock.ts';
import { newId } from '../../../src/lib/ids.ts';
import * as native from '../../../src/native/index.ts';
import { Fail } from '../../../src/shared/failure.ts';
import type { Message } from '../../../src/shared/model.ts';
import { sanitizeLedger } from '../../../src/store/ledger.ts';
import { openStore } from '../../../src/store/store.ts';
import { temporaryFolder } from '../temp.ts';
import { quietChanges, quietSessions } from './support/quiet.ts';

const root = temporaryFolder('temporary-cleanup');
let worlds = 0;
const fixed = (port: object) => (() => ({ port })) as unknown as ModuleFactory<never>;
const opened = async (t: TestContext, dataDir = join(root, `w${(worlds += 1)}`), more: Parameters<typeof buildModules>[1] = {}) => {
  const store = await openStore(dataDir, { parts: { sanitizeLedger } });
  const clock = testClock(1_000_000);
  const told: { type: string; key?: string }[] = [];
  const engine = buildModules(
    {
      dataDir, chatDir: `${dataDir}-chat`, installedDataDir: null, test: true, version: '1', clock, newId, native, store,
      news: eventBus<EngineNews>((name, error) => { throw new Error(`the news ${name}`, { cause: error }); }),
      tell: (event) => void told.push(event),
      log: () => {},
    },
    { conversations, turns: fixed({ shrink: () => {}, busy: () => false, running: () => ({ items: [], revision: 0 }), needsYou: () => false, current: () => undefined }), sessions: fixed({ ...quietSessions, retire: () => {}, live: () => undefined }), helpers: fixed({ leave: () => {}, running: () => [], asking: () => false }), changes: fixed({ ...quietChanges, mayRemove: async () => {}, blocked: () => false, writing: () => false }), ...more },
  );
  let open = true;
  const stop = async (): Promise<void> => {
    if (!open) return;
    open = false;
    await engine.stop().catch(() => {});
    await store.close();
  };
  t.after(stop);
  return { engine, store, stop, clock, told, dataDir, files: store.conversations as { -readonly [K in keyof typeof store.conversations]: (typeof store.conversations)[K] }, port: engine.services.conversations };
};
type World = Awaited<ReturnType<typeof opened>>;
const temporaryChat = async (w: World, more: Record<string, unknown> = {}) => {
  const { id } = w.port.create({ area: 'chat', temporary: true, ...more });
  await w.port.saved(id);
  return id;
};
const says = (id: string): Message => ({ id, role: 'user', text: id, at: 1 });
const record = (w: World, id: string) => join(w.dataDir, 'conversations', `${id}.json`);
const NOTE = { name: 'private.txt', base64: Buffer.from('private').toString('base64') };

test('a refused attachment keeps earlier files and writable transcripts', async (t) => {
  const w = await opened(t);
  const id = await temporaryChat(w);
  await saveAttachments(w.engine.services, id, [NOTE]);
  const own = w.port.get(id)!.temporaryAttachments![0]!;
  const pages = w.store.archive.transcripts;
  await pages.appendDetail(id, 'call', 'private');
  w.port.edit(id, 'conversations', (c) => void (c.temporaryAttachments = [own, record(w, id)]));
  await assert.rejects(w.port.remove(id), { key: 'error.chat.deleteFailed' });
  assert.equal(readFileSync(own, 'utf8'), 'private');
  assert.equal(await pages.readDetail(id, 'call', 1, 7), 'private');
  await pages.appendDetail(id, 'next', 'more');
});

test('a refused startup sweep never opens the temporary chat', async (t) => {
  const first = await opened(t);
  const id = await temporaryChat(first);
  await saveAttachments(first.engine.services, id, [NOTE]);
  const own = first.port.get(id)!.temporaryAttachments![0]!;
  const saved = readFileSync(record(first, id));
  await first.stop();
  writeFileSync(record(first, id), saved);
  mkdirSync(own);
  const next = await opened(t, first.dataDir);
  await next.engine.start();
  assert.ok(existsSync(record(next, id)));
  assert.equal(next.port.get(id), undefined);
});

test('a replaced temporary record keeps its attachments and transcripts', async (t) => {
  const w = await opened(t);
  const id = await temporaryChat(w);
  const [name] = await saveAttachments(w.engine.services, id, [NOTE]);
  const own = join(await w.port.folder(id), 'attachments', name as string);
  const pages = join(w.dataDir, 'child-transcripts', id);
  mkdirSync(pages, { recursive: true });
  const remove = w.files.remove;
  w.files.remove = async (...args) => {
    w.files.remove = remove;
    writeFileSync(record(w, id), '{');
    await remove(...args);
  };
  await assert.rejects(w.engine.handlers.close_chat?.({ id }, { outside: false, checkRevoked: () => {} }) as Promise<unknown>, { key: 'error.chat.deleteFailed' });
  await w.stop();
  assert.deepEqual([own, pages].map(existsSync), [true, true]);
  assert.equal(readFileSync(record(w, id), 'utf8'), '{');
});

test('a temporary chat whose transcripts cannot be cleared keeps its record, and the next start tries again', async (t) => {
  const w = await opened(t);
  const id = await temporaryChat(w);
  const blocked = join(w.dataDir, 'child-transcripts', id);
  mkdirSync(join(w.dataDir, 'child-transcripts'), { recursive: true });
  writeFileSync(blocked, 'private transcript');
  await assert.rejects(w.engine.handlers.close_chat?.({ id }, { outside: false, checkRevoked: () => {} }) as Promise<unknown>, { key: 'error.chat.deleteFailed' });
  assert.ok((await w.store.conversations.head(id))?.temporary);
  await w.stop();
  rmSync(blocked);
  mkdirSync(blocked);
  writeFileSync(join(blocked, 'private.json'), 'private transcript');
  const again = await opened(t, w.dataDir);
  await again.engine.start();
  assert.deepEqual([existsSync(blocked), existsSync(record(again, id))], [false, false]);
});

test('a temporary chat whose side chat cannot be cleared keeps its record until it can', async (t) => {
  const w = await opened(t);
  const id = await temporaryChat(w);
  const blocked = join(w.dataDir, 'side-chats', `${id}.json`);
  mkdirSync(blocked, { recursive: true });
  writeFileSync(join(blocked, 'private.txt'), 'private side chat');
  await assert.rejects(w.port.remove(id), { key: 'error.chat.deleteFailed' });
  assert.ok((await w.store.conversations.head(id))?.temporary);
  assert.equal(readFileSync(join(blocked, 'private.txt'), 'utf8'), 'private side chat');
  rmSync(blocked, { recursive: true });
  writeFileSync(blocked, 'private side chat');
  await w.port.remove(id);
  assert.deepEqual([existsSync(blocked), existsSync(record(w, id))], [false, false]);
});

test('a temporary chat cannot be moved to a project, which would keep a private copy of its files', async (t) => {
  const w = await opened(t);
  const folder = join(root, `project${worlds}`);
  mkdirSync(folder);
  await w.store.projects.change(() => [{ id: 'p', name: 'Project', path: folder }]);
  const id = await temporaryChat(w);
  await saveAttachments(w.engine.services, id, [NOTE]);
  w.port.append(id, [says('one')]);
  const move = w.engine.handlers.move_to_project?.({ id, projectId: 'p' }, { outside: false, checkRevoked: () => {} }) as Promise<unknown>;
  await assert.rejects(move, { key: 'error.moveChat.unavailable' });
  assert.equal(existsSync(join(w.dataDir, 'attachments', id)), false);
  assert.equal(w.port.get(id)?.temporary, true);
});

test('closing a temporary chat takes its files also when its attachments folder is named in other letters', { skip: process.platform !== 'win32' }, async (t) => {
  const w = await opened(t);
  const id = await temporaryChat(w);
  const folder = await w.port.folder(id);
  mkdirSync(join(folder, 'Attachments'));
  const [name] = await saveAttachments(w.engine.services, id, [NOTE]);
  await w.port.remove(id);
  assert.deepEqual([existsSync(join(folder, 'attachments', name as string)), existsSync(record(w, id))], [false, false]);
});

test('a start that sweeps a temporary chat keeps what an ordinary chat has in the same folder, and the folders ordinary chats chose', async (t) => {
  const w = await opened(t);
  const id = await temporaryChat(w);
  const shared = await w.port.folder(id);
  writeFileSync(join(shared, 'ordinary.txt'), 'keep');
  const empty = join(`${w.dataDir}-chat`, newId());
  mkdirSync(empty);
  for (const workingFolder of [shared, empty]) {
    const chat = w.port.create({ area: 'chat', title: 'Ordinary', workingFolder });
    await w.port.appendSaved(chat.id, [says(`one-${chat.id}`)]);
  }
  const left = readFileSync(record(w, id));
  await w.stop();
  writeFileSync(record(w, id), left);
  const again = await opened(t, w.dataDir);
  await again.engine.start();
  assert.equal(existsSync(record(again, id)), false, 'the temporary chat went');
  assert.equal(readFileSync(join(shared, 'ordinary.txt'), 'utf8'), 'keep');
  assert.ok(existsSync(empty));
});

test('the start sweep removes the temporary chat of the last run and keeps one made while it looks', async (t) => {
  const first = await opened(t);
  const left = await temporaryChat(first);
  const kept = readFileSync(record(first, left));
  await first.stop();
  writeFileSync(record(first, left), kept);
  const w = await opened(t, first.dataDir);
  const list = w.files.temporaryIds;
  let made = '';
  w.files.temporaryIds = async () => {
    const found = await list();
    made = await temporaryChat(w);
    return found;
  };
  await w.engine.start();
  assert.deepEqual([existsSync(record(w, left)), existsSync(record(w, made)), w.port.get(made)?.temporary], [false, true, true]);
});

test('reading another conversation for a window neither closes nor hides the temporary chat on screen', async (t) => {
  const w = await opened(t);
  const other = w.port.create({ area: 'chat', title: 'Other' });
  await w.port.appendSaved(other.id, [says('one')]);
  const call = { outside: false, checkRevoked: () => {} };
  const person = (await w.engine.handlers.start_temporary_chat?.({} as never, call)) as string;
  assert.ok(await app(w.engine.services).handlers?.app_control_open?.({ id: other.id }, call));
  assert.deepEqual([w.port.get(person)?.temporary, existsSync(record(w, person))], [true, true]);
  // The person opening another one is what closes it.
  await w.engine.handlers.open?.({ id: other.id }, call);
  assert.equal(existsSync(record(w, person)), false);
});

test('a deleted conversation whose save was failing is never tried again, and later failures are still told', async (t) => {
  const w = await opened(t);
  const first = w.port.create({ area: 'chat', title: 'First' });
  await w.port.appendSaved(first.id, [says('one')]);
  const write = w.files.write;
  const tried: string[] = [];
  w.files.write = async (c) => {
    tried.push(c.id);
    throw new Fail('error.store.write');
  };
  await assert.rejects(w.port.appendSaved(first.id, [says('two')]));
  assert.equal(w.told.filter((e) => e.type === 'saveFailed').length, 1);
  await w.port.remove(first.id);
  const before = tried.length;
  w.clock.tick(600_000);
  await new Promise((done) => setImmediate(done));
  assert.equal(tried.length, before, 'no retry of what is gone');
  const second = w.port.create({ area: 'chat', title: 'Second' });
  await assert.rejects(w.port.appendSaved(second.id, [says('three')]));
  assert.equal(w.told.filter((e) => e.type === 'saveFailed').length, 2);
  w.files.write = write;
});
