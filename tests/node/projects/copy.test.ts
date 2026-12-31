import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { accepted, branchFor, BUILD_KEEP, type Cleaning, cleanup, copyFolder, found, hasAny, hasWork, headOf, home, make, merged, namesOf, openOnce, orphan, readyBranch, remove, resolveCommit, sandboxFolder, setAside, unsaved, type WorkCopy } from '../../../src/projects/project/copy.ts';
import { externalRootName, ownsExternalRoot } from '../../../src/projects/project/copy/external.ts';
import { hasBuildFolder } from '../../../src/projects/project/copy/cleanup.ts';
import { ownBranch } from '../../../src/projects/project/copy/names.ts';
import { removeTree } from '../../../src/projects/project/copy/tree.ts';
import { onlyHere, rebuilt } from '../../../src/projects/project/copy/unsaved.ts';
import { Fail } from '../../../src/shared/failure.ts';
import { temporaryFolder } from '../temp.ts';
import { exchanged } from './exchange.ts';
import { bare, scripted, workIn } from './git_support.ts';
import { HEAD, LOOSE, repository, type Repo } from './repo.ts';

const base = realpathSync.native(temporaryFolder('copy'));
const windows = process.platform === 'win32';
const fresh = (): string => mkdtempSync(join(base, 't-'));
const put = (path: string, text = 'x'): void => {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
};
const failsWith = (key: string) => (e: unknown): boolean => e instanceof Fail && e.key === key;
const goes = async (...asked: Parameters<typeof merged>): Promise<boolean> => (await merged(...asked)) !== null;
const DAY = 86_400_000;
const ID = '11111111-2222-3333-4444-555555555555';

test('a branch is a few plain words of the first message and a piece of the id', () => {
  const id = '3F2A9c1d-0000-4000-8000-000000000000';
  assert.equal(branchFor('Fix the login page, please', id), 'faber/fix-the-login-page-3f2a');
  assert.equal(branchFor('Corrigir a função de busca', id), 'faber/corrigir-a-funcao-de-3f2a');
  assert.equal(branchFor('  ¿?¡! ', id), 'faber/work-3f2a');
  assert.equal(branchFor('supercalifragilisticexpialidocious and more', id), 'faber/supercalifragilisticexpialid-3f2a');
  for (const text of ['a b c', 'x/../y', '--force', 'refs/heads/main', '名前']) assert.ok(ownBranch(branchFor(text, id)), text);
  for (const bad of ['main', 'faber/', 'faber/A', 'faber/a b', 'faber/../x', 'faber/a/b', '-faber/x', 'faber/a\n']) assert.equal(ownBranch(bad), false, bad);
});

test('the agent starts in the project folder of its copy', () => {
  const copy: WorkCopy = { path: join(base, 'c1'), branch: 'faber/x-c1', root: base, sub: 'app/web' };
  assert.equal(copyFolder(copy), join(base, 'c1', 'app', 'web'));
  assert.equal(copyFolder({ ...copy, sub: '' }), join(base, 'c1'));
});

test("only a build's own folder counts as rebuilt", () => {
  for (const entry of ['dist/', 'apps/web/node_modules/', 'pkg/__pycache__/a.pyc', '.faber-clean-dist/a', 'app/.faber/verify/1.log', '.faber/tmp/x']) assert.ok(rebuilt(entry), entry);
  // A file ignored by its own name (`*.mp4`) can sit in a folder that is called like a build's.
  for (const entry of ['dist/film.mp4', 'marketing/target/clients.csv', 'out/', '.env', 'dist', '.faber-clean-up/a']) assert.equal(rebuilt(entry), false, entry);
});

test("a copy's own files are named once, and an answer cut short is no answer", async () => {
  const look = (text: string) => onlyHere(scripted((args) => (args[0] === 'status' ? text : '')), { path: '/c', branch: 'faber/x', root: '/r' });
  assert.deepEqual(await look('R  new name.txt\0old name.txt\0?? a b.txt\0!! .env\0!! node_modules/\0'), { changed: ['new name.txt', 'a b.txt'], ignored: ['.env'] });
  assert.deepEqual(await look(''), { changed: [], ignored: [] });
  assert.equal(await look('!!'), null);
});

test('a sandbox is opened only for the attached copy and its actual project folder', async () => {
  const data = join(fresh(), 'data');
  const path = join(home(data), 'one');
  const copy: WorkCopy = { path, branch: 'faber/example-one', root: join(data, 'source'), sub: 'app/web' };
  const folder = copyFolder(copy);
  const peer = join(home(data), 'two');
  mkdirSync(folder, { recursive: true });
  mkdirSync(peer, { recursive: true });
  assert.ok((await sandboxFolder(data, 'one', copy, folder))?.endsWith(folder));
  for (const [id, record, cwd] of [
    ['two', copy, folder], ['one', copy, path], ['one', copy, peer], ['one', { ...copy, path: peer, sub: '' }, peer], ['one', { ...copy, sub: '../two' }, peer],
    ['one', { ...copy, branch: 'main' }, folder], ['one', { ...copy, root: '' }, folder],
  ] as const) assert.equal(await sandboxFolder(data, id, record, cwd), null);
  symlinkSync(join(path, 'app'), join(path, 'alias'), 'junction');
  assert.equal(await sandboxFolder(data, 'one', { ...copy, sub: 'alias/web' }, folder), null);
});

const BUILD = 'abcdef0123456789abcdef0123456789abcdef01';
/** Knows the commits in `has`, and names (a branch or a tag) that point at one. */
const commits = (has: readonly string[], named: Readonly<Record<string, string>> = {}) => scripted((args) => {
  const line = args.join(' ');
  if (line === 'rev-parse --show-toplevel --show-prefix') return '/repo\n\n';
  if (line === 'rev-parse --verify --quiet HEAD^{commit}') return `${HEAD}\n`;
  if (line === 'symbolic-ref --quiet HEAD') return 'refs/heads/main\n';
  const name = /^rev-parse --verify --quiet (.*)\^\{commit\}$/.exec(line)?.[1];
  if (name !== undefined) {
    const oid = named[name] ?? has.find((id) => id.startsWith(name));
    return oid === undefined ? false : `${oid}\n`;
  }
  if (args[0] === 'worktree') return '';
  if (line.startsWith('for-each-ref')) return '\n';
  if (line.startsWith('rev-parse --verify --quiet refs/heads/')) return false;
  throw new Error(line);
});

