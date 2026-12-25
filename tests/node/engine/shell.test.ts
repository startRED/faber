import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { Conversation, Message } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { windowWorld, type WindowWorld } from './window-world.ts';

const root = temporaryFolder('shell');
let worlds = 0;
const opened = async (t: TestContext, options?: { test: boolean }): Promise<WindowWorld & { dir: string }> => {
  const dir = join(root, `w${++worlds}`);
  const world = await windowWorld(dir, options);
  world.answers.reveal = () => undefined;
  t.after(() => world.engine.stop());
  return { ...world, dir };
};
const message = { id: 'm1', role: 'user', text: 'Hello', at: 1 } as Message;
/** A chat with files of its own. */
const chat = async ({ s }: WindowWorld): Promise<{ id: string; folder: string }> => {
  const { id } = s.conversations.create({ area: 'chat', title: 'Files', messages: [message] });
  return { id, folder: await s.conversations.folder(id) };
};
const callsOf = (world: WindowWorld, name: string): unknown[] => world.asked.filter(([asked]) => asked === name).map(([, args]) => args);

test('open_log_folder shows the crash file when there is one, and nothing in a test run', async (t) => {
  const world = await opened(t);
  assert.equal(await world.ask('open_log_folder', {}), world.dir);
  writeFileSync(join(world.dir, 'crashes.jsonl'), '{}');
  await world.ask('open_log_folder', {});
  assert.deepEqual(callsOf(world, 'reveal'), [{ path: world.dir }, { path: join(world.dir, 'crashes.jsonl') }]);
  const quiet = await opened(t, { test: true });
  assert.equal(await quiet.ask('open_log_folder', {}), quiet.dir);
  assert.deepEqual(callsOf(quiet, 'reveal'), []);
});

test('show_panel opens the panels it knows and no other', async (t) => {
  const world = await opened(t);
  await world.ask('show_panel', { panel: 'voice' });
  assert.deepEqual(world.told, [{ type: 'showPanel', panel: 'voice' }]);
  await assert.rejects(world.ask('show_panel', { panel: 'developer' }), { key: 'error.host.badArgs' });
});

test('chat_folder: the person picks where a chat works, before its first message', async (t) => {
  const world = await opened(t);
  const folder = join(root, 'work');
  mkdirSync(folder);
  const made = (await world.ask('chat_folder', { scratch: false, path: folder })) as Conversation;
  assert.equal(made.workingFolder, folder);
  assert.deepEqual(made.messages, []);
  assert.equal(world.s.store.recents.now().folders[0], folder);
  world.s.conversations.edit(made.id, 'sessions', (c) => void (c.sessions = { claude: 'old' }));
  world.answers.pickFolder = () => ({ path: null });
  assert.equal(await world.ask('chat_folder', { id: made.id, scratch: false }), null, 'the dialog was closed');
  assert.deepEqual(world.s.conversations.get(made.id)?.sessions, { claude: 'old' });
  const scratch = (await world.ask('chat_folder', { id: made.id, scratch: true })) as Conversation;
  assert.equal(scratch.workingFolder, undefined);
  assert.deepEqual(scratch.sessions, {}, 'a session belongs to the folder it began in');
  assert.ok(callsOf(world, 'retired').includes(made.id));
});

test('folders used at the same moment are all remembered', async (t) => {
  const world = await opened(t);
  const names = ['one', 'two', 'three'].map((name) => join(root, name));
  for (const name of names) mkdirSync(name);
  await Promise.all(names.map((path) => world.ask('chat_folder', { scratch: false, path })));
  assert.deepEqual([...world.s.store.recents.now().folders].sort(), [...names].sort());
});

test('chat_folder refuses sign-ins, a missing folder, a chat under way, and says when there is no window', async (t) => {
  const world = await opened(t);
  const { id } = await chat(world);
  await assert.rejects(world.ask('chat_folder', { id, scratch: true }), { key: 'error.chatFolderLocked' });
  await assert.rejects(world.ask('chat_folder', { scratch: false, path: join(homedir(), '.ssh') }), { key: 'error.workingFolder' });
  await assert.rejects(world.ask('chat_folder', { scratch: false, path: join(root, 'missing') }), { key: 'error.chatFolder' });
  await assert.rejects(world.ask('chat_folder', { scratch: false }), { key: 'error.host.noWindow' });
  await assert.rejects(world.ask('chat_folder', { id: 'gone', scratch: true }), { key: 'error.conversationGone' });
});

