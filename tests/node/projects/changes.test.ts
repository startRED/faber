// The list and the patches of a copy, over git answered from a script.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import type { ChangePatch, FileChange } from '../../../src/shared/projects.ts';
import { plainSize } from '../../../src/projects/changes/files.ts';
import { FILE_BYTES, PATCH_BYTES, listPage, patch, safe } from '../../../src/projects/changes.ts';
import { entry, exactFile, numstat } from '../../../src/projects/changes/records.ts';
import type { Executor, Invocation } from '../../../src/projects/project/git.ts';
import { GitError } from '../../../src/projects/project/git.ts';
import { WINDOWS } from '../../../src/store/permissions/path.ts';
import { temporaryFolder } from '../temp.ts';
import { type Scripted, scripted } from './git_support.ts';

const HEAD = '1'.repeat(40);
const FROM = '2'.repeat(40);
const base = temporaryFolder('changes');
let folders = 0;
const folder = (): string => {
  const path = join(base, String(++folders));
  mkdirSync(path);
  return path;
};

interface State {
  /** `added TAB removed TAB path` of each tracked change. */
  stats: string[];
  others: string[];
  tracked: string[] | null;
  baseNames: string[];
  baseSizes: Record<string, number>;
  patch: string | Buffer;
  blob: string;
  indexedBlob: string;
  autocrlf: string;
  attrs: [text: string, eol: string];
  noBase: boolean;
  failBlob: boolean;
  failPatch: boolean;
  failStatsAt: number;
  indexPath: string;
  debug: string;
  afterTree: (() => void) | null;
  beforePatch: ((call: Invocation) => void) | null;
}
type Changing = Scripted & State & { root: string; list(): Promise<FileChange[]>; patchOf(path: string): Promise<ChangePatch>; ran(word: string): (readonly string[])[] };

const within = (paths: readonly string[], name: string): boolean => paths.length === 0 || paths.some((want) => name === want || name.startsWith(`${want}/`));
const z = (names: readonly string[]): string => names.map((name) => `${name}\0`).join('');
const changing = (state: Partial<State> = {}): Changing => {
  const root = folder();
  let statsCalls = 0;
  const git = scripted((args, cwd, call) => {
    const line = args.join(' ');
    const paths = args.includes('--') ? args.slice(args.indexOf('--') + 1) : [];
    if (cwd === root) assert.ok(call.args.includes(`core.worktree=${root}`), 'git must use the folder checked by the reader, overriding the settings of the repository');
    if (line === 'rev-parse --verify --quiet HEAD^{commit}') return `${HEAD}\n`;
    if (args[0] === 'merge-base') return line === 'merge-base HEAD refs/heads/main' && !repo.noBase && `${FROM}\n`;
    if (line === 'rev-parse --git-path index') return repo.indexPath;
    if (args[0] === 'config') return repo.autocrlf;
    if (args[0] === 'check-attr') return `${paths[0]}\0text\0${repo.attrs[0]}\0${paths[0]}\0eol\0${repo.attrs[1]}\0`;
    if (line.startsWith('ls-files --stage --debug')) return repo.debug;
    if (line.startsWith('ls-files --stage')) {
      const names = repo.tracked ?? repo.stats.map((row) => row.split('\t').slice(2).join('\t'));
      return z(names.filter((name) => within(paths, name)).map((name) => `100644 ${HEAD} 0\t${name}`));
    }
    if (args[0] === 'ls-tree') {
      const said = z(repo.baseNames.filter((name) => within(paths, name)).map((name) => `100644 blob ${HEAD} ${repo.baseSizes[name] ?? 0}\t${name}`));
      if (args.includes('--')) {
        const after = repo.afterTree;
        repo.afterTree = null;
        after?.();
      }
      return said;
    }
    if (line.startsWith('diff --raw --numstat -z --no-renames --no-textconv --no-ext-diff')) {
      assert.ok(paths.length, 'a diff must never read the whole repository');
      assert.ok([HEAD, FROM].includes(args[7] ?? ''));
      if (++statsCalls === repo.failStatsAt) throw new GitError('command');
      return z(repo.stats.filter((row) => paths.includes(row.split('\t').slice(2).join('\t'))));
    }
    if (line.startsWith('ls-files --others --exclude-standard -z --full-name')) return z(repo.others.filter((name) => paths.length === 0 || paths.includes(name)));
    if (args[0] === 'cat-file') {
      if (repo.failBlob) throw new GitError('command');
      return args[2] === HEAD ? repo.indexedBlob : repo.blob;
    }
    if (line === 'diff --no-index --no-ext-diff --no-textconv --no-color -U3 -- before after') {
      assert.ok(call.deadline !== undefined && basename(cwd).startsWith('faber-changes-') && existsSync(join(cwd, 'before')) && existsSync(join(cwd, 'after')));
      const check = repo.beforePatch;
      repo.beforePatch = null;
      check?.(call);
      if (repo.failPatch) throw new GitError('timeout');
      return repo.patch;
    }
    throw new Error(`unexpected git command: ${line}`);
  });
  const copy = { path: root, branch: 'faber/change', root: 'person', sub: 'app', base: 'refs/heads/main' };
  const repo: Changing = {
    ...git, root, stats: [], others: [], tracked: null, baseNames: [], baseSizes: {}, patch: '', blob: '', indexedBlob: '', autocrlf: 'false\n',
    attrs: ['unspecified', 'unspecified'], noBase: false, failBlob: false, failPatch: false, failStatsAt: 0, indexPath: '', debug: '', afterTree: null, beforePatch: null, ...state,
    list: async () => (await listPage(repo as Executor, copy)).files,
    patchOf: (path) => patch(repo as Executor, copy, path),
    ran: (word) => repo.calls.map(({ args }) => args).filter((args) => args[0] === word),
  };
  return repo;
};
const snapshots = (repo: Changing) => repo.calls.filter(({ args }) => args.includes('--no-index'));
const pageOf = (repo: Changing, cursor?: string) => listPage(repo, { path: repo.root, branch: 'x', base: 'refs/heads/main' }, cursor);
const pathsOf = (files: readonly FileChange[]) => files.map(({ path }) => path);
/** A folder link that needs no right of an administrator on Windows. */
const link = (target: string, path: string): void => symlinkSync(target, path, 'junction');

