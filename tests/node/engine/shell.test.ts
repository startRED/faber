import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { Services } from '../../../src/contract/ports.ts';
import type { Conversation, Message, Project } from '../../../src/shared/model.ts';
import { branchHere } from '../../../src/engine/branch.ts';
import { mediaOf, mediaWith } from '../../../src/engine/media.ts';
import { storage } from '../../../src/engine/storage.ts';
import { choiceOf } from '../../../src/host/storage_choice.ts';
import { Fail } from '../../../src/shared/failure.ts';
import { folder as besideRepositories } from '../leaves/support/chosen.ts';
import { temporaryFolder } from '../temp.ts';
import { windowWorld, type WindowWorld } from './window-world.ts';

const root = temporaryFolder('shell');
let worlds = 0;
const opened = async (t: TestContext, options?: { test?: boolean; projects?: Partial<Services['projects']> }): Promise<WindowWorld & { dir: string }> => {
  const dir = join(root, `w${++worlds}`);
  const world = await windowWorld(dir, options);
  world.answers.reveal = () => undefined;
  world.answers.openFile = () => undefined;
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

test('what only the window answers says there is none', async (t) => {
  const world = await opened(t);
  for (const [command, args] of [['screen_ready', {}], ['visual_open', {}], ['visual_page', { id: 'x', revision: 1, document: '<p>x</p>' }], ['visual_close', { id: 'x' }]] as const) {
    await assert.rejects(world.ask(command, args), { key: 'error.host.noWindow' }, command);
  }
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
  let dropped = 0;
  Object.assign(world.s.sessions, { dropDraft: () => void (dropped += 1) });
  const made = (await world.ask('chat_folder', { scratch: false, path: folder })) as Conversation;
  assert.equal(dropped, 1, 'what got ready while the person typed is in another folder');
  assert.equal(made.workingFolder, folder);
  assert.equal((await world.s.store.conversations.read(made.id))?.conversation.workingFolder, folder, 'on the disk before its first message');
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

test('save_file copies a read-only Windows file', { skip: process.platform !== 'win32' }, async (t) => {
  const world = await opened(t);
  const { id, folder } = await chat(world);
  const source = join(folder, 'locked.txt');
  const target = join(root, 'copy.txt');
  writeFileSync(source, 'words');
  chmodSync(source, 0o400);
  try {
    world.answers.pickSave = () => ({ path: target });
    assert.equal(await world.ask('save_file', { id, path: 'locked.txt' }), true);
    assert.equal(readFileSync(target, 'utf8'), 'words');
    assert.equal(statSync(source).mode & 0o200, 0);
  } finally {
    chmodSync(source, 0o600);
  }
});

test('save_file preserves the destination if flushing fails', async (t) => {
  const world = await opened(t);
  const { id, folder } = await chat(world);
  writeFileSync(join(folder, 'new.txt'), 'new');
  const target = join(root, 'old.txt');
  writeFileSync(target, 'old');
  world.answers.pickSave = () => ({ path: target });
  const handle = await open(target, 'r');
  await handle.close();
  t.mock.method(Object.getPrototypeOf(handle) as typeof handle, 'sync', async () => { throw new Error('flush failed'); });
  await assert.rejects(world.ask('save_file', { id, path: 'new.txt' }), { key: 'error.file.save' });
  assert.equal(readFileSync(target, 'utf8'), 'old');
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

test('the file cards of a chat that moved to a project still save and show their files, from the folder it chose or its own', async (t) => {
  const world = await opened(t);
  const chosen = join(root, 'chosen');
  mkdirSync(chosen);
  const own = await chat(world);
  const { id: other } = world.s.conversations.create({ area: 'chat', title: 'Files', messages: [message], workingFolder: chosen });
  const target = join(root, 'moved.txt');
  world.answers.pickSave = () => ({ path: target });
  for (const [id, folder] of [[own.id, own.folder], [other, chosen]] as const) {
    writeFileSync(join(folder, 'report.txt'), id);
    writeFileSync(join(folder, 'picture.png'), 'png');
    world.s.conversations.edit(id, 'projects', (c) => void Object.assign(c, { area: 'project', projectId: 'p' }));
    assert.equal(await world.ask('save_file', { id, path: 'report.txt' }), true);
    assert.equal(readFileSync(target, 'utf8'), id);
    assert.equal(await world.ask('read_image', { id, path: 'picture.png' }), 'data:image/png;base64,cG5n');
    assert.equal(await world.ask('read_image', { id, path: '../picture.png' }), null);
  }
});

test('a branch of a chat that moved to a project keeps the file cards, also once the chat is gone', async (t) => {
  const world = await opened(t);
  const { id, folder } = await chat(world);
  writeFileSync(join(folder, 'report.txt'), 'made in the chat');
  writeFileSync(join(folder, 'picture.png'), 'png');
  world.s.conversations.edit(id, 'projects', (c) => void Object.assign(c, { area: 'project', projectId: 'p' }));
  const branched = async (_: string, __: unknown, create: (copy: null) => Promise<void>): Promise<void> => create(null);
  const made = await branchHere(Object.assign(Object.create(world.s) as Services, { copies: { branched } }), id, message.id);
  rmSync(folder, { recursive: true });
  const target = join(root, 'branched.txt');
  world.answers.pickSave = () => ({ path: target });
  assert.equal(world.s.conversations.get(made)?.area, 'project');
  assert.equal(await world.ask('save_file', { id: made, path: 'report.txt' }), true);
  assert.equal(readFileSync(target, 'utf8'), 'made in the chat');
  assert.equal(await world.ask('read_image', { id: made, path: 'picture.png' }), 'data:image/png;base64,cG5n');
});

test('closing retires the folder worker and refuses later checks', async (t) => {
  const world = await windowWorld(join(root, `w${++worlds}`));
  const { id, folder } = await chat(world);
  writeFileSync(join(folder, 'a.txt'), 'a');
  const { mock } = t.mock.method(world.s.folderWorker!, 'close');
  await world.engine.stop();
  assert.equal(mock.callCount(), 1);
  await world.ask('show_file', { id, path: 'a.txt' });
  assert.deepEqual(callsOf(world, 'reveal'), []);
  assert.equal(world.s.folderWorker, null);
});

test('show_file respects the folder worker refusal', async (t) => {
  const world = await opened(t);
  const { id, folder } = await chat(world);
  writeFileSync(join(folder, 'a.txt'), 'a');
  const pool = world.s.folderWorker!;
  Object.assign(pool, { run: async (name: string) => name === 'checkedFolder' ? folder : undefined });
  await world.ask('show_file', { id, path: 'a.txt' });
  assert.deepEqual(callsOf(world, 'reveal'), []);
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

test("a file in another folder opens for the person's click, a program never does, and an agent cannot ask", async (t) => {
  const world = await opened(t);
  const { id, folder } = await chat(world);
  const other = join(world.dir, 'other');
  mkdirSync(other);
  for (const name of ['page.html', 'run.bat', 'report.pdf']) writeFileSync(join(other, name), '<p>hi</p>');
  writeFileSync(join(folder, 'own.html'), 'own');
  const read = (path: string) => world.ask('read_linked_file', { id, path }) as Promise<{ path: string; text: string; error?: string | null }>;
  assert.deepEqual({ ...await read(join(other, 'page.html')) }, { path: join(other, 'page.html').replaceAll('\\', '/'), first: 1, text: '<p>hi</p>', total: 1, tooLarge: false, binary: false });
  assert.equal((await read('own.html')).path, 'own.html');
  assert.equal((await read('../x.html')).error, 'error.file.outside');
  assert.equal((await read(join(other, '.env'))).error, 'error.file.outside');
  assert.ok((await world.ask('read_file_at', { id, path: join(other, 'page.html') }) as { error?: string }).error, 'what an agent may call stays inside');
  const open = (path: string, reveal = false) => world.ask('open_linked_file', { id, path, reveal });
  assert.equal(await open(join(other, 'report.pdf')), true);
  assert.equal(await open('own.html'), true);
  assert.equal(await open(join(other, 'run.bat')), false);
  assert.equal(await open(join(other, 'run.bat'), true), true);
  assert.equal(await open(join(other, 'gone.pdf')), false);
  // A harmless name that leads elsewhere, inside the conversation's folder too.
  mkdirSync(join(folder, '.git'));
  writeFileSync(join(folder, '.git', 'report.pdf'), 'x');
  symlinkSync(join(folder, '.git'), join(folder, 'reports'), 'junction');
  assert.equal(await open('reports/report.pdf'), false);
  symlinkSync(other, join(world.dir, 'way'), 'junction');
  assert.equal((await read(join(world.dir, 'way', 'page.html'))).path, join(other, 'page.html').replaceAll('\\', '/'), 'a folder behind a link on this PC is named where it is');
  assert.deepEqual(callsOf(world, 'openFile'), [{ path: join(other, 'report.pdf') }, { path: join(folder, 'own.html') }]);
  assert.deepEqual(callsOf(world, 'reveal'), [{ path: join(other, 'run.bat') }]);
});

const listedAs = (world: Awaited<ReturnType<typeof opened>>, id: string, area: 'chat' | 'project') => { world.s.conversations.listed = () => [{ id, area }] as unknown as ReturnType<typeof world.s.conversations.listed>; };

test("the project map reads a project's own files, never one outside it, and does not close the conversation's pictures", async (t) => {
  const project = { id: 'p1', name: 'Game', path: join(root, 'game'), trustRules: false } as unknown as Project;
  const world = await opened(t, { projects: { get: (id: string) => (id === 'p1' ? project : undefined), folder: async () => project.path } });
  const { id, folder } = await chat(world);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const outside = join(root, 'outside');
  for (const dir of [join(project.path, 'docs'), outside]) mkdirSync(dir, { recursive: true });
  for (const [dir, name, what] of [[project.path, 'docs/plan.md', '# Plan'], [project.path, 'docs/a.png', png], [project.path, '.env', 'K=1'], [outside, 'note.md', 'x'], [outside, 'a.png', png], [folder, 'own.png', png]] as const) writeFileSync(join(dir, name), what);
  const read = (path: string) => world.ask('read_linked_file', { id: 'map:p1', path }) as Promise<{ path: string; text: string; error?: string | null }>;
  assert.equal((await read('docs/plan.md')).text, '# Plan');
  for (const path of ['.env', '../outside/note.md', join(outside, 'note.md')]) assert.equal((await read(path)).error, 'error.file.outside', path);
  assert.deepEqual(Object.keys(await world.ask('page_parts', { id: 'map:p1', page: 'docs/plan.md', names: ['a.png', '../../outside/a.png'] }) as object), ['a.png']);
  assert.equal(await world.ask('open_linked_file', { id: 'map:p1', path: join(outside, 'note.md'), reveal: true }), false);
  const media = (name: string, args: object) => world.ask(name as 'media_enter', args as { id: string }) as Promise<string>;
  await media('media_enter', { id });
  const own = await media('media_grant', { id, path: 'own.png' });
  const lease = await media('media_enter', { id: 'map:p1' });
  const shown = await media('media_grant', { id: 'map:p1', path: 'docs/a.png' });
  await assert.rejects(media('media_grant', { id: 'map:p1', path: join(outside, 'a.png') }), /error\.media/);
  const bytes = async (token: string) => 'bytes' in (await mediaOf(world.s).read(token, null));
  assert.deepEqual([await bytes(own), await bytes(shown)], [true, true]);
  await media('media_leave', { lease });
  assert.deepEqual([await bytes(own), await bytes(shown)], [true, false]);
  // A link inside the project that leads out of it is not the project.
  symlinkSync(outside, join(project.path, 'way'), 'junction');
  assert.ok((await read('way/note.md')).error);
  await media('media_enter', { id: 'map:p1' });
  await assert.rejects(media('media_grant', { id: 'map:p1', path: 'way/a.png' }), /error\.media/);
  // A chat is no copy of a project.
  listedAs(world, id, 'chat');
  assert.equal(((await world.ask('read_linked_file', { id: `map:${id}`, path: 'own.png' })) as { error?: string }).error, 'error.file.outside');
  await media('media_enter', { id: `map:${id}` });
  await assert.rejects(media('media_grant', { id: `map:${id}`, path: 'own.png' }), /error\.media/);
});

test('the map of the copy a conversation works in ends with the conversation', async (t) => {
  const world = await opened(t);
  const { id, folder } = await chat(world);
  writeFileSync(join(folder, 'own.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
  listedAs(world, id, 'project');
  const media = (name: string, args: object) => world.ask(name as 'media_enter', args as { id: string }) as Promise<string>;
  await media('media_enter', { id: `map:${id}` });
  const shown = await media('media_grant', { id: `map:${id}`, path: 'own.png' });
  const there = async () => 'bytes' in (await mediaOf(world.s).read(shown, null));
  assert.equal(await there(), true);
  world.s.news.say('gone', { conversation: id, removed: false });
  assert.equal(await there(), true, 'one that only left the memory is still there');
  world.s.news.say('gone', { conversation: id, removed: true });
  assert.equal(await there(), false);
  await assert.rejects(media('media_grant', { id: `map:${id}`, path: 'own.png' }), /error\.media/);
});

test('a page brings its own styles, scripts and pictures, from its folder and never from above it', async (t) => {
  const world = await opened(t);
  const { id, folder } = await chat(world);
  mkdirSync(join(folder, 'site', 'css'), { recursive: true });
  for (const [path, text] of [['site/index.html', 'x'], ['site/css/a.css', 'b{}'], ['site/app.js', 'go()'], ['logo.png', 'png'], ['site/data.json', '{}'], ['site/.env', 'K=1'], ['site/A~1.png', 'x']] as const) writeFileSync(join(folder, path), text);
  const parts = (page: string | null, names: string[]) => world.ask('page_parts', { id, page, names }) as Promise<Record<string, string>>;
  const data = (type: string, text: string) => `data:${type};base64,${Buffer.from(text).toString('base64')}`;
  assert.deepEqual({ ...await parts('site/index.html', ['css/a.css?v=2', './app.js', '../logo.png', '/app.js', 'data.json', '.env', 'A~1.png', '../../x.png', 'gone.png']) }, {
    'css/a.css?v=2': data('text/css', 'b{}'), './app.js': data('text/javascript', 'go()'), '../logo.png': data('image/png', 'png'), '/app.js': data('text/javascript', 'go()'),
  });
  assert.deepEqual({ ...await parts(null, ['logo.png', 'site/app.js']) }, { 'logo.png': data('image/png', 'png'), 'site/app.js': data('text/javascript', 'go()') });
  assert.deepEqual({ ...await parts(join(folder, '..', 'none.html'), ['logo.png']) }, {});
});

test('read_image gives a picture as a data URL and never what a link points at', async (t) => {
  const world = await opened(t);
  const { id, folder } = await chat(world);
  mkdirSync(join(folder, 'out'));
  writeFileSync(join(folder, 'out', 'Chart.PNG'), 'png');
  assert.equal(await world.ask('read_image', { id, path: 'out/Chart.PNG' }), 'data:image/png;base64,cG5n');
  writeFileSync(join(folder, '..preview.png'), 'png');
  assert.equal(await world.ask('read_image', { id, path: '..preview.png' }), 'data:image/png;base64,cG5n');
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
  assert.deepEqual(await world.ask('update_status', {}), { phase: 'none' }, 'with no window Faber updates nothing');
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

test('open_folders opens what it can, the first one last, and says why when none opened', async (t) => {
  const order: string[] = [];
  const world = await opened(t, { projects: { openFolder: async (path) => {
    order.push(path);
    if (path.startsWith('bad')) throw new Fail(`error.${path}`);
    return { id: path } as Project;
  } } });
  assert.deepEqual(await world.ask('open_folders', { paths: ['a', 'bad1', 'b'] }), [{ id: 'a' }, { id: 'b' }]);
  assert.deepEqual(order, ['b', 'bad1', 'a']);
  await assert.rejects(world.ask('open_folders', { paths: ['bad1', 'bad2'] }), { key: 'error.bad1' });
  await assert.rejects(world.ask('open_folders', { paths: [] }), { key: 'error.environment.folders' });
});

test("show_project reveals the project's folder, never something that took its place", async (t) => {
  const folder = join(root, 'project');
  mkdirSync(folder);
  writeFileSync(join(root, 'program.exe'), 'x');
  const places: Record<string, string> = { good: folder, swapped: join(root, 'program.exe'), share: '\\\\host\\share', web: 'https://example.org' };
  const world = await opened(t, { projects: { get: (id) => (places[id] === undefined ? undefined : ({ id, path: places[id] } as Project)) } });
  await world.ask('show_project', { id: 'good' });
  for (const id of ['swapped', 'share', 'web', 'gone']) await assert.rejects(world.ask('show_project', { id }), Fail, id);
  assert.deepEqual(callsOf(world, 'reveal'), [{ path: folder }]);
});

test('media_enter, media_grant, media_release and media_leave: a file is granted to the view that is open, and only then', async (t) => {
  const world = await opened(t);
  const { id, folder } = await chat(world);
  writeFileSync(join(folder, 'a.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
  const grant = () => world.ask('media_grant', { id, path: 'a.png' }) as Promise<string>;
  await assert.rejects(grant(), { key: 'error.media.closed' });
  const lease = (await world.ask('media_enter', { id })) as string;
  const token = await grant();
  const read = (of: string) => mediaOf(world.s).read(of, null);
  assert.equal(((await read(token)) as { type: string }).type, 'image/png');
  await world.ask('media_release', { lease, url: `faber-media://localhost/${token}` });
  assert.deepEqual(await read(token), { error: 'error.media.closed', length: null });
  await assert.rejects(world.ask('media_grant_web', { id, url: 'http://example.org/a.png' }), Fail);
  await world.ask('media_leave', { lease });
  await assert.rejects(grant(), { key: 'error.media.closed' });
});

test('media_grant_web: a picture of the web is fetched before it is granted, and read by its grant', async (t) => {
  const world = await opened(t);
  const { id } = await chat(world);
  const picture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const sent: string[] = [];
  const { handlers, read } = mediaWith(world.s, {
    resolve: async () => ['93.184.215.14'],
    async send({ url, addresses }) {
      sent.push(`${url.href} at ${addresses.join()}`);
      const body: (Uint8Array | null)[] = [picture, null];
      return { status: 200, header: (name) => (name === 'content-length' ? String(picture.length) : undefined), chunk: async () => body.shift() ?? null, close: () => {} };
    },
  });
  const call = { outside: false, checkRevoked: () => {} };
  const grant = async (): Promise<string> => handlers.media_grant_web!({ id, url: 'https://pictures.example.org/a.png' }, call);
  await assert.rejects(grant(), { key: 'error.media.closed' });
  await handlers.media_enter!({ id }, call);
  const token = await grant();
  assert.deepEqual(await read(token, null), { bytes: picture, type: 'image/png', range: null });
  assert.deepEqual(sent, Array(2).fill('https://pictures.example.org/a.png at 93.184.215.14'));
  await world.s.store.settings.change((settings) => ({ ...settings, webSearch: 'off' }));
  await assert.rejects(grant(), { key: 'error.media.webOff' });
});

test('storage_choose keeps the folder the person picks for new files, and goes back to Faber’s own', async (t) => {
  const { data, chosen } = besideRepositories('choose');
  const world = await windowWorld(data);
  t.after(() => world.engine.stop());
  const { handlers } = storage(world.s);
  const choose = async (reset: boolean) => handlers!.storage_choose!({ reset }, { outside: false, checkRevoked: () => {} });
  world.answers.pickFolder = () => ({ path: null });
  assert.equal(await choose(false), null, 'the person closed the dialog');
  world.answers.pickFolder = () => ({ path: chosen });
  const status = await choose(false);
  assert.deepEqual([status?.folder, status?.custom], [join(chosen, 'Faber-storage'), true]);
  assert.deepEqual((await choiceOf(world.s)).configuration().fresh, join(chosen, 'Faber-storage'));
  world.answers.pickFolder = () => ({ path: data });
  await assert.rejects(choose(false), { key: 'error.storage.choice' });
  const back = await choose(true);
  assert.deepEqual([back?.folder, back?.custom], [data, false]);
  assert.equal(callsOf(world, 'pickFolder').length, 3, 'going back asks for no folder');
});
