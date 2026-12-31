// Moving Faber between two folders that stand in for two disks, with real files.
import assert from 'node:assert/strict';
import { closeSync, cpSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { defaultData, modeOf, type PlaceFile, PLACE_FILE, placeIn, placeNow, PROGRAM_LIST, readPlace, savePlace, settled } from '../../../src/lib/place.ts';
import { adoptPlace, finishMove, planOf, removeOld, type Run, runMove } from '../../../src/host/place/move.ts';
import { replacer } from '../../../src/host/place/rewrite.ts';
import { openRoot } from '../../../src/native/index.ts';
import { gitNames, History } from '../../../src/projects/rewind.ts';
import { CONVERSATION, emptySaved, Listing, message } from '../projects/rewind/support.ts';
import { temporaryFolder } from '../temp.ts';

const windows = { skip: process.platform !== 'win32' && 'Faber moves only on Windows' };
const base = temporaryFolder('place');
let made = 0;
const write = (path: string, text: string): string => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
};
const identity = async (folder: string): Promise<string> => {
  const root = await openRoot(folder);
  root.close();
  return Buffer.from(root.identity).toString('hex');
};
const read = (path: string): string => readFileSync(path, 'utf8');
const slashes = (path: string): string => path.replaceAll('\\', '/');

/** A person's PC: Faber with a conversation, a copy of a project, a tool and a window's profile, and an empty disk. */
class Pc {
  readonly root = join(base, `pc-${made++}`);
  readonly config = join(this.root, 'Roaming');
  readonly local = join(this.root, 'Local');
  readonly data = defaultData(this.config);
  readonly program = join(this.local, 'Faber');
  readonly home = join(this.root, 'disk', 'Faber');
  readonly there = placeIn(this.home);
  readonly repository = join(this.root, 'project', '.git', 'worktrees', 'work');
  readonly copy = join(this.data, 'copies', 'work');
  readonly conversation = join(this.data, 'conversations', 'one.json');
  constructor() {
    mkdirSync(this.config, { recursive: true });
    mkdirSync(join(this.root, 'disk'));
    write(join(this.data, 'settings.json'), '{"language":"pt-BR"}');
    write(this.conversation, JSON.stringify({ copy: { path: this.copy }, text: `veja ${this.copy}\\a.txt, em ${slashes(this.copy)} — não é ${this.data}2`, inner: JSON.stringify({ file: join(this.copy, 'a.txt') }) }));
    utimesSync(this.conversation, 1_700_000_000, 1_700_000_000);
    write(join(this.copy, 'a.txt'), `the person wrote ${this.data} here`);
    write(join(this.copy, '.git'), `gitdir: ${slashes(this.repository)}\n`);
    write(join(this.repository, 'gitdir'), `${slashes(this.copy)}/.git\n`);
    write(join(this.data, 'tools', 'real', 'tool.txt'), 'tool');
    symlinkSync(join(this.data, 'tools', 'real'), join(this.copy, 'node_modules'), 'junction');
    write(join(`${this.data}-chat-work`, 'chat', 'note.md'), 'note');
    write(join(this.local, 'io.github.startred.faber', 'window', 'Local Storage', 'draft'), 'a draft');
    write(join(this.local, 'io.github.startred.faber', 'window', 'Cache', 'x'), 'x');
    write(join(this.program, 'faber.exe'), 'program');
    write(join(this.program, 'resources', 'app.asar'), 'scripts');
    write(join(this.program, 'mine.txt'), "the person's");
    write(join(this.program, PROGRAM_LIST), ['faber.exe', 'resources\\app.asar', 'resources\\installed-files.txt', ''].join('\r\n'));
  }
  run(more: Partial<Run> = {}): Run {
    return { config: this.config, local: this.local, signal: new AbortController().signal, show: () => {}, now: () => 7_000, wait: 0, make: async (to, program) => { for (const folder of [to.data, to.window, ...(program ? [program] : [])]) mkdirSync(folder, { recursive: true }); }, ...more };
  }
  async ask(program = true, to: { data: string; program: string } = this.there): Promise<void> {
    await savePlace(this.config, { ...placeNow(this.config), move: { data: to.data, ...(program && { program: to.program }) } });
  }
  get file(): PlaceFile {
    return placeNow(this.config);
  }
  /** Everything below a folder, with its bytes. */
  whole(folder: string): string[] {
    return readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => `${join(entry.parentPath, entry.name)}=${read(join(entry.parentPath, entry.name))}`).sort();
  }
}

