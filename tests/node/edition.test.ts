// The test edition is tried beside the installed Faber: it never opens, changes or removes anything of that one.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { chmodSync, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { CLI, EDITION_REMOVE, packedFor, stageApp } from '../../scripts/dist.mjs';
import { bring as copyInto, clean } from '../../src/desktop/edition/bring.ts';
import { begin, claim, dataOf, type Edition, editionAt, homeOf, InstalledData, installedPlaces, isOwn, MARK, markOf, namedData, NotItsFolder, onlyOwn } from '../../src/edition.ts';
import { removeHome } from '../../src/edition_remove.ts';
import { keptApart, startHost } from '../../src/host/run.ts';
import { RESUME_WAIT } from '../../src/engine/install_gate.ts';
import type { Conversation, Message } from '../../src/shared/model.ts';
import { openArchive } from '../../src/store/archive.ts';
import { storeRoots } from '../../src/store/permissions/ports.ts';
import { keptProtected } from '../../src/store/project_memory.ts';
import { allowRemovals, removeEntry } from '../../src/store/removal.ts';
import { keep, listed } from './store/project_memory/support.ts';
import { temporaryFolder } from './temp.ts';

const EDITION: Edition = { name: 'FaberTest', id: 'io.github.startred.faber.fabertest' };
const root = temporaryFolder('edition');
// Where this PC's person has their folders: here nobody has any.
Object.assign(process.env, { USERPROFILE: path.join(root, 'nobody'), HOME: path.join(root, 'nobody') });
/** What the app looks at before it starts, and with `FABER_DATA_DIR` the same for another folder, which only a test can name. */
const look = (env: Record<string, string>, config: string): string => dataOf(EDITION, env, config, env.FABER_DATA_DIR);
/** The edition's own data folder in `config`, as its first start makes it. */
const ownData = (env: Record<string, string>, config: string): string => {
  const data = look(env, config);
  claim(EDITION, data);
  return data;
};
const bring = (what: Omit<Parameters<typeof copyInto>[0], 'edition'>) => copyInto({ ...what, edition: EDITION });
let worlds = 0;
/** A made-up person: nothing of the real one is named, so nothing of theirs can be reached. */
const world = () => {
  const at = path.join(root, String(worlds++));
  const [config, local] = [path.join(at, 'Roaming'), path.join(at, 'Local')];
  const real = path.join(config, 'Faber');
  for (const folder of [real, local]) mkdirSync(folder, { recursive: true });
  return { at, config, local, real, env: { APPDATA: config, LOCALAPPDATA: local } as Record<string, string> };
};
const put = (file: string, text: string): string => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
};
const contents = (folder: string): Record<string, string> => Object.fromEntries(readdirSync(folder, { recursive: true, withFileTypes: true })
  .map((entry) => path.join(entry.parentPath, entry.name))
  .map((file): [string, string] => { try { return [file, createHash('sha256').update(readFileSync(file)).digest('hex')]; } catch { return [file, 'a folder']; } }).sort());

test('only a package that says so is the test edition, and only with a name of its own', () => {
  const staged = path.join(root, 'staged');
  const screen = path.join(root, 'screen');
  put(path.join(screen, 'index.html'), '');
  stageApp(staged, '3.0.0', screen, 'FaberTest');
  assert.deepEqual(editionAt(staged), EDITION);
  assert.ok(packedFor([CLI, EDITION_REMOVE], staged).includes('src/store/removal.js'));
  stageApp(staged, '3.0.0', screen);
  assert.equal(editionAt(staged), null);
  assert.equal(editionAt(path.join(import.meta.dirname, '../..')), null, 'a run from the repository');
  for (const name of ['Faber', 'faber', '..', 'a/b', '']) {
    writeFileSync(path.join(staged, 'package.json'), JSON.stringify({ edition: { name, id: 'x' } }));
    assert.throws(() => editionAt(staged), /name of its own/, name);
  }
});

test('the test edition keeps to its own folder with nothing set', () => {
  const { config, env } = world();
  const data = look(env, config);
  assert.equal(data, path.join(config, 'FaberTest', 'data'));
  assert.ok(!existsSync(path.dirname(data)), 'nothing is made before the answer');
});

