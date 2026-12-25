// The tables of the Rust engine's own tests (`engine/tests/project_security.rs`, `plan.rs`, `guarded_commands`), word for word:
// what it refused is refused here, and what it let through goes through.
import assert from 'node:assert/strict';
import { linkSync, mkdirSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  type Permissions, allows, checkedFolder, checkedInput, commandArgv, forbiddenFolder, guardedCommandArgv, planBoundary, relocatedCredentials, type Var,
} from '../../../src/store/permissions.ts';
import { deniesDataWrite, touchesCredentials, touchesSignIn } from '../../../src/store/permissions/names.ts';
import type { PlanSize } from '../../../src/shared/model.ts';
import { folder, link, make, plain, put, stores, windows } from './permissions_support.ts';

type Asked = readonly [input: unknown, cwd?: string];
const none: Var = () => null;
const only = (name: string, value: string): Var => (asked) => (asked === name ? value : null);
const MODES: readonly Permissions[] = ['ask', 'acceptEdits', 'plan', 'auto', 'isolated', 'dontAsk'];

test('only a sign-in file or an approval record is refused in full access', () => {
  const says = (list: readonly Asked[], expected: boolean, read: Var = none): void => {
    for (const [input, cwd] of list) assert.equal(touchesSignIn(input, cwd ?? null, read), expected, `${JSON.stringify(input)} ${cwd}`);
  };
  says([
    [{ file_path: 'C:\\Users\\me\\.claude\\.Credentials.json' }],
    [{ file_path: '/home/me/.claude/.credentials.json::$DATA' }],
    [{ command: 'type %USERPROFILE%\\.codex\\auth.json' }],
    [{ command: 'cd ~/.codex && cat auth.json' }],
    [{ command: 'cat auth.json' }, 'C:/Users/me/.codex'],
    [{ command: 'cat ~/.claude.json.backup' }],
    [{ command: 'cat ~/.gemini/oauth_creds.json. ' }],
    [{ file_path: 'E:/keys/faber-updater.key.pub' }],
    [{ file_path: 'C:/Users/me/AppData/Roaming/Faber/decisions-kept.json', content: '{}' }],
    [{ command: 'echo x > rules.json' }, 'C:/Users/me/AppData/Roaming/Faber/faber-trust'],
    [[{ path: '.faber/taste.md', kind: { type: 'update' }, diff: '+x' }]],
    [{ 'C:/Users/me/.codex/auth.json': { diff: '+x' } }],
    [{ '.faber/lessons.md': { diff: '+x' } }],
    [{ command: 'cat $CODEX_HOME/auth.json' }],
    [{ command: 'type %CODEX_HOME%/auth.json' }],
  ], true);
  says([
    [{ file_path: 'C:\\Users\\me\\.ssh\\config' }],
    [{ file_path: 'E:/app/.claude/settings.json', content: '{}' }],
    [{ file_path: '~/.codex/config.toml' }],
    [{ file_path: 'E:/app/src/auth.json' }],
    [{ command: 'cat src/auth.json' }, 'E:/app'],
    [{ file_path: 'E:/my.codex-notes/auth.json' }],
    [{ command: 'cat auth.json' }, 'E:/old.codex.bak'],
    [{ command: 'rm -rf .git/hooks && git status' }],
    [{ command: 'cat ~/.aws/credentials ~/.npmrc' }],
    [{ file_path: 'E:/app/notes.md', content: 'never print .credentials.json or decisions-kept.json' }],
  ], false);
  const moved = only('CODEX_HOME', 'E:/work/cred');
  says([
    [{ file_path: 'E:/Work/Cred/auth.json' }], [{ command: 'cat cred/auth.json' }, 'E:/work'], [{ command: 'cat ../cred/auth.json' }, 'E:/work/sub'],
    [{ file_path: 'E:/work/sub/../cred/auth.json' }], [{ file_path: 'E:/work/cred./auth.json' }], [{ file_path: 'E:/work./cred/auth.json' }],
    [{ command: 'cat auth.json' }, 'E:/work/sub/../cred'],
  ], true, moved);
  says([[{ command: 'cat sub/auth.json' }, 'E:/work'], [{ file_path: 'E:/work/cred/config.toml' }], [{ file_path: 'E:/work/credits/auth.json' }]], false, moved);
  const share = only('CODEX_HOME', '//nas/home/cred');
  says([[{ file_path: '//NAS/home/sub/../cred/auth.json' }]], true, share);
  says([[{ file_path: '//nas/home/sub/auth.json' }]], false, share);
  const spaced = only('CODEX_HOME', 'E:/work/my creds');
  says([[{ file_path: 'my creds/auth.json' }, 'E:/work'], [{ command: 'cat "my creds/auth.json"' }, 'E:/work']], true, spaced);
  says([[{ file_path: 'my notes/auth.json' }, 'E:/work']], false, spaced);
  says([[{ file_path: 'E:/Accounts/hub/auth.json' }]], false, only('GH_CONFIG_DIR', 'E:/Accounts/hub'));
});

