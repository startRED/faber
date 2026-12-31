import assert from 'node:assert/strict';
import { existsSync, linkSync, mkdirSync, readdirSync, readlinkSync, renameSync, rmdirSync, symlinkSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { canonicalize, linkStat } from '../../../src/store/permissions/disk.ts';
import { workingRoot } from '../../../src/store/permissions/folders.ts';
import { guardedCommandArgv, guardedCopyInput, guardedInput, powershellScript, programFolders, shellLine, shellPath, type Approved, type OwnCopy } from '../../../src/store/permissions/guarded.ts';
import { normal, unified } from '../../../src/store/permissions/places.ts';
import { childEnv, connectedExternalRoots, dataSandboxConfig, inline, keepReadOnly, managedCopyConfig, sandboxConfig, type Table } from '../../../src/store/permissions/sandbox.ts';
import { look, unlinkedStore, unlinkedTree } from '../../../src/store/permissions/scan.ts';
import type { Cli } from '../../../src/shared/store.ts';
import { folder, halfName, link, make, put, stores, windows } from './permissions_support.ts';

interface Files { [place: string]: unknown; ':workspace_roots': Record<string, unknown> }
const filesOf = (options: Table | null): Files => {
  assert.ok(options);
  const body = options[`permissions.${String(options.default_permissions)}`] as { filesystem: Files };
  return body.filesystem;
};

test('the rules of a Store skip a disconnected drive and protect the choice of place', (t) => {
  const root = folder(t);
  const [data, present, absent] = [make(root, 'Faber'), make(root, 'present/Faber-storage'), path.join(root, 'absent/Faber-storage')];
  stores(t, { profiles: [data], external: [present, absent] });
  assert.deepEqual(connectedExternalRoots(), [present]);
  const files = filesOf(dataSandboxConfig(root, true));
  assert.equal(files[unified(path.join(root, 'Faber-storage.json'))], 'read');
  assert.equal(files[unified(data)], 'read');
  assert.ok(!(unified(absent) in files));
  assert.deepEqual({ ...files[':workspace_roots'] }, { '.': 'write' });
  assert.equal(filesOf(dataSandboxConfig(path.join(data, 'copies'), true))[':workspace_roots']['.'], 'read', 'a folder inside the Store');
  const [own, plan] = [true, false].map((writable) => filesOf(dataSandboxConfig(path.join(data, 'copies/one'), writable, true)));
  assert.deepEqual([{ ...own![':workspace_roots'] }, own![unified(data)]], [{ '.': 'write', '.git': 'read' }, 'read'], 'an own copy, and nothing else there');
  assert.equal(plan![':workspace_roots']['.'], 'read');
  const reading = filesOf(dataSandboxConfig(root, false));
  assert.deepEqual([reading[':tmpdir'], reading[':slash_tmp'], reading[':workspace_roots']['.']], ['read', 'read', 'read']);
});

test('only what holds a say in a Store is looked at', () => {
  const cases: Record<string, string> = {
    'settings.json': 'check', 'conversations/a.json': 'check', 'reports/x': 'evidence', 'reports/x/y': 'skip', 'child-transcripts/c': 'skip', 'copies/one': 'copy',
    'copies/one/AGENTS.md': 'checkFiles', 'copies/one/src': 'skip', 'copies/one/.faber/tmp': 'skip', 'copies/one/.faber/other': 'checkFiles', 'Tools/KITS/x': 'skip',
    'tools/kits': 'check', 'tools/locations/a': 'check', 'tools/.trash-1/a': 'skip', 'tools/removed/a': 'check', 'tools/removed/a/state.json': 'check', 'tools/removed/a/x': 'skip',
    'storage-move/old/x': 'skip', 'storage-move/held/x': 'skip', 'storage-move/journal.json': 'check', reports: 'check',
  };
  for (const [at, expected] of Object.entries(cases)) assert.equal(look(at.split('/')), expected, at);
});

test('a file with a second name refuses where it could change a rule', windows, async (t) => {
  const data = folder(t);
  for (const bulk of ['child-transcripts/c/call', 'tools/kits/one', 'tools/runtimes/a/packages', 'copies/one/node_modules/a', 'copies/one/src']) {
    linkSync(put(path.join(data, bulk, 'a'), 'sample'), path.join(data, bulk, 'b'));
  }
  put(path.join(data, 'copies/one/.git'), 'gitdir: x');
  assert.deepEqual(await unlinkedStore(data), [], 'a catalog or a working copy that links its own files refuses nothing');
  // The first name sits where nothing looks, so only the place of the second one decides.
  const first = path.join(data, 'copies/one/src/a');
  const cases: [string, boolean][] = [
    ['alias.json', true], ['conversations/alias.json', true], ['attachments/c/alias.png', true], ['faber-trust/tools/alias.json', true], ['something-new/alias', true],
    ['tools/alias.json', true], ['tools/locations/alias.json', true], ['tools/something-new/alias', true], ['tools/removed/x/state.json', true], ['tools/removed/x/files/alias', false],
    ['tools/kits/x/alias', false], ['tools/.kit-staging-1/alias', false], ['storage-move/old/1/kits/alias', false], ['storage-move/held/kits/alias', false], ['storage-move/journal.json', true],
    ['copies/one/.faber/verify/run/alias', false], ['copies/one/.faber/verify.local.json', true], ['copies/alias', true], ['copies/one/AGENTS.md', true],
    ['copies/one/.claude/hooks/alias', true], ['copies/two/.git/hooks/alias', true], ['copies/one/README.md', false], ['reports/x/alias', false],
  ];
  for (const [place, refused] of cases) {
    const alias = path.join(data, place);
    make(path.dirname(alias));
    linkSync(first, alias);
    assert.equal((await unlinkedStore(data)) === null, refused, place);
    unlinkSync(alias);
  }
  for (let i = 0; i < 300; i++) put(path.join(data, 'conversations', `${i}.json`));
  linkSync(path.join(data, 'conversations/299.json'), path.join(data, 'reports/x/alias'));
  assert.equal(await unlinkedStore(data), null, 'one among many');
});

test('a working copy on another drive is allowed, and its real place is denied', windows, async (t) => {
  const base = folder(t);
  const [data, drive] = [path.join(base, 'Faber'), path.join(base, 'drive')];
  for (const at of ['Faber/copies', 'Faber/reports/run', 'drive/one/src', 'drive/one/.claude']) make(base, at);
  const real = [`\\\\?\\${path.join(drive, 'one')}`];
  link(drive, path.join(data, 'reports/run/node_modules'));
  assert.deepEqual(await unlinkedStore(data), [], 'evidence with links refuses nothing');
  link(path.join(drive, 'one'), path.join(data, 'reports/kept'));
  assert.deepEqual(await unlinkedStore(data), real, 'evidence kept elsewhere is denied there');
  rmdirSync(path.join(data, 'reports/kept'));
  link(path.join(drive, 'one'), path.join(data, 'copies/one'));
  assert.deepEqual(await unlinkedStore(data), real);
  linkSync(put(path.join(drive, 'rule')), path.join(drive, 'one/src/a'));
  assert.ok(await unlinkedStore(data));
  linkSync(path.join(drive, 'rule'), path.join(drive, 'one/.claude/settings.json'));
  assert.equal(await unlinkedStore(data), null, 'a linked rule file there refuses');
  unlinkSync(path.join(drive, 'one/.claude/settings.json'));
  link(drive, path.join(data, 'conversations'));
  assert.equal(await unlinkedStore(data), null, 'any other linked folder still refuses');
  rmdirSync(path.join(data, 'conversations'));
  renameSync(path.join(drive, 'one'), path.join(drive, 'two'));
  assert.equal(await unlinkedStore(data), null, 'a copy whose place is gone refuses');
  rmdirSync(path.join(data, 'copies/one'));
  link(make(drive, 'a[b]'), path.join(data, 'copies/one'));
  assert.equal(await unlinkedStore(data), null, 'a rule would read this name as a pattern');
});

test('a name nobody can read refuses, for what is in it cannot be looked at', windows, async (t) => {
  stores(t);
  const base = folder(t);
  const [data, copy, outside] = [make(base, 'data'), make(base, 'copy'), put(path.join(base, 'outside'))];
  for (const dir of [data, copy]) {
    const half = halfName(dir);
    const within = Buffer.concat([half, Buffer.from('\\a')]);
    const refused = async (what: string): Promise<void> => {
      if (dir === data) assert.equal(await unlinkedStore(data), null, what);
      else assert.equal(await managedCopyConfig(copy, true), null, what);
      assert.equal(filesOf(await sandboxConfig(dir, true))[':workspace_roots']['.'], 'read', what);
    };
    assert.ok(dir === data ? await unlinkedStore(data) : await managedCopyConfig(copy, true));
    linkSync(outside, half);
    try {
      await refused('a second name of a file');
    } finally {
      unlinkSync(half);
    }
    mkdirSync(half);
    try {
      linkSync(outside, within);
      await refused('a folder with one in it').finally(() => unlinkSync(within));
      symlinkSync(base, within, 'junction');
      await refused('a folder with a junction in it').finally(() => rmdirSync(within));
    } finally {
      rmdirSync(half);
    }
  }
});

test('an incomplete scan grants nothing', async (t) => {
  const dir = folder(t);
  for (const name of ['a', 'b', 'c']) put(path.join(dir, name));
  assert.ok(await unlinkedTree(dir, 3, () => {}));
  assert.ok(!(await unlinkedTree(dir, 2, () => {})) && !(await unlinkedTree(path.join(dir, 'gone'), 3, () => {})));
});

test('a file name never adds a word to the line that starts the sandbox', () => {
  const line = (arg: string, powershell: boolean): string | null => shellLine(['run', `p=${inline(arg)}`, '--'], powershell);
  assert.equal(line('x\u2019;calc#.pem', true), "& 'run' 'p=''x\u2019\u2019;calc#.pem''' '--'");
  for (const quote of ['\u2018', '\u201a', '\u201b']) assert.ok(line(`a${quote}b`, true)?.includes(`a${quote}${quote}b`));
  // PowerShell 5.1 would hand the runner more options for a space inside double quotes, and version 7 reads this one.
  assert.equal(line("Sean O'Brien", true), `& 'run' 'p="Sean\\u0020O''Brien"' '--'`);
  assert.equal(shellLine(['run', `p="x' -s full"`, '--'], true), null);
  assert.ok(shellLine(['run', '--', 'a " b " c'], true), 'the command itself may');
  assert.equal(line("it's", false), `'run' 'p="it'\\''s"' '--'`);
  assert.equal(inline({ b: true, a: { 'x y': 1 }, É: [], Z: 'q' }), "{'Z'='q','a'={'x y'=1},'b'=true,'É'=[]}");
});

test('a script that must open with its own statement keeps the first line', () => {
  for (const script of ['param($a)\n$a', '# note\nusing namespace System.IO\n[File]', '[CmdletBinding()]param()', '<# a\nb #>\nParam  (\n$a)']) assert.equal(powershellScript(script), script);
  for (const script of ['npm test', '# only', '<# open', "[IO.File]::ReadAllText('a')", '# note\nnpm test', '#\n'.repeat(500_000)]) {
    const out = powershellScript(script);
    assert.ok(out.endsWith(script) && out.length > script.length && !out.slice(0, -script.length).includes('\n'));
  }
});

test('the system\'s alias of a shell is one, and a link to nothing is not', windows, async (t) => {
  const dir = folder(t);
  const [gone, at] = [make(dir, 'gone'), path.join(dir, 'pwsh.exe')];
  link(gone, at);
  rmdirSync(gone);
  assert.deepEqual([await shellPath(at, true), await shellPath(gone, true)], [null, null]);
  const circle = path.join(dir, 'circle.exe');
  link(circle, circle);
  assert.equal(linkStat(circle).ok, true);
  assert.equal(await shellPath(circle, true), null, 'a link to itself');
  const apps = path.join(process.env.LOCALAPPDATA ?? dir, 'Microsoft/WindowsApps');
  let names: string[] = [];
  try { names = readdirSync(apps); } catch { /* This PC has none. */ }
  for (const alias of names.filter((name) => name.endsWith('.exe')).map((name) => path.join(apps, name))) {
    if (canonicalize(alias).ok) continue;
    // The system leaves some behind for programs it moved away.
    const there = existsSync(readlinkSync(alias));
    assert.deepEqual([await shellPath(alias, true), await shellPath(alias, false)], [there ? alias : null, null], alias);
  }
});

test('a copy\'s command reads the program folders of the PATH and nothing wider', windows, async (t) => {
  const base = folder(t);
  const program = (name: string): string => (put(path.join(base, name, 'tool.EXE')), path.join(base, name));
  const [node, tool, keys] = [program('Apps/nodejs'), program('home/tools/bin'), program('keys')];
  program('Apps/nodejs/inner');
  put(path.join(node, 'cacert.pem'));
  put(path.join(keys, '.env'));
  // The person's own folder may be a repository; any other one keeps what lies in it.
  make(base, 'home/.git');
  make(base, 'repo/.git');
  const wide = [...['home', 'data/copies', 'home/.ssh/bin', 'repo/node_modules/.bin', "it's"].map(program), make(base, 'notes'), keys, base, path.parse(base).root];
  const value = [`"${node}"`, path.join(node, 'inner'), tool, path.join(base, 'gone'), ...wide].join(';');
  const [home, data] = [normal(path.join(base, 'home')), normal(path.join(base, 'data'))];
  assert.deepEqual(await programFolders(value, [home], [data]), [unified(node), unified(tool)]);
  assert.deepEqual(await programFolders('bin;.;', [home], []), []);
});

test('a never touch path is read-only in the sandbox too', (t) => {
  stores(t);
  const root = folder(t);
  const options = dataSandboxConfig(root, true);
  keepReadOnly(options, [make(root, 'legacy')]);
  assert.equal(filesOf(options)[unified(path.join(root, 'legacy'))], 'read');
  assert.equal(filesOf(options)[':workspace_roots']['.'], 'write', 'the rest of the project stays writable');
});

test('a copy\'s profile grants no Store, and a plan writes nothing', windows, async (t) => {
  const store = folder(t);
  stores(t, { profiles: [store] });
  const root = make(store, 'copies/one/app');
  const [config, key] = [put(path.join(root, 'module/.git/config')), put(path.join(root, 'module/example.key'))];
  for (const writable of [true, false]) {
    const options = await managedCopyConfig(root, writable);
    assert.ok(options);
    keepReadOnly(options, [path.join(root, 'keep')]);
    const files = filesOf(options);
    const says = (at: string): unknown => files[unified(at)];
    assert.deepEqual([files[':root'], files[':minimal'], says(root)], ['deny', 'read', writable ? 'write' : 'read']);
    assert.deepEqual(['keep', 'module/.git', 'module'].map((at) => says(path.join(root, at))), ['read', 'read', 'read']);
    assert.deepEqual([says(config), says(key)], ['deny', 'deny']);
    for (const outside of [store, path.join(store, 'copies'), path.join(store, 'copies/two')]) assert.equal(says(outside), undefined);
  }
  linkSync(put(path.join(store, 'protected.txt')), path.join(root, 'duplicate.txt'));
  assert.deepEqual([await managedCopyConfig(root, true), await managedCopyConfig(root, false)], [null, null]);
});

test('a sandbox for builds reads nothing of the person\'s and keeps every repository closed', async (t) => {
  stores(t);
  const root = folder(t);
  for (const at of ['.git', 'a/.GIT', 'a/__proto__/.git', '.codex/x/.git']) make(root, at);
  const options = await sandboxConfig(root, true);
  const files = filesOf(options);
  const work = files[':workspace_roots'];
  assert.deepEqual([files[':root'], files['~/.codex'], files['~/.ssh'], files.glob_scan_max_depth], ['deny', 'deny', 'deny', 3]);
  assert.deepEqual([work['.'], work['.git'], work['a/.GIT'], work['a/__proto__/.git'], work['.codex/x/.git'], work['**/auth.json']], ['write', 'read', 'read', 'read', undefined, 'deny']);
  assert.equal(options['sandbox_workspace_write.network_access'], false);
  assert.equal(filesOf(await sandboxConfig(path.join(root, 'gone'), true))[':workspace_roots']['.'], 'read', 'a folder that was not seen is not written');
  assert.equal(childEnv(root).GH_TOKEN, '');
  if (process.platform !== 'win32') return;
  // The sandbox would read the rule of `dot./.git` as one for `dot/.git`.
  const dotted = `\\\\?\\${root}\\dot.`;
  mkdirSync(`${dotted}\\.git`, { recursive: true });
  try {
    assert.equal(filesOf(await sandboxConfig(root, true))[':workspace_roots']['.'], 'read');
  } finally {
    rmdirSync(`${dotted}\\.git`);
    rmdirSync(dotted);
  }
});

const sandbox: Cli = { command: 'C:/fixtures/codex.exe', prefix: [] };
const node: Cli = { command: 'C:/fixtures/node.exe', prefix: [] };
const profileOf = (argv: readonly string[] | null): string => argv?.find((arg) => arg.startsWith('permissions.faber-')) ?? '';

test('an approved command runs in a sandbox that closes every Store', windows, async (t) => {
  const base = folder(t);
  const data = make(base, 'Faber');
  const root = make(base, 'project');
  stores(t, { profiles: [data] });
  const bash = put(path.join(base, 'bin/bash.exe'));
  const pwsh = put(path.join(base, 'bin/pwsh.exe'));
  const found: Record<string, Cli> = { node, bash: { command: bash, prefix: [] }, pwsh: { command: pwsh, prefix: [] } };
  const asked = (command: string, more: Partial<Approved> = {}): Approved => ({ root, mode: 'ask', tool: 'Bash', input: { command }, sandbox, resolve: (name) => found[name] ?? null, ...more });
  const argv = await guardedCommandArgv(asked('node a.js'));
  assert.equal(argv?.[0], sandbox.command);
  assert.deepEqual(argv?.slice(-3), ['--', node.command, 'a.js']);
  const profile = profileOf(argv);
  assert.ok(profile.includes(`'${unified(data)}'='deny'`) && profile.includes("':root'='read'") && profile.includes("'.git'='read'") && profile.includes("'enabled'=true"));
  assert.ok(profileOf(await guardedCommandArgv(asked('node a.js', { mode: 'plan' }))).includes("'.'='read'"));
  assert.deepEqual((await guardedCommandArgv(asked('a | b')))?.slice(-5), [bash, '--noprofile', '--norc', '-c', 'a | b']);
  const shell = await guardedCommandArgv(asked('dir é', { tool: 'PowerShell' }));
  assert.deepEqual(shell?.slice(-9, -1), [pwsh, '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-OutputFormat', 'Text', '-EncodedCommand']);
  assert.ok(Buffer.from(shell?.at(-1) ?? '', 'base64').toString('utf16le').endsWith('dir é'));
  const refused: Partial<Approved>[] = [
    { mode: 'dontAsk' }, { mode: 'isolated' }, { tool: 'Read' }, { sandbox: null }, { sandbox: { command: 'codex.exe', prefix: [] } }, { sandbox: { ...sandbox, prefix: ['x'] } },
    { input: {} }, { root: path.join(base, 'gone') }, { root: base + '\\Faber' }, { resolve: () => ({ command: 'node.exe', prefix: [] }) }, { resolve: () => null, input: { command: 'a|b' } },
  ];
  for (const more of refused) assert.equal(await guardedCommandArgv(asked('node a.js', more)), null, JSON.stringify(more));
  assert.equal(await guardedCommandArgv(asked('a|b', { resolve: () => ({ command: path.join(process.env.SystemRoot ?? '', 'System32/where.exe'), prefix: [] }) })), null, 'the launcher of another system');
  assert.deepEqual(Object.keys((await guardedInput(asked('x', { input: { command: 'node a.js', run_in_background: true, note: 1 } }))) ?? {}), ['command', 'run_in_background', 'note']);
  linkSync(put(path.join(data, 'settings.json')), path.join(root, 'alias'));
  assert.equal(await guardedCommandArgv(asked('node a.js')), null, 'a second name opens the Store');
  unlinkSync(path.join(root, 'alias'));
  const inner = make(root, 'nested/store');
  stores(t, { profiles: [data, inner] });
  assert.ok(profileOf(await guardedCommandArgv(asked('node a.js'))).includes("'nested'='deny'"), 'the folder that holds a Store cannot be renamed');
  stores(t, { profiles: [path.join(base, 'absent')] });
  assert.equal(await guardedCommandArgv(asked('node a.js')), null, 'a Store that is gone');
  stores(t);
  assert.equal(await guardedCommandArgv(asked('node a.js')), null, 'no Store at all');
});

test('only a checked copy of a Store gets a command of its own', windows, async (t) => {
  const store = folder(t);
  stores(t, { profiles: [store] });
  const root = workingRoot(make(store, 'copies/one/app')) ?? '';
  const other = make(store, 'copies/two/app');
  const asked = (command = 'node proof.js'): Approved => ({ root, mode: 'acceptEdits', tool: 'Bash', input: { command }, sandbox, resolve: () => node });
  const line = async (copy: OwnCopy, command?: string): Promise<string | null> => (await guardedCopyInput(asked(command), copy))?.command as string | undefined ?? null;
  const own = { folder: root, protected: [] };
  // The line quotes the marks of the profile once more.
  const says = (at: string, access: string): string => `${at}'\\''='\\''${access}'\\''`;
  const first = await line(own);
  assert.ok(first?.includes(says(':root', 'deny')) && first.includes(says('/copies/one/app', 'write')) && !first.includes('/copies/two'));
  assert.equal(await guardedInput(asked()), null, 'as the person\'s own folder it lies in a Store');
  assert.equal(await line({ folder: other, protected: [] }), null);
  const kept = put(path.join(root, 'kept/notes/keep.txt'));
  const pinned = await line({ folder: root, protected: [kept] });
  assert.ok(pinned?.includes(says('/copies/one/app/kept', 'read')) && pinned.includes(says('/copies/one/app', 'write')));
  const whole = await line({ folder: root, protected: [path.join(root, 'another/future.txt'), path.join(other, 'other.txt')] });
  assert.ok(whole?.includes(says('/copies/one/app', 'read')) && !whole.includes('/copies/two'));
  assert.equal(await line(own, `node ${'x'.repeat(24_001)}`), null, 'Windows takes no longer line');
  stores(t, { profiles: [store, make(root, 'other-store')] });
  assert.equal(await line(own), null);
});