test('whatever would lead the test edition to the installed data stops its start, and nothing there changes', { skip: process.platform !== 'win32' }, () => {
  const { at, config, local, real, env } = world();
  put(path.join(real, 'conversations', 'one.json'), '{}');
  put(path.join(config, 'Faber-chat-work', 'one', 'page.html'), 'x');
  const before = contents(config);
  const refused = (more: Record<string, string>, told = config) => assert.throws(() => look({ ...env, ...more }, told), InstalledData, JSON.stringify(more));
  for (const folder of [real, real.toUpperCase(), real.replaceAll('\\', '/'), `${real}\\`, `${real}\\.`, path.join(real, 'conversations'), path.join(real, 'new', 'one'), config, at,
    path.join(config, 'x', '..', 'Faber'), path.join(config, 'Faber-chat-work'), path.join(local, 'io.github.startred.faber'), `\\\\?\\${real}`, 'Faber']) {
    refused({ FABER_DATA_DIR: folder });
  }
  // Its files for the chats would be the installed Faber's.
  mkdirSync(path.join(at, 'elsewhere'));
  symlinkSync(path.join(config, 'Faber-chat-work'), path.join(at, 'elsewhere', 'mine-chat-work'), 'junction');
  refused({ FABER_DATA_DIR: path.join(at, 'elsewhere', 'mine') });
  // Its work copies and tools on another drive, and a drive that is away stops nobody.
  put(path.join(config, 'Faber-storage.json'), JSON.stringify({ folder: path.join(at, 'big', 'Faber-storage'), roots: [path.join(at, 'big', 'Faber-storage'), 'B:\\away\\Faber-storage'] }));
  refused({ FABER_DATA_DIR: path.join(at, 'big', 'Faber-storage', 'copies') });
  assert.equal(look(env, config), path.join(config, 'FaberTest', 'data'));
  rmSync(path.join(config, 'Faber-storage.json'));
  // Behind a link, in its own place or further in.
  symlinkSync(real, path.join(at, 'link'), 'junction');
  refused({ FABER_DATA_DIR: path.join(at, 'link') });
  mkdirSync(path.join(config, 'FaberTest'));
  symlinkSync(real, path.join(config, 'FaberTest', 'data'), 'junction');
  refused({});
  rmSync(path.join(config, 'FaberTest', 'data'));
  mkdirSync(path.join(config, 'FaberTest', 'data'));
  symlinkSync(path.join(real, 'conversations'), path.join(config, 'FaberTest', 'data', 'conversations'), 'junction');
  refused({});
  rmSync(path.join(config, 'FaberTest'), { recursive: true });
  // Windows and the variable may name two places: both are the installed Faber's.
  refused({ APPDATA: path.join(at, 'other'), FABER_DATA_DIR: real });
  refused({ FABER_DATA_DIR: path.join(at, 'other', 'Faber') }, path.join(at, 'other'));
  // The installed one's data itself moved behind a link.
  const moved = world();
  rmSync(moved.real, { recursive: true });
  mkdirSync(path.join(moved.at, 'drive'));
  symlinkSync(path.join(moved.at, 'drive'), moved.real, 'junction');
  assert.throws(() => look({ ...moved.env, FABER_DATA_DIR: path.join(moved.at, 'drive') }, moved.config), InstalledData);
  assert.deepEqual(contents(config), before);
});