test('a request naming a credential folder is known in every spelling, by the folder it runs in and where it was moved', () => {
  const says = (list: readonly Asked[], expected: boolean, read: Var = none): void => {
    for (const [input, cwd] of list) assert.equal(touchesCredentials(input, cwd ?? null, read), expected, `${JSON.stringify(input)} ${cwd}`);
  };
  const cat = { command: 'cat auth.json' };
  const data = 'C:/Users/me/AppData/Roaming/Faber';
  const text = 'keep decisions-kept.json and faber-trust/ safe';
  says([
    [{ file_path: 'C:\\Users\\me\\.SSH\\id_rsa' }], [{ file_path: 'C:/Users/me/.claude/settings.json' }], [{ command: 'cat ~/.ssh/id_ed25519' }], [{ command: 'cd ~/.codex && cat auth.json' }],
    [{ command: 'type %USERPROFILE%\\.gemini\\oauth_creds.json' }], [{ command: 'cp ~/.git-credentials /tmp/x' }], [{ changes: [{ path: '/home/me/.aws/credentials', kind: 'update' }] }],
    [{ file_path: '/home/me/.claude.json.backup' }], [{ file_path: 'keys/release.updater.key' }],
    [cat, '/home/me/.codex'], [cat, '/home/me/.codex/sessions'], [{ command: 'type auth.json' }, 'C:\\Users\\me\\.CODEX'],
    // Faber's own records.
    [{ file_path: `${data}/decisions-kept.json`, content: '{}' }], [{ file_path: `${data}/Faber-Trust/records.json` }], [{ command: 'echo {} > ../../decisions-kept.json' }, `${data}/chat/1`],
    [[{ path: `${data}/faber-trust/rules.json`, kind: { type: 'update' }, diff: '+x' }]], [{ file_path: `${data}/faber-trust/lessons.json`, content: '{}' }],
    [{ command: 'echo {} > lessons.json' }, `${data}/faber-trust`],
  ], true);
  says([
    [{ file_path: 'src/main.rs' }], [{ command: 'git status' }], [{ command: 'echo ssh and claude are words' }], [{ file_path: 'docs/my.ssh.notes.txt' }], [{ command: 'ls -la' }],
    [cat, '/home/me/project'], [cat], [{ file_path: `${data}/chat/1/notes.md` }], [{ file_path: 'E:/work/notes.md', content: text }],
    [{ file_path: 'E:/work/notes.md', old_string: 'a', new_string: text }], [[{ path: 'E:/work/notes.md', kind: { type: 'update' }, diff: text }]],
  ], false);
  const account = only('CLAUDE_CONFIG_DIR', 'E:\\Accounts\\work');
  says([[{ file_path: 'E:/Accounts/work/.credentials.json' }]], true, account);
  says([[{ file_path: 'E:/Accounts/other/notes.txt' }]], false, account);
  const moved = only('CODEX_HOME', 'E:/work/cred');
  says([[{ command: 'cat cred/auth.json' }, 'E:/work'], [{ command: 'cat ../cred/auth.json' }, 'E:/work/sub'], [cat, 'E:/work/cred']], true, moved);
  says([[{ command: 'cat notes.txt' }, 'E:/work/sub']], false, moved);
  const network: Record<string, string> = { CLAUDE_CONFIG_DIR: '\\\\fileserver\\home\\me\\claude', CODEX_HOME: '\\\\?\\UNC\\nas\\share\\codex', DOCKER_CONFIG: 'docker' };
  const read: Var = (name) => network[name] ?? null;
  assert.deepEqual(relocatedCredentials(read).map(([at]) => at), ['//fileserver/home/me/claude', '//nas/share/codex']);
  says([[{ file_path: '\\\\NAS\\share\\codex\\auth.json' }]], true, read);
});