test('everything goes along, the old place stays as it was, and only deleting it gives the room back', windows, async () => {
  const pc = new Pc();
  const before = [...pc.whole(pc.data), ...pc.whole(pc.program)];
  const plan = await planOf(pc, pc.data, pc.there, pc.program);
  assert.ok(plan.enough && plan.files > 8 && plan.bytes > 0);
  await pc.ask();
  assert.equal(modeOf(readPlace(pc.config), join(pc.program, 'faber.exe'))?.do, 'move');
  let last = { bytes: 0, total: 0 };
  assert.deepEqual(await runMove(pc.run({ show: (progress) => { if (progress.stage === 'copying') last = progress; } }), pc.program), { at: 7 });
  assert.equal(last.bytes, last.total, 'the bar ends full');
  assert.equal(modeOf(readPlace(pc.config), join(pc.program, 'faber.exe'))?.do, 'finish');
  const programs: string[] = [];
  await finishMove(pc, async (program) => void programs.push(program));
  await finishMove(pc, async () => assert.fail('it is over'));
  assert.deepEqual(programs, [pc.there.program]);
  assert.deepEqual([...pc.whole(pc.data), ...pc.whole(pc.program)], before);

  const { data, program } = pc.there;
  assert.deepEqual([pc.file.data, pc.file.program, pc.file.move, pc.file.finish], [data, program, undefined, undefined]);
  const copy = join(data, 'copies', 'work');
  const conversation = join(data, 'conversations', 'one.json');
  assert.deepEqual(JSON.parse(read(conversation)), { copy: { path: copy }, text: `veja ${copy}\\a.txt, em ${slashes(copy)} — não é ${pc.data}2`, inner: JSON.stringify({ file: join(copy, 'a.txt') }) });
  assert.equal(statSync(conversation).mtimeMs, 1_700_000_000_000, 'the list goes by the time');
  assert.equal(read(join(copy, 'a.txt')), `the person wrote ${pc.data} here`, "a project's files are the person's");
  assert.equal(read(join(pc.repository, 'gitdir')), `${slashes(copy)}/.git\n`);
  assert.equal(readlinkSync(join(copy, 'node_modules')).replace(/\\$/, ''), join(data, 'tools', 'real'));
  assert.equal(read(join(`${data}-chat-work`, 'chat', 'note.md')), 'note');
  assert.equal(read(join(pc.home, 'window', 'Local Storage', 'draft')), 'a draft');
  assert.ok(!existsSync(join(pc.home, 'window', 'Cache')));
  assert.equal(read(join(program, 'faber.exe')), 'program');
  // A shortcut of the person's own that still opens the old program.
  assert.deepEqual(modeOf(readPlace(pc.config), join(pc.program, 'faber.exe')), { do: 'other', program: join(program, 'faber.exe') });
  assert.equal(modeOf(readPlace(pc.config), join(program, 'faber.exe')), null);

  assert.equal(pc.file.old?.length, 1);
  assert.deepEqual(await removeOld(pc, program), []);
  assert.ok(!existsSync(pc.data) && !existsSync(`${pc.data}-chat-work`) && !existsSync(join(pc.local, 'io.github.startred.faber')));
  assert.deepEqual(readdirSync(pc.program), ['mine.txt'], 'only what the installer put there goes');
  assert.equal(pc.file.old, undefined);
  assert.equal(read(join(copy, 'node_modules', 'tool.txt')), 'tool', 'nothing in the new place led to the old one');
  assert.deepEqual(readdirSync(pc.config), [PLACE_FILE]);
});

