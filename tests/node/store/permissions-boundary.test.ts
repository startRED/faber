import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planBoundary, planPaths, planProbe, type Boundary, type Demand } from '../../../src/store/permissions/boundary.ts';
import { unified } from '../../../src/store/permissions/places.ts';
import { folder, make, put, windows } from './permissions_support.ts';
import path from 'node:path';

const judge = (root: string, tool: string, input: unknown, more: Partial<Boundary> = {}): Demand =>
  planBoundary({ root, cwd: root, data: [], credentials: [], inCopy: false, tool, input, throughLink: false, ...more });
const RANK = { small: 0, normal: 1, risky: 2 };
const never = (): never => assert.fail('the disk was asked');

test('the roots of the disk stay absolute', () => {
  for (const [root, outside] of [['/project', '/'], ['C:/project', 'C:/'], ['C:/project', 'C:/sub/..']] as const) {
    assert.notEqual(judge(root, 'Read', { file_path: outside })[0], 'small');
    assert.notEqual(judge(root, 'Bash', { command: `ls ${outside}` })[0], 'small');
  }
  for (const root of ['/', 'C:/']) assert.equal(judge(root, 'Read', { file_path: 'file.txt' })[0], 'small');
});

test('after a double dash what looks like an option is an operand', () => {
  const input = { command: 'cat -- -n' };
  assert.deepEqual(judge('C:/project', 'Bash', input, { credentials: ['C:/project/-n'] }), ['risky', 'credentials']);
  assert.equal(planProbe('C:/project', 'Bash', input, (at) => (at.endsWith('-n') ? 'risky' : 'small'))[0], 'risky');
  assert.deepEqual(planPaths('C:/project', 'Bash', { command: 'cat -n -- -n --force --' }), ['C:/project', '-n', '--force', '--']);
});

test('the folders above a worktree are not credentials of the project', () => {
  const root = 'C:/me/.claude/worktrees/project';
  for (const file of ['src/plain.rs', '.env.example']) assert.deepEqual(judge(root, 'Read', { file_path: file }), ['small', null]);
  for (const file of ['.claude/settings.json', '.env', 'nested/auth.json']) assert.deepEqual(judge(root, 'Read', { file_path: file }), ['risky', 'credentials']);
});

test('deleting a folder is risky, and deleting one file keeps the rules of its path', windows, (t) => {
  const dir = folder(t);
  const root = unified(dir);
  make(dir, 'src/.git');
  put(path.join(dir, 'src/.env'));
  put(path.join(dir, 'plain.txt'));
  const cases: [string, unknown, 'risky' | 'small'][] = [
    ['Bash', { command: 'rm -r src' }, 'risky'], ['Bash', { command: 'rm -rf src' }, 'risky'], ['Bash', { command: 'rm -- src' }, 'risky'],
    ['Bash', { command: 'rmdir src' }, 'risky'], ['PowerShell', { command: 'Remove-Item -Recurse src' }, 'risky'],
    ['PowerShell', { command: 'Remove-Item -LiteralPath src' }, 'risky'], ['file', [{ path: 'src', kind: 'delete' }], 'risky'],
    ['fileChange', { changes: [{ path: 'src', kind: { type: 'delete' } }] }, 'risky'], ['Bash', { command: 'rm -- plain.txt' }, 'small'],
    ['file', [{ path: 'plain.txt', kind: 'delete' }], 'small'],
  ];
  for (const [tool, input, expected] of cases) {
    const pure = judge(root, tool, input, { inCopy: true });
    const probe = planProbe(root, tool, input, (at) => {
      assert.ok(!/src.(\.git|\.env)$/.test(at), 'the contents of the folder were probed');
      return 'small';
    });
    assert.equal(RANK[pure[0]] > RANK[probe[0]] ? pure[0] : probe[0], expected, JSON.stringify(input));
    if (expected === 'risky') assert.deepEqual(probe, ['risky', 'unknown']);
  }
});

test('the network and too much work are refused before the disk is asked', () => {
  for (const input of [
    { file_path: '//attacker/share/x' }, { file_path: '\\attacker\\s' }, { cwd: '//attacker/share', file_path: 'x' }, { cwd: '\\attacker\\s', file_path: 'x' },
    { file_path: '\\\\.\\pipe\\remote' }, { file_path: 'a/'.repeat(65) },
  ]) assert.equal(planProbe('C:/project', 'Read', input, never)[0], 'risky', JSON.stringify(input));
  for (const tool of ['Bash', 'command']) assert.equal(planProbe('C:/project', tool, { command: `cat ${'x '.repeat(8_000)}` }, never)[0], 'risky');
  let probes = 0;
  assert.deepEqual(planProbe('/project', 'Bash', { command: `cat ${'x '.repeat(63)}` }, () => (probes++, 'small')), ['risky', 'outside']);
  assert.equal(probes, 64);
  assert.deepEqual(planProbe('/project', 'Read', { file_path: 'new.txt' }, () => 'missing'), ['small', null]);
  assert.deepEqual(planProbe('/project', 'Read', { file_path: 'new.txt' }, () => 'failed'), ['risky', 'unknown']);
  assert.deepEqual(planProbe('/project', 'Read', { file_path: 'new.txt' }, () => 'normal'), ['normal', 'unknown']);
  const asked: string[] = [];
  planProbe('C:/project', 'Read', { file_path: 'a/../b' }, (at) => (asked.push(at), 'small'));
  assert.deepEqual(asked.slice(-2), ['C:\\project\\a', 'C:\\project\\b'].map((at) => (process.platform === 'win32' ? at : at.replaceAll('\\', '/'))));
});

