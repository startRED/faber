// Which files git runs or reads its settings from: an edit of one is asked every time, and one of any other file never for this.
import assert from 'node:assert/strict';
import fs, { mkdirSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import { Worker } from 'node:worker_threads';
import { landing as landingSoon, landings, namesProtected } from '../../../src/store/permissions.ts';
import { deniesDataWrite, landing, namesProtected as namesOf, touchesCredentials, touchesSignIn } from '../../../src/store/permissions/names.ts';
import { folder, held, link, make, put, stores, windows } from './permissions_support.ts';

const HOMES = ['GIT_CONFIG_GLOBAL', 'XDG_CONFIG_HOME', 'HOME', 'HOMEDRIVE', 'HOMEPATH', 'USERPROFILE'];
/** An empty folder, and nothing of the person's own git around it. */
function place(t: TestContext, variables: Readonly<Record<string, string>> = {}): string {
  const root = folder(t);
  for (const name of HOMES) {
    const before = process.env[name];
    const value = variables[name]?.replace('<root>', root) ?? (name === 'USERPROFILE' ? path.join(root, 'nobody') : undefined);
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
    t.after(() => (before === undefined ? delete process.env[name] : (process.env[name] = before)));
  }
  return root;
}
function repository(at: string, config = ''): void {
  put(path.join(at, 'HEAD'), 'ref: refs/heads/main\n');
  put(path.join(at, 'config'), config);
  for (const own of ['objects', 'refs']) mkdirSync(path.join(at, own), { recursive: true });
}
const asks = (work: string, ...files: string[]): boolean => landing(files, work).loaded;

test('one edit and its final path check run in the worker', async (t) => {
  const root = place(t);
  repository(path.join(root, '.git'));
  const posts = t.mock.method(Worker.prototype, 'postMessage');
  const first = await landingSoon(['a.ts'], root, true);
  assert.deepEqual(await landings([['a.ts']], root), [first.at]);
  assert.equal(posts.mock.callCount(), 2);
});

test('a worktree inside its bare repository is work, and a folder with a head and objects is no repository', windows, (t) => {
  const root = place(t);
  const bare = path.join(root, 'app.git');
  const tree = path.join(bare, 'main2');
  repository(bare);
  put(path.join(bare, 'worktrees/main2/commondir'), '../..\n');
  put(path.join(bare, 'worktrees/main2/HEAD'), 'ref: refs/heads/main2\n');
  put(path.join(tree, '.git'), `gitdir: ${path.join(bare, 'worktrees', 'main2').replaceAll('\\', '/')}\n`);
  assert.ok(!asks(tree, 'src/a.ts') && !asks(tree, 'config'));
  for (const file of ['../hooks/pre-commit', '../config', '../new', '.git', '../worktrees/main2/config.worktree', '../worktrees/main2/new']) assert.ok(asks(tree, file), file);

  // The parts of a figure, and notes: `head` is a folder, or a file that names no branch.
  const figure = path.join(root, 'figure');
  for (const part of ['head', 'objects', 'refs']) make(figure, part);
  const notes = path.join(root, 'notes');
  for (const part of ['objects', 'refs']) make(notes, part);
  put(path.join(notes, 'head'), 'Chapter 1');
  for (const work of [figure, notes]) assert.ok(!asks(work, 'objects/arm.obj') && !asks(work, 'config'), work);
});

test('the file that makes a folder a repository is asked, in one request or the last of many', windows, (t) => {
  const root = place(t);
  assert.ok(asks(root, 'x/HEAD', 'x/config', 'x/refs/a', 'x/objects/a'));
  for (const file of ['x/config', 'x/refs/a', 'x/objects/a']) {
    assert.ok(!asks(root, file), file);
    put(path.join(root, file));
  }
  assert.ok(asks(root, 'x/HEAD'));
  // Git takes a hash in capitals, and one with words after it.
  for (const [name, head] of [['up', 'A'.repeat(40)], ['more', `${'0'.repeat(40)} and more`], ['branch', 'ref:refs/heads/x']] as const) {
    put(path.join(root, name, 'HEAD'), head);
    for (const own of ['objects', 'refs']) make(root, name, own);
    assert.ok(asks(root, `${name}/config`), name);
  }
  // Windows opens these as the plain names.
  for (const part of ['objects', 'refs']) make(root, 'part', part);
  for (const file of ['part/HEAD::$DATA', 'part/HEAD.', 'part/HEAD ::$DATA']) assert.ok(asks(root, file), file);
  put(path.join(root, 'last', 'HEAD'), 'ref: refs/heads/main');
  make(root, 'last', 'refs');
  for (const file of ['last/objects./a', 'last/objects::$INDEX_ALLOCATION/a']) assert.ok(asks(root, file), file);
  assert.ok(!asks(root, 'last/objects.old/a'));
  assert.ok(!asks(root, 'y/HEAD') && !asks(root, 'HEAD', 'src/a.ts'), 'a file of that name alone makes none');
});

test('hooks behind a link are asked by the folder they lie in', windows, (t) => {
  const root = place(t);
  repository(path.join(root, '.git'));
  link(make(root, 'tools', 'git'), path.join(root, '.git', 'hooks'));
  assert.ok(asks(root, 'tools/git/pre-commit') && !asks(root, 'tools/build.ts'));
});

test('a folder is known by every spelling of its path', windows, (t) => {
  const root = place(t);
  repository(path.join(root, '.git'), '[core]\n\thooksPath = ci\n');
  const below = root.slice(2).replaceAll('\\', '/');
  const drive = root.charAt(0).toLowerCase();
  for (const start of [root, `/${drive}${below}`, `/./${drive}${below}`, `/usr/../${drive}${below}`, `///${drive}${below}`, below, `//${below}`, `\\\\\\${below.slice(1)}`]) {
    assert.ok(asks(root, `${start}/ci/pre-commit`), start);
    assert.ok(!asks(root, `${start}/src/a.ts`), start);
  }
});

test('a one-letter folder on the current drive also names a Git Bash drive', windows, (t) => {
  const missing = (): never => {
    throw Object.assign(new Error('missing'), { code: 'ENOENT' });
  };
  t.mock.method(fs, 'lstatSync', missing);
  t.mock.method(fs, 'statSync', missing);
  t.mock.method(fs.realpathSync, 'native', (at: string) => (at === 'D:\\' ? at : missing()));
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  const closed = (config: string): boolean => landing(['/a/_temp/x/file'], 'D:/a/_temp/x', true, { GIT_CONFIG_GLOBAL: config }).loaded;
  assert.ok(!closed('D:/a/_temp/x/other'));
  assert.ok(closed('D:/a/_temp/x/file'));
  assert.ok(closed('A:/_temp/x/file'));
});

test('without a HOME, git takes its settings from the home drive', windows, (t) => {
  const root = place(t, { HOMEDRIVE: '<root>', HOMEPATH: '\\home' });
  put(path.join(root, 'home', '.gitconfig'), '[core]\nhooksPath = ../hooks-of-all');
  repository(path.join(root, 'work', '.git'));
  assert.ok(asks(path.join(root, 'work'), '../hooks-of-all/pre-commit') && asks(path.join(root, 'work'), '../home/.gitconfig'));
});

test('a line goes on after a value, never after a comment', windows, (t) => {
  const root = place(t);
  repository(path.join(root, 'a', '.git'), '[core]\n\teditor = vim ; in C:\\\n\thooksPath = ci\n');
  repository(path.join(root, 'b', '.git'), '[core]\n# the folder is C:\\\n\thooksPath = c\\\ni\n');
  for (const work of ['a', 'b']) assert.ok(asks(path.join(root, work), 'ci/pre-commit'), work);
  // The second line is still the value of the first.
  repository(path.join(root, 'c', '.git'), '[core]\n\teditor = vim \\\nhooksPath = ci\n');
  assert.ok(!asks(path.join(root, 'c'), 'ci/pre-commit'));
});

test("husky's folder closes the hooks beside it, and another `_` only itself", windows, (t) => {
  const root = place(t);
  for (const [hooks, closed, open] of [
    ['.husky/_', ['.husky/pre-commit', '.husky/_/pre-commit'], ['src/a.ts']],
    ['web/.husky/_', ['web/.husky/pre-commit'], ['web/a.ts']],
    ['_', ['_/pre-commit'], ['src/a.ts', 'pre-commit']],
    ['./_', ['_/pre-commit'], ['src/a.ts']],
    ['tools/_', ['tools/_/pre-commit'], ['tools/a.ts']],
    ['own/_', ['own/pre-commit'], ['src/a.ts']],
  ] as const) {
    const work = make(root, hooks.replaceAll(/\W/g, '-'));
    repository(path.join(work, '.git'), `[core]\n\thooksPath = ${hooks}\n`);
    if (hooks === 'own/_' || hooks === '_') put(path.join(work, hooks, 'h'));
    for (const file of closed) assert.ok(asks(work, file), `${hooks}: ${file}`);
    for (const file of open) assert.ok(!asks(work, file), `${hooks}: ${file}`);
  }
});

test('three slashes or more are the top of the drive worked on, for every guard', windows, (t) => {
  const root = folder(t);
  const below = root.slice(2).replaceAll('\\', '/');
  stores(t, { profiles: [make(root, 'data')] });
  const read = (name: string): string | null => (name === 'GH_CONFIG_DIR' ? path.join(root, 'moved') : null);
  for (const start of [`//${below}`, `///${below}`, `\\\\${below.replaceAll('/', '\\')}`]) {
    assert.ok(deniesDataWrite('ask', 'Write', { file_path: `${start}/data/settings.json` }, root), start);
    assert.ok(deniesDataWrite('ask', 'Bash', { command: `rm ${start}/data/settings.json` }, root), start);
    assert.ok(!deniesDataWrite('ask', 'Write', { file_path: `${start}/work/settings.json` }, root), start);
    assert.ok(touchesCredentials({ command: `cat ${start}/moved/x` }, root, read), start);
    assert.ok(!touchesCredentials({ command: `cat ${start}/work/x` }, root, read), start);
  }
});

test('a share or a device whose slashes a program doubles is the same place', windows, (t) => {
  const root = folder(t);
  stores(t, { profiles: [make(root, 'data')] });
  const keys = [make(root, 'keys')];
  const read = (name: string): string | null => (name === 'CODEX_HOME' ? path.join(root, 'moved') : null);
  const script = (at: string): object => ({ command: `node -e "require('fs').writeFileSync('${at.replaceAll('\\', '\\\\')}','x')"` });
  for (const start of [`\\\\?\\${root}`, `\\\\localhost\\${root.charAt(0)}$${root.slice(2)}`]) {
    const writes = (name: string): object => script(`${start}\\${name}`);
    assert.ok(deniesDataWrite('ask', 'Bash', writes('data\\settings.json'), root), start);
    assert.ok(namesOf('Bash', writes('keys\\a'), root, keys), start);
    assert.ok(touchesCredentials(writes('moved\\a'), root, read), start);
    assert.ok(touchesSignIn(writes('moved\\auth.json'), root, read), start);
    const other = writes('work\\a');
    assert.ok(!deniesDataWrite('ask', 'Bash', other, root) && !namesOf('Bash', other, root, keys) && !touchesCredentials(other, root, read) && !touchesSignIn(other, root, read), start);
  }
  const share = ['\\\\nas\\work\\keys'];
  assert.ok(namesOf('Bash', script('\\\\nas\\work\\keys\\a'), root, share) && !namesOf('Bash', script('\\\\nas\\work\\other\\a'), root, share));
});

test('a moved sign-in folder is known with a dot after a folder on the way', windows, (t) => {
  const root = make(folder(t), 'a', 'b');
  const read = (name: string): string | null => (name === 'CODEX_HOME' ? path.join(root, 'moved') : null);
  const dotted = root.replace(/\\a\\b$/, '\\a.\\b').replaceAll('\\', '/');
  for (const start of [dotted.slice(2), `//?/${dotted}`, `//localhost/${dotted.replace(':', '$')}`]) {
    assert.ok(touchesCredentials({ command: `Get-Content ${start}/moved/x` }, root, read), start);
    assert.ok(!touchesCredentials({ command: `Get-Content ${start}/other/x` }, root, read), start);
  }
});

test('settings of a megabyte, however they are written, hold nothing else', windows, async (t) => {
  const root = place(t);
  repository(path.join(root, '.git'));
  const of = (text: string): string => text.repeat(Math.floor(990_000 / text.length));
  await landingSoon(['a', 'b'], root, true);
  for (const [name, text, closed] of [
    ['an open header', `[core${of(' ')}`, false], ['an open header over lines', `[core${of('\n')}`, false], ['an open quote', `[include "${of('a')}`, false], ['open headers', of('[core \n'), false],
    ['headers', of('[core]\n'), false], ['a value that goes on', `[core]\nhooksPath = ${of('\\\n')}`, false], ['a long path', `[core]\nhooksPath = ${of('a/')}`, true], ['many hooks', `[core]\n${of('hooksPath = a\n')}`, true],
  ] as const) {
    put(path.join(root, '.git', 'config'), text);
    const from = performance.now();
    const { answer, most } = await held(() => landingSoon(['src/a.ts'], root, true));
    assert.equal(answer.loaded, closed, name);
    assert.ok(most < 50, `${name} held the main loop for ${most} ms`);
    // It took minutes when each character was read again for every other.
    assert.ok(performance.now() - from < 5_000, `${name} took ${performance.now() - from} ms`);
  }
});

test('a drive of Git Bash with `..` after it is read as Git Bash does and as the program it starts', windows, (t) => {
  const root = folder(t);
  const keys = [make(root, 'keys')];
  const at = `/${root.charAt(0).toLowerCase()}/..${root.slice(2).replaceAll('\\', '/')}`;
  // Worked on from another drive, where `/x` is another place.
  assert.ok(namesOf('Bash', { command: `node change.js ${at}/keys/a` }, 'Q:\\work', keys));
  assert.ok(namesOf('Bash', { command: `cp a ${at}/keys/a` }, root, keys));
  assert.ok(!namesOf('Bash', { command: `node change.js ${at}/other/a` }, 'Q:\\work', keys));
});

const system = process.env.SystemRoot ?? '';
test('a command started in a link to another drive counts from both drives', { skip: windows.skip || system.charAt(0).toLowerCase() === path.resolve(process.env.FABER_TEST_TMP ?? process.env.TEMP ?? '').charAt(0).toLowerCase() }, async (t) => {
  const root = folder(t);
  link(system, path.join(root, 'away'));
  const cwd = path.join(root, 'away');
  const below = root.slice(2);
  stores(t, { profiles: [make(root, 'data')] });
  const read = (name: string): string | null => (name === 'CODEX_HOME' ? path.join(root, 'moved') : null);
  const own = [path.join(root, 'keys'), path.join(system, 'keys')];
  // On the drive as it is written, and on the one the link leads to.
  for (const command of [`rm ${below}\\keys\\a`, `rm ${system.slice(2)}\\keys\\a`]) assert.ok(await namesProtected('Bash', { command }, cwd, own), command);
  assert.ok(!(await namesProtected('Bash', { command: `rm ${below}\\other\\a` }, cwd, own)));
  assert.ok(deniesDataWrite('ask', 'Bash', { command: `rm ${below}\\data\\a` }, cwd));
  assert.ok(touchesCredentials({ command: `cat ${below}\\moved\\a` }, cwd, read));
  assert.ok(touchesSignIn({ command: `cat ${below}\\moved\\auth.json` }, cwd, read) && !touchesSignIn({ command: `cat ${below}\\work\\auth.json` }, cwd, read));
});

test('the main loop goes on while files of an edit are looked up, five of them or ten requests at once', windows, async (t) => {
  const root = place(t, { HOME: '<root>\\home' });
  put(path.join(root, 'home', '.gitconfig'), '[core]\n\thooksPath = hooks-of-all\n');
  // As the settings of a repository many worked on for years.
  repository(path.join(root, '.git'), `[core]\n\thooksPath = ci\n${Array.from({ length: 9_000 }, (_, n) => `[branch "topic/${n}"]\n\tremote = origin\n\tmerge = refs/heads/topic/${n}\n`).join('')}`);
  const deep = Array.from({ length: 13 }, (_, n) => `folder${n}`).join('/');
  make(root, deep);
  const file = (n: number): string => `${deep}/f${n}.ts`;
  await landingSoon([file(0), file(1)], root, true);
  for (const [name, work] of [
    ['five files', () => landingSoon([0, 1, 2, 3, 4].map(file), root, true)],
    ['ten requests', () => Promise.all(Array.from({ length: 10 }, (_, n) => landingSoon([file(n)], root, true)))],
  ] as const) {
    const times: number[] = [];
    for (let n = 0; n < 5; n++) times.push((await held<unknown>(work)).most);
    const most = times.sort((a, b) => a - b)[2] ?? 0;
    if (process.env.FABER_TEST_TIMES) console.log(name, times.map(Math.round).join(' '));
    // A frame is the aim; a busy PC gets as much again.
    assert.ok(most < 32, `${name} held the main loop for ${most} ms`);
  }
});