test('it goes back to the usual place the same way, and then no file is left to say where it is', windows, async () => {
  const pc = new Pc();
  await pc.ask(false);
  await runMove(pc.run(), pc.program);
  await finishMove(pc, async () => {});
  await pc.ask(false, { data: pc.data, program: pc.program });
  assert.equal((await runMove(pc.run(), pc.program)).stopped, 'taken', 'the old files are still there');
  assert.equal(pc.file.data, pc.there.data);
  await removeOld(pc, pc.program);
  write(join(pc.there.data, 'conversations', 'two.json'), '{}');
  await pc.ask(false, { data: pc.data, program: pc.program });
  assert.equal((await runMove(pc.run(), pc.program)).stopped, undefined);
  await finishMove(pc, async () => {});
  assert.ok(existsSync(join(pc.data, 'conversations', 'two.json')));
  assert.equal(JSON.parse(read(pc.conversation)).copy.path, pc.copy);
  await removeOld(pc, pc.program);
  assert.ok(!existsSync(pc.home));
  assert.deepEqual(readPlace(pc.config), { at: 'default' });
});

test('a move that stops leaves the old place in use and nothing in the new one', windows, async () => {
  const pc = new Pc();
  const before = pc.whole(pc.data);
  const cancel = new AbortController();
  await pc.ask();
  assert.equal((await runMove(pc.run({ signal: cancel.signal, show: ({ files }) => { if (files > 2) cancel.abort(); } }), pc.program)).stopped, 'cancelled');
  assert.deepEqual([pc.file.data, pc.file.move, pc.file.last?.stopped], [pc.data, undefined, 'cancelled']);
  assert.ok(!existsSync(pc.there.data) && !existsSync(pc.there.program));

  // The lights went out in the middle: the next start clears what was written and says so.
  await pc.ask();
  write(join(pc.there.data, 'conversations', 'one.json'), 'half');
  write(join(pc.there.program, 'faber.exe'), 'half');
  const begun = await identity(pc.there.data);
  const cut = { ...pc.file, move: { ...pc.there, begun } };
  await savePlace(pc.config, cut);
  assert.equal((await runMove(pc.run(), pc.program)).stopped, 'interrupted');
  assert.ok(!existsSync(pc.there.data) && !existsSync(pc.there.program));

  // And its disk is away by then: the half copy waits to be deleted with it.
  write(join(pc.there.data, 'conversations', 'one.json'), 'half');
  await savePlace(pc.config, { ...cut, move: { ...pc.there, begun: await identity(pc.there.data) } });
  renameSync(pc.there.data, `${pc.there.data}-away`);
  write(join(pc.there.data, 'photo.jpg'), 'of another disk');
  assert.equal((await runMove(pc.run(), pc.program)).stopped, 'interrupted');
  await assert.rejects(removeOld(pc, pc.program), /error\.place\.oldAway/);
  assert.equal(read(join(pc.there.data, 'photo.jpg')), 'of another disk');
  rmSync(pc.there.data, { recursive: true });
  renameSync(`${pc.there.data}-away`, pc.there.data);
  assert.deepEqual(await removeOld(pc, pc.program), []);
  assert.ok(!existsSync(pc.home) && pc.file.old === undefined);

  // Somebody put files there after it was chosen: they are not Faber's to touch.
  write(join(pc.there.data, 'photo.jpg'), 'photo');
  await pc.ask();
  assert.equal((await runMove(pc.run(), pc.program)).stopped, 'taken');
  assert.equal(read(join(pc.there.data, 'photo.jpg')), 'photo');
  assert.deepEqual(pc.whole(pc.data), before);
  assert.equal(modeOf(readPlace(pc.config), join(pc.program, 'faber.exe')), null);
});