test('a folder with files the edition did not make is refused, and nothing in it changes', async () => {
  const { at, config, env } = world();
  // A 2.0 told to keep its data elsewhere hears the same variable.
  const other = path.join(at, 'somewhere', 'data');
  for (const name of ['conversations/one.json', 'attachments/one/photo.png', 'side-chats/one.json', 'sent/one', 'chat/one/page.html', 'chat-groups.json', 'projects.json', 'settings.json', 'decisions-kept.json']) put(path.join(other, name), name);
  put(path.join(`${other}-bringing`, 'mine.txt'), 'mine');
  const before = contents(at);
  assert.throws(() => look({ ...env, FABER_DATA_DIR: other }, config), NotItsFolder);
  assert.throws(() => claim(EDITION, other), NotItsFolder);
  assert.throws(() => begin(EDITION, other, false), NotItsFolder);
  await assert.rejects(clean(EDITION, other), NotItsFolder);
  await assert.rejects(copyInto({ from: path.join(config, 'Faber'), data: other, installed: [], edition: EDITION }), NotItsFolder);
  assert.deepEqual(contents(at), before);
  // A mark copied from the edition's own folder, whole and not started, makes it nobody's.
  const own = ownData(env, config);
  put(path.join(other, MARK), readFileSync(path.join(own, MARK), 'utf8'));
  assert.ok(isOwn(EDITION, own) && !isOwn(EDITION, other));
  assert.throws(() => look({ ...env, FABER_DATA_DIR: other }, config), NotItsFolder);
  await assert.rejects(clean(EDITION, other), NotItsFolder);
  assert.deepEqual(contents(other), { ...Object.fromEntries(Object.entries(before).filter(([file]) => file.startsWith(`${other}${path.sep}`))), [path.join(other, MARK)]: contents(own)[path.join(own, MARK)] });
  rmSync(path.join(config, 'FaberTest'), { recursive: true });
  // Another name in it is no better.
  put(path.join(other, MARK), JSON.stringify({ edition: 'Another' }));
  assert.throws(() => look({ ...env, FABER_DATA_DIR: other }, config), NotItsFolder);
  // Beside an empty folder, the chats' files of somebody else.
  const beside = path.join(at, 'beside', 'data');
  put(path.join(`${beside}-chat-work`, 'page.html'), 'mine');
  assert.throws(() => look({ ...env, FABER_DATA_DIR: beside }, config), NotItsFolder);
  // Its own place is no exception.
  put(path.join(config, 'FaberTest', 'data', 'conversations', 'one.json'), 'mine');
  assert.throws(() => look(env, config), NotItsFolder);
  await removeHome(EDITION, config, env);
  assert.equal(readFileSync(path.join(config, 'FaberTest', 'data', 'conversations', 'one.json'), 'utf8'), 'mine', 'nor does the uninstaller take it');

  // A folder that has the mark's name is no mark, and no reason for an error nobody understands.
  const named = path.join(at, 'named');
  mkdirSync(path.join(named, MARK), { recursive: true });
  assert.throws(() => look({ ...env, FABER_DATA_DIR: named }, config), NotItsFolder);

  // Windows' own programs read these names without what is at their end.
  for (const name of ['Faber.', 'Faber ', 'x. \\data', 'x /data', 'Faber...']) assert.throws(() => look({ ...env, FABER_DATA_DIR: `${config}\\${name}` }, config), NotItsFolder, name);

  const fresh = path.join(at, 'fresh', 'data');
  for (const name of [fresh, path.join(at, 'made')]) {
    if (name !== fresh) mkdirSync(name);
    assert.equal(look({ ...env, FABER_DATA_DIR: name }, config), name);
    assert.ok(name !== fresh || !existsSync(name), 'looking makes nothing');
    claim(EDITION, name);
    put(path.join(name, 'conversations', 'one.json'), '{}');
    assert.equal(look({ ...env, FABER_DATA_DIR: name }, config), name, 'the next start finds its own');
    claim(EDITION, name);
    assert.deepEqual([markOf(name)?.started, isOwn({ ...EDITION, name: 'Another' }, name)], [undefined, false]);
    begin(EDITION, name, true);
    assert.equal(markOf(name)?.started?.brought, true);
  }
  // A mark cut in the middle of the very first write is no reason to refuse for ever.
  const cut = path.join(at, 'cut');
  put(path.join(cut, MARK), '');
  claim(EDITION, cut);
  assert.ok(isOwn(EDITION, cut));
});

test('the packed edition hears no FABER_DATA_DIR, which a 2.0 may hear, and its command line no other folder', () => {
  const { at, config, real, env } = world();
  const own = path.join(config, 'FaberTest', 'data');
  for (const folder of [real, path.join(at, 'empty'), 'relative']) assert.equal(dataOf(EDITION, { ...env, FABER_DATA_DIR: folder }, config), own);
  onlyOwn(own, ['status', '--data', own.toUpperCase(), `--data=${own}`]);
  for (const folder of [real, path.join(at, 'empty'), path.dirname(own)]) assert.throws(() => onlyOwn(own, ['--data', folder]), NotItsFolder);
  assert.deepEqual(namedData(['status', '--data', 'C:\\one', '--json', '--data=C:\\two', '--data']), ['C:\\one', 'C:\\two']);
});

test('its engine refuses the same folders, and closes them to every AI', () => {
  const { config, real, env } = world();
  const places = installedPlaces(env, config);
  assert.throws(() => keptApart(real, EDITION, places), InstalledData);
  assert.equal(keptApart(real, null, places), false);
  const own = path.join(config, 'FaberTest', 'data');
  assert.throws(() => keptApart(own, EDITION, places), NotItsFolder, 'one it did not mark');
  claim(EDITION, own);
  assert.equal(keptApart(own, EDITION, places), true);
  assert.ok([real, path.join(config, 'Faber-chat-work')].every((folder) => storeRoots().profileDataRoots().includes(folder)));
});