test('a build commit is resolved only when it is a hash the repository has', async () => {
  const git = commits([BUILD], { deadbeef0123: HEAD });
  assert.equal(await resolveCommit(git, '/repo', 'abcdef012345'), BUILD);
  assert.equal(await resolveCommit(git, '/repo', BUILD), BUILD);
  assert.equal(await resolveCommit(git, '/repo', 'ABCDEF012345'), BUILD, 'upper case is the same hash');
  assert.equal(await resolveCommit(git, '/repo', '0123456789ab'), null, 'a hash this repository does not have');
  // A branch or tag named like a hash wins over the abbreviated id in git: what it points at is not the build.
  assert.equal(await resolveCommit(git, '/repo', 'deadbeef0123'), null);
  const asked = git.calls.length;
  for (const bad of ['', 'unknown', 'abc', '--upload-pack=x', 'abcdef01234g', 'abcdef012345 ', 'HEAD', 'a'.repeat(41), '-abcdef0123', 'abcdef012345\n']) {
    assert.equal(await resolveCommit(git, '/repo', bad), null, bad);
  }
  assert.equal(git.calls.length, asked, 'text that is not a hash never reaches git');
});

test('a copy starts at the commit it is given when the repository has it, and refuses what is not a hash', async () => {
  const start = async (has: readonly string[], at?: string) => {
    const git = commits(has);
    const made = await make(git, { folder: '/repo', data: fresh(), id: ID, branch: 'faber/fix-1111', at });
    const add = git.calls.find(({ args }) => args[0] === 'worktree' && args[1] === 'add');
    return [made !== null, add?.args.at(-1), add?.args.includes('--lock')];
  };
  assert.deepEqual(await start([BUILD], BUILD), [true, BUILD, false]);
  assert.deepEqual(await start([], BUILD), [true, HEAD, false], 'a commit the repository lacks leaves the head');
  assert.deepEqual(await start([]), [true, HEAD, false]);
  for (const at of ['abcdef012345', '--detach', 'HEAD', 'zzzz']) {
    const git = commits([]);
    await assert.rejects(make(git, { folder: '/repo', data: base, id: ID, branch: 'faber/fix-1111', at }), failsWith('error.copy.failed'));
    assert.equal(git.calls.length, 0, `${at}: nothing is asked of git`);
  }
  for (const wrong of [{ id: '../x' }, { branch: 'main' }, { from: 'main' }]) {
    await assert.rejects(make(commits([]), { folder: '/repo', data: base, id: ID, branch: 'faber/a', ...wrong }), failsWith('error.copy.failed'));
  }
});

/** A project, Faber's data folder and git's answers about both. */
const setup = async (): Promise<{ data: string; root: string; git: Repo; copy: WorkCopy }> => {
  const [data, root] = [fresh(), fresh()];
  const git = repository(root);
  const copy = await make(git, { folder: root, data, id: ID, branch: 'faber/work-1111' });
  assert.ok(copy);
  return { data, root, git, copy };
};

test('a copy is a work tree of its own branch from the head the person has, and is made once', async () => {
  const { data, root, git, copy } = await setup();
  const path = join(home(data), ID);
  assert.deepEqual(copy, { path, branch: 'faber/work-1111', root, base: 'refs/heads/main' });
  assert.deepEqual(git.said().slice(-4), ['worktree list --porcelain -z', 'rev-parse --verify --quiet refs/heads/faber/work-1111', 'for-each-ref --format=%(upstream) refs/heads/main', `worktree add -b faber/work-1111 -- ${path} ${HEAD}`]);
  assert.ok(git.calls.at(-1)!.whole.args.join(' ').includes('-c checkout.workers=8 worktree add'), 'its files are written by several at once');
  const again = () => make(git, { folder: root, data, id: ID, branch: copy.branch });
  assert.deepEqual(await again(), copy);
  assert.equal(git.said().filter((line) => line.startsWith('worktree add')).length, 1, 'the one in place is used');
  writeFileSync(join(path, '.branch'), 'other');
  await assert.rejects(again(), failsWith('error.copy.failed'), 'a folder on another branch is not this copy');
  // Removed earlier, with its branch still there: the same folder and the same branch.
  rmSync(path, { recursive: true });
  assert.deepEqual(await again(), copy);
  assert.equal(git.said().at(-1), `worktree add -- ${path} faber/work-1111`);
  const other = await make(git, { folder: root, data, id: 'b', branch: 'faber/b', from: 'faber/work-1111' });
  assert.ok(git.said().at(-1)?.endsWith(` ${'faber/work-1111'}`), 'a branched conversation starts from the other copy');
  assert.ok(other);
});

test('a copy starts at the newest known commit of the branch the person follows, and never without theirs', async () => {
  const start = async (upstream: string, more: { tip?: string | false; ahead?: boolean; at?: string; sub?: string; kept?: boolean } = {}): Promise<string | undefined> => {
    const { tip = LOOSE, ahead = true, at, sub = '', kept = true } = more;
    const known = commits([BUILD]);
    const git = scripted(async (args, _cwd, call) => {
      const line = args.join(' ');
      if (line === 'rev-parse --show-toplevel --show-prefix') return `/repo\n${sub}\n`;
      if (line === `ls-tree --full-tree --name-only HEAD -- ${sub}`) return sub;
      if (line === `ls-tree --full-tree --name-only ${LOOSE} -- ${sub}`) return kept ? sub : '';
      if (line === 'for-each-ref --format=%(upstream) refs/heads/main') return `${upstream}\n`;
      if (line === `rev-parse --verify --quiet ${upstream}`) return tip;
      if (line === `merge-base --is-ancestor ${HEAD} ${LOOSE}`) return ahead && '';
      const { success, stdout } = await known.execute(call);
      return success && stdout;
    });
    await make(git, { folder: '/repo', data: fresh(), id: ID, branch: 'faber/new-1111', at });
    assert.ok(!git.calls.some(({ args }) => ['fetch', 'pull', 'merge', 'reset', 'update-ref'].includes(args[0] ?? '')), "the person's folder and branch stay as they are");
    return git.calls.find(({ args }) => args[0] === 'worktree' && args[1] === 'add')?.args.at(-1);
  };
  const follows = 'refs/remotes/origin/main';
  assert.equal(await start(follows), LOOSE);
  assert.equal(await start(follows, { ahead: false }), HEAD, 'the person has commits of their own');
  assert.equal(await start(follows, { tip: false }), HEAD, 'the remote branch was never fetched, or is gone');
  for (const other of ['refs/heads/other', 'refs/remotes/origin/trunk', 'refs/remotes/fork/main', '']) assert.equal(await start(other), HEAD, `${other}: the changes are not compared with it`);
  assert.equal(await start(follows, { sub: 'app' }), LOOSE);
  assert.equal(await start(follows, { sub: 'app', kept: false }), HEAD, "the newer version has no such folder");
  assert.equal(await start(follows, { at: BUILD }), BUILD, 'a named commit wins');
});

