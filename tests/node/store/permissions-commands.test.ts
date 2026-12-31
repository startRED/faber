import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, rmdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { Worker } from 'node:worker_threads';
import { allows, checkedInput, commandArgv, faberCommand } from '../../../src/store/permissions/commands.ts';
import { checkedFolder, cleanTmp, forbiddenFolder, launched, prepareTmp, sensitiveRoot, workingRoot } from '../../../src/store/permissions/folders.ts';
import { entryTarget, hostWriteAllowed, localLinks, target } from '../../../src/store/permissions/links.ts';
import { exists } from '../../../src/store/permissions/disk.ts';
import { folder, halfName, link, make, put, stores, windows } from './permissions_support.ts';
import type { Cli } from '../../../src/shared/store.ts';

const bash = (root: string, command: string): Promise<boolean> => allows(root, 'Bash', { command });
const uses = (root: string, tool: string, at: string): Promise<boolean> => allows(root, tool, { file_path: at });

test('a network link is refused before anything below it is looked up', windows, () => {
  const seen: string[] = [];
  const probe = (at: string): { ok: true; value: string | null } => {
    seen.push(at);
    return { ok: true, value: at === 'E:\\project\\link' ? '\\\\?\\UNC\\host\\share' : null };
  };
  assert.ok(!localLinks('E:/project/link/key', probe));
  assert.deepEqual(seen, ['E:\\', 'E:\\project', 'E:\\project\\link']);
  assert.ok(localLinks('E:/project/other/key', probe));
  assert.ok(!localLinks('E:/a', () => ({ ok: true, value: 'E:\\a' })), 'a link to itself ends');
  assert.ok(!localLinks('E:/a', () => ({ ok: false, why: 'failed' })) && localLinks('E:/a', () => ({ ok: false, why: 'missing' })));
  assert.ok(!localLinks('E:/a/b', (at) => ({ ok: true, value: at === 'E:\\a' ? '..\\x' : null })));
  for (const value of ['//h/s', '\\/h/s', '//./C:/x', '\\\\h\\s', 'C:relative', '\\drive-relative', 'C:/a:b', 'C:/a/nul']) assert.ok(!localLinks(value, probe), value);
});

test('a path is used only where it really leads', windows, async (t) => {
  stores(t);
  const root = folder(t);
  const outside = folder(t);
  make(root, '.git');
  for (const at of ['src/new.rs', 'docs/a b.txt', '.env']) assert.ok(await uses(root, 'Write', at), at);
  for (const at of ['.', '../other', '.git', '.git/config', '.git/hooks/pre-commit', '~/.bashrc', '.claude/settings.json', '.mcp.json', '', 'a*', 'a?', 'a[b]', '$x', '`x`', 'a\0']) {
    assert.ok(!(await uses(root, 'Write', at)), at);
  }
  for (const at of ['.MCP.JSON', '.ClAuDe/settings.json', '.GIT/config', '.git./config', '.mcp.json.', '.claude. /settings.json', 'a.txt:s', 'a<b', 'a|b', 'nul', 'x/nul', 'a:']) {
    assert.ok(!(await uses(root, 'Write', at)), at);
  }
  assert.ok(!(await uses(root, 'Write', path.join(outside, 'new'))));
  assert.ok(await uses(root, 'Write', path.join(root, 'new')) && (await uses(root, 'Write', path.join(root, 'new').toUpperCase())));
  const file = put(path.join(root, 'kept.txt'));
  assert.ok((await uses(root, 'Write', file)) && !(await uses(root, 'Write', `${file}\\`)) && !(await uses(root, 'Read', `${file}/`)), 'a file is no folder');
  link(outside, path.join(root, 'escape'));
  link(path.join(root, 'nowhere'), path.join(root, 'dangling'));
  assert.ok(!(await uses(root, 'Write', 'escape/new')) && !(await uses(root, 'Read', 'escape/key')) && !(await uses(root, 'Write', 'dangling/x')));
  link(outside, path.join(make(root, 'dist'), 'escape'));
  assert.ok(!(await bash(root, 'rm -rf dist')));
  make(root, 'nested/.git/hooks');
  assert.ok(!(await bash(root, 'rm -rf nested')));
  assert.ok(await bash(root, 'rm -rf src'));
  assert.ok(!(await uses(root, 'Write', 'a/'.repeat(100_000) + 'b')), 'no path is that long');
});

