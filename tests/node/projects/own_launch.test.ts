import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { MAX_SERVERS } from '../../../src/core/own_servers.ts';
import { type Asked, identity, joined, nodeTool, resolve, session } from '../../../src/projects/own_launch.ts';
import type { OwnServer } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';

const FILES: OwnServer = { name: 'files', revision: '1', command: 'npx', args: ['-y', 'a b & c'], env: { TOKEN: 's3cret' } };
const DOCS: OwnServer = { name: 'docs', revision: '2', url: 'https://example.com/mcp', headers: { Authorization: 'Bearer s3cret' } };
const SAVED = [FILES, DOCS];
const FULL: Asked = { area: 'project', permissions: 'dontAsk', disabled: [] };
const node = () => ({ command: 'node', prefix: ['npx-cli.js'] });

test('only projects in Full access get them, and a switched off one stays out', async () => {
  const folder = temporaryFolder('own');
  const full = await session(SAVED, FULL, folder, node);
  assert.deepEqual(full.servers.map((server) => server.name), ['own-files', 'own-docs']);
  assert.deepEqual(full.servers[1]?.remote, { url: DOCS.url, headers: DOCS.headers });
  // npx starts apart from the project's folder; each argument stays one, with no shell.
  const [neutral, leave] = [join(folder, 'npm'), join(folder, 'leave-project.cjs')];
  assert.deepEqual(readdirSync(neutral), []);
  assert.deepEqual(full.servers[0]?.args, ['--require', leave, 'npx-cli.js', '--prefix', neutral, '-y', 'a b & c']);
  assert.match(readFileSync(leave, 'utf8'), /process\.chdir/);
  assert.deepEqual(full.servers[0]?.env, { TOKEN: 's3cret', NoDefaultCurrentDirectoryInExePath: '1' });
  assert.equal(full.identity, 'docs@2,files@1');
  for (const over of [{ area: 'chat' }, { permissions: 'ask' }, { permissions: 'plan' }, { permissions: 'isolated' }] as const) {
    assert.deepEqual(await session(SAVED, { ...FULL, ...over }, folder, node), { servers: [], folder });
  }
  const off = await session(SAVED, { ...FULL, disabled: ['own-files'] }, folder, node);
  assert.deepEqual([off.servers.length, off.identity], [1, 'docs@2']);
  assert.deepEqual((await session(SAVED, FULL, folder, () => null)).servers.map((server) => server.name), ['own-docs']);
  const many = Array.from({ length: 40 }, (_, n) => ({ ...DOCS, name: String(n) }));
  assert.equal((await session(many, FULL, folder, node)).servers.length, MAX_SERVERS, 'a list edited by hand is capped too');
});

test('a program that is not npm keeps its own arguments and folder', async () => {
  const saved = [{ name: 'x', revision: '1', command: 'C:/tools/npxy.exe', args: ['a'] }];
  const { servers } = await session(saved, FULL, temporaryFolder('own'), () => ({ command: 'C:/tools/npxy.exe', prefix: [] }));
  assert.deepEqual(servers, [{ name: 'own-x', command: 'C:/tools/npxy.exe', args: ['a'], env: {} }]);
});

test('the identity follows what is saved and never holds a value', () => {
  assert.equal(joined('servers:a', identity(SAVED, FULL)), 'servers:a+docs@2,files@1');
  assert.equal(joined('servers:a', identity([], FULL)), 'servers:a');
});

test('npm resolves to node and its own script, not to a shim that needs a shell', () => {
  const files = ['C:\\Node\\npm.cmd', 'C:\\Node\\node.exe', 'C:\\Node\\node_modules\\npm\\bin\\npm-cli.js'];
  const there = (path: string): boolean => files.includes(path);
  assert.deepEqual(nodeTool('npm', 'C:\\Other;C:\\Node\\', true, there), { command: files[1], prefix: [files[2]] });
  assert.equal(nodeTool('npx', 'C:\\Node', true, there), null, 'npx has no script here');
  assert.equal(nodeTool('git', 'C:\\Node', true, () => true), null);
  for (const near of ['.', '.\\bin', 'bin', '']) assert.equal(nodeTool('npm', near, true, () => true), null, `${near}: a folder of the project`);
  assert.equal(nodeTool('npm', '.:bin', false, () => true), null);
  assert.deepEqual(nodeTool('npx', '/usr/bin', false, () => true), { command: '/usr/bin/node', prefix: ['/usr/lib/node_modules/npm/bin/npx-cli.js'] });
});

test('a command with a path is a full path to a program and never a script of the shell', () => {
  assert.deepEqual(resolve(process.execPath), { command: process.execPath, prefix: [] });
  for (const command of ['./node', 'a\\b', join(import.meta.dirname, 'missing.exe'), `${process.execPath}.cmd`]) assert.equal(resolve(command), null, command);
});