const message = (role: 'user' | 'assistant', text: string, more: Partial<Message> = {}): Message => ({ id: `${role}-${text.slice(0, 12)}`, role, text, at: 1, ...more }) as Message;
const talk = (id: string, more: Partial<Conversation> = {}): Conversation => ({
  id, title: id, area: 'chat', sessions: { claude: 'native-1' }, createdAt: 1, updatedAt: 2,
  messages: [message('user', `Hello ${id}`), message('assistant', 'Olá, "ação" 你好', { status: 'done', vendor: 'claude' })], ...more,
}) as Conversation;

/** What a 2.0 may leave: work cut in the middle, a queue, a leader and its helper, a project with a copy, a long talk. */
const installed = async (real: string) => {
  const archive = openArchive(real);
  const cut = [message('user', 'Go'), message('assistant', 'Half', { status: 'stopped', closed: true })];
  const long = Array.from({ length: 60 }, (_, i) => message(i % 2 ? 'assistant' : 'user', `${i} ${'word '.repeat(20_000)}`, { id: `m${i}`, ...(i % 2 && { status: 'done' as const }) }));
  for (const c of [
    talk('plain'), talk('cut', { messages: cut }), talk('running', { messages: [message('user', 'Go'), message('assistant', 'Hal', { status: 'streaming', permissions: [{ requestId: 'r', tool: 'Bash', input: {} }] })] }),
    talk('queue', { queued: [{ id: 'q', text: 'Next', at: 1, choice: { vendor: 'claude' } } as never] }), talk('going', { keepGoing: { turns: 1, work: 1, failed: 0, idle: 0, since: 1, switches: 0, answered: 0 }, messages: cut }),
    talk('own-folder', { workingFolder: path.join(`${real}-chat-work`, 'own-folder') }), talk('persons-folder', { workingFolder: path.join(path.dirname(path.dirname(real)), 'mine') }),
    talk('work', { area: 'project', projectId: 'site', messages: cut, copy: { path: path.join(real, 'copies', 'work'), branch: 'faber/work', root: path.join(path.dirname(real), 'site'), sub: '' } }),
    talk('temporary', { temporary: true }), talk('long', { messages: long }),
  ]) await archive.saveChecked(c);
  archive.search.stop();
  put(path.join(real, 'conversations', 'damaged.json'), '{"id":');
  put(path.join(real, 'attachments', 'plain', 'photo.png'), 'a picture');
  // "Never touch legacy" is in the project; that the person kept it is in Faber's data.
  const site = path.join(path.dirname(real), 'site');
  put(path.join(site, '.faber', 'decisions.md'), '- Never touch `legacy/`. [by person]\n');
  put(path.join(site, 'legacy', 'a'), '');
  put(path.join(real, 'decisions-kept.json'), JSON.stringify({ site: [await keep(site, await listed(site), 0)] }));
  put(path.join(real, 'projects.json'), JSON.stringify([{ id: 'site', name: 'Site', path: path.join(path.dirname(real), 'site'), later: 1 }]));
  put(path.join(real, 'settings.json'), JSON.stringify({ language: 'pt-BR', autostart: true, previews: true, faberTrust: true, later: { a: 1 } }));
  put(path.join(real, 'channel', 'secret'), 'secret');
  put(path.join(real, 'budget.json'), '{}');
  put(path.join(real, 'copies', 'work', 'file.txt'), 'work');
  put(path.join(real, 'chat-workspace.json'), '{}');
  put(path.join(`${real}-chat-work`, 'plain', 'page.html'), '<p>made in the chat</p>');
  const outside = path.join(path.dirname(real), 'outside');
  put(path.join(outside, 'mine.txt'), 'mine');
  if (process.platform === 'win32') symlinkSync(outside, path.join(`${real}-chat-work`, 'plain', 'link'), 'junction');
};