test('secrets are closed to reading, and templates and new local settings are not', async (t) => {
  stores(t);
  const root = folder(t);
  for (const at of ['.env', '.env.local', '.env.production', '.env.test.local', 'backup-updater.key.old', '.claude.json', '.npmrc', 'private.pem']) assert.ok(!(await uses(root, 'Read', at)), at);
  for (const at of ['.env.example', '.env.sample', '.env.template', '.env.dist', 'src/main.rs']) assert.ok(await uses(root, 'Read', at), at);
  assert.ok(await uses(root, 'Write', '.env'));
  assert.ok(await allows(root, 'Grep', { pattern: 'secret' }));
  put(path.join(root, 'sub/.env'));
  assert.ok(!(await allows(root, 'Grep', { path: '.', pattern: 'secret' })), 'a search would read it');
  assert.ok(await allows(root, 'Glob', { pattern: '*' }));
  for (const tool of ['WebFetch', 'Task', 'MultiEdit', 'mcp__x', '']) assert.ok(!(await uses(root, tool, 'a')), tool);
  assert.ok((await allows(root, 'WebSearch', {})) && (await allows(root, 'NotebookEdit', { notebook_path: 'a.ipynb' })));
});

test('commands are decided by their words, and unknown syntax fails closed', async (t) => {
  stores(t);
  const root = folder(t);
  for (const command of [
    'rm -rf dist src/legacy', "rm -- 'a b.txt'", 'rmdir build', "Remove-Item -LiteralPath 'a b.txt' -Recurse -Force", 'git status', 'git -C . log --grep push -n 5',
    "git log --grep 'explain rebase flow'", 'git diff --no-ext-diff --no-textconv', 'git --no-pager log -n5 --oneline',
  ]) assert.ok(await bash(root, command), command);
  for (const command of [
    'rm -rf ..', 'rm -rf .git', 'rm -rf .', 'rm -rf $HOME', 'rm -rf ~', 'rm -rf dist; rm -rf /', 'rm -rf dist/*', 'cmd /c rd /s /q dist', 'git push', "git.exe 'push' origin HEAD",
    'git -C . push origin HEAD', 'git config core.fsmonitor evil', 'git -c alias.p=push p', 'git restore .', 'git checkout .', 'git stash drop', 'git stash clear',
    'git switch -f main', 'git branch --delete --force old', 'git reset --merge', 'git reset --keep', 'git update-ref -d refs/heads/main', 'git reflog expire --expire=now',
    'git worktree remove --force other', 'gh pr merge 42', 'gh release create v1', 'gh api -X DELETE repos/o/r', `python -c 'open("../x","w")'`, 'npm run build',
    'git log --output=../outside', 'git diff --ext-diff', 'git diff --no-ext-diff --no-textconv --out=../outside', 'git log --textc', "git 'sta'", 'git', 'git -C', 'git log -n', 'rm',
    'rm -rf', 'rm -i a', 'git log -nx', 'git diff --no-ext-diff', 'git show --no-textconv',
  ]) assert.ok(!(await bash(root, command)), command);
});

test('a folder nobody can look through is not searched or deleted', windows, async (t) => {
  stores(t);
  const root = folder(t);
  const half = halfName(make(root, 'a'));
  const searched = (): Promise<boolean[]> => Promise.all([allows(root, 'Grep', { path: 'a' }), bash(root, 'rm -r a')]);
  assert.deepEqual(await searched(), [true, true]);
  symlinkSync(root, half, 'junction');
  assert.deepEqual(await searched().finally(() => rmdirSync(half)), [false, false]);
});