test('names with spaces and tabs, binary files and the raw status are read as git gives them', () => {
  const files = numstat(Buffer.from(':000000 100644 a b A\0new file.rs\0:100644 000000 a b D\0gone.rs\x003\t0\tnew file.rs\x002\t4\ta\tfile.rs\0-\t-\timage.png\x000\t5\tgone.rs\0'));
  assert.deepEqual(files.map(({ path, added, status, binary }) => [path, added, status, binary]), [
    ['new file.rs', 3, 'added', false], ['a\tfile.rs', 2, 'modified', false], ['image.png', 0, 'modified', true], ['gone.rs', 0, 'deleted', false],
  ]);
});

test('paths that leave the folder, git’s own and credentials are refused', () => {
  for (const path of ['../outside', 'a/../../b', '/absolute', 'C:/outside', 'a\\b', '.git/config', '.GIT/config', '.codex/auth.json', '.env', 'auth.json', '', 'a//b', '.faber/verify/log', 'app/.faber/verify/x']) {
    assert.equal(safe(path), false, path);
  }
  assert.equal(safe('app/ação file.ts'), true);
});

test('nothing behind a link of a folder on the way is a file of the copy', async () => {
  const repo = changing();
  const outside = `${repo.root}-outside`;
  for (const folder of [outside, join(repo.root, 'own')]) {
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'file.txt'), 'four');
  }
  link(outside, join(repo.root, 'own/link'));
  assert.equal(await plainSize(repo.root, 'own/file.txt'), 4);
  assert.equal(await plainSize(repo.root, 'own/gone.txt'), 0);
  assert.equal(await plainSize(repo.root, 'own/link/file.txt'), null);
  assert.equal(await plainSize(repo.root, 'own'), null);
});

test('only regular files of the index and the tree are taken, and only the exact name', () => {
  for (const record of ['040000 tree a 1\tcache', '120000 blob a 1\tlink', '100644 tree a 1\twrong']) assert.equal(entry(Buffer.from(record), 'tree'), null);
  assert.equal(entry(Buffer.from('100644 a 1\tconflict'), 'index')?.path, 'conflict', 'a file in conflict is still a changed file');
  assert.equal(exactFile(Buffer.from('100644 blob a 1\tcache/auth.json\0'), 'cache', 'tree'), false);
  assert.equal(exactFile(Buffer.from('100644 blob a 1\tcache-old\0'), 'cache', 'tree'), true);
});