test('the copy has every conversation, nothing of it goes on by itself, and the original stays byte by byte', async () => {
  const { config, real, env } = world();
  await installed(real);
  const before = contents(config);
  const data = ownData(env, config);
  // Half a copy of an earlier try goes.
  put(path.join(data, 'conversations', 'old.json'), '{}');
  put(path.join(data, 'settings.json'), '{"old":true}');
  const brought = await bring({ from: real, data, installed: installedPlaces(env, config) });
  assert.deepEqual(brought, { conversations: 9, leftOut: 2 });
  assert.deepEqual(Object.fromEntries(Object.entries(contents(config)).filter(([file]) => !file.includes('FaberTest'))), before);
  assert.deepEqual(readdirSync(path.dirname(data)), ['data'], 'nothing half made stays');
  assert.deepEqual(readdirSync(data).sort(), ['attachments', 'chat', 'conversations', 'decisions-kept.json', 'projects.json', 'settings.json', MARK], 'no sign-in, budget, work copy or record of 2.0 comes along');

  const [first, copied] = [openArchive(real), openArchive(data)];
  const words = async (from: typeof first, id: string) => (await from.get(id))?.messages.map((m) => [m.id, m.role, m.text]);
  for (const id of ['plain', 'cut', 'running', 'queue', 'going', 'own-folder', 'persons-folder', 'work', 'long']) {
    assert.deepEqual(await words(copied, id), await words(first, id), id);
    const c = (await copied.get(id)) as Conversation;
    assert.deepEqual([c.sessions, c.queued ?? [], c.keepGoing, c.copy, c.messages.some((m) => m.closed || m.status === 'streaming' || m.permissions?.length)], [{}, [], undefined, undefined, false], id);
  }
  assert.equal((await copied.get('work'))?.projectStartPending, true);
  const kept = JSON.parse(readFileSync(path.join(data, 'decisions-kept.json'), 'utf8'));
  assert.deepEqual(await keptProtected(path.join(config, 'site'), kept.site), ['legacy'], 'what the person said never to touch is still protected');
  assert.equal((await copied.get('own-folder'))?.workingFolder, undefined);
  assert.ok((await copied.get('persons-folder'))?.workingFolder);
  first.search.stop();
  copied.search.stop();
  assert.equal(readFileSync(path.join(data, 'chat', 'plain', 'page.html'), 'utf8'), '<p>made in the chat</p>');
  assert.ok(!existsSync(path.join(data, 'chat', 'plain', 'link')));
  assert.deepEqual(JSON.parse(readFileSync(path.join(data, 'settings.json'), 'utf8')), { language: 'pt-BR', later: { a: 1 } });
  assert.equal(JSON.parse(readFileSync(path.join(data, 'projects.json'), 'utf8'))[0].paused, true);
  assert.ok(!Object.keys(contents(data)).some((file) => path.basename(file) !== MARK && readFileSafe(file).includes(`${JSON.stringify(real).slice(1, -1)}`)), 'nothing in the copy names the installed folder');
});
const readFileSafe = (file: string): string => { try { return readFileSync(file, 'utf8'); } catch { return ''; } };

test('a copy that fails half way leaves nothing behind, and the original as it was', async () => {
  const { config, real, env } = world();
  await installed(real);
  writeFileSync(path.join(real, 'settings.json'), '{"language":');
  const before = contents(config);
  const data = ownData(env, config);
  await assert.rejects(bring({ from: real, data, installed: installedPlaces(env, config) }));
  assert.deepEqual(Object.fromEntries(Object.entries(contents(config)).filter(([file]) => !file.includes('FaberTest'))), before);
  assert.ok(!existsSync(path.join(data, 'conversations')));
});

test('an engine opened on the copy starts no work by itself', { timeout: 120_000 }, async () => {
  const { at, config, local, real, env } = world();
  await installed(real);
  const data = ownData(env, config);
  begin(EDITION, data, true);
  await bring({ from: real, data, installed: installedPlaces(env, config) });
  Object.assign(process.env, { PATH: '', USERPROFILE: at, HOME: at, APPDATA: config, LOCALAPPDATA: local });
  const told: string[] = [];
  const host = await startHost({ dataDir: data, test: false, version: '0.0.0', commit: 'c', installedDataDir: null },
    { claude: { definitions: () => [], shorten: async () => undefined } }, { shell: (async () => false) as never, tell: (event) => { if (event.type === 'running' && event.items.length) told.push(...event.items.map((item) => item.conversationId)); }, show: () => {} });
  const stored = () => Object.entries(contents(path.join(data, 'conversations')));
  const before = stored();
  // Work that closing Faber cut goes on after this long.
  await pause(RESUME_WAIT + 2_000);
  assert.deepEqual(told, []);
  assert.deepEqual(stored(), before);
  const page = path.join(path.dirname(data), 'data-chat-work', 'plain', 'page.html');
  assert.ok(existsSync(page), 'the engine took the files of the chats in');
  await host.stop();
});