test('a search and a deletion find what must stay closed anywhere below their folder', windows, async (t) => {
  stores(t);
  const root = folder(t);
  const outside = folder(t);
  const may = (): Promise<boolean[]> => Promise.all([allows(root, 'Grep', { path: 'src' }), bash(root, 'rm -r src')]);
  for (const at of ['a.ts', 'b/c d.ts', '.github/w.yml', '_x/-y/z.min.js', 'fotos/foto (1).png', 'ação.txt']) put(path.join(root, 'src/deep', at));
  link(make(root, 'other'), path.join(root, 'src/deep/inside'));
  assert.deepEqual(await may(), [true, true]);
  const only = async (at: string, expected: boolean[], raw = false): Promise<void> => {
    const file = path.join(root, 'src/deep/more', at);
    make(path.dirname(file));
    writeFileSync(raw ? `\\\\?\\${file}` : file, '');
    assert.deepEqual(await may(), expected, at);
    unlinkSync(raw ? `\\\\?\\${file}` : file);
    rmSync(path.join(root, 'src/deep/more'), { recursive: true });
  };
  for (const at of ['.env.local', 'x.PEM', 'id_rsa']) await only(at, [false, true]);
  for (const at of ['.git', '.mcp.json', '.faber/verify.local.json']) await only(at, [true, false]);
  for (const at of ['.GIT/config', '.claude.json', 'faber-trust/own-mcp/a', 'no-gh-auth/a', '[id].tsx', '$x', 'a~b']) await only(at, [false, false]);
  for (const at of ['a.', 'a ', 'nul']) await only(at, [false, false], true);
  // Below a link, the names on its real way count too.
  for (const real of ['real[1]', '$real', 're~al', 'real.']) {
    const at = path.join(root, real);
    mkdirSync(`\\\\?\\${at}`);
    writeFileSync(`\\\\?\\${at}\\a.ts`, '');
    link(`\\\\?\\${at}`, path.join(root, 'src/deep/way'));
    assert.deepEqual(await may(), [false, false], real);
    rmdirSync(path.join(root, 'src/deep/way'));
    unlinkSync(`\\\\?\\${at}\\a.ts`);
    rmdirSync(`\\\\?\\${at}`);
  }
  assert.deepEqual(await may(), [true, true]);
  link(outside, path.join(root, 'src/deep/out'));
  assert.deepEqual(await may(), [false, false], 'a link out of the folder');
});

test('a plain file of a listed folder is judged without another question to the disk', windows, (t) => {
  stores(t);
  const root = folder(t);
  const dir = make(root, 'src');
  for (const name of ['a.ts', 'key.pem', '.odd']) put(path.join(dir, name));
  const [odd, plainFile, key] = readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
  // In a project that is not there, whatever asks the disk is refused.
  const judged = (entry: typeof odd): string | null => entry ? entryTarget('Z:\\gone', '\\\\?\\Z:\\gone\\src', entry, false, false) : '';
  assert.deepEqual([judged(odd), judged(plainFile), judged(key)], [null, '\\\\?\\Z:\\gone\\src\\a.ts', null]);
});

test('git may name only what lies in the folder it works in', async (t) => {
  stores(t);
  const root = folder(t);
  const outside = folder(t);
  put(path.join(root, 'README.md'));
  put(path.join(outside, 'updater.key'));
  const diff = 'git diff --no-ext-diff --no-textconv';
  for (const command of [
    `${diff} ${path.join(outside, 'updater.key').replaceAll('\\', '/')} README.md`, `${diff} ../outside README.md`, 'git show --no-ext-diff --no-textconv .env',
    'git log -- ../outside', 'git ls-files -- ../outside', 'git -C ~/outside status', `git -C ${outside} status`,
  ]) assert.ok(!(await bash(root, command)), command);
  assert.ok((await bash(root, `${diff} HEAD README.md`)) && (await bash(root, 'git log --grep push -n 5')));
  make(root, 'src');
  link(outside, path.join(root, 'src/escape'));
  assert.ok(!(await bash(root, 'git -C src diff --no-ext-diff --no-textconv escape/private.txt README.md')));
  assert.ok(await bash(root, 'git -C src log -- README.md'));
  // A trusted folder may have a tilde in its own name.
  const tilde = make(root, 'working~1');
  put(path.join(tilde, 'README.md'));
  assert.ok((await bash(tilde, 'git -C . log --grep push -n 5')) && (await bash(tilde, `${diff} HEAD README.md`)));
  assert.ok(!(await bash(tilde, 'git -C ~/outside status')) && !(await bash(tilde, 'git log -- ../outside')));
});