test('going back to a message still works after the move', windows, async () => {
  const pc = new Pc();
  const git = new Listing();
  git.names = ['a.txt'];
  const was = read(join(pc.copy, 'a.txt'));
  const saved = { ...emptySaved(), messages: [message('m1')] };
  const { messages: _messages, piece_values: _values, queued: _queued, ...kept } = saved;
  const old = await History.open(pc.data, 1, gitNames(git.executor));
  await old.capture({ root: pc.copy, conversation: CONVERSATION, saved: kept, message: 'm1', turn: 't1', at: 1, unknownAuthor: false });
  write(join(pc.copy, 'a.txt'), 'changed by the AI');
  await old.seal(await old.scanSeal(pc.copy), 2);
  old.close();
  // The same folder was there before, deleted and made again: its history has another name.
  const shelf = join(pc.data, 'rewind');
  const [name = ''] = readdirSync(shelf).filter((one) => /^[0-9a-f]{64}$/.test(one));
  const earlier = 'e'.repeat(64);
  cpSync(join(shelf, name), join(shelf, earlier), { recursive: true });
  for (const file of readdirSync(join(shelf, earlier, 'points'))) {
    const [path, id] = [join(shelf, earlier, 'points', file), file.replace('.json', '')];
    const other = join(dirname(path), `${CONVERSATION}.json`);
    write(other, read(path).replaceAll(name, earlier).replaceAll('"m1"', '"m0"').replaceAll(id, CONVERSATION));
    rmSync(path);
    utimesSync(other, 1, 1);
  }
  await pc.ask(false);
  // An antivirus reads a file of the copy just then, which holds its folder.
  let held: number | undefined;
  const moved = join(pc.there.data, 'rewind', name, 'points');
  assert.deepEqual((await runMove(pc.run({ show: ({ stage }) => { if (stage === 'finishing' && held === undefined) held = openSync(join(moved, readdirSync(moved)[0] ?? ''), 'r'); } }), pc.program)), { at: 7 });
  assert.ok(held !== undefined);
  closeSync(held);
  await finishMove(pc, async () => {});
  await removeOld(pc, pc.program);
  const history = await History.open(pc.there.data, 3, gitNames(git.executor));
  try {
    const { result } = await history.restore({ conversationId: CONVERSATION, messageId: 'm1', mode: 'both', savedVersions: [] }, { id: CONVERSATION, saved }, 4);
    assert.deepEqual([result.restored, result.failed, result.kept], [['a.txt'], [], []]);
    assert.equal(read(join(pc.there.data, 'copies', 'work', 'a.txt')), was);
  } finally {
    history.close();
  }
});

test('copies and tools kept in a storage folder come along, and one that is away stops the move', windows, async () => {
  const pc = new Pc();
  const storage = join(pc.root, 'other', 'Faber-storage');
  write(join(storage, '.faber-owner'), pc.data);
  write(join(storage, 'copies', 'far', 'b.txt'), 'far');
  write(join(storage, 'tools', 'servers', 'kit', 'main.js'), 'new');
  write(join(pc.data, 'tools', 'servers', 'kit', 'main.js'), 'left behind');
  write(join(pc.data, 'tools', 'locations', 'kit.json'), JSON.stringify(join(storage, 'tools')));
  write(join(pc.config, 'Faber-storage.json'), JSON.stringify({ folder: storage, roots: [storage] }));
  write(pc.conversation, JSON.stringify({ copy: { path: join(storage, 'copies', 'far') } }));
  await pc.ask(false);
  renameSync(storage, `${storage}-away`);
  const stopped = await runMove(pc.run(), pc.program);
  assert.deepEqual([stopped.stopped, stopped.detail], ['failed', storage]);
  renameSync(`${storage}-away`, storage);
  await pc.ask(false);
  assert.equal((await runMove(pc.run(), pc.program)).stopped, undefined);
  await finishMove(pc, async () => {});
  assert.equal(read(join(pc.there.data, 'copies', 'far', 'b.txt')), 'far');
  assert.equal(read(join(pc.there.data, 'tools', 'servers', 'kit', 'main.js')), 'new');
  assert.ok(!existsSync(join(pc.there.data, 'tools', 'locations', 'kit.json')));
  assert.equal(JSON.parse(read(join(pc.there.data, 'conversations', 'one.json'))).copy.path, join(pc.there.data, 'copies', 'far'));
  await removeOld(pc, pc.program);
  assert.ok(!existsSync(storage) && !existsSync(join(pc.config, 'Faber-storage.json')));
});

test('a place that is away is never opened empty, and one with another name is found again', windows, async () => {
  const pc = new Pc();
  await pc.ask(false);
  await runMove(pc.run(), pc.program);
  await finishMove(pc, async () => {});
  const moved = join(pc.root, 'letter', 'Faber');
  mkdirSync(dirname(moved));
  renameSync(pc.home, moved);
  const exe = join(pc.program, 'faber.exe');
  assert.equal(modeOf(readPlace(pc.config), exe)?.do, 'lost');
  await adoptPlace(pc, join(moved, 'data'), pc.program);
  assert.equal(modeOf(readPlace(pc.config), exe)?.do, 'finish');
  await finishMove(pc, async () => {});
  assert.equal(modeOf(readPlace(pc.config), exe), null);
  assert.equal(JSON.parse(read(join(moved, 'data', 'conversations', 'one.json'))).copy.path, join(moved, 'data', 'copies', 'work'));
  assert.equal(read(join(pc.repository, 'gitdir')), `${slashes(join(moved, 'data', 'copies', 'work'))}/.git\n`);

  writeFileSync(join(pc.config, PLACE_FILE), '{"version":1');
  assert.deepEqual(modeOf(readPlace(pc.config), exe), { do: 'lost', file: null });
});