test('new files are counted as added, and only a listed file has a patch', async () => {
  const repo = changing({ others: ['new file.txt', 'image.bin', '../outside', '.codex/auth.json'] });
  writeFileSync(join(repo.root, 'new file.txt'), 'one\ntwo');
  writeFileSync(join(repo.root, 'image.bin'), '\0data');
  const files = await repo.list();
  assert.deepEqual(files.map(({ path, added, removed, binary, countsKnown }) => [path, added, removed, binary, countsKnown]), [['image.bin', 0, 0, true, false], ['new file.txt', 2, 0, false, true]]);
  assert.equal((await repo.patchOf('new file.txt')).text, '--- /dev/null\n+++ b/new file.txt\n@@ -0,0 +1,2 @@\n+one\n+two\n\\ No newline at end of file\n');
  assert.deepEqual(await repo.patchOf('missing.txt'), { text: '', tooLarge: false, binary: false, error: 'error.changes.read' });
  assert.equal(repo.ran('diff').length, 0);
});

test('a tracked patch is read only when asked, is capped, and leaves no snapshot behind', async () => {
  const repo = changing({ stats: ['2\t1\tapp/with spaces.rs', '-\t-\timage.png'], patch: '@@ -1 +1,2 @@\n-old\n+new\n+second\n' });
  writeFileSync(join(repo.root, 'image.png'), '\0binary');
  const files = await repo.list();
  assert.deepEqual([files[0]?.added, files[0]?.removed], [2, 1]);
  assert.equal(snapshots(repo).length, 0, 'listing reads no patches');
  assert.match((await repo.patchOf('app/with spaces.rs')).text, /-old\n\+new/);
  assert.equal((await repo.patchOf('image.png')).binary, true);
  repo.patch = Buffer.alloc(PATCH_BYTES + 1, 'x');
  assert.deepEqual(await repo.patchOf('app/with spaces.rs'), { text: '', tooLarge: true, binary: false, error: null });
  repo.patch = '+line\n'.repeat(4001);
  assert.equal((await repo.patchOf('app/with spaces.rs')).tooLarge, true);
  assert.ok(snapshots(repo).length === 3 && snapshots(repo).every(({ cwd }) => !existsSync(cwd)));
});

test('a new file past the cap has no partial patch, and one cut inside a character is large, not binary', async () => {
  for (const text of ['x'.repeat(PATCH_BYTES + 10), `${'a'.repeat(PATCH_BYTES)}éx`]) {
    const repo = changing({ others: ['large.txt'] });
    writeFileSync(join(repo.root, 'large.txt'), text);
    const [file] = await repo.list();
    assert.deepEqual([file?.binary, file?.countsKnown, file?.tooLarge], [false, false, true]);
    assert.deepEqual(await repo.patchOf('large.txt'), { text: '', tooLarge: true, binary: false, error: null });
  }
});

test('once the bytes to count are spent the other files stay on the list, uncounted', async () => {
  const names = Array.from({ length: 11 }, (_, i) => `${String(i).padStart(2, '0')}.txt`);
  const repo = changing({ others: [...names, 'last.txt'] });
  for (const name of names) writeFileSync(join(repo.root, name), Buffer.alloc(PATCH_BYTES, 'x'));
  writeFileSync(join(repo.root, 'last.txt'), 'small\n');
  const files = await repo.list();
  assert.equal(files.length, 12);
  assert.ok(files.slice(0, 10).every((file) => file.countsKnown && file.added === 1));
  assert.ok(files.slice(10).every((file) => !file.countsKnown && !file.binary));
  assert.deepEqual([files[11]?.path, files[11]?.tooLarge], ['last.txt', false], 'a spent budget does not make a small file too large');
  assert.match((await repo.patchOf('last.txt')).text, /\+small/);
});

test('a copy whose base is nowhere is compared with what is saved', async () => {
  const repo = changing({ noBase: true, stats: ['1\t0\tchanged.txt'] });
  assert.equal((await repo.list()).length, 1);
  assert.ok(repo.ran('diff').every((args) => args.includes(HEAD)));
});