test('a Store is closed to an AI, and open to Faber\'s own attachments', async (t) => {
  const root = folder(t);
  const data = make(root, 'data');
  stores(t, { profiles: [data] });
  assert.ok(!(await uses(root, 'Write', 'data/x')) && !(await uses(root, 'Write', 'DATA/x')) && (await uses(root, 'Write', 'data2/x')));
  assert.ok(await uses(root, 'Read', 'data/x'));
  assert.ok(hostWriteAllowed(root, 'data/x') && !hostWriteAllowed(root, '../x') && !hostWriteAllowed(root, '.git/x') && !hostWriteAllowed(root, '.'));
});

const tools: Cli = { command: 'C:/Program Files/Tools/codex.exe', prefix: [] };
const resolve = (name: string): Cli => ({ command: `C:/Tools/${name}.exe`, prefix: [] });
test('builds, tests and project tools get a sandboxed command', windows, async (t) => {
  stores(t);
  const root = folder(t);
  const checked = async (command: string, { sandbox = tools as Cli | null, tool = 'Bash', more = {} } = {}): Promise<Record<string, unknown> | null> =>
    (await checkedInput({ root, tool, input: { command, ...more }, sandbox, resolve })) as Record<string, unknown> | null;
  for (const command of ['cargo t --all', 'cargo test', 'npm run build', 'npm test', 'rg pattern src', './scripts/check', 'git status']) {
    const updated = await checked(command, { more: { timeout: 120_000 } });
    const line = String(updated?.command);
    assert.ok(line.includes("'sandbox'") && line.includes('mxc') && line.includes('--include-managed-config'), command);
    assert.equal(updated?.timeout, 120_000);
    assert.equal(await checked(command, { sandbox: null }), null);
  }
  for (const command of ['git push', 'gh pr merge 42', 'rm -rf ..', 'npm run build; cat ../key', 'python -c evil', 'python ../a.py', 'npm publish', 'cargo publish', 'pwsh -File a.ps1 -c x', 'pwsh a.ps1']) {
    assert.equal(await checked(command), null, command);
  }
  assert.ok(String((await checked('cargo test', { tool: 'PowerShell' }))?.command).startsWith('& '));
  assert.equal(await checked('cargo test', { sandbox: { command: 'node', prefix: ['codex.js'] } }), null, 'a launcher could run code before the sandbox');
  assert.equal((await checked('cargo test', { more: { run_in_background: true } }))?.run_in_background, false);
  assert.ok(!Object.hasOwn((await checked('cargo test')) ?? {}, 'run_in_background'));
  const [recursive, plain] = [await checked('rm -rf dist'), await checked("rm -- '-old'")];
  assert.ok(String(recursive?.command).includes(' -Recurse -Force') && String(plain?.command).includes('Remove-Item -LiteralPath') && String(plain?.command).includes('-old') && !String(plain?.command).includes('-Recurse'));
  assert.deepEqual(await checkedInput({ root, tool: 'Write', input: { file_path: 'a', content: 'x' }, sandbox: null, resolve }), { file_path: 'a', content: 'x' });
  assert.equal(await checkedInput({ root, tool: 'Write', input: { file_path: '../a' }, sandbox: tools, resolve }), null);
  const argv = await commandArgv({ root, tool: 'Bash', input: { command: 'npm test -- x' }, sandbox: tools, resolve: () => ({ command: 'C:/node.exe', prefix: ['npm-cli.js'] }) });
  assert.deepEqual(argv?.slice(-6), ['--', 'C:/node.exe', 'npm-cli.js', 'test', '--', 'x']);
  assert.deepEqual(argv?.slice(-9, -7), ['--include-managed-config', '-C']);
});

