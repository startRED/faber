import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { inputHash } from '../../../src/core/model.ts';
import { workers } from '../../../src/lib/workers.ts';
import { projectNames, projectSetup, rows } from '../../../src/projects/mcp_servers.ts';
import { temporaryFolder } from '../temp.ts';

const pool = workers();
after(() => pool.close());

const file = (path: string, text: string): void => {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
};

test('names and statuses keep each source, and the person\'s own in Faber have no switch', () => {
  const reported = [{ name: 'personal-reader', status: 'needs-auth' }, { name: 'project-reader', status: 'failed' }, { name: 'faber-chrome-devtools', status: 'connected' }, { name: 'own-x' }, { name: 'own-of-the-cli' }];
  const known = { vendor: 'codex' as const, added: new Set(['faber-chrome-devtools', 'own-x']), installed: new Set(['faber-chrome-devtools', 'faber-other']), disabled: new Set(['faber-other']), project: new Set(['project-reader']) };
  assert.deepEqual(rows(reported, known), [
    { name: 'faber-chrome-devtools', source: 'catalog', status: 'connected', enabled: true },
    { name: 'faber-other', source: 'catalog', enabled: false },
    { name: 'own-of-the-cli', source: 'user', enabled: true },
    { name: 'own-x', source: 'own' },
    { name: 'personal-reader', source: 'user', status: 'needs-auth', enabled: true },
    { name: 'project-reader', source: 'project', status: 'failed', enabled: true },
  ]);
});

test('what Claude Code opens by itself has a switch, and its row stays while it is off', () => {
  const known = { vendor: 'claude' as const, added: new Set<string>(), installed: new Set<string>(), disabled: new Set(['claude/maps', 'claude/reader', 'own-x']), project: new Set(['reader']) };
  assert.deepEqual(rows([{ name: 'claude.ai Slack', status: 'connected' }, { name: 'search', status: 'connected' }], known), [
    { name: 'claude.ai Slack', source: 'user', status: 'connected' },
    { name: 'maps', source: 'user', enabled: false },
    { name: 'reader', source: 'project', enabled: false },
    { name: 'search', source: 'user', status: 'connected', enabled: true },
  ]);
  assert.deepEqual(rows([], { ...known, vendor: 'codex' }), [], "another tool's list does not show them");
  assert.deepEqual(rows([{ name: 'codex_apps', fixed: true }, { name: 'maps' }], { ...known, vendor: 'codex', disabled: new Set(['claude/maps', 'codex/search']) }), [
    { name: 'codex_apps', source: 'user' },
    { name: 'maps', source: 'user', enabled: true },
    { name: 'search', source: 'user', enabled: false },
  ]);
});

test('names come only from the project\'s files, never from the person\'s own setup', async () => {
  const [home, project] = [realpathSync(temporaryFolder('home')), realpathSync(temporaryFolder('project'))];
  for (const root of [home, project]) {
    file(join(root, '.codex/config.toml'), '[mcp_servers."project.reader"]\ncommand = \'private value\'\n');
    file(join(root, '.mcp.json'), '{"mcpServers":{"project-reader":{"env":{"TOKEN":"private value"}}}}');
    file(join(root, '.agents/mcp_config.json'), '{"mcpServers":{"project-tools":{}}}');
  }
  const reads: string[] = [];
  const read = async (path: string): Promise<string> => {
    reads.push(path);
    return readFileSync(path, 'utf8');
  };
  for (const [vendor, name] of [['claude', 'project-reader'], ['codex', 'project.reader'], ['gemini', 'project-tools']] as const) {
    assert.deepEqual([...(await projectNames(pool, home, vendor, home, read))], []);
    assert.deepEqual([...(await projectNames(pool, project, vendor, home, read))], [name]);
  }
  const linked = realpathSync(temporaryFolder('linked'));
  symlinkSync(join(home, '.codex'), join(linked, '.codex'), 'junction');
  symlinkSync(join(home, '.agents'), join(linked, '.agents'), 'junction');
  for (const vendor of ['codex', 'gemini'] as const) assert.deepEqual([...(await projectNames(pool, linked, vendor, home, read))], []);
  // A project that holds the person's folder must not follow a link to its setup.
  const ancestor = realpathSync(temporaryFolder('ancestor'));
  file(join(ancestor, 'person/.codex/config.toml'), '[mcp_servers.private]\ncommand = "never read"\n');
  symlinkSync(join(ancestor, 'person/.codex'), join(ancestor, '.codex'), 'junction');
  assert.deepEqual([...(await projectNames(pool, ancestor, 'codex', join(ancestor, 'person'), read))], []);
  assert.ok(reads.length === 3 && reads.every((path) => path.startsWith(project)), 'only the project files were read');
});

test('a file that is not what it should be names nothing', async () => {
  const project = realpathSync(temporaryFolder('project'));
  for (const text of ['', '[]', '{"mcpServers":[1]}', '{"mcpServers":', `{"mcpServers":{"a":1},"x":"${'y'.repeat(1024 * 1024)}"}`]) {
    file(join(project, '.mcp.json'), text);
    assert.equal((await projectNames(pool, project, 'claude', undefined)).size, 0);
  }
});

test('how a server is set up is read within bounds and through no link, a long file off the main loop', async () => {
  const [project, elsewhere] = [realpathSync(temporaryFolder('project')), realpathSync(temporaryFolder('elsewhere'))];
  const maps = { command: 'maps', args: ['b', 'a'], env: { Z: '1', A: '2' } };
  const path = join(project, '.mcp.json');
  const asked: string[] = [];
  const jobs = { run: ((name: 'serverSetup', ...args: [string, string]) => (asked.push(name), pool.run(name, ...args))) as typeof pool.run };
  const setup = (): Promise<string | undefined> => projectSetup(jobs, project, 'maps', undefined);
  assert.equal(await setup(), undefined);
  file(path, JSON.stringify({ mcpServers: { maps } }));
  assert.deepEqual([await setup(), asked], [inputHash(maps), []]);
  file(path, JSON.stringify({ mcpServers: { maps }, more: 'x'.repeat(600 * 1024) }));
  assert.deepEqual([await setup(), asked], [inputHash(maps), ['serverSetup']]);
  for (const text of ['{"mcpServers":{"maps":null}}', '{"mcpServers":[]}', '{"mcpServers":', JSON.stringify({ mcpServers: { maps }, more: 'x'.repeat(1024 * 1024) })]) {
    file(path, text);
    assert.equal(await setup(), undefined);
  }
  rmSync(path);
  file(join(elsewhere, '.mcp.json'), JSON.stringify({ mcpServers: { maps } }));
  // Windows lets only an administrator make a link to a file.
  if (process.platform !== 'win32') {
    symlinkSync(join(elsewhere, '.mcp.json'), path);
    assert.equal(await setup(), undefined);
  }
});