test('protected tracked files are left out before git can read them', async () => {
  const repo = changing({
    tracked: ['safe.txt', '.codex/auth.json', '.env'], baseNames: ['deleted.txt', '.claude/.credentials.json'], stats: ['1\t0\tsafe.txt', '0\t2\tdeleted.txt', '20\t10\t.codex/auth.json'],
  });
  assert.deepEqual(pathsOf(await repo.list()), ['deleted.txt', 'safe.txt']);
  assert.ok(repo.ran('diff').every((args) => args.slice(9).every((path) => ['deleted.txt', 'safe.txt'].includes(path))));
});

test('many names are split below what a Windows command line takes', async () => {
  const repo = changing({ stats: Array.from({ length: 200 }, (_, i) => `1\t0\tfile${String(i).padStart(3, '0')}-${'a'.repeat(100)}.txt`) });
  assert.equal((await repo.list()).length, 200);
  const diffs = repo.ran('diff');
  assert.ok(diffs.length > 1 && diffs.every((args) => args.slice(9).reduce((sum, path) => sum + 2 * path.length + 4, 0) <= 12 * 1024));
});

test('nothing is read through a link to another folder', async () => {
  const outside = folder();
  writeFileSync(join(outside, 'secret'), 'private');
  const repo = changing({ others: ['escape/secret'], stats: ['1\t0\tescape/secret'] });
  link(outside, join(repo.root, 'escape'));
  assert.deepEqual(await repo.list(), []);
  assert.equal((await repo.patchOf('escape/secret')).error, 'error.changes.read');
  assert.equal(repo.ran('diff').length, 0);
});

test('a file that became a folder, or the other way round, never selects what is below it', async () => {
  for (const [baseNames, tracked, onDisk] of [[['cache'], ['cache/auth.json'], true], [['cache/auth.json'], ['cache'], false], [['cache'], ['cache/auth.json'], false]] as const) {
    const repo = changing({ baseNames: [...baseNames], tracked: [...tracked], stats: ['0\t1\tcache', '1\t0\tcache/auth.json'], patch: '+private credential content\n' });
    if (onDisk) mkdirSync(join(repo.root, 'cache'));
    assert.deepEqual(await repo.list(), []);
    assert.equal((await repo.patchOf('cache')).text, '');
    assert.equal(repo.ran('diff').length, 0);
  }
});

test('a file replaced by a folder after it was looked at is refused when opened', async () => {
  const repo = changing({ stats: ['1\t1\tcache'], patch: '+private credential content\n' });
  const file = join(repo.root, 'cache');
  writeFileSync(file, 'plain\n');
  repo.afterTree = () => {
    rmSync(file);
    mkdirSync(file);
    writeFileSync(join(file, 'auth.json'), 'private');
  };
  assert.deepEqual(await repo.patchOf('cache'), { text: '', tooLarge: false, binary: false, error: 'error.changes.read' });
  assert.equal(snapshots(repo).length, 0);
});

test('a file too large on the disk or in the tree is listed without reading it', async () => {
  for (const onDisk of [false, true]) {
    const repo = changing({ tracked: ['large.txt'], baseNames: ['large.txt'], stats: ['1\t1\tlarge.txt'], baseSizes: onDisk ? {} : { 'large.txt': FILE_BYTES + 1 } });
    if (onDisk) {
      writeFileSync(join(repo.root, 'large.txt'), '');
      truncateSync(join(repo.root, 'large.txt'), FILE_BYTES + 1);
    }
    const files = await repo.list();
    assert.deepEqual(files.map((file) => [file.tooLarge, file.countsKnown]), [[true, false]]);
    assert.deepEqual(await repo.patchOf('large.txt'), { text: '', tooLarge: true, binary: false, error: null });
    assert.equal(repo.ran('diff').length, 0);
  }
});

test('a file that grew after it was looked at is still capped', async () => {
  const repo = changing({ stats: ['1\t1\tlarge.txt'] });
  writeFileSync(join(repo.root, 'large.txt'), 'small\n');
  repo.afterTree = () => truncateSync(join(repo.root, 'large.txt'), FILE_BYTES + 1);
  assert.equal((await repo.patchOf('large.txt')).tooLarge, true);
  assert.equal(snapshots(repo).length, 0);
});