test('removing the edition takes its folder and nothing a link in it leads to', { skip: process.platform !== 'win32' }, async () => {
  const { at, config, real, env } = world();
  put(path.join(real, 'conversations', 'one.json'), '{}');
  put(path.join(at, 'project', 'file.txt'), 'mine');
  const home = homeOf(EDITION, config);
  ownData(env, config);
  put(path.join(home, 'data-chat-work', 'plain', 'page.html'), 'x');
  // Files beside the folders, one that nobody may write.
  put(path.join(home, 'data', 'settings.json'), '{}');
  put(path.join(home, 'data', 'projects.json'), '[]');
  chmodSync(path.join(home, 'data', 'projects.json'), 0o444);
  const deep = path.join(home, 'data', 'copies', ...Array.from({ length: 12 }, () => 'a-long-folder-name-of-a-package'));
  put(`\\\\?\\${path.join(deep, 'index.js')}`, 'x');
  symlinkSync(path.join(at, 'project'), path.join(home, 'data', 'link'), 'junction');
  const before = contents(real);
  await assert.rejects(removeHome(null, config, env));
  await assert.rejects(removeHome(EDITION, undefined, env));
  await removeHome(EDITION, config, env);
  assert.ok(!existsSync(home));
  assert.deepEqual(contents(real), before);
  assert.equal(readFileSync(path.join(at, 'project', 'file.txt'), 'utf8'), 'mine');
});

test('a file somebody still holds for a moment does not make the uninstall leave the data', { skip: process.platform !== 'win32', timeout: 60_000 }, async () => {
  const { config, env } = world();
  const data = ownData(env, config);
  const file = put(path.join(data, 'settings.json'), '{}');
  // The engine an earlier test closed hurries every removal of this process; the uninstaller's is one of its own.
  allowRemovals();
  // As an antivirus may have it: nobody deletes it meanwhile.
  const holder = spawn(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command',
    `$f = [IO.File]::Open('${file}', 'Open', 'Read', 'Read'); 'held'; [void][Console]::In.ReadLine(); Start-Sleep -Milliseconds 1500; $f.Close()`], { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] });
  await once(holder.stdout, 'data');
  await assert.rejects(removeEntry(file, 300));
  assert.ok(existsSync(file));
  holder.stdin.end('\n');
  await removeHome(EDITION, config, env);
  assert.ok(!existsSync(homeOf(EDITION, config)));
});

test('the uninstaller never goes through a link to somebody else\'s files, whatever mark is there', { skip: process.platform !== 'win32' }, async () => {
  for (const installedToo of [true, false]) {
    const { at, config, real, env } = world();
    const data = ownData(env, config);
    const mark = readFileSync(path.join(data, MARK), 'utf8');
    const target = installedToo ? real : path.join(at, 'somebody');
    put(path.join(target, 'conversations', 'one.json'), 'mine');
    put(path.join(target, MARK), mark);
    rmSync(data, { recursive: true });
    symlinkSync(target, data, 'junction');
    const before = contents(target);
    if (installedToo) await assert.rejects(removeHome(EDITION, config, env), InstalledData);
    else await removeHome(EDITION, config, env);
    assert.deepEqual(contents(target), before);
  }
});

test('a broken mark keeps everything as it is, and the folder renamed as the message says gives a new start', () => {
  const { config, env } = world();
  const data = ownData(env, config);
  begin(EDITION, data, true);
  put(path.join(data, 'conversations', 'one.json'), 'mine');
  for (const broken of ['', '\0'.repeat(80), '{"edition":"FaberTest"}']) {
    writeFileSync(path.join(data, MARK), broken);
    const before = contents(config);
    assert.throws(() => look(env, config), NotItsFolder);
    assert.throws(() => claim(EDITION, data), NotItsFolder);
    assert.deepEqual(contents(config), before);
  }
  const home = homeOf(EDITION, config);
  renameSync(home, `${home}-old`);
  assert.equal(ownData(env, config), data);
  assert.equal(readFileSync(path.join(`${home}-old`, 'data', 'conversations', 'one.json'), 'utf8'), 'mine');
  // A link with the name of the half-written mark is taken away, not written through.
  const file = put(path.join(config, 'mine.txt'), 'mine');
  linkSync(file, path.join(data, `${MARK}.new`));
  begin(EDITION, data, false);
  assert.equal(readFileSync(file, 'utf8'), 'mine');
});