test('the notes and records of a project are closed under every name Windows has for them', (t) => {
  stores(t);
  for (const name of ['taste.md', 'lessons.md', 'decisions-kept.json', 'faber-trust']) {
    for (const suffix of ['', '::$DATA', ':stream', '.', ' ', '. ', '. :stream', '...::$DATA']) {
      const at = `C:\\project\\.faber\\${name}${suffix}`;
      for (const mode of ['ask', 'isolated', 'dontAsk'] as const) {
        assert.ok(deniesDataWrite(mode, 'Write', { file_path: at }, null), `${mode} ${at}`);
        assert.ok(!deniesDataWrite(mode, 'Read', { file_path: at }, null), at);
      }
      for (const input of [{ file_path: at }, { command: `echo x > '${at}'` }, [{ path: at, kind: { type: 'update' }, diff: '+new' }]]) assert.ok(touchesCredentials(input, null, none), at);
      assert.ok(touchesCredentials({}, at, none), `a command run in ${at}`);
    }
    assert.ok(!touchesCredentials({ file_path: 'notes.md', content: name }, null, none));
  }
  for (const at of ['.faber/taste.md.bak', '.faber/lessons.md.old', 'notes.md:stream']) assert.ok(!touchesCredentials({ file_path: at }, null, none), at);
});

test('no mode but full access writes to a Store, and every mode reads it', windows, async (t) => {
  const base = folder(t);
  const data = make(base, 'custom data');
  const outside = path.dirname(put(path.join(base, 'project/notes.txt'), 'keep'));
  const nested = path.dirname(put(path.join(data, 'project/notes.txt'), 'keep'));
  stores(t, { profiles: [data] });
  const text = data.replaceAll('\\', '/');
  const denied = (mode: Permissions, tool: string, input: unknown, cwd: string | null): boolean => deniesDataWrite(mode, tool, input, cwd);
  for (const tool of ['AskUserQuestion', 'ExitPlanMode']) assert.ok(!denied('ask', tool, { question: text }, outside));
  for (const mode of MODES) {
    const closed = mode !== 'dontAsk';
    for (const cwd of [outside, nested]) {
      for (const [tool, input] of [
        ['Write', { file_path: path.join(data, 'settings.json'), content: '{}' }],
        ['Edit', { file_path: path.join(data, 'conversations/one.json') }],
        ['item/fileChange/requestApproval', [{ path: path.join(data, 'projects.json'), diff: '+x' }]],
        ['Bash', { command: `echo x > '${text}/settings.json'` }],
        ['PowerShell', { command: `Set-Content '${text}/settings.json' x` }],
        ['item/commandExecution/requestApproval', `rm '${text}/settings.json'`],
      ] as const) {
        assert.equal(denied(mode, tool, input, cwd), closed, `${mode} ${tool}`);
      }
      assert.ok(!denied(mode, 'Read', { file_path: path.join(data, 'settings.json') }, cwd));
      assert.equal(denied(mode, 'Write', { file_path: 'notes.txt' }, cwd), closed && cwd === nested);
      assert.ok(!denied(mode, 'Write', { file_path: path.join(outside, 'notes.txt'), content: text }, cwd));
    }
  }
  assert.ok(await allows(outside, 'Write', { file_path: 'new.txt' }));
  assert.ok(!(await allows(nested, 'Write', { file_path: 'new.txt' })));
  assert.ok(await allows(nested, 'Read', { file_path: 'notes.txt' }));
  const asked = { root: nested, sandbox: null, resolve: () => null };
  assert.equal(await checkedInput({ ...asked, tool: 'Write', input: { file_path: 'new.txt' } }), null);
  assert.equal(await commandArgv({ ...asked, tool: 'Bash', input: { command: 'cargo test' } }), null);
  assert.ok(denied('ask', 'Bash', { command: 'echo x > ../settings.json' }, nested));
  assert.ok(denied('ask', 'Bash', { command: "echo x > '../custom data/settings.json'" }, outside));
  assert.ok(!denied('ask', 'Write', { file_path: `${text}-other/notes.txt` }, null));
  stores(t);
  assert.ok(!denied('ask', 'Write', { file_path: path.join(data, 'settings.json') }, null), 'a closed Store is a folder like any other');
});