test('a list past the caps on files or bytes goes on page by page and loses no name', async () => {
  for (const [total, prefix] of [[2101, ''], [1950, `${Array(15).fill('a'.repeat(75)).join('/')}/`]] as const) {
    const repo = changing({ stats: Array.from({ length: total }, (_, i) => `1\t0\t${prefix}file${String(i).padStart(5, '0')}.txt`) });
    const found = new Set<string>();
    let pages = 0;
    for (let cursor: string | undefined; ; pages++) {
      const page = await pageOf(repo, cursor);
      if (pages === 0) assert.ok(page.incomplete && page.files.length > 0);
      for (const { path } of page.files) found.add(path);
      if (!page.incomplete) {
        assert.equal(page.next, null);
        break;
      }
      assert.ok(page.next && page.next !== cursor && pages <= total, 'every page goes further');
      cursor = page.next;
    }
    assert.equal(found.size, total);
    assert.ok(pages >= 1);
  }
});

test('after a batch that failed the next page starts where the last good one ended', async () => {
  const repo = changing({ stats: Array.from({ length: 200 }, (_, i) => `1\t0\tfile${String(i).padStart(3, '0')}-${'a'.repeat(100)}.txt`), failStatsAt: 2 });
  const first = await pageOf(repo);
  assert.ok(first.incomplete && first.files.length > 0 && first.next && first.next !== '0:0');
  const second = await pageOf(repo, first.next);
  assert.equal(second.incomplete, false);
  assert.equal(new Set([...pathsOf(first.files), ...pathsOf(second.files)]).size, 200);
  assert.equal(first.files.length + second.files.length, 200, 'no file twice');
});

test('a large file git knows was not touched is left out without reading it', async () => {
  const repo = changing({ tracked: ['large.txt'], baseNames: ['large.txt'], baseSizes: { 'large.txt': FILE_BYTES + 1 }, indexPath: 'index' });
  const file = join(repo.root, 'large.txt');
  writeFileSync(file, '');
  truncateSync(file, FILE_BYTES + 1);
  const own = statSync(file, { bigint: true });
  const time = (ns: bigint): string => `${ns / 1_000_000_000n}:${ns % 1_000_000_000n}`;
  const [ctime, dev, ino, uid, gid] = WINDOWS ? [own.birthtimeNs, 0n, 0n, 0n, 0n] : [own.ctimeNs, BigInt.asUintN(32, own.dev), BigInt.asUintN(32, own.ino), own.uid, own.gid];
  repo.debug = `100644 ${HEAD} 0\tlarge.txt\0  ctime: ${time(ctime)}\n  mtime: ${time(own.mtimeNs)}\n  dev: ${dev}\tino: ${ino}\n  uid: ${uid}\tgid: ${gid}\n  size: ${own.size}\tflags: 0\n`;
  writeFileSync(join(repo.root, 'index'), '');
  const later = new Date(Date.now() + 5000);
  utimesSync(join(repo.root, 'index'), later, later);
  assert.deepEqual(await pageOf(repo), { files: [], incomplete: false, next: null }, 'an untouched large file must not invent a change');
  assert.equal(repo.ran('diff').length, 0);
  truncateSync(file, FILE_BYTES + 2);
  assert.deepEqual((await pageOf(repo)).files.map(({ tooLarge }) => tooLarge), [true]);
});

test('a small file left uncounted can still be opened', async () => {
  const repo = changing({ stats: ['1\t1\tfirst.txt', '1\t1\tsecond.txt'], patch: '@@ -1 +1 @@\n-old\n+new\n' });
  for (const name of ['first.txt', 'second.txt']) writeFileSync(join(repo.root, name), Buffer.alloc(3 * 1024 * 1024, 'x'));
  const second = (await repo.list()).find(({ path }) => path === 'second.txt');
  assert.deepEqual([second?.countsKnown, second?.tooLarge], [false, false]);
  assert.match((await repo.patchOf('second.txt')).text, /\+new/);
});