test('a folder that git does not keep works in place, and an unsafe place is refused', async () => {
  const data = fresh();
  // Under no repository: this checkout is one, and so is every folder in it.
  const asks = (answers: Readonly<Record<string, string>>, folder = '/no-such-folder/app') => make(scripted((args) => answers[args.join(' ')] ?? false), { folder, data, id: ID, branch: 'faber/a' });
  const top = 'rev-parse --show-toplevel --show-prefix';
  const head = 'rev-parse --verify --quiet HEAD^{commit}';
  assert.equal(await asks({}), null, 'no repository');
  const [on, born, kept] = ['symbolic-ref --quiet HEAD', 'for-each-ref --format=%(refname) refs/heads/main', 'ls-tree --full-tree --name-only HEAD -- app'];
  const main = { [on]: 'refs/heads/main' };
  assert.equal(await asks({ [top]: '/r\napp/\n', ...main, [born]: '' }), null, 'no commit');
  assert.equal(await asks({ [top]: '/r\napp/\n', [head]: HEAD, [kept]: '' }), null, 'the repository does not hold this folder');
  // Silence is not a no: the agent would work on the person's own files.
  for (const [why, answers] of Object.entries<Record<string, string>>({
    'the branch is there and its commit was not read': { [top]: '/r\napp/\n', ...main, [born]: 'refs/heads/main' },
    'nothing was read after the folder': { [top]: '/r\napp/\n' },
    'the folder was not read': { [top]: '/r\napp/\n', [head]: HEAD },
  })) await assert.rejects(asks(answers), failsWith('error.copy.failed'), why);
  const project = fresh();
  put(join(project, '.git'), 'gitdir: elsewhere');
  await assert.rejects(asks({}, join(project, 'app')), failsWith('error.copy.failed'), 'git refuses a repository that is there');
  await assert.rejects(asks({ [top]: '/r\n../x/\n', [head]: HEAD }), failsWith('error.copy.failed'));
  await assert.rejects(asks({ [top]: '/r\n.git/x/\n', [head]: HEAD }), failsWith('error.copy.failed'));
  await assert.rejects(asks({ [top]: '/r\n\n', [head]: HEAD }), failsWith('error.copy.failed'), 'git could not make it');
  const elsewhere = fresh();
  rmSync(home(data), { recursive: true });
  symlinkSync(elsewhere, home(data), 'junction');
  const git = repository('/r');
  await assert.rejects(make(git, { folder: '/r', data, id: ID, branch: 'faber/a' }), failsWith('error.copy.failed'));
  assert.ok(!git.said().some((line) => line.startsWith('worktree')), 'never through a link');
});

test('what only the copy holds is told apart from what a branch, the project or a build has', async () => {
  const { root, git, copy } = await setup();
  const ask = async () => {
    const lost = await unsaved(git, copy);
    return [lost.other, namesOf(lost, 3), hasWork(lost), hasAny(lost)];
  };
  assert.deepEqual(await ask(), [true, [], true, true], 'commits on no other branch');
  git.held = true;
  assert.deepEqual(await ask(), [false, [], false, false]);
  git.left = '!! .env\0!! .venv/\0!! coverage/\0!! node_modules/\0';
  git.dirty = true;
  assert.deepEqual(await ask(), [false, ['src/lib.rs', '.env', '.venv/'], true, true]);
  git.dirty = false;
  assert.deepEqual(await ask(), [false, ['.env', '.venv/', 'coverage/'], false, true], 'only files git ignores');
  // A folder says by the standard mark that it can be made again, unless a repository is in it.
  put(join(copy.path, '.venv/CACHEDIR.TAG'), 'Signature: 8a477f597d28d172789f06886806bc55\n# made by a tool');
  put(join(copy.path, 'coverage/CACHEDIR.TAG'), 'not the mark');
  assert.deepEqual((await ask())[1], ['.env', 'coverage/']);
  put(join(copy.path, '.venv/src/tool/.git/HEAD'));
  assert.deepEqual((await ask())[1], ['.env', '.venv/', 'coverage/']);
  git.left = '!! .env\0';
  put(join(copy.path, '.env'), 'KEY=new');
  put(join(root, '.env'), 'KEY=old');
  assert.deepEqual((await ask())[1], ['.env'], "the project's file says something else");
  put(join(root, '.env'), 'KEY=new');
  assert.deepEqual((await ask())[3], false, 'the project has the same file');
  git.detached = true;
  assert.deepEqual((await ask())[0], true, `the agent's commit ${LOOSE.slice(0, 7)} is on no branch`);
  git.detached = false;
  git.unreadable = true;
  assert.deepEqual((await ask())[0], true, 'no answer is not a clean copy');
  rmSync(copy.path, { recursive: true });
  assert.equal((await ask())[0], false, 'the folder is gone and its commits are on another branch');
  git.detached = true;
  assert.equal((await ask())[0], true, 'deleted by hand while on a commit no branch has');
  git.trees.clear();
  assert.equal((await ask())[0], false);
  assert.equal((await unsaved(scripted(() => false), { ...copy, root: join(root, 'gone') })).other, true, 'the repository cannot be read');
});

test('a repository inside a build folder keeps the copy, however deep it is', async () => {
  const { git, copy } = await setup();
  Object.assign(git, { held: true, merged: true, left: '!! dist/\0!! node_modules/\0' });
  put(join(copy.path, 'dist/vendor/page.html'));
  put(join(copy.path, 'node_modules/pkg/index.js'));
  assert.deepEqual([(await unsaved(git, copy)).ignored, await goes(git, copy)], [[], true], 'a build makes these again');
  const elsewhere = fresh();
  put(join(elsewhere, '.git/HEAD'));
  symlinkSync(elsewhere, join(copy.path, 'node_modules', 'linked'), 'junction');
  assert.equal(await goes(git, copy), true, 'what a link leads to stays anyway');
  put(join(copy.path, 'dist/vendor/site/.git/HEAD'));
  assert.deepEqual([(await unsaved(git, copy)).ignored, await goes(git, copy)], [['dist/'], false]);
});

test('work on the branch itself counts wherever HEAD is, and so does a HEAD git says nothing of', async () => {
  const { git, copy } = await setup();
  git.held = true;
  assert.equal(hasAny(await unsaved(git, copy)), false);
  git.tip = LOOSE;
  assert.equal((await unsaved(git, copy)).other, true, "HEAD is at saved work, and the branch has more");
  Object.assign(git, { tip: HEAD, head: false });
  assert.equal((await unsaved(git, copy)).other, true, 'no answer about HEAD');
  assert.ok(git.said().includes('status --porcelain -z --untracked-files=all --ignored=matching --ignore-submodules=none'), 'a setting of the repository hides no submodule');
});

test('a file git was told not to look at counts as changed when it is on the disk', async () => {
  const { git, copy } = await setup();
  Object.assign(git, { held: true, merged: true, marked: 'H src/app.js\0S left-out.txt\0S local.conf\0h assumed.txt\0' });
  assert.deepEqual((await unsaved(git, copy)).changed, [], 'a partial checkout leaves files out');
  assert.equal(await goes(git, copy), true);
  put(join(copy.path, 'local.conf'));
  put(join(copy.path, 'assumed.txt'));
  assert.deepEqual((await unsaved(git, copy)).changed, ['local.conf', 'assumed.txt']);
  assert.equal(await goes(git, copy), false);
});