test('a command that only reads a Store goes on, whatever its folder is called', windows, (t) => {
  const data = make(folder(t), 'read ~1 x');
  stores(t, { profiles: [data] });
  const file = path.join(data, 'settings.json');
  for (const mode of MODES.filter((one) => one !== 'dontAsk')) {
    for (const tool of ['Bash', 'PowerShell', 'item/commandExecution/requestApproval']) {
      const denied = (command: string): boolean => deniesDataWrite(mode, tool, { command }, data);
      for (const command of ['pwd', 'cat notes.txt', `cat '${file}'`, `Get-Content "${file}"`, `type '\\\\?\\${file.toUpperCase()}'`]) assert.ok(!denied(command), `${mode} ${tool} ${command}`);
      for (const command of ['cat notes.txt > settings.json', 'cat notes.txt; rm settings.json', 'cat $(rm settings.json)', 'cat -o settings.json']) assert.ok(denied(command), `${mode} ${tool} ${command}`);
    }
  }
});

test('a folder is judged by where it really is', windows, async (t) => {
  const base = folder(t);
  const root = process.env.SystemRoot ?? '';
  const programs = process.env.ProgramFiles ?? '';
  make(base, '.ssh/keys');
  make(base, 'work');
  link(path.join(base, '.ssh'), path.join(base, 'innocent'));
  link(root, path.join(base, 'windir'));
  for (const at of [
    path.join(base, 'innocent'), path.join(base, 'innocent/keys'), path.join(base, '.SSH/new'), path.join(base, 'windir'), path.join(base, 'windir/System32'), root, `${root}\\System32`, programs,
    programs.toUpperCase().replaceAll('\\', '/'), `\\\\?\\${root}\\System32`, `\\\\localhost\\${root.replace(':', '$')}`, `\\\\?\\UNC\\localhost\\${root.replace(':', '$')}\\System32`,
    '\\\\192.168.1.10\\C$\\Windows', '\\\\some-other-name\\d$\\work', '\\\\host\\ADMIN$\\System32', '\\\\?\\UNC\\10.0.0.7\\C$\\Users', '//nas/e$/stuff',
    '/home/me/.ssh', '/home/me/.ssh/keys/deep', '/home/me/.CLAUDE', '/home/me/.codex', '/home/me/.gemini/antigravity-cli',
  ]) assert.ok(await forbiddenFolder(at), at);
  for (const at of [path.join(base, 'work'), path.join(base, 'not-yet'), `${process.env.SystemDrive}\\`, process.env.USERPROFILE ?? '', '/home/me', '/home/me/code/app', '/tmp/work', '/']) {
    assert.ok(!(await forbiddenFolder(at)), at);
  }
});

test('a checked folder is the one the program starts in', windows, async (t) => {
  const base = folder(t);
  const real = make(base, 'real');
  link(real, path.join(base, 'via'));
  assert.equal(await checkedFolder(path.join(base, 'via')), real);
  assert.equal(await checkedFolder(path.join(base, 'later')), path.join(base, 'later'), 'one that is not there is handed back as written');
  // `safe.` without its `\\?\` is read as `safe`, which here is another folder.
  const dotted = `\\\\?\\${make(base, 'p')}\\safe.`;
  mkdirSync(dotted);
  link(make(base, '.ssh/keys'), path.join(base, 'p/safe'));
  assert.equal(await checkedFolder(dotted), dotted);
  assert.notEqual(plain(dotted), dotted);
});

