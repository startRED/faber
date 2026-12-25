// Which files git runs or reads its settings from: an edit of one is asked every time, and one of any other file never for this.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import { landing as landingSoon, namesProtected } from '../../../src/store/permissions.ts';
import { deniesDataWrite, landing, touchesCredentials, touchesSignIn } from '../../../src/store/permissions/names.ts';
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