test('commits only a submodule of the copy has are kept, wherever its git folder is', async () => {
  const { root, git, copy } = await setup();
  Object.assign(git, { held: true, merged: true });
  const asked: string[] = [];
  let only: string | false = '';
  const wrapped = { ...git, execute: async (call: Parameters<Repo['execute']>[0]) => {
    const args = bare(call.args);
    if (!args[0]?.startsWith('--git-dir=')) return git.execute(call);
    assert.equal(args.slice(2).join(' '), 'rev-list --max-count=1 HEAD --branches --glob=refs/stas[h] --not --remotes');
    asked.push(args[0].slice('--git-dir='.length));
    return { success: only !== false, stdout: Buffer.from(only || '') };
  } };
  const own = join(root, '.git/worktrees', ID, 'modules');
  for (const place of [join(own, 'libs/a'), join(own, 'libs/a/modules/deep'), join(copy.path, 'vendor/b/.git')]) put(join(place, 'HEAD'));
  git.tracked = `100644 ${HEAD} 0\tsrc/a\x00160000 ${HEAD} 0\tvendor/b\x00160000 ${HEAD} 0\tnot/there\0`;
  assert.deepEqual([(await unsaved(wrapped, copy)).other, await goes(wrapped, copy)], [false, true]);
  assert.deepEqual(asked.slice(0, 3), [join(own, 'libs', 'a'), join(own, 'libs', 'a', 'modules', 'deep'), join(copy.path, 'vendor/b/.git')]);
  for (const answer of [`${LOOSE}\n`, false] as const) {
    only = answer;
    assert.deepEqual([(await unsaved(wrapped, copy)).other, await goes(wrapped, copy)], [true, false], String(answer));
  }
});

test('a copy has landed only when nothing of it is anywhere else', async () => {
  const { git, copy } = await setup();
  assert.equal(await goes(git, copy), false);
  git.merged = true;
  assert.equal(await goes(git, copy), true);
  for (const [field, value] of [['dirty', true], ['hidden', '?? notes.txt\0'], ['left', '!! out/\0'], ['unreadable', true], ['detached', true]] as const) {
    const before = git[field];
    Object.assign(git, { [field]: value });
    assert.equal(await goes(git, copy), false, field);
    Object.assign(git, { [field]: before });
  }
  const { base: _, ...unmeasured } = copy;
  assert.equal(await goes(git, unmeasured), false);
  assert.equal(await goes(git, { ...copy, path: join(copy.path, 'gone') }), false);
});

test('a squash lands when each file the branch changed is the same in the person\'s branch or its upstream', async () => {
  const { copy } = await setup();
  const git = (same: string, files: string) => scripted((args) => {
    const line = args.join(' ');
    if (line === 'symbolic-ref --quiet HEAD') return `refs/heads/${copy.branch}`;
    if (line.startsWith('for-each-ref')) return 'refs/remotes/origin/main\n';
    if (line.startsWith('merge-base --is')) return false;
    if (line.startsWith('merge-base')) return 'f0f0';
    const full = '--no-renames --no-ext-diff --no-textconv --ignore-submodules=none';
    if (line.startsWith(`diff --raw --no-abbrev -z ${full} f0f0`)) return files.split('\0').filter(Boolean).map((name) => `:100644 100644 ${HEAD} ${LOOSE} M\0${name}\0`).join('');
    if (line.startsWith(`diff --quiet ${full}`)) return args[6] === same && args[8] === '--' && args.slice(9).join('\0') === files.replace(/\0$/, '') ? '' : false;
    return line.startsWith('status') ? '' : HEAD;
  });
  assert.equal(await goes(git('refs/heads/main', 'a\0b\0'), copy), true);
  assert.equal(await goes(git('refs/remotes/origin/main', 'a\0b\0'), copy), true);
  assert.equal(await goes(git('neither', 'a\0b\0'), copy), false);
  assert.equal(await goes(git('refs/heads/main', 'a\0'.repeat(201)), copy), false, 'too many files to be sure cheaply');
  assert.equal(await goes(git('refs/heads/main', ''), copy), false, 'commits that undo one another are nowhere else');
});

test('work that landed still counts once others changed its files, until one of them is taken back', async () => {
  const { copy } = await setup();
  const [NONE, OLD, MINE, THEIRS] = ['0', '1', '2', '3'].map((digit) => digit.repeat(40)) as [string, string, string, string];
  const change = (name: string, from: string, to: string): string => `:${from === NONE ? '000000' : '100644'} ${to === NONE ? '000000' : '100644'} ${from} ${to} ${from === NONE ? 'A' : 'M'}\0${name}\0`;
  const commit = (...changes: string[]): string => `${HEAD}\0\n${changes.join('')}`;
  const git = (log: string | false, reverts: string | false = '') => scripted((args) => {
    const line = args.join(' ');
    if (line === 'symbolic-ref --quiet HEAD') return `refs/heads/${copy.branch}`;
    if (line.startsWith('for-each-ref')) return '';
    if (line.startsWith('merge-base --is') || line.startsWith('diff --quiet')) return false;
    if (line.startsWith('merge-base')) return 'f0f0';
    if (line.startsWith('diff --raw')) return change('a', OLD, MINE) + change('b', NONE, MINE);
    if (line.includes('--grep=')) return line.endsWith(`--grep=This reverts commit ${HEAD} ${HEAD}..refs/heads/main`) ? reverts : false;
    if (line.startsWith('log')) return /^log --first-parent --diff-merges=first-parent --reverse .* f0f0\.\.refs\/heads\/main -- a b$/.test(line) ? log : false;
    return line.startsWith('status') ? '' : HEAD;
  });
  const lands = commit(change('a', OLD, MINE), change('b', NONE, MINE));
  const further = commit(change('a', MINE, THEIRS));
  assert.equal(await goes(git(lands + further), copy), true);
  assert.equal(await goes(git(commit(change('a', OLD, MINE)) + commit(change('b', NONE, MINE)) + further), copy), true, 'in two commits');
  assert.equal(await goes(git(commit(change('a', OLD, THEIRS))), copy), false, 'never the same');
  assert.equal(await goes(git(commit(change('a', OLD, MINE)) + further), copy), false, 'only half of it');
  const back = commit(change('b', MINE, NONE));
  assert.equal(await goes(git(lands + back + commit(change('b', NONE, THEIRS))), copy), false, 'taken back, and begun anew by others');
  assert.equal(await goes(git(lands + back + commit(change('a', MINE, OLD)) + lands + further), copy), true, 'and landed again');
  for (const answer of [`${LOOSE}\n`, false] as const) assert.equal(await goes(git(lands + further, answer), copy), false, 'a revert names it, or git does not say');
  assert.equal(await goes(git(commit(change('\na', OLD, MINE), change('b', NONE, MINE))), copy), false, 'a name is taken as it is');
  for (const answer of [false, '', 'not what git writes\0a\0', `${HEAD}\0\n:100644 100644 abc def M\0a\0`] as const) assert.equal(await goes(git(answer), copy), false, String(answer));
});

