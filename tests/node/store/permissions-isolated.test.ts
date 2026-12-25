// What an isolated or guarded session can never reach, and what its child commands are not given. Ported from
// `engine/tests/project_security.rs`.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { allows } from '../../../src/store/permissions/commands.ts';
import { guardedCommandArgv, type Approved } from '../../../src/store/permissions/guarded.ts';
import { deniesDataWrite } from '../../../src/store/permissions/request.ts';
import { childEnv, dataSandboxConfig, sandboxConfig, type Table } from '../../../src/store/permissions/sandbox.ts';
import { folder, link, make, put, stores, windows } from './permissions_support.ts';

interface Files { [place: string]: unknown; ':workspace_roots': Record<string, unknown> }
const filesOf = (options: Table): Files => (options[`permissions.${String(options.default_permissions)}`] as { filesystem: Files }).filesystem;

test('an isolated profile denies the sign-in folders of the person and of the project, and grants no other place to write', async (t) => {
  stores(t);
  const options = await sandboxConfig(folder(t), true);
  const files = filesOf(options);
  for (const place of ['~/.claude', '~/.codex']) assert.equal(files[place], 'deny', place);
  for (const place of ['.claude', '.codex', '.gemini']) assert.equal(files[':workspace_roots'][place], 'deny', place);
  assert.deepEqual(options['sandbox_workspace_write.writable_roots'], [], 'no cache of the person becomes writable');
});

test('a file of sign-ins inside the project is denied in the profile and refused to a read', async (t) => {
  stores(t);
  const root = folder(t);
  const files = filesOf(await sandboxConfig(root, true))[':workspace_roots'];
  for (const name of ['.credentials.json', 'credentials.json', 'auth.json']) {
    put(path.join(root, name), 'synthetic');
    assert.equal(await allows(root, 'Read', { file_path: name }), false, name);
    assert.equal(files[`**/${name}`], 'deny', name);
  }
  put(path.join(root, 'notes.txt'), 'x');
  assert.equal(await allows(root, 'Read', { file_path: 'notes.txt' }), true);
});

test('a child command gets no Git transport, no GitHub token, no setting of its own for Git, and Node follows no link upward', () => {
  const env = childEnv(path.join('work', 'repo'));
  assert.equal(env.GIT_ALLOW_PROTOCOL, '');
  for (const token of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN']) assert.equal(env[token], '', token);
  assert.deepEqual([env.GIT_CONFIG_VALUE_0, env.GIT_CONFIG_VALUE_1, env.GIT_OPTIONAL_LOCKS, env.GIT_CONFIG_PARAMETERS], ['false', '/dev/null', '0', '']);
  assert.equal(env.NODE_OPTIONS, '--preserve-symlinks --preserve-symlinks-main');
});

test('a sandboxed command names its profile with the flag, and reading rules name an exact folder', windows, async (t) => {
  const base = folder(t);
  const [data, root] = [make(base, 'Faber'), make(base, 'project')];
  stores(t, { profiles: [data] });
  make(root, 'repo/.git');
  const files = filesOf(await sandboxConfig(root, true))[':workspace_roots'];
  assert.equal(files['repo/.git'], 'read');
  assert.ok(Object.entries(files).every(([place, access]) => !place.includes('*') || access !== 'read'), 'a read pattern would need an exact prefix');
  const asked: Approved = { root, mode: 'ask', tool: 'Bash', input: { command: 'cargo test' }, sandbox: { command: 'C:/fixtures/codex.exe', prefix: [] }, resolve: () => ({ command: 'C:/fixtures/cargo.exe', prefix: [] }) };
  const argv = await guardedCommandArgv(asked);
  assert.ok(argv?.includes('--permission-profile'), JSON.stringify(argv));
});

test('a Store reached through a link protects only the Store, not the folder that holds it', async (t) => {
  const root = folder(t);
  const [data, project] = [make(root, 'data'), make(root, 'project')];
  const alias = path.join(root, 'alias');
  link(root, alias);
  stores(t, { profiles: [path.join(alias, 'data')] });
  for (const cwd of [project, path.join(alias, 'project')]) {
    assert.equal(filesOf(dataSandboxConfig(cwd, true))[':workspace_roots']['.'], 'write', cwd);
    assert.equal(await deniesDataWrite('ask', 'Write', { file_path: 'new/folder/notes.txt' }, cwd), false, cwd);
    for (const target of [path.join(data, 'new/settings.json'), path.join(alias, 'data/new/settings.json')]) assert.equal(await deniesDataWrite('ask', 'Write', { file_path: target }, cwd), true, target);
  }
});

test('the warning of Full access names the data folder of Faber and the sign-in folders, in every language', () => {
  for (const [language, sentence] of [
    ['en', "Full access can also change Faber's own data folder"],
    ['pt-BR', 'O Acesso total também permite alterar a pasta de dados'],
    ['es', 'Acceso total también permite cambiar la carpeta de datos'],
    ['fr', 'L’accès total permet aussi de modifier le dossier de données'],
    ['de', 'Vollzugriff erlaubt auch Änderungen im Datenordner'],
  ] as const) {
    const locale = readFileSync(path.join(import.meta.dirname, '../../../ui/locales', `${language}.ts`), 'utf8');
    assert.ok(locale.includes(sentence), language);
    const warning = locale.split('\n').find((line) => line.includes('set.permissionsDontAskBody')) ?? '';
    for (const named of ['.claude', '.codex', '.ssh', 'hooks', 'Claude Code', 'Codex']) assert.ok(warning.toLowerCase().includes(named.toLowerCase()), `${language} ${named}`);
  }
});