test("save_file copies a chat's own file where the person says, whole or not at all", async (t) => {
  const world = await opened(t);
  const { id, folder } = await chat(world);
  writeFileSync(join(folder, 'report.txt'), 'words');
  const target = join(root, 'saved.txt');
  writeFileSync(target, 'older');
  world.answers.pickSave = () => ({ path: target });
  assert.equal(await world.ask('save_file', { id, path: 'report.txt' }), true);
  assert.equal(readFileSync(target, 'utf8'), 'words');
  assert.deepEqual(callsOf(world, 'pickSave'), [{ filter: null, name: 'report.txt' }]);
  for (const path of ['../data/settings.json', 'missing.txt', target]) assert.equal(await world.ask('save_file', { id, path }), false, path);
  assert.equal(callsOf(world, 'pickSave').length, 1, 'no dialog for a file that is not there');
  world.answers.pickSave = () => ({ path: join(root, 'no-such-folder', 'x.txt') });
  await assert.rejects(world.ask('save_file', { id, path: 'report.txt' }), { key: 'error.file.save' });
  assert.ok(!readdirSync(root).some((name) => name.startsWith('.faber-')));
});

test("show_file shows only what is in the conversation's folder", async (t) => {
  const world = await opened(t);
  const { id, folder } = await chat(world);
  writeFileSync(join(folder, 'a.txt'), 'a');
  await world.ask('show_file', { id, path: 'a.txt' });
  await world.ask('show_file', { id, path: '../outside.txt' });
  await world.ask('show_file', { id, path: 'missing.txt' });
  await world.ask('show_file', { id: 'gone', path: 'a.txt' });
  assert.deepEqual(callsOf(world, 'reveal'), [{ path: join(folder, 'a.txt') }]);
});

test("read_file_at reads around a line, from inside the conversation's folder only", async (t) => {
  const world = await opened(t);
  const { id, folder } = await chat(world);
  writeFileSync(join(folder, 'a.ts'), 'one\ntwo\nthree\n');
  const read = (path: string, of = id) => world.ask('read_file_at', { id: of, path }) as Promise<{ text: string; error?: string | null }>;
  assert.match((await read('a.ts:2')).text, /two/);
  assert.ok((await read('../a.ts')).error);
  assert.equal((await read('a.ts', 'gone')).error, 'error.file.missing');
});

test('read_image gives a picture as a data URL and never what a link points at', async (t) => {
  const world = await opened(t);
  const { id, folder } = await chat(world);
  mkdirSync(join(folder, 'out'));
  writeFileSync(join(folder, 'out', 'Chart.PNG'), 'png');
  assert.equal(await world.ask('read_image', { id, path: 'out/Chart.PNG' }), 'data:image/png;base64,cG5n');
  writeFileSync(join(folder, 'big.png'), Buffer.alloc(8_000_001));
  writeFileSync(join(folder, 'notes.txt'), 'x');
  const outside = join(root, 'keys');
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(outside, 'x.png'), 'secret');
  symlinkSync(outside, join(folder, 'linked'), 'junction');
  for (const path of ['big.png', 'notes.txt', 'linked/x.png', '../x.png', 'missing.png']) assert.equal(await world.ask('read_image', { id, path }), null, path);
});

test('open_link opens web addresses only', async (t) => {
  const world = await opened(t);
  world.answers.openLink = () => undefined;
  await world.ask('open_link', { url: 'https://example.org/' });
  for (const url of ['file:///C:/x.exe', 'javascript:alert(1)', ' https://example.org']) await assert.rejects(world.ask('open_link', { url }), { key: 'error.link.web' });
  assert.deepEqual(callsOf(world, 'openLink'), [{ url: 'https://example.org/' }]);
});

test('update_status, update_check, update_restart, draft_dirty and game_in_front go to the window as they are', async (t) => {
  const world = await opened(t);
  Object.assign(world.answers, { updateStatus: () => ({ phase: 'idle' }), updateCheck: () => ({ phase: 'checking' }), updateRestart: () => undefined, draftDirty: () => undefined, gameInFront: () => true });
  assert.deepEqual(await world.ask('update_status', {}), { phase: 'idle' });
  assert.deepEqual(await world.ask('update_check', {}), { phase: 'checking' });
  await world.ask('update_restart', {});
  await world.ask('draft_dirty', { dirty: true });
  assert.deepEqual(callsOf(world, 'draftDirty'), [{ dirty: true }]);
  assert.equal(callsOf(world, 'updateRestart').length, 1);
  assert.equal(await world.ask('game_in_front', {}), true);
  const quiet = await opened(t, { test: true });
  assert.equal(await quiet.ask('game_in_front', {}), false, 'a game on the PC never changes a check');
  assert.ok(!existsSync(join(root, 'nothing')));
});