test('a folder with a name only a program can spell gets no command', windows, async (t) => {
  stores(t);
  const base = folder(t);
  make(base, 'safe');
  const dotted = `\\\\?\\${base}\\safe.`;
  mkdirSync(dotted);
  try {
    const asked = (root: string): Promise<unknown> => checkedInput({ root, tool: 'Bash', input: { command: 'cargo build' }, sandbox: tools, resolve });
    assert.ok(await asked(path.join(base, 'safe')));
    assert.equal(await asked(dotted), null, 'the sandbox would open its neighbour');
  } finally {
    rmdirSync(dotted);
  }
});

test('Faber\'s own command starts only the program it ships', () => {
  assert.deepEqual(faberCommand({ command: 'faber asks --json' }, 'trusted-faber.exe'), ['trusted-faber.exe', 'asks', '--json']);
  assert.deepEqual(faberCommand({ command: 'FABER.EXE asks' }, 'x'), ['x', 'asks']);
  for (const command of ['other asks', 'faber asks; other', '', './faber x']) assert.equal(faberCommand({ command }, 'x'), null, command);
});

test('the home folder, a drive and the system are not for unattended work', windows, (t) => {
  stores(t);
  const dir = folder(t);
  const home = make(dir, 'home');
  const system = ['Windows', 'Program Files', 'AppData'].map((name) => make(dir, name));
  const root = (at: string): string => workingRoot(at) ?? assert.fail(at);
  assert.ok(sensitiveRoot(root(home), home, system) && sensitiveRoot(root(home).toUpperCase(), home, system));
  for (const at of system) assert.ok(sensitiveRoot(root(make(at, 'nested')), home, system));
  assert.ok(sensitiveRoot(path.parse(dir).root, home, system));
  assert.ok(!sensitiveRoot(path.join(dir, 'Windows-other'), home, system) && !sensitiveRoot(path.join(home, 'project'), home, system));
  assert.equal(workingRoot(path.join(dir, 'gone', '..', 'x')), null);
  assert.equal(workingRoot(dir), dir);
});