test('git compares private snapshots, even when the folder is swapped just before it opens them', async () => {
  const outside = folder();
  writeFileSync(join(outside, 'report.txt'), 'private outside\n');
  const repo = changing({
    tracked: ['notes/report.txt'], baseNames: ['notes/report.txt'], blob: 'base\n', patch: 'diff --git a/before b/after\n--- a/before\n+++ b/after\n@@ -1 +1 @@\n-base\n+inside\n',
  });
  mkdirSync(join(repo.root, 'notes'));
  writeFileSync(join(repo.root, 'notes/report.txt'), 'inside\n');
  repo.beforePatch = (call) => {
    renameSync(join(repo.root, 'notes'), join(repo.root, 'moved'));
    link(outside, join(repo.root, 'notes'));
    assert.deepEqual(['before', 'after'].map((name) => readFileSync(join(call.cwd, name), 'utf8')), ['base\n', 'inside\n']);
    assert.ok(!call.args.some((arg) => arg.includes('report.txt')));
  };
  assert.deepEqual(await repo.patchOf('notes/report.txt'), { text: '--- a/notes/report.txt\n+++ b/notes/report.txt\n@@ -1 +1 @@\n-base\n+inside\n', tooLarge: false, binary: false, error: null });
  assert.equal(repo.beforePatch, null);
  assert.deepEqual(repo.ran('cat-file'), [['cat-file', 'blob', `${FROM}:notes/report.txt`]]);
  assert.ok(snapshots(repo).every(({ cwd }) => !existsSync(cwd)));
});

test('a read that failed is an error, not an empty patch, and leaves no snapshot', async () => {
  for (const failBlob of [false, true]) {
    const repo = changing({ tracked: ['report.txt'], baseNames: ['report.txt'], failBlob, failPatch: !failBlob });
    writeFileSync(join(repo.root, 'report.txt'), 'current\n');
    assert.deepEqual(await repo.patchOf('report.txt'), { text: '', tooLarge: false, binary: false, error: 'error.changes.read' });
    assert.equal(snapshots(repo).length, failBlob ? 0 : 1);
    assert.ok(snapshots(repo).every(({ cwd }) => !existsSync(cwd)));
  }
});

test('a tracked file no longer there is a deletion, and an empty comparison is a success', async () => {
  const repo = changing({ baseNames: ['gone.txt'], blob: 'old\n', patch: '@@ -1 +0,0 @@\n-old\n' });
  repo.beforePatch = (call) => assert.equal(readFileSync(join(call.cwd, 'after'), 'utf8'), '');
  const gone = await repo.patchOf('gone.txt');
  assert.ok(gone.error === null && gone.text.startsWith('--- a/gone.txt\n+++ /dev/null\n'));
  repo.patch = '';
  assert.deepEqual(await repo.patchOf('gone.txt'), { text: '', tooLarge: false, binary: false, error: null });
});

test('CRLF files keep the repository’s own line-ending rules, and the base is never changed', async (t: TestContext) => {
  for (const [autocrlf, text, eol, indexedCrlf, expected] of [
    ['true', 'unspecified', 'unspecified', false, 'after !text'], ['input', 'unspecified', 'unspecified', false, 'after !text'], ['false', 'set', 'crlf', false, 'after text eol=crlf'],
    ['true', 'unset', 'crlf', false, 'after -text eol=crlf'], ['true', 'auto', 'lf', false, 'after text=auto eol=lf'], ['true', 'unspecified', 'unspecified', true, 'after -text'],
    ['true', 'auto', 'crlf', true, 'after -text'],
  ] as const) {
    await t.test(`${autocrlf} ${text} ${eol} ${indexedCrlf}`, async () => {
      const repo = changing({
        tracked: ['report.txt'], baseNames: ['report.txt'], blob: 'a\nb\nc\n', indexedBlob: indexedCrlf ? 'a\r\nb\r\nc\r\n' : 'a\nb\nc\n', autocrlf, attrs: [text, eol],
        patch: '@@ -1,3 +1,3 @@\n a\n-b\n+B\n c\n',
      });
      writeFileSync(join(repo.root, 'report.txt'), 'a\r\nB\r\nc\r\n');
      repo.beforePatch = (call) => {
        assert.ok(call.args.includes(`core.autocrlf=${autocrlf}`) && call.args.includes(`core.attributesFile=${join(call.cwd, 'attributes')}`));
        assert.deepEqual(['attributes', 'before', 'after'].map((name) => readFileSync(join(call.cwd, name), 'utf8')), [`before -text\n${expected}\n`, 'a\nb\nc\n', 'a\r\nB\r\nc\r\n']);
      };
      const shown = await repo.patchOf('report.txt');
      assert.ok(shown.error === null && shown.text.includes('-b\n+B\n'));
      assert.equal(repo.beforePatch, null);
    });
  }
});