test('deleting the copy itself or its repository is risky', () => {
  const copy = { inCopy: true };
  for (const command of ['rm -rf .', 'rm -rf /project', 'rm -rf sub/..', 'rm -rf .git', 'rm .git/config']) {
    assert.equal(judge('/project', 'Bash', { command }, copy)[0], 'risky', command);
  }
  for (const at of ['.', '/project', 'sub/..', '.git', '.git/config']) assert.equal(judge('/project', 'file', [{ path: at, kind: 'delete' }], copy)[0], 'risky', at);
  assert.deepEqual(judge('/project', 'Bash', { command: 'rm -rf src' }, copy), ['small', null]);
  assert.deepEqual(judge('/project', 'Bash', { command: 'rm -rf src' }), ['risky', 'delete'], 'outside a copy nothing brings it back');
});

test('repository metadata and commands that read it are risky', () => {
  for (const name of ['config', 'hooks/pre-commit', 'info/attributes']) assert.equal(judge('/project', 'Write', { file_path: `.git/${name}` }, { inCopy: true })[0], 'risky');
  assert.equal(judge('/project', 'file', [{ path: '.git/x', kind: 'update' }], { inCopy: true })[0], 'risky');
  for (const command of ['git status', 'git diff', 'git log', 'git show', 'git ls-files', 'git --no-pager diff --no-ext-diff']) {
    assert.deepEqual(judge('/project', 'Bash', { command }), ['risky', 'unknown'], command);
  }
});

test('an alias Windows reads another way is risky on every platform', () => {
  for (const at of [
    'D:secret.txt', 'env:GH_TOKEN', 'temp:/x', 'HKCU:/Software', 'C:/project/file:stream', '\\\\localhost\\C$\\data\\x', '/data/x', 'local/.. /outside', 'C:Users/../notes',
    'FileSystem::C:/outside/x', 'Microsoft.PowerShell.Core\\FileSystem::C:/outside/x', '/c/outside/x', '/cygdrive/c/outside/x', 'FABER~1/x', 'CLAUDE~1/x', 'C:/data. /x',
    'C:/data./x', 'C:/data /x', 'C:/data./../data /x', '.CLAUDE./x',
  ]) assert.equal(judge('C:/project', 'Read', { file_path: at }, { data: ['C:/data'] })[0], 'risky', at);
  assert.deepEqual(judge('C:/project', 'Read', { file_path: 'C:/data/x' }, { data: ['\\\\?\\C:\\data'] }), ['risky', 'data']);
  assert.deepEqual(judge('C:/project', 'Read', { file_path: '\\\\?\\C:\\data\\x' }, { data: ['C:/data'] }), ['risky', 'data']);
});

test('on Unix a backslash is a letter of a name', { skip: process.platform === 'win32' }, () => {
  assert.equal(judge('/tmp/project', 'command', { cwd: '/tmp/outside\\../project', command: 'cat report.txt' })[0], 'risky');
  assert.equal(judge('/tmp/project', 'Write', { file_path: '../outside\\../project/report.txt' })[0], 'risky');
  assert.equal(judge('/project/work.', 'Read', { file_path: '/project/work/x' })[0], 'normal');
});

test('a link on the way and a pattern never stay small', () => {
  for (const [tool, input] of [['Write', { file_path: 'link/new.txt' }], ['Bash', { command: 'rm -rf link/victim' }]] as const) {
    assert.deepEqual(judge('/project', tool, input, { inCopy: true, throughLink: true }), ['risky', 'outside']);
    assert.equal(judge('/project', tool, input, { inCopy: true })[0], 'small');
  }
  for (const input of [{ path: '.', pattern: '../../**' }, { pattern: '../../**' }, { path: '..', pattern: '**' }, { path: 'src*', pattern: '*.rs' }]) {
    assert.equal(judge('/project', 'Glob', input)[0], 'risky');
  }
});

test('a command or a change nobody can read is risky, and says why', () => {
  const why = (tool: string, input: unknown): Demand => judge('/project', tool, input);
  for (const command of ['cat a; cat b', 'node x', 'cat -x a', "cat 'a", 'cat a\\b', '']) assert.deepEqual(why('Bash', { command }), ['risky', 'unknown'], command);
  for (const command of ['git push', 'gh release create', 'npm publish', 'curl x.com', 'scp a b', 'git reset --hard']) assert.deepEqual(why('Bash', { command }), ['risky', 'publish'], command);
  assert.deepEqual(why('command', 'cat a'), ['small', null], 'the request may be the command itself');
  assert.deepEqual(why('Bash', { command: 'cat ../x' }), ['normal', 'outside']);
  assert.deepEqual(why('Bash', { command: 'cat ~/x' }), ['risky', 'outside']);
  assert.deepEqual(why('PowerShell', { command: 'ls -l' }), ['risky', 'unknown'], 'an alias with other options');
  for (const input of [[], {}, [{ path: 'a', kind: 'rename' }], [{ kind: 'add' }], [{ path: 'a', kind: { type: 'update', movePath: null } }], { changes: null }]) {
    assert.deepEqual(why('file', input), ['risky', 'unknown'], JSON.stringify(input));
  }
  assert.deepEqual(why('file', { changes: [{ path: 'a', kind: 'add' }, { path: '../b', kind: 'update' }] }), ['normal', 'outside']);
  for (const [tool, input] of [['WebFetch', {}], ['Read', {}], ['Write', { file_path: 3 }]] as const) assert.deepEqual(why(tool, input), ['risky', 'unknown']);
  assert.deepEqual(why('Grep', {}), ['small', null]);
});
