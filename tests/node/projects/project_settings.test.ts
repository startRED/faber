import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { codexFolders, type Found, found, foundBy, loads, state, trusted } from '../../../src/projects/project_settings.ts';
import { temporaryFolder } from '../temp.ts';

const file = (path: string, text: string): void => {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
};
const record = (files: Found): Record<string, string[]> => Object.fromEntries([...files].map(([name, hash]) => [name, hash === null ? [] : [hash]]));
const SETTINGS = '.claude/settings.json';

test('a folder with nothing that runs asks nothing, and trust holds for those contents alone', async () => {
  const dir = temporaryFolder('settings');
  const folder = join(dir, 'repo');
  mkdirSync(join(folder, '.claude'), { recursive: true });
  file(join(folder, 'CLAUDE.md'), 'rules');
  const look = (): Promise<Found> => found(folder, dir);
  assert.deepEqual(state(await look(), {}), { files: [], trusted: true, revision: null }, 'rules alone run nothing');
  file(join(folder, SETTINGS), '{\n}\n');
  file(join(folder, '.mcp.json'), '{}');
  const asked = state(await look(), {});
  assert.deepEqual([asked.files, asked.trusted], [[SETTINGS, '.mcp.json'], false]);
  const kept = record(await look());
  assert.ok(trusted(await look(), kept));
  file(join(folder, SETTINGS), '{\r\n}\r\n');
  assert.ok(trusted(await look(), kept), 'other line ends are the same contents');
  file(join(folder, SETTINGS), '{"hooks":{}}');
  assert.ok(!trusted(await look(), kept), 'changed contents are asked about again');
  assert.notEqual(state(await look(), kept).revision, asked.revision);
  file(join(folder, SETTINGS), '{\n}\n');
  file(join(folder, '.claude/settings.local.json'), '{}');
  assert.ok(!trusted(await look(), kept), 'a new file is asked about');
});

test('skills, commands, agents and hook scripts are part of what is trusted', async () => {
  const dir = temporaryFolder('settings');
  for (const name of ['agents', 'commands', 'hooks', 'output-styles', 'skills', 'workflows']) {
    const folder = join(dir, name);
    const tree = `.claude/${name}`;
    mkdirSync(join(folder, tree, 'deep'), { recursive: true });
    const look = (): Promise<Found> => found(folder, dir);
    assert.equal((await look()).size, 0, 'an empty folder holds nothing');
    file(join(folder, tree, 'deep/one.md'), 'allowed-tools: Bash');
    const kept = record(await look());
    assert.deepEqual(Object.keys(kept), [tree]);
    file(join(folder, tree, 'deep/one.md'), 'allowed-tools: Bash(*)');
    assert.ok(!trusted(await look(), kept), `${name}: an edited file`);
    file(join(folder, tree, 'deep/one.md'), 'allowed-tools: Bash');
    assert.ok(trusted(await look(), kept));
    file(join(folder, tree, 'two.md'), 'x');
    assert.ok(!trusted(await look(), kept), `${name}: an added file`);
  }
});

test("the folders up to the repository's root count, and servers count all the way up", async () => {
  const dir = temporaryFolder('settings');
  const repo = join(dir, 'work/repo');
  const folder = join(repo, 'app');
  mkdirSync(folder, { recursive: true });
  mkdirSync(join(repo, '.git'));
  file(join(dir, 'work', SETTINGS), '{}');
  file(join(repo, SETTINGS), '{}');
  assert.deepEqual([...(await found(folder, dir)).keys()].filter((name) => !name.endsWith('.mcp.json')), [`../${SETTINGS}`], 'above the repository is another project');
  file(join(dir, '.mcp.json'), '{}');
  assert.ok((await found(folder, dir)).has('../../../.mcp.json'), 'a server above home starts too');
});

test("a separate copy is held to the main checkout's files too", async () => {
  const dir = temporaryFolder('settings');
  const [main, copy] = [join(dir, 'main'), join(dir, 'copy')];
  for (const at of [main, copy]) file(join(at, SETTINGS), '{}');
  mkdirSync(join(main, '.git/worktrees/copy'), { recursive: true });
  file(join(copy, '.git'), `gitdir: ${join(main, '.git/worktrees/copy')}\n`);
  const kept = record(await found(main, dir));
  assert.deepEqual([...(await found(copy, dir)).keys()], [SETTINGS, `main:${SETTINGS}`]);
  assert.ok(trusted(await found(copy, dir), kept), 'the same contents the person said yes to');
  file(join(main, '.claude/settings.local.json'), '{"hooks":{}}');
  assert.ok(!trusted(await found(copy, dir), kept), 'a new file in the main checkout loads in the copy');
});

test('each CLI waits only for its own files, and Codex is told every folder up to the root', async () => {
  const dir = temporaryFolder('settings');
  const repo = join(dir, 'Repo');
  const folder = join(repo, 'app');
  mkdirSync(folder, { recursive: true });
  mkdirSync(join(repo, '.git'));
  mkdirSync(join(repo, '.codex'));
  assert.equal((await foundBy('codex', folder, dir)).size, 0, 'an empty folder holds nothing');
  file(join(repo, '.codex/config.toml'), '[mcp_servers.x]');
  const look = (): Promise<Found> => found(folder, dir);
  assert.deepEqual([...(await look()).keys()], ['../.codex']);
  assert.deepEqual(await foundBy('codex', folder, dir), await look());
  assert.equal((await foundBy('local', folder, dir)).size, 0);
  const kept = record(await look());
  assert.ok(loads(await look(), kept, 'codex') && !loads(await look(), {}, 'codex'));
  assert.ok(!loads(await look(), kept, 'claude'), "a yes to one CLI's files is not an empty yes to the other's");
  file(join(repo, '.codex/hooks.json'), '{}');
  assert.ok(!loads(await look(), kept, 'codex'), 'an added file is asked about');
  const names = await codexFolders(folder, dir);
  for (const one of [folder, repo]) assert.ok(names.includes(process.platform === 'win32' ? one.toLowerCase() : one), one);
  assert.ok(names.every((name) => !name.includes('?')));
});

test("what Antigravity runs from the folder counts and the project's skills do not", async () => {
  const dir = temporaryFolder('settings');
  mkdirSync(join(dir, '.git'));
  file(join(dir, '.agents/skills/a/SKILL.md'), 'x');
  assert.equal((await foundBy('gemini', dir, undefined)).size, 0);
  for (const name of ['.agents/hooks.json', '.agents/mcp_config.json', '_agents/hooks.json']) file(join(dir, name), '{}');
  const files = await foundBy('gemini', dir, undefined);
  assert.deepEqual([...files.keys()], ['.agents/hooks.json', '.agents/mcp_config.json', '_agents']);
  assert.ok(loads(files, record(files), 'gemini') && !loads(files, record(files), 'claude'));
});

test('a copy that points at another machine is never trusted', async () => {
  const dir = temporaryFolder('settings');
  file(join(dir, '.git'), 'gitdir: //nobody.invalid/share/.git/worktrees/x\n');
  const files = await found(dir, undefined);
  assert.equal(files.get('main:.git'), null);
  assert.ok(!trusted(files, { 'main:.git': ['null'] }));
});

test('a link is never trusted', async () => {
  const dir = temporaryFolder('settings');
  const folder = join(dir, 'repo');
  mkdirSync(folder);
  file(join(dir, 'away/settings.json'), '{}');
  symlinkSync(join(dir, 'away'), join(folder, '.claude'), 'junction');
  const files = await found(folder, dir);
  assert.equal(files.get(SETTINGS), null);
  assert.equal(state(files, {}).revision, null);
});