test('a removal takes the copy and its branch, and only from Faber\'s own folder', async () => {
  const { data, root, git, copy } = await setup();
  put(join(root, 'keep'));
  for (const [id, record] of [['other', copy], [ID, { ...copy, path: root }], [ID, { ...copy, branch: 'main' }]] as const) {
    await assert.rejects(remove(git, data, id, record), failsWith('error.copy.failed'));
  }
  assert.ok(existsSync(join(root, 'keep')) && existsSync(copy.path));
  await remove(git, data, ID, copy);
  assert.equal(existsSync(copy.path), false);
  assert.deepEqual(git.said().slice(-4), ['worktree list --porcelain -z', `worktree remove --force --force -- ${copy.path}`, `rev-parse --verify --quiet refs/heads/${copy.branch}`, `branch -D ${copy.branch}`]);
  assert.equal(await accepted(data, ID), null, 'nothing is left to finish');
});

test('a removal a program is in the way of ends later, and one that is cut short is written down', { skip: !windows }, async () => {
  const { data, git, copy } = await setup();
  put(join(copy.path, 'src/app.js'));
  const free = workIn(join(copy.path, 'src'));
  await assert.rejects(remove(git, data, ID, copy), failsWith('error.copy.busy'));
  assert.deepEqual(await accepted(data, ID), copy, 'what is left says whose it was');
  free();
  await remove(git, data, ID, copy);
  assert.equal(existsSync(copy.path), false);
  put(join(home(data), '.removing-one'), JSON.stringify({ ...copy, path: '/moved/away' }));
  assert.deepEqual(await accepted(data, 'one'), { ...copy, path: join(home(data), 'one') }, 'the data folder may have moved');
  put(join(home(data), '.removing-two'), '{');
  assert.equal(await accepted(data, 'two'), null);
  put(join(home(data), 'three', 'file'));
  assert.deepEqual(await found(git, data, () => true), ['one', 'three', 'two']);
});

test('a copy git was stopped in the middle of is made again, whole', async () => {
  for (const cut of ['no index', 'nothing yet'] as const) {
    const { data, root, git, copy } = await setup();
    if (cut === 'no index') {
      rmSync(join(root, '.git/worktrees', ID, 'index'));
      put(join(copy.path, 'one-of-many.txt'));
    } else {
      rmSync(copy.path, { recursive: true });
      mkdirSync(copy.path);
    }
    assert.deepEqual(await make(git, { folder: root, data, id: ID, branch: copy.branch }), copy, cut);
    assert.deepEqual(git.said().slice(-3), [`worktree remove --force --force -- ${copy.path}`, `rev-parse --verify --quiet refs/heads/${copy.branch}`, `worktree add -- ${copy.path} ${copy.branch}`]);
    assert.deepEqual(readdirSync(home(data)), [ID], 'nothing of the first one is left');
    assert.ok(!existsSync(join(copy.path, 'one-of-many.txt')));
  }
  const { data, root, git, copy } = await setup();
  rmSync(join(copy.path, '.git'));
  put(join(copy.path, 'somebody.txt'));
  writeFileSync(join(copy.path, '.branch'), 'other');
  await assert.rejects(make(git, { folder: root, data, id: ID, branch: copy.branch }), failsWith('error.copy.failed'));
  assert.ok(existsSync(join(copy.path, 'somebody.txt')), 'a folder with files that git says nothing of is left alone');
});

test('git forgets only this copy, and an older place of its branch that is gone', async () => {
  const { data, git, copy } = await setup();
  const [persons, moved] = [join(base, 'usb', 'their-tree'), join(base, 'old-data', 'copies', ID)];
  git.trees.set(persons, 'their-work');
  git.trees.set(moved, copy.branch);
  await remove(git, data, ID, copy);
  assert.deepEqual([...git.trees.keys()], [persons], 'a work tree on a drive that is away stays');
});

test('a retired copy is made again only after its branch is gone', async () => {
  const { data, root, git, copy } = await setup();
  git.merged = true;
  const going = setAside(data, ID, copy);
  assert.ok(going);
  assert.equal(existsSync(copy.path), false, 'it is away at once');
  const again = make(git, { folder: root, data, id: ID, branch: copy.branch });
  const looked = git.calls.length;
  await new Promise((done) => setTimeout(done, 30));
  assert.ok(!git.said().slice(looked).some((line) => line.includes('refs/heads/')), 'the old branch is not consulted');
  await going.finish(git);
  assert.deepEqual(await again, copy);
  const lines = git.said();
  assert.ok(lines.lastIndexOf(`branch -D ${copy.branch}`) < lines.findLastIndex((line) => line.startsWith('worktree add -b')));
});

test('a copy is not set aside when a link, another folder or an unfinished one is in the way', async () => {
  const { data, root, git, copy } = await setup();
  assert.equal(setAside(data, ID, { ...copy, path: root }), null);
  assert.equal(setAside(data, ID, { ...copy, branch: 'main' }), null);
  for (const left of ['.gone-', '.going-']) {
    put(join(home(data), `${left}${ID}`));
    assert.equal(setAside(data, ID, copy), null);
    rmSync(join(home(data), `${left}${ID}`));
  }
  assert.ok(existsSync(copy.path));
  if (windows) {
    const going = setAside(data, ID, { ...copy, path: copy.path.toUpperCase() });
    assert.ok(going, 'a record in other letters names the same folder');
    git.merged = true;
    await going.finish(git);
  }
});

test('what arrives after the last look at a copy puts it back, and a commit that comes later keeps the branch', async () => {
  const late: [string, Partial<Repo>][] = [['a file', { dirty: true }], ['a commit', { merged: false }], ['no answer', { unreadable: true }]];
  for (const [why, change] of late) {
    const { data, git, copy } = await setup();
    git.merged = true;
    const going = setAside(data, ID, copy);
    assert.ok(going);
    Object.assign(git, change);
    await assert.rejects(going.finish(git), failsWith('error.copy.busy'), why);
    assert.deepEqual(readdirSync(home(data)), [ID], why);
    assert.equal(git.said().some((line) => line.startsWith('branch -D')), false, why);
  }
  const { data, git, copy } = await setup();
  put(join(copy.path, 'file'));
  const { execute } = git;
  const removal = remove({ ...git, execute: async (call) => {
    if (bare(call.args)[1] === 'list') git.tip = LOOSE;
    return execute(call);
  } }, data, ID, copy);
  await removal;
  assert.ok(!existsSync(copy.path));
  assert.equal(git.said().some((line) => line.startsWith('branch -D')), false, 'a commit nobody looked at stays on its branch');
});