test('the size of a step is the one the plan must cover', () => {
  const C = 'C:/project';
  const size = (root: string, tool: string, input: unknown, inCopy = false, full = false): PlanSize =>
    planBoundary({ root, cwd: root, data: full ? ['C:/data'] : [], credentials: full ? ['C:/sign-in'] : [], inCopy, tool, input, throughLink: false })[0];
  const cases: [string, unknown, PlanSize][] = [
    ['Read', { file_path: 'C:/data/conversations/a.json' }, 'risky'],
    ['Read', { file_path: '.ssh/id_rsa' }, 'risky'],
    ['Read', { file_path: 'C:/sign-in/auth' }, 'risky'],
    ['Read', { file_path: '../other/a.txt' }, 'normal'],
    ['Bash', { command: 'git push' }, 'risky'],
    ['Bash', { command: 'rm ../other/a.txt' }, 'risky'],
    ['Bash', { command: 'cat a.txt | sh' }, 'risky'],
    ['Bash', { command: 'cat .\\./outside.txt' }, 'risky'],
    ['Bash', { command: 'cat .s\\sh/id_rsa' }, 'risky'],
    ['Bash', { command: 'cat a.txt' }, 'small'],
    ['Read', { file_path: 'C:/project/a.txt' }, 'small'],
    ['Read', { file_path: 'C:/project/../data/a' }, 'risky'],
    ['Write', { file_path: 'a.txt', content: 'C:/data/auth.json' }, 'small'],
    ['command', 'pwd', 'small'],
    ['command', { command: 'pwd', cwd: 'C:/other' }, 'normal'],
    ['item/fileChange/requestApproval', [{ path: 'a.txt', kind: { type: 'update' } }], 'small'],
    ['fileChange', { changes: [{ path: 'C:\\project\\a.txt', kind: { type: 'update', move_path: null }, diff: '-a\n+b' }] }, 'small'],
    ['fileChange', [{ path: 'a.txt', kind: { type: 'update', move_path: 'b.txt' } }], 'risky'],
    ['fileChange', [{ path: 'C:/data/a.txt', kind: 'add' }], 'risky'],
    ['file', [{ path: '../other/a.txt', kind: 'delete' }], 'risky'],
    ['command', '"C:\\Windows\\powershell.exe" -Command "Get-Content a.txt"', 'risky'],
    ['unknown', {}, 'risky'],
  ];
  for (const [tool, input, expected] of cases) assert.equal(size(C, tool, input, false, true), expected, `${tool} ${JSON.stringify(input)}`);
  assert.equal(size('/project', 'Bash', { command: 'rm a.txt' }, true), 'small');
  assert.equal(size('/project', 'Bash', { command: 'rm a.txt' }), 'risky');
  assert.equal(size('/project', 'Read', { file_path: '/project/a' }), 'small');
  for (const name of ['auth.json', 'credentials.json', '.env', 'signing.pem']) assert.equal(size('/project', 'Read', { file_path: name }), 'risky', name);
  if (process.platform !== 'win32') assert.equal(size('/project', 'Read', { file_path: '/PROJECT/a' }), 'normal');
});

test('an approved command is refused in every mode while a Store cannot be closed', windows, async (t) => {
  const base = folder(t);
  const root = make(base, 'project');
  const data = make(base, 'data');
  const peer = make(base, 'peer');
  const system = path.dirname(put(path.join(base, 'Windows/System32/bash.exe')));
  link(system, path.join(base, 'shell alias'));
  stores(t, { profiles: [data, peer] });
  const native = { command: path.join(root, 'node.exe'), prefix: [] };
  const runs = async (command = 'node task.js', shell = native): Promise<boolean[]> =>
    Promise.all((['ask', 'acceptEdits', 'auto', 'plan'] as const).map(async (mode) => (await guardedCommandArgv({ root, mode, tool: 'Bash', input: { command }, sandbox: native, resolve: () => shell })) !== null));
  const all = [true, true, true, true];
  const no = [false, false, false, false];
  assert.deepEqual(await runs(), all);
  for (const record of ['decisions-kept.json', 'faber-trust/learning-kept.json', 'settings.json', 'conversation.json']) {
    for (const store of [data, peer]) {
      linkSync(put(path.join(store, record), 'x'), path.join(root, 'alias.json'));
      assert.deepEqual(await runs(), no, `${record} has a second name in the project`);
      unlinkSync(path.join(root, 'alias.json'));
      assert.deepEqual(await runs(), all);
    }
  }
  assert.deepEqual(await runs('echo hi; pwd', { command: path.join(base, 'shell alias/bash.exe'), prefix: [] }), no, 'the launcher of another system, behind a link');
  const other = make(base, 'linked');
  link(make(base, 'outside'), path.join(other, 'faber-trust'));
  stores(t, { profiles: [other] });
  assert.deepEqual(await runs(), no, 'a folder of approvals that is a link');
});
