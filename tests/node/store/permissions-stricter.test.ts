// What Rust let through and this engine refuses: each was found by attacking the checks.
import assert from 'node:assert/strict';
import fs, { rmdirSync, symlinkSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import { allows, checkedInput, commandArgv, faberCommand } from '../../../src/store/permissions/commands.ts';
import { guardedCommandArgv, guardedCopyInput, guardedInput } from '../../../src/store/permissions/guarded.ts';
import { checkedFolder } from '../../../src/store/permissions/folders.ts';
import { hostWriteAllowed, onNetwork, realPlace } from '../../../src/store/permissions/links.ts';
import { deniesDataWrite, editsOwnCopy, namesProtected, touchesCredentials, touchesSignIn } from '../../../src/store/permissions/names.ts';
import { leavesFolder } from '../../../src/store/permissions/places.ts';
import { planBoundary } from '../../../src/store/permissions/boundary.ts';
import { dataProfile, sandboxConfig } from '../../../src/store/permissions/sandbox.ts';
import type { Cli } from '../../../src/shared/store.ts';
import { folder, link, make, put, stores, windows } from './permissions_support.ts';

const none = (): null => null;
const uses = (root: string, tool: string, at: string): Promise<boolean> => allows(root, tool, { [['Grep', 'Glob'].includes(tool) ? 'path' : 'file_path']: at });
const FILE_TOOLS = ['Read', 'Write', 'Edit', 'Grep', 'Glob'];
const ask = (input: unknown, cwd: string | null = null, tool = 'mcp__x__do'): boolean => deniesDataWrite('ask', tool, input, cwd);

/** Puts links to a network in the way without one being there, and keeps every place on a network that is asked about. */
function network(t: TestContext, links: Readonly<Record<string, string>>): string[] {
  const asked: string[] = [];
  const plain = (at: unknown): string => String(at).replace(/^\\\\\?\\(?!UNC)/, '').replaceAll('/', '\\');
  /** Whether opening `at` would go to a network. */
  const watched = (at: unknown): boolean => {
    const name = plain(at);
    const goes = name.startsWith('\\\\') || Object.keys(links).some((from) => name === from || name.startsWith(`${from}\\`));
    if (goes) asked.push(name);
    return goes;
  };
  const gone = (): never => {
    throw Object.assign(new Error('no host'), { code: 'ENOENT' });
  };
  const [real, realpath] = [{ lstatSync: fs.lstatSync, statSync: fs.statSync, readlinkSync: fs.readlinkSync, native: fs.realpathSync.native }, fs.promises.realpath];
  const isLink = (at: unknown): string | undefined => links[plain(at)];
  Object.assign(fs, {
    lstatSync: (at: string, how?: object): unknown => {
      if (isLink(at) !== undefined) return { isSymbolicLink: () => true, isDirectory: () => false, isFile: () => false };
      return watched(at) ? gone() : real.lstatSync(at, how);
    },
    readlinkSync: (at: string) => isLink(at) ?? (watched(at) ? gone() : real.readlinkSync(at)),
    statSync: (at: string, how?: object): unknown => (watched(at) ? gone() : real.statSync(at, how)),
  });
  fs.realpathSync.native = ((at: string) => (watched(at) ? gone() : real.native(at))) as typeof fs.realpathSync.native;
  fs.promises.realpath = (async (at: string) => (watched(at) ? gone() : realpath(at))) as typeof fs.promises.realpath;
  syncBuiltinESMExports();
  t.after(() => {
    const { native, ...rest } = real;
    Object.assign(fs, rest);
    fs.realpathSync.native = native;
    fs.promises.realpath = realpath;
    syncBuiltinESMExports();
  });
  return asked;
}
/** Makes a junction whose name Windows would read as another, until the work ends. */
async function dotted(to: string, at: string, work: () => Promise<void>): Promise<void> {
  symlinkSync(to, `\\\\?\\${at}`, 'junction');
  await work().finally(() => rmdirSync(`\\\\?\\${at}`));
}

test('a link whose name Windows reads as another does not lead out unseen', windows, async (t) => {
  const base = folder(t);
  const [root, outside, data] = [make(base, 'work'), make(base, 'outside'), make(base, 'data')];
  make(root, 'lnk');
  stores(t, { profiles: [data] });
  for (const end of ['.', ' ']) {
    await dotted(outside, path.join(root, `lnk${end}`), async () => {
      for (const tool of FILE_TOOLS) {
        assert.equal(await uses(root, tool, path.join(root, `lnk${end}`, 'x')), false, tool);
        assert.equal(await uses(root, tool, path.join(root, 'lnk', 'x')), true, tool);
      }
      assert.ok(!hostWriteAllowed(root, `lnk${end}\\x`));
    });
    await dotted(data, path.join(root, `lnk${end}`), async () => {
      const at = path.join(root, `lnk${end}`, 'x');
      assert.ok(ask({ file_path: at }) && ask({ command: `type "\\\\?\\${at}"` }) && ask({ file_path: `lnk${end}/x` }, root));
      assert.ok(namesProtected('mcp__x__do', { path: at }, null, [data]));
      assert.ok(!ask({ file_path: path.join(root, 'lnk', 'x') }));
    });
  }
  assert.ok(!ask({ to: 'Go there.', description: 'Then stop. ' }, root), 'a sentence is no place');
});

test('a pattern finds files only below its folder', windows, async (t) => {
  stores(t);
  const base = folder(t);
  const [root, outside] = [make(base, 'work'), make(base, 'outside')];
  make(root, 'src');
  link(outside, path.join(root, 'out'));
  const finds = (pattern: unknown, at?: string): Promise<boolean> => allows(root, 'Glob', { pattern, ...(at === undefined ? {} : { path: at }) });
  const out = [
    'C:/Users/**/*', '../../**', '~/**', '/etc/*', '\\Users\\*', ' ../x', '\ufeff/x', 'a/../../b', '*/../../b', '*/{.,x}{.,y}/../b', '{a, /x}', ' C:*', '{a,C:/x}/**', '{.,x}{.,y}/**', '{,x}.{,y}./*', '{a,{b,/x}}*', '\\.\\./*', 'out/*',
    '{src,out}/*', './out/**', 'out\\*', '{a', 'a}', '{a,b}'.repeat(20), 'x'.repeat(5_000), 7, null, '.codex/*',
  ];
  for (const pattern of out) assert.equal(await finds(pattern), false, String(pattern).slice(0, 40));
  for (const pattern of ['**/*', '*.{ts,tsx}', 'src/**/*.{test,spec}.ts', '{src,test}/*', './src/*', '[a-z]*', '!x', 'src\\*.ts', 'a.b', 'new/x/*.md']) assert.equal(await finds(pattern), true, pattern);
  assert.equal(await finds('out/*', '.'), false);
  assert.equal(await finds('../work/*', 'src'), false);
  assert.ok(await allows(root, 'Glob', { path: 'src' }), 'a request with no pattern is one the CLI refuses');
});

test('a path with white space around it is not judged as it is written', windows, async (t) => {
  const base = folder(t);
  const [root, data] = [make(base, 'work'), make(base, 'the data')];
  stores(t, { profiles: [data] });
  link(data, path.join(root, 'my way'));
  for (const space of [' ', '\t', '\u00a0', '\u0085', '\ufeff']) {
    assert.ok(ask({ file_path: `${space}my way/x` }, root), JSON.stringify(space));
    for (const at of ['../outside/key.txt', '/f/x/key.txt', '\\\\host\\share\\x', '.git/hooks/pre-commit', 'a.txt']) {
      for (const tool of FILE_TOOLS) assert.equal(await uses(root, tool, space + at), false, `${tool} ${JSON.stringify(space + at)}`);
    }
    assert.equal(await uses(root, 'Read', `a.txt${space}`), false);
    assert.ok(ask({ file_path: `${space}${data}\\x` }), JSON.stringify(space));
    assert.ok(namesProtected('Write', { file_path: `${space}${data}\\x` }, null, [data]), JSON.stringify(space));
  }
  assert.ok(ask({ file_path: '\ufeffdecisions-kept.json' }));
  assert.ok(await uses(root, 'Write', 'a b/c d.txt'));
});

test('nothing an AI writes makes Faber ask a network', windows, (t) => {
  const base = folder(t);
  const [root, data] = [make(base, 'work'), make(base, 'data')];
  stores(t, { profiles: [data] });
  const [nas, back, loop, chain] = ['nas', 'back', 'loop', 'chain'].map((name) => path.join(root, name)) as [string, string, string, string];
  const share = `\\\\host\\${data.replace(':', '$')}`;
  link(nas, chain);
  const asked = network(t, { [nas]: '\\\\host\\share', [back]: share, [loop]: `\\\\host\\${loop.replace(':', '$')}` });
  const protect = (tool: string, input: unknown, cwd: string | null = root): boolean => namesProtected(tool, input, cwd, [data]);
  const wants = (at: string): unknown => ({ permissions: { fileSystem: { write: [at] } } });

  for (const cwd of ['\\\\host\\share', '//host/share', nas, `${nas}\\deep`, `${chain}\\deep`, '\\\\?\\UNC\\host\\share', `\\\\?\\${nas}`]) {
    assert.ok(!touchesCredentials({ command: 'dir' }, cwd, none) && !touchesSignIn({ command: 'dir' }, cwd, none) && !ask({ command: 'x a' }, cwd, 'Bash') && !protect('Bash', { command: 'x a' }, cwd), cwd);
  }
  // It leads back to the Store by another name of this PC, which only its text says.
  for (const cwd of [back, share]) assert.ok(ask({ command: 'x a' }, cwd, 'Bash') && protect('Bash', { command: 'x a' }, cwd), cwd);
  // Nobody can say where a circle ends, or what a device is.
  for (const cwd of [loop, '\\\\?\\Volume{0}\\x']) {
    assert.ok(touchesCredentials({}, cwd, none) && touchesSignIn({}, cwd, none) && ask({}, cwd) && protect('Write', {}, cwd), cwd);
  }
  for (const at of ['\\\\host\\share', '//host/share/x', nas, `${nas}\\x`]) assert.ok(protect('item/permissions/requestApproval', wants(at)) === at.replaceAll('/', '\\').startsWith('\\\\'), at);
  assert.ok(protect('permissions', wants(loop)), 'nobody can say what it opens');
  assert.ok(!protect('permissions', wants('\\\\host\\share\\proj\\x'), '\\\\host\\share\\proj'), 'where the person works');
  assert.ok(protect('permissions', wants('\\\\host\\share\\proj\\..\\x'), '\\\\host\\share\\proj'));
  for (const at of [`${nas}\\x`, `${chain}\\x`, '\\\\host\\share\\x']) {
    assert.ok(!ask({ file_path: at, command: `cat ${at}` }) && !touchesSignIn({ file_path: at }, root, none), at);
  }
  for (const at of [`${back}\\x`, 'back/x', loop]) assert.ok(ask({ file_path: at }, root) && ask({ command: `cat ${at}` }, root), at);
  assert.ok(!editsOwnCopy(root, root, 'Write', { file_path: `${nas}\\x` }) && editsOwnCopy(root, root, 'Write', { file_path: 'x' }));
  assert.deepEqual(asked, []);
});

test('a link on the way is followed as text, and a disk in a folder is no network', windows, (t) => {
  const dir = folder(t);
  link(make(dir, 'real/deep'), path.join(dir, 'via'));
  assert.equal(onNetwork(path.join(dir, 'via/x')), null);
  assert.equal(realPlace(path.join(dir, 'via'))?.toLowerCase(), path.join(dir, 'real/deep').replaceAll('\\', '/').toLowerCase());
  const at = path.join(dir, 'gone');
  assert.equal(onNetwork(`${at}\\x`, () => ({ ok: false, why: 'failed' })), null);
  assert.equal(onNetwork(`${at}\\x`, (one) => ({ ok: true, value: one === at ? '\\\\host\\s' : null })), '//host/s/x');
});

test('the curly quotes PowerShell reads as quotes hide nothing', windows, async (t) => {
  const base = folder(t);
  const [root, data] = [make(base, 'work'), make(base, 'data')];
  stores(t, { profiles: [data] });
  for (const [open, close] of [['\u2018', '\u2019'], ['\u201a', '\u201b'], ['\u201c', '\u201d'], ['\u201e', '\u201c']] as const) {
    const quoted = (text: string): { command: string } => ({ command: `cat ${open}${text}${close}` });
    assert.ok(touchesSignIn(quoted('..\\home\\.claude\\.credentials.json'), root, none) && touchesSignIn(quoted('..\\home\\.codex\\auth.json'), root, none));
    assert.ok(touchesCredentials(quoted('.ssh'), root, none));
    assert.ok(deniesDataWrite('dontAsk', 'Bash', quoted('..\\data\\decisions-kept.json'), root));
    assert.ok(ask({ command: `rm ${open}..\\data${close}` }, root, 'PowerShell') && ask(quoted('..\\data\\x'), root, 'Bash'));
    assert.equal(await allows(root, 'Bash', { command: `rm ${open}a${close}` }), false);
    const step = planBoundary({ root, cwd: root, data: [], credentials: [], inCopy: false, tool: 'PowerShell', input: quoted('.env'), throughLink: false });
    assert.equal(step[0], 'risky');
  }
  assert.ok(!ask({ command: 'echo \u201chi\u201d' }, root, 'Bash') && !touchesSignIn({ command: 'echo it\u2019s auth' }, root, none));
  assert.deepEqual(faberCommand({ command: "faber task 'it\u2019s done'" }, 'x.exe'), ['x.exe', 'task', 'it\u2019s done']);
});

test('a Store is known by the other names Windows, a shell and a CLI have for it', windows, (t) => {
  const base = folder(t);
  const [root, data] = [make(base, 'work'), make(base, 'data')];
  stores(t, { profiles: [data] });
  const [drive, below] = [data.slice(0, 2), data.slice(2)];
  const names = [
    `${drive}..\\data\\x`, `/${data.charAt(0)}${below.replaceAll('\\', '/')}/x`, `\\\\127.0.0.2\\${data.charAt(0)}$${below}\\x`, `\\\\localhost.\\${data.charAt(0)}$${below}\\x`, `${drive}${below.slice(1)}`,
  ];
  for (const at of names) assert.ok(ask({ file_path: at }, root) && ask({ command: `cat ${at}` }, root), at);
  for (const at of ['\\\\?\\Volume{1}\\data\\x', '\\\\?\\GLOBALROOT\\DosDevices\\F:\\x', '//./PhysicalDrive0']) assert.ok(ask({ file_path: at }, root), at);
  assert.ok(!ask({ command: 'docker -H npipe:////./pipe/docker ps' }, root, 'Bash') && !ask({ file_path: `${drive}x` }, root));
  const own = process.env.USERPROFILE;
  process.env.USERPROFILE = root;
  try {
    assert.ok(ask({ file_path: '~/../data/x' }) && !ask({ file_path: '~/x' }));
  } finally {
    if (own === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = own;
  }
});

test('a search in the sign-in folder itself is refused in full access too, by any name of the folder', windows, (t) => {
  const base = folder(t);
  const [root, home, moved] = [make(base, 'work'), make(base, 'home'), make(base, 'moved')];
  for (const name of ['.codex', '.claude']) make(home, name, 'skills');
  link(path.join(home, '.codex'), path.join(root, 'way'));
  link(make(base, 'elsewhere'), path.join(home, '.gemini'));
  const read = (name: string): string | null => ({ USERPROFILE: home, CODEX_HOME: moved })[name] ?? null;
  const touches = (at: unknown, tool = 'Grep'): boolean => touchesSignIn({ path: at }, root, read, tool);
  for (const at of ['..\\home\\.codex', '~/.codex', '~/.codex/', '~/.CLAUDE.', '~/.gemini', 'way', moved, ' ~/.codex', 'way/auth.json', ['a', '~/.codex']]) {
    assert.ok(touches(at), JSON.stringify(at));
  }
  for (const at of ['.codex', '.claude', '~/.claude/skills', '~', 'a', '', '../home']) assert.ok(!touches(at), at);
  assert.ok(!touches('~/.codex', 'Glob') && !touches('~/.claude', 'LS') && touches('way/auth.json', 'Read'), 'only the sign-in files are closed (R564)');
  assert.ok(touches('\\\\?\\Volume{1}\\x', 'Read') && !touches('\\\\host\\share\\x', 'Read'), 'a device nobody can compare');
  assert.ok(!touchesSignIn({ command: 'ls ~/.codex' }, root, read), 'a command line stays best effort');
  assert.ok(!touchesSignIn({ file: { diff: '~/.codex' }, edits: [{ path: 'a', content: { path: '~/.codex' } }] }, root, read, 'Grep'), 'what is written opens nothing');
  const many = (count: number): boolean => touches(Array.from({ length: count }, (_, n) => `f${n}`));
  assert.deepEqual([many(256), many(257)], [false, true]);
});

test('an isolated session reads no key, and no setting of git', windows, async (t) => {
  stores(t);
  const root = folder(t);
  for (const at of ['.git/modules/a/config', '.git/config.worktree', '.git/credentials', '.netrc', '_netrc', 'keys/id_rsa', 'ID_ED25519', 'credentials.toml']) assert.equal(await uses(root, 'Read', at), false, at);
  for (const at of ['.git/HEAD', 'config', 'src/config.ts', 'id_rsa.pub', '.faber/verify.local.json']) assert.equal(await uses(root, 'Read', at), true, at);
  assert.equal(await uses(root, 'Write', '.faber/verify.local.json'), false);
  link(make(root, 'one/.git/modules'), path.join(root, 'modules'));
  link(make(root, 'plain'), path.join(root, 'two.git'));
  link(path.join(root, 'plain'), path.join(make(root, 'three'), '.git'));
  for (const at of ['modules/config', 'three/.git/config.worktree']) assert.equal(await uses(root, 'Read', at), false, `${at}, as written and as it resolves`);
  assert.equal(await uses(root, 'Read', 'two.git/config'), true);
  assert.equal(await uses(root, 'Write', '.faber/verify.json'), true);
});

const sandbox: Cli = { command: 'C:/fixtures/codex.exe', prefix: [] };
const resolve = (name: string): Cli => ({ command: `C:/Tools/${name}.exe`, prefix: [] });

test('PowerShell runs a script of the folder and nothing ahead of it', windows, async (t) => {
  stores(t);
  const root = folder(t);
  const runs = async (command: string): Promise<boolean> => (await commandArgv({ root, tool: 'Bash', input: { command }, sandbox, resolve })) !== null;
  for (const line of ['-File a.ps1', '-NoProfile -File a.ps1 x', '-nologo -ExecutionPolicy Bypass -NonInteractive -file a.ps1']) assert.ok(await runs(`pwsh ${line}`), line);
  for (const line of ['-enc x -File a.ps1', '-e x -File a.ps1', '-Com x -File a.ps1', '/Command x -File a.ps1', 'x -File a.ps1', '-File ../a.ps1', '-File', '-File ../a.ps1 -File a.ps1', '-EncodedCommand x -File a.ps1', '-File a.ps1 -EncodedCommand x', '-ExecutionPolicy -enc -File a.ps1']) {
    assert.ok(!(await runs(`pwsh ${line}`)), line);
  }
});

test('a word that leaves the folder is known in the spellings of Windows', windows, () => {
  for (const word of ['\\Users\\Me\\x', 'C:..\\..\\x', 'D:x', '-oC:\\x', '@C:\\x', 'file:///C:/x', 'FILE:///x', '%ALLUSERSPROFILE%\\x', 'C:\\out=C:\\Work\\app\\a', '-o:D:\\x', 'c:'.repeat(200_000)]) {
    assert.ok(leavesFolder('C:\\Work\\app', word), word.slice(0, 40));
  }
  for (const word of ['C:x', '-oC:\\Work\\app\\x', '\\bname\\b', '\\w+\\.ts', 'https://x.com/a', '--out=a', '\\Work\\app\\x', 'a:', 'file.txt']) assert.ok(!leavesFolder('C:\\Work\\app', word), word);
});

test('the options of git before its subcommand are refused', async (t) => {
  stores(t);
  const root = folder(t);
  for (const line of ['--git-dir=../far status', '--exec-path=. status', '-c a=b status', '--work-tree=.. log', '--no-pager --git-dir=x log']) assert.equal(await allows(root, 'Bash', { command: `git ${line}` }), false, line);
  assert.ok(await allows(root, 'Bash', { command: 'git --no-pager status' }));
});

test('a program of the folder is judged as something written, and one behind a network link never runs', windows, async (t) => {
  stores(t);
  const base = folder(t);
  const root = make(base, 'work');
  const nas = path.join(base, 'nas');
  const runs = async (folder: string, command: string): Promise<boolean> => (await checkedInput({ root: folder, tool: 'Bash', input: { command }, sandbox, resolve })) !== null;
  assert.ok((await runs(root, './tool')) && !(await runs(root, './.git/hooks/x')) && !(await runs(root, './../tool')));
  assert.ok(await runs(root, 'cargo test'));
  const asked = network(t, { [nas]: '\\\\host\\share' });
  assert.equal(await runs(`${nas}\\proj`, 'cargo test'), false);
  assert.deepEqual(asked, []);
});

test('a grant nobody knows and a command inside a protected folder are refused', windows, (t) => {
  const base = folder(t);
  const [root, kept] = [make(base, 'work'), make(base, 'work/kept')];
  const wants = (fileSystem: unknown): boolean => namesProtected('permissions', { permissions: { fileSystem } }, root, [kept]);
  assert.ok(wants({ anything: ['a'] }) && wants({ entries: 'all' }) && wants('all') && !wants({ read: [kept] }) && !wants({ write: [make(base, 'other')] }));
  assert.ok(namesProtected('Bash', { command: 'C:\\node.exe C:\\build.js' }, kept, [kept]) && !namesProtected('Bash', { command: 'node build.js' }, root, [kept]));
  const own = process.env.COMPUTERNAME;
  process.env.COMPUTERNAME = 'FIXTUREPC';
  try {
    assert.ok(touchesSignIn({ command: `cat \\\\fixturepc\\C$\\x\\auth.json` }, null, (name) => (name === 'CODEX_HOME' ? 'C:\\x' : null)));
  } finally {
    if (own === undefined) delete process.env.COMPUTERNAME;
    else process.env.COMPUTERNAME = own;
  }
});

test('a shell that needs another program, and a line too long to start, run nothing', windows, async (t) => {
  const base = folder(t);
  const [data, root] = [make(base, 'Faber'), make(base, 'work')];
  stores(t, { profiles: [data] });
  const shell = put(path.join(base, 'bash.exe'));
  const asked = { root, mode: 'ask' as const, tool: 'Bash', input: { command: 'echo hi; pwd' }, sandbox };
  assert.ok(await guardedInput({ ...asked, resolve: () => ({ command: shell, prefix: [] }) }));
  assert.equal(await guardedCommandArgv({ ...asked, resolve: () => ({ command: shell, prefix: ['x.js'] }) }), null);
  const copy = make(data, 'copies/one');
  const inCopy = (length: number): Promise<unknown> =>
    guardedCopyInput({ ...asked, root: copy, input: { command: `echo ${'a'.repeat(length)};` }, resolve: () => ({ command: shell, prefix: [] }) }, { folder: copy, protected: [] });
  assert.ok(await inCopy(100));
  assert.equal(await inCopy(24_000), null);
});

test('the network share of a drive is refused before the network is asked', windows, async (t) => {
  const asked = network(t, {});
  for (const at of ['\\\\host\\C$\\proj', '//host/admin$', '\\\\?\\UNC\\host\\D$\\x']) assert.equal(await checkedFolder(at), null, at);
  assert.deepEqual(asked, []);
  assert.equal(await checkedFolder('\\\\host\\share\\proj'), '\\\\host\\share\\proj', 'the person may work on a share');
  assert.ok(asked.length > 0);
});

test('a guarded command cannot change the checks of this PC, nor write where a Store keeps its temporary files', windows, async (t) => {
  const base = folder(t);
  const [data, root] = [make(base, 'Faber'), make(base, 'work')];
  stores(t, { profiles: [data] });
  const line = (await guardedCommandArgv({ root, mode: 'ask', tool: 'Bash', input: { command: 'node a.js' }, sandbox, resolve }))?.join(' ') ?? '';
  assert.ok(line.includes("'.faber/verify.local.json'='read'"));
  const own = process.env.TMP;
  const temporary = (at: string): unknown => {
    process.env.TMP = at;
    return dataProfile(root, true).places[':tmpdir'];
  };
  try {
    assert.deepEqual([temporary(make(data, 'tmp')), temporary(root)], ['read', undefined]);
  } finally {
    if (own === undefined) delete process.env.TMP;
    else process.env.TMP = own;
  }
});

test('a folder too large to look through is not written by a build', async (t) => {
  stores(t);
  const root = folder(t);
  const { readdir } = fs.promises;
  let count = 0;
  const entries = (): unknown[] => Array.from({ length: count }, (_, n) => ({ name: `d${n}`, isSymbolicLink: () => false, isDirectory: () => true }));
  fs.promises.readdir = (async (at: string) => (at === root ? entries() : [])) as unknown as typeof readdir;
  syncBuiltinESMExports();
  t.after(() => {
    fs.promises.readdir = readdir;
    syncBuiltinESMExports();
  });
  const access = async (folders: number): Promise<unknown> => {
    count = folders;
    const options = await sandboxConfig(root, true);
    const { filesystem } = options[`permissions.${String(options.default_permissions)}`] as { filesystem: Record<string, Record<string, unknown>> };
    return filesystem[':workspace_roots']?.['.'];
  };
  assert.deepEqual([await access(9_999), await access(10_000)], ['write', 'read']);
});