test('a retirement Faber ended in is undone before the last look, and finished after it', async () => {
  const again = async (git: Repo, root: string, data: string, branch: string) => {
    const asked = git.calls.length;
    assert.ok(await make(git, { folder: root, data, id: ID, branch }));
    return git.said().slice(asked).filter((line) => /^(worktree (add|remove)|branch)/.test(line)).map((line) => line.split(' ').slice(0, 3).join(' '));
  };
  for (const by of ['a sweep', 'the next message'] as const) {
    const looking = await setup();
    put(join(looking.copy.path, 'mine.txt'));
    const at = (data: string, what: string) => join(home(data), `${what}${ID}`);
    renameSync(looking.copy.path, at(looking.data, '.going-'));
    if (by === 'a sweep') assert.deepEqual(await found(looking.git, looking.data, () => true), [ID]);
    else assert.deepEqual(await again(looking.git, looking.root, looking.data, looking.copy.branch), []);
    assert.ok(existsSync(join(looking.copy.path, 'mine.txt')), by);

    const seen = await setup();
    renameSync(seen.copy.path, at(seen.data, '.gone-'));
    if (by === 'a sweep') {
      assert.deepEqual(await found(seen.git, seen.data, () => true), []);
      assert.deepEqual(readdirSync(home(seen.data)), []);
      assert.ok(seen.git.said().includes(`branch -D ${seen.copy.branch}`));
    }
    const made = ['worktree add -b'];
    assert.deepEqual(await again(seen.git, seen.root, seen.data, seen.copy.branch), by === 'a sweep' ? made : ['worktree remove --force', 'branch -D faber/work-1111', ...made], 'it starts from where the person is');
  }
  // A copy that is there again is not touched by what is left of the old one.
  const { data, git, copy } = await setup();
  put(join(home(data), `.gone-${ID}`, '.branch'), copy.branch);
  assert.deepEqual(await found(git, data, () => true), [ID]);
  assert.equal(git.said().some((line) => line.startsWith('branch -D')), false);
});

test('a copy that is going is its own retirement’s to end', async () => {
  const { data, git, copy } = await setup();
  git.merged = true;
  const going = setAside(data, ID, copy);
  assert.ok(going);
  assert.deepEqual(await found(git, data, () => true), []);
  assert.deepEqual(readdirSync(home(data)), [`.going-${ID}`]);
  await going.finish(git);
  assert.deepEqual(readdirSync(home(data)), []);
});

test('no link on the way leads a removal or a retirement anywhere else', async () => {
  for (const act of ['remove', 'setAside', 'finish'] as const) {
    const { data, git, copy } = await setup();
    git.merged = true;
    const going = act === 'finish' ? setAside(data, ID, copy) : null;
    const elsewhere = fresh();
    const theirs = act === 'setAside' ? [ID] : [ID, `.going-${ID}`];
    for (const name of theirs) put(join(elsewhere, name, 'theirs.txt'));
    renameSync(home(data), join(data, 'before'));
    symlinkSync(elsewhere, home(data), 'junction');
    if (act === 'remove') await assert.rejects(remove(git, data, ID, copy), failsWith('error.copy.failed'));
    else if (act === 'setAside') assert.equal(setAside(data, ID, copy), null);
    else await assert.rejects(going?.finish(git) ?? assert.fail(), failsWith('error.copy.failed'));
    assert.deepEqual(readdirSync(elsewhere).sort(), theirs.toSorted(), act);
    for (const name of theirs) assert.ok(existsSync(join(elsewhere, name, 'theirs.txt')), act);
  }
});

test('what an earlier sweep left aside goes while there is room for it, and nothing else', async () => {
  const data = fresh();
  for (const name of ['.gone-one', '.gone-two', '.gone-a b', 'kept']) put(join(home(data), name, 'file'));
  let calls = 0;
  assert.deepEqual(await found(scripted(() => false), data, () => ++calls === 1), ['kept']);
  assert.deepEqual(['.gone-one', '.gone-two', '.gone-a b', 'kept'].map((name) => existsSync(join(home(data), name))), [false, true, true, true]);
});

test('a folder whose conversation is gone is known by what git says of it', async () => {
  const { data, root, git, copy } = await setup();
  assert.deepEqual(await orphan(git, data, ID), { path: copy.path, branch: copy.branch, root });
  writeFileSync(join(copy.path, '.branch'), 'main');
  assert.equal(await orphan(git, data, ID), null, "a branch of the person's");
  assert.equal(await headOf(git, copy.path), HEAD);
  assert.equal(await headOf(scripted(() => 'x'), copy.path), null);
});

test('removing a folder never follows a link out of it', async () => {
  const [folder, outside] = [fresh(), fresh()];
  put(join(outside, 'keep'));
  put(join(folder, 'a/b/c'));
  symlinkSync(outside, join(folder, 'a/link'), 'junction');
  await removeTree(folder);
  assert.equal(existsSync(folder), false);
  assert.ok(existsSync(join(outside, 'keep')));
});

test('a deletion loses nothing outside when folders become links while it runs', { skip: !windows }, async () => {
  let changed = 0;
  for (let round = 0; round < 6; round++) {
    const found = await exchanged(fresh(), removeTree);
    changed += found.changed;
    assert.equal(found.lost, 0, `round ${round}`);
  }
  assert.ok(changed >= 6, `${changed} folders were exchanged`);
});

test('a chosen drive\'s folder is known by its name and its marker', async () => {
  const data = join(base, 'data');
  const root = join(fresh(), 'Faber-storage');
  assert.ok(externalRootName(root));
  for (const no of [join(base, 'other'), 'Faber-storage', `${base}/x/../Faber-storage`, ...(windows ? ['\\\\host\\share\\Faber-storage'] : [])]) assert.equal(externalRootName(no), false, no);
  assert.equal(ownsExternalRoot(data, root), false);
  put(join(root, '.faber-owner'), data);
  assert.ok(ownsExternalRoot(data, root));
  put(join(root, '.faber-owner'), `${data.slice(0, -1)}X`);
  assert.equal(ownsExternalRoot(data, root), false);
  // Its copies are locked, so that git's own housekeeping while the drive is away does not forget them.
  const git = commits([]);
  await make(git, { folder: '/repo', data: root, id: ID, branch: 'faber/a' });
  const path = join(home(root), ID);
  assert.deepEqual(git.calls.filter(({ args }) => args[0] === 'worktree').map(({ args }) => args.join(' ')), [
    'worktree list --porcelain -z', `worktree add --lock -b faber/a -- ${path} ${HEAD}`,
  ]);
});

// ---- making room ----

const stopped = (): { data: string; copy: WorkCopy; git: Repo; root: string; clean: (with_?: Partial<Cleaning>) => Promise<string[]> } => {
  const [data, root] = [fresh(), fresh()];
  const path = join(home(data), 'idle-copy');
  mkdirSync(path, { recursive: true });
  const copy: WorkCopy = { path, root, branch: 'faber/idle-copy' };
  const git = repository(root);
  git.ignored = true;
  const clean = (more: Partial<Cleaning> = {}): Promise<string[]> => cleanup(git, { data, id: 'idle-copy', copy, idle: 7 * DAY, running: false, whileIdle: (act) => act(), ...more });
  return { data, copy, git, root, clean };
};