test('some folders are refused in every mode, by any spelling', windows, async (t) => {
  const dir = folder(t);
  const keys = make(dir, '.ssh/deep');
  link(path.join(dir, '.ssh'), path.join(dir, 'way'));
  const windir = process.env.SystemRoot ?? '';
  for (const at of [keys, path.join(dir, 'way'), path.join(dir, '.AWS. ', 'x'), windir, path.join(windir, 'System32').toLowerCase(), `\\\\?\\${windir}`, '\\\\nohost\\C$\\x', '//localhost/C$/Windows', `${dir}\\a|b`]) {
    assert.ok(await forbiddenFolder(at), at);
  }
  assert.equal(await checkedFolder(`\\\\?\\${dir}`), dir);
  assert.equal(await checkedFolder(path.join(dir, 'absent')), path.join(dir, 'absent'));
  assert.equal(await checkedFolder(path.parse(dir).root), path.parse(dir).root);
  const before = process.env.CODEX_HOME;
  t.after(() => { if (before === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = before; });
  process.env.CODEX_HOME = make(dir, 'moved');
  assert.ok(await forbiddenFolder(path.join(dir, 'moved/x')) && !(await forbiddenFolder(path.join(dir, 'moved2'))));
});

test('a folder whose short spelling means another keeps the long one', windows, (t) => {
  const dir = folder(t);
  make(dir, 'safe');
  const odd = `\\\\?\\${dir}\\safe.`;
  make(odd);
  assert.equal(launched(odd), odd);
  assert.equal(launched(`\\\\?\\${dir}\\safe`), `${dir}\\safe`);
  rmdirSync(odd);
});

test('project temporary files stay in the folder and follow no link', windows, async (t) => {
  stores(t);
  const root = folder(t);
  assert.ok(await prepareTmp(root));
  assert.ok(exists(path.join(root, '.faber/tmp')) && (await prepareTmp(root)));
  const linked = folder(t);
  const outside = folder(t);
  link(outside, path.join(linked, '.faber'));
  assert.ok(!(await prepareTmp(linked)));
  assert.deepEqual(readdirSync(outside), []);
  const within = folder(t);
  link(make(within, 'elsewhere'), path.join(within, '.faber'));
  assert.ok(!(await prepareTmp(within)), 'not even to a place in the folder');
  const alias = path.join(outside, 'alias');
  link(make(outside, 'project'), alias);
  assert.ok(await prepareTmp(alias));
  assert.ok(exists(path.join(outside, 'project/.faber/tmp')));
  const busy = folder(t);
  assert.deepEqual(await Promise.all([1, 2, 3, 4].map(() => prepareTmp(busy))), [true, true, true, true]);
});

test('a Store\'s own scratch folder is used but never made', windows, async (t) => {
  const root = folder(t);
  stores(t, { profiles: [root] });
  assert.ok(!(await prepareTmp(root)) && !exists(path.join(root, '.faber')));
  make(root, '.faber/tmp');
  assert.ok(await prepareTmp(root));
});

test('cleaning the scratch folder leaves what its links lead to', windows, async (t) => {
  stores(t);
  const root = folder(t);
  const outside = folder(t);
  const kept = put(path.join(outside, 'kept.txt'));
  put(path.join(root, '.faber/tmp/a/b.txt'));
  link(outside, path.join(root, '.faber/tmp/a/way'));
  await cleanTmp(root);
  assert.ok(!exists(path.join(root, '.faber/tmp')) && exists(path.join(root, '.faber')) && exists(kept));
  link(outside, path.join(root, '.faber/tmp'));
  await cleanTmp(root);
  assert.ok(exists(kept) && exists(path.join(root, '.faber/tmp')), 'a link in its place is left alone');
  assert.ok(target(root, '.faber/tmp', true, true) === null);
});

/** A program the AI left running: once the cleaning took the first folder away, it puts a link in the place of the last. */
const SWAPS = `
  const fs = require('node:fs');
  const { workerData: { first, last, away, outside }, parentPort } = require('node:worker_threads');
  parentPort.once('message', () => {
    const until = performance.now() + 5000;
    while (performance.now() < until && fs.existsSync(first));
    let swapped = false;
    for (let tries = 0; tries < 500 && !swapped; tries++) {
      try { fs.renameSync(last, away); fs.symlinkSync(outside, last, 'junction'); swapped = true; } catch (error) { if (error.code === 'ENOENT') break; }
    }
    parentPort.postMessage(swapped);
  });
  parentPort.postMessage('ready');`;
test('a link put in a folder\'s place while the scratch folder is cleaned is not followed', windows, async (t) => {
  stores(t);
  let swaps = 0;
  for (let round = 0; round < 5; round++) {
    const root = folder(t);
    const outside = folder(t);
    for (const name of ['a', 'b', 'c']) put(path.join(outside, name));
    const at = (name: string): string => path.join(root, '.faber/tmp', name);
    for (let i = 0; i < 150; i++) put(at(`d${String(i).padStart(3, '0')}/x/y.txt`));
    for (const name of ['a', 'b', 'c']) put(at(`z/${name}`));
    const worker = new Worker(SWAPS, { eval: true, workerData: { first: at('d000'), last: at('z'), away: path.join(root, 'away'), outside } });
    const said = (): Promise<unknown> => new Promise((done, fail) => void worker.once('message', done).once('error', fail));
    await said();
    const swapped = said();
    worker.postMessage('go');
    await cleanTmp(root);
    if (await swapped) swaps++;
    await worker.terminate();
    assert.deepEqual(readdirSync(outside), ['a', 'b', 'c'], `round ${round}`);
  }
  assert.ok(swaps > 0, 'no link was put in place in time');
});
