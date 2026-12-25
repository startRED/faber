import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { projectNames, rows } from '../../../src/projects/mcp_servers.ts';
import { temporaryFolder } from '../temp.ts';

const file = (path: string, text: string): void => {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
};

test('names and statuses keep each source, and only the catalog\'s have a switch', () => {
  const reported = [{ name: 'personal-reader', status: 'needs-auth' }, { name: 'project-reader', status: 'failed' }, { name: 'faber-chrome-devtools', status: 'connected' }, { name: 'own-x' }, { name: 'own-of-the-cli' }];
  const known = { added: new Set(['faber-chrome-devtools', 'own-x']), installed: new Set(['faber-chrome-devtools', 'faber-other']), disabled: new Set(['faber-other']), project: new Set(['project-reader']) };
  assert.deepEqual(rows(reported, known), [
    { name: 'faber-chrome-devtools', source: 'catalog', status: 'connected', enabled: true },
    { name: 'faber-other', source: 'catalog', enabled: false },
    { name: 'own-of-the-cli', source: 'user' },
    { name: 'own-x', source: 'own' },
    { name: 'personal-reader', source: 'user', status: 'needs-auth' },
    { name: 'project-reader', source: 'project', status: 'failed' },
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
    assert.deepEqual([...(await projectNames(home, vendor, home, read))], []);
    assert.deepEqual([...(await projectNames(project, vendor, home, read))], [name]);
  }
  const linked = realpathSync(temporaryFolder('linked'));
  symlinkSync(join(home, '.codex'), join(linked, '.codex'), 'junction');
  symlinkSync(join(home, '.agents'), join(linked, '.agents'), 'junction');
  for (const vendor of ['codex', 'gemini'] as const) assert.deepEqual([...(await projectNames(linked, vendor, home, read))], []);
  // A project that holds the person's folder must not follow a link to its setup.
  const ancestor = realpathSync(temporaryFolder('ancestor'));
  file(join(ancestor, 'person/.codex/config.toml'), '[mcp_servers.private]\ncommand = "never read"\n');
  symlinkSync(join(ancestor, 'person/.codex'), join(ancestor, '.codex'), 'junction');
  assert.deepEqual([...(await projectNames(ancestor, 'codex', join(ancestor, 'person'), read))], []);
  assert.ok(reads.length === 3 && reads.every((path) => path.startsWith(project)), 'only the project files were read');
});

test('a file that is not what it should be names nothing', async () => {
  const project = realpathSync(temporaryFolder('project'));
  for (const text of ['', '[]', '{"mcpServers":[1]}', '{"mcpServers":', `{"mcpServers":{"a":1},"x":"${'y'.repeat(1024 * 1024)}"}`]) {
    file(join(project, '.mcp.json'), text);
    assert.equal((await projectNames(project, 'claude', undefined)).size, 0);
  }
});