test('a build folder is found at the top or two folders down in any case', async () => {
  const copy = fresh();
  put(join(copy, 'main.rs'));
  assert.equal(await hasBuildFolder(copy), false);
  put(join(copy, 'Target/debug/x'));
  assert.ok(await hasBuildFolder(copy));
  rmSync(join(copy, 'Target'), { recursive: true });
  put(join(copy, 'apps/web/node_modules/x'));
  assert.ok(await hasBuildFolder(copy));
  rmSync(join(copy, 'apps'), { recursive: true });
  put(join(copy, '.git/target/x'));
  assert.equal(await hasBuildFolder(copy), false, "git's own folder is not looked into");
});

test('idle ignored build folders are removed, and the copy stays openable', async () => {
  const { copy, git, clean } = stopped();
  put(join(copy.path, 'target/debug/cache'), 'cache');
  put(join(copy.path, 'source.rs'), 'source');
  assert.deepEqual(await clean({ idle: 6 * DAY }), []);
  assert.deepEqual(await clean({ running: true, idle: 30 * DAY }), []);
  assert.equal(git.calls.length, 0, 'a running copy is never looked at');
  assert.deepEqual(await clean(), ['target']);
  assert.equal(existsSync(join(copy.path, 'target')), false);
  assert.equal(existsSync(join(copy.path, '.faber-clean-target')), false);
  assert.equal(readFileSync(join(copy.path, 'source.rs'), 'utf8'), 'source');
  assert.ok(git.said().includes('--no-literal-pathspecs check-ignore --quiet -- ./target/'));
  const asked = git.calls.length;
  assert.deepEqual(await clean(), []);
  assert.equal(git.calls.length, asked, 'a copy already clean is never asked to git');
  assert.equal(BUILD_KEEP, 7 * DAY);
});

test('a copy pressed for room frees its build folders after an hour', async () => {
  const { copy, git, clean } = stopped();
  const hour = 3_600_000;
  put(join(copy.path, 'apps/web/node_modules/pkg/index.js'), 'x');
  put(join(copy.path, 'target/debug/cache'), 'cache');
  git.tracked = 'apps/web/package.json\0';
  assert.deepEqual(await clean({ idle: hour - 1000, wait: hour }), []);
  assert.deepEqual(await clean({ idle: hour, wait: hour }), ['target', 'apps/web/node_modules']);
  assert.ok(!existsSync(join(copy.path, 'target')) && !existsSync(join(copy.path, 'apps/web/node_modules')));
});

test('a tracked folder and one git does not ignore are kept', async () => {
  const { copy, git, clean } = stopped();
  put(join(copy.path, 'dist/app.js'), 'tracked');
  git.tracked = 'Dist/app.js\0';
  assert.deepEqual(await clean(), []);
  git.tracked = '';
  git.ignored = false;
  assert.deepEqual(await clean(), []);
  assert.ok(existsSync(join(copy.path, 'dist/app.js')));
});

test('a build folder with a repository in it is somebody’s work, and stays', async () => {
  const { copy, clean } = stopped();
  put(join(copy.path, 'dist/.git'), 'gitdir: the published pages');
  put(join(copy.path, 'node_modules/cloned/.git/HEAD'));
  put(join(copy.path, 'target/debug/cache'));
  assert.deepEqual(await clean(), ['target']);
  assert.ok(existsSync(join(copy.path, 'dist/.git')) && existsSync(join(copy.path, 'node_modules/cloned/.git/HEAD')));
});

test('a repository a test left in the cache of the packages keeps nothing', async () => {
  const { copy, clean } = stopped();
  put(join(copy.path, 'node_modules/.cache/tests/one/.git/HEAD'));
  put(join(copy.path, 'dist/.cache/.git/HEAD'));
  assert.deepEqual(await clean(), ['node_modules'], 'only in the packages does the name say so');
});

test('a cleanup never leaves the copy, nor works in the project itself', async () => {
  const { copy, git, root, clean } = stopped();
  put(join(root, 'target/keep'));
  put(join(copy.path, 'target/keep'));
  assert.deepEqual(await clean({ copy: { ...copy, path: root } }), []);
  assert.deepEqual(await clean({ copy: { ...copy, root: copy.path } }), []);
  rmSync(copy.path, { recursive: true });
  symlinkSync(root, copy.path, 'junction');
  assert.deepEqual(await clean(), []);
  assert.ok(existsSync(join(root, 'target/keep')));
  assert.equal(git.calls.length, 0);
});

test('only the five names go, at the top and beside a manifest at most two folders down', async () => {
  const { copy, git, clean } = stopped();
  git.tracked = 'apps/web/package.json\0unknown/readme.md\0apps/deep/web/package.json\0';
  const gone = ['target', 'node_modules', '.next', 'dist', '__pycache__', 'apps/web/node_modules'];
  const kept = ['__pitch', '.cache', 'unknown/node_modules', 'apps/deep/web/node_modules'];
  for (const name of [...gone, ...kept]) put(join(copy.path, name, 'cache'), 'cache');
  assert.deepEqual(await clean(), gone);
  assert.deepEqual(gone.filter((name) => existsSync(join(copy.path, name))), []);
  assert.deepEqual(kept.filter((name) => !existsSync(join(copy.path, name, 'cache'))), []);
});

test('a linked build folder and a link inside one keep what they lead to', async () => {
  const { copy, root, clean } = stopped();
  put(join(root, 'outside/keep'), 'outside');
  mkdirSync(join(copy.path, 'dist'));
  symlinkSync(join(root, 'outside'), join(copy.path, 'target'), 'junction');
  symlinkSync(join(root, 'outside'), join(copy.path, 'dist/link'), 'junction');
  assert.deepEqual(await clean(), ['dist'], 'a build folder that is itself a link stays');
  assert.ok(existsSync(join(copy.path, 'target/keep')));
  assert.ok(!existsSync(join(copy.path, '.faber-clean-dist')));
  assert.equal(readFileSync(join(root, 'outside/keep'), 'utf8'), 'outside');
  put(join(copy.path, 'dist/used'), 'used');
  const free = workIn(join(copy.path, 'dist'));
  assert.deepEqual(await clean(), windows ? [] : ['dist']);
  free();
});

test('what a cleanup set aside and could not finish goes with the next one, and never what git keeps', async () => {
  const { copy, git, clean } = stopped();
  const aside = ['target', 'apps/web/node_modules'].map((path) => path.replace(/([^/]+)$/, '.faber-clean-$1/$1'));
  for (const folder of aside) {
    put(join(copy.path, folder, 'cache'));
    put(join(copy.path, folder, '../.gitignore'), '*\n');
  }
  put(join(copy.path, 'target/debug/cache'));
  git.tracked = 'apps/web/package.json\0apps/web/.faber-clean-node_modules/node_modules/cache\0';
  assert.deepEqual(await clean(), ['target'], 'the build folder made since goes too');
  assert.deepEqual(aside.map((folder) => existsSync(join(copy.path, folder, '..'))), [false, true]);
  git.tracked = 'apps/web/package.json\0';
  await clean();
  assert.equal(existsSync(join(copy.path, 'apps/web/.faber-clean-node_modules')), false);
});