test('the place an installer was told may be empty once', windows, async () => {
  const pc = new Pc();
  await savePlace(pc.config, { version: 1, data: pc.there.data, fresh: true });
  assert.equal(modeOf(readPlace(pc.config), 'x\\faber.exe'), null);
  await settled(pc.config);
  assert.equal(pc.file.fresh, true, 'nothing is there yet');
  write(join(pc.there.data, 'settings.json'), '{}');
  await settled(pc.config);
  assert.equal(pc.file.fresh, undefined);
  rmSync(pc.home, { recursive: true });
  assert.equal(modeOf(readPlace(pc.config), 'x\\faber.exe')?.do, 'lost');
  await savePlace(pc.config, { version: 1, data: 'Q:\\Faber\\data', fresh: true });
  if (!existsSync('Q:\\')) assert.equal(modeOf(readPlace(pc.config), 'x\\faber.exe')?.do, 'lost');
});

test('a path is found however it is written, and a longer name is another one', () => {
  const change = replacer([['C:\\Users\\Ana B\\Faber', 'D:\\Faber\\data']]);
  for (const [from, to] of [
    ['C:\\Users\\Ana B\\Faber', 'D:\\Faber\\data'],
    ['c:/users/ana b/faber/copies', 'D:/Faber/data/copies'],
    ['"C:\\\\Users\\\\Ana B\\\\Faber\\\\x"', '"D:\\\\Faber\\\\data\\\\x"'],
    ['cd "/c/Users/Ana B/Faber/x"', 'cd "/d/Faber/data/x"'],
    ['in C:\\Users\\Ana B\\Faber.', 'in D:\\Faber\\data.'],
    ['C:\\Users\\Ana B\\Faber-chat-work', 'C:\\Users\\Ana B\\Faber-chat-work'],
    ['C:\\Users\\Ana B\\Faber.old', 'C:\\Users\\Ana B\\Faber.old'],
    ['http://c/Users/Ana B/Faber', 'http://c/Users/Ana B/Faber'],
  ] as const) assert.equal(change(from), to);
});

test('a folder of the same name on another disk is not the old place', windows, async () => {
  const pc = new Pc();
  await pc.ask(false);
  await runMove(pc.run(), pc.program);
  await finishMove(pc, async () => {});
  renameSync(pc.data, `${pc.data}-unplugged`);
  const other = write(join(pc.data, 'conversations', 'of-the-other-disk.json'), '{}');
  await assert.rejects(removeOld(pc, pc.program), /error\.place\.oldAway/);
  assert.ok(existsSync(other));
  assert.equal(pc.file.old?.length, 1, 'it waits for its own disk');
});

test('the program is named where it really is', windows, async () => {
  const pc = new Pc();
  await pc.ask(true);
  await runMove(pc.run(), pc.program);
  const told: string[] = [];
  await finishMove(pc, async (folder) => void told.push(folder));
  // Installed again somewhere else, and then only the data moves.
  const again = join(pc.root, 'again');
  write(join(again, 'faber.exe'), 'MZ');
  const next = placeIn(join(pc.root, 'third', 'Faber'));
  await pc.ask(false, next);
  await runMove(pc.run(), again);
  await finishMove(pc, async (folder) => void told.push(folder));
  assert.deepEqual(told, [pc.there.program, again]);

  // Its disk is gone, and the person shows a folder with the data alone.
  const moved = join(pc.root, 'backup');
  await savePlace(pc.config, { ...pc.file, program: join(dirname(next.data), 'app') });
  renameSync(dirname(next.data), moved);
  await adoptPlace(pc, join(moved, 'data'), again);
  await finishMove(pc, async (folder) => void told.push(folder));
  assert.equal(told.at(-1), again);
});