test('a cleanup that Faber ended in at any step never blocks the next one', async () => {
  const states: Record<string, (trash: string) => void> = {
    'after making the place': (trash) => mkdirSync(trash),
    'before moving the folder in': (trash) => put(join(trash, '.gitignore'), '*\n'),
    'after moving it in': (trash) => {
      put(join(trash, '.gitignore'), '*\n');
      put(join(trash, 'target/debug/cache'));
    },
    'in the middle of the removal': (trash) => {
      put(join(trash, '.gitignore'), '*\n');
      mkdirSync(join(trash, 'target'));
    },
  };
  for (const [name, killed] of Object.entries(states)) {
    const { copy, clean } = stopped();
    killed(join(copy.path, '.faber-clean-target'));
    put(join(copy.path, 'target/debug/cache'));
    assert.deepEqual(await clean(), ['target'], name);
    assert.deepEqual(readdirSync(copy.path), [], name);
  }
});

test('what stands in the place of a cleanup and is not its own stays', async () => {
  const { copy, git, clean } = stopped();
  put(join(copy.path, '.faber-clean-target/letter.txt'), 'mine');
  put(join(copy.path, '.faber-clean-dist/.gitignore'), '*\n');
  git.tracked = '.faber-clean-dist/.gitignore\0';
  assert.deepEqual(await clean(), []);
  assert.equal(readFileSync(join(copy.path, '.faber-clean-target/letter.txt'), 'utf8'), 'mine');
  assert.ok(existsSync(join(copy.path, '.faber-clean-dist/.gitignore')));
});

test('what was set aside beside a manifest goes also once git keeps that no more, and a build folder there stays', async () => {
  const { copy, git, clean } = stopped();
  put(join(copy.path, 'apps/web/.faber-clean-node_modules/node_modules/cache'));
  put(join(copy.path, 'apps/web/.faber-clean-node_modules/.gitignore'), '*\n');
  mkdirSync(join(copy.path, 'apps/api/.faber-clean-dist'), { recursive: true });
  put(join(copy.path, 'apps/web/node_modules/cache'));
  git.tracked = 'apps/web/readme.md\0';
  await clean();
  assert.deepEqual([readdirSync(join(copy.path, 'apps/web')), readdirSync(join(copy.path, 'apps/api'))], [['node_modules'], []]);
});

test('what was set aside and became a link after git answered loses nothing outside the copy', { skip: !windows }, async () => {
  const { copy, root, git, clean } = stopped();
  const trash = join(copy.path, '.faber-clean-target');
  put(join(trash, 'target/cache'));
  put(join(root, 'outside/target/keep'), 'outside');
  git.onIgnored = () => {
    renameSync(trash, join(copy.path, 'moved'));
    symlinkSync(join(root, 'outside'), trash, 'junction');
  };
  assert.deepEqual(await clean(), []);
  assert.equal(readFileSync(join(root, 'outside/target/keep'), 'utf8'), 'outside');
});

test('nothing goes once the copy is no longer idle, and a new build is not touched', async () => {
  const { copy, clean } = stopped();
  put(join(copy.path, 'target/old'), 'old');
  assert.deepEqual(await clean({ whileIdle: () => {} }), []);
  assert.ok(existsSync(join(copy.path, 'target/old')));
  let calls = 0;
  const freed = await clean({ whileIdle: (act) => { calls++; act(); put(join(copy.path, 'target/new'), 'running reply'); } });
  assert.deepEqual([freed, calls], [['target'], 1]);
  assert.equal(readFileSync(join(copy.path, 'target/new'), 'utf8'), 'running reply');
  assert.equal(existsSync(join(copy.path, '.faber-clean-target')), false);
});

test('a copy made ahead comes forward to where the project is, and one that cannot is made again', async () => {
  const data = join(fresh(), 'data');
  const git = repository(join(data, 'project'));
  const asked = { folder: git.root, data, id: ID };
  await make(git, { ...asked, branch: readyBranch(ID) });
  const old = LOOSE;
  git.head = old;
  const copy = await make(git, { ...asked, branch: 'faber/x' });
  assert.deepEqual(git.said().slice(-2), [`reset --keep ${HEAD}`, `branch -m ${readyBranch(ID)} faber/x`], 'the name comes last');
  assert.ok(git.calls.at(-2)!.whole.args.join(' ').includes('-c checkout.workers=8 reset'));
  assert.equal(git.trees.get(copy!.path), 'faber/x');
  const other = 'other';
  await make(git, { ...asked, id: other, branch: readyBranch(other) });
  put(join(home(data), other, 'half.txt'));
  git.locked = true;
  const again = await make(git, { ...asked, id: other, branch: 'faber/y' });
  assert.deepEqual([existsSync(join(again!.path, 'half.txt')), git.trees.get(again!.path)], [false, 'faber/y']);
  assert.ok(git.said().includes(`branch -D ${readyBranch(other)}`));
  assert.deepEqual([...git.trees.values()], ['faber/x', 'faber/y']);
  // Faber ended while git was still writing it: the files never all arrived, though it is at the right commit.
  git.locked = false;
  git.head = HEAD;
  const cut = 'cut';
  const half = await make(git, { ...asked, id: cut, branch: readyBranch(cut) });
  rmSync(join(git.root, '.git/worktrees', cut, 'index'));
  put(join(half!.path, 'half.txt'));
  const whole = await make(git, { ...asked, id: cut, branch: 'faber/z' });
  assert.deepEqual([existsSync(join(whole!.path, 'half.txt')), git.trees.get(whole!.path)], [false, 'faber/z']);
});

test("a new copy's plain files are opened once, never what a link leads to, and no more once the message is sent", async () => {
  const path = fresh();
  const git = repository(path);
  for (const name of ['a b.txt', 'ação.txt', 'c.txt']) put(join(path, name));
  const oid = HEAD;
  git.tracked = [`100644 ${oid} 0\ta b.txt`, `120000 ${oid} 0\tlink`, `100755 ${oid} 0\tação.txt`, `160000 ${oid} 0\tmodule`, `100644 ${oid} 0\tgone.txt`, `100644 ${oid} 0\tc.txt`, ''].join('\0');
  const copy: WorkCopy = { path, branch: 'faber/x', root: path };
  let asked = 0;
  await openOnce(git, copy, () => (asked++, true));
  assert.equal(asked, 4);
  asked = 0;
  await openOnce(git, copy, () => (asked++, false));
  assert.equal(asked, 2, 'one look by each of the two');
});
