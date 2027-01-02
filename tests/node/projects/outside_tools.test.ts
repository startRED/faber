import assert from 'node:assert/strict';
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { alike, outsideTools, safeArgs, serverFrom, tablesOf, topValue } from '../../../src/projects/outside_tools.ts';
import { temporaryFolder } from '../temp.ts';

const file = (path: string, text: string): string => {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
  return path;
};
const skill = (root: string, note: string): string => file(join(root, 'SKILL.md'), `---\nname: x\ndescription: ${note}\n---\n\nBody.\n`);
const SECRET = 'sk-Zz9fake0secret1value2never3shown';

test('what each CLI has of its own is found with no list of names, and no value of a key is read out', async () => {
  const home = realpathSync(temporaryFolder('outside'));
  skill(join(home, '.claude/skills/writer'), 'Use when writing');
  file(join(home, '.claude/skills/writer/scripts/go.py'), 'x');
  skill(join(home, 'elsewhere/reader'), 'Use when reading');
  symlinkSync(join(home, 'elsewhere/reader'), join(home, '.claude/skills/reader'), 'junction');
  skill(join(home, '.agents/skills/writer'), 'Use when writing');
  file(join(home, '.claude/commands/close.md'), '---\ndescription: Closes\n---\n\nClose it.');
  const plugin = join(home, '.claude/plugins/cache/shop/helper/1');
  skill(join(plugin, 'skills/plan'), 'Use when planning');
  file(join(home, '.claude/plugins/installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'helper@shop': [{ scope: 'user', installPath: plugin }], 'off@shop': [{ scope: 'user', installPath: plugin }] } }));
  file(join(home, '.claude/settings.json'), JSON.stringify({ enabledPlugins: { 'helper@shop': true, 'off@shop': false }, hooks: { Stop: [{ command: SECRET }] }, env: { X: SECRET } }));
  file(join(home, '.claude.json'), JSON.stringify({ primaryApiKey: SECRET, projects: { p: { mcpServers: { hidden: { command: 'no' } } } }, mcpServers: { search: { type: 'http', url: 'https://search.example/mcp', headers: { Authorization: `Bearer ${SECRET}`, 'X-Title': 'auto' } } } }));
  file(join(home, '.codex/config.toml'), `model = "x"\napi_key = "${SECRET}"\n\n[mcp_servers.maps]\ncommand = "node"\nargs = [\n  "maps.js",\n  "--api-key", "${SECRET}",\n]\n\n[mcp_servers.maps.env]\nMAPS_TOKEN = "${SECRET}"\nMAPS_MODE = "fast"\n\n[other]\nkey = "${SECRET}"\n`);
  file(join(home, '.gemini/config/mcp_config.json'), JSON.stringify({ mcpServers: { maps: { command: 'node' } } }));
  const found = await outsideTools(home, {});
  assert.doesNotMatch(JSON.stringify(found), /Zz9fake/);
  assert.deepEqual(found.map(({ tool }) => [tool.id, tool.vendors.join('+'), tool.programs, tool.needs.join()]), [
    ['server::maps', 'codex+gemini', true, 'MAPS_TOKEN,--api-key'],
    ['server::search', 'claude', false, 'Authorization'],
    ['skill:helper:plan', 'claude', false, ''],
    ['skill::reader', 'claude', false, ''],
    ['skill::writer', 'claude+codex', true, ''],
    ['command::close', 'claude', false, ''],
    ['hooks::claude', 'claude', true, ''],
  ]);
  assert.deepEqual(found[0]!.server, { name: 'maps', revision: '', command: 'node', args: ['maps.js', '--api-key', '<...>'], env: { MAPS_TOKEN: '', MAPS_MODE: 'fast' } });
  assert.deepEqual(found[1]!.server!.headers, { Authorization: '', 'X-Title': 'auto' });
  assert.equal(found[3]!.path, join(home, 'elsewhere', 'reader'), 'a link of the person leads to where they keep it');
  assert.deepEqual([found[4]!.tool.note, found[6]!.tool.name], ['Use when writing', 'Stop']);
  skill(join(home, '.codex/skills/tomorrow'), 'New');
  assert.ok((await outsideTools(home, {})).some(({ tool }) => tool.name === 'tomorrow'));
  assert.deepEqual(await outsideTools(join(home, 'nobody'), {}), []);
});

test('what may be a key is left for the person to write, and the rest of a server comes as it is', () => {
  const plain = ['-y', 'mcp-server-something-long-v2', '--port', '8080', 'C:/tools/run.js', '--root=C:/work', 'stdio', 'src/server.py'];
  assert.deepEqual(safeArgs(plain), plain);
  assert.deepEqual(safeArgs(['@upstash/context7-mcp@latest', 'hunter2', '--mode', 'p4ss', '--db=postgres://u:p@h/x']), ['@upstash/context7-mcp@latest', '<...>', '--mode', '<...>', '--db=<...>']);
  assert.deepEqual(safeArgs(['https://h.example/mcp/hunter2/v1/team-tools']), ['https://h.example/mcp/<...>/v1/team-tools']);
  assert.deepEqual(
    safeArgs(['--token', 'hunter2', '--api-key=abc', 'PASSWORD=x', 'a8F3kd93Jf02mNc83Hd72', '-H', 'X-Key: abc', '--header=Authorization: Bearer abc', 'https://me:pw@h.example/mcp?exaApiKey=abc&mode=fast&code=abcdefgh', 'deadbeef-1234-4cde-8f12-1234567890ab']),
    ['--token', '<...>', '--api-key=<...>', 'PASSWORD=<...>', '<...>', '-H', 'X-Key: <...>', '--header=<...>', 'https://h.example/mcp?exaApiKey=<...>&mode=fast&code=<...>', '<...>'],
  );
  assert.deepEqual(serverFrom('My Maps_2', { url: 'https://h.example/mcp', bearer_token_env_var: 'T' }), { server: { name: 'my-maps-2', revision: '', url: 'https://h.example/mcp', headers: { Authorization: '' } }, needs: ['Authorization'] });
  assert.equal(serverFrom('x', { type: 'sdk' }), undefined);
});

test('only the asked key of a file that also holds a sign-in is parsed', () => {
  assert.deepEqual(topValue('{"a":{"want":{"no":1}},"b":"\\"want\\":{","want":{"x":{"y":"}"}},"c":broken', 'want'), { x: { y: '}' } });
  assert.equal(topValue('{"a":{"want":{}}}', 'want'), null);
  assert.equal(tablesOf('a = 1\n[want]\nb = 2\n[[other]]\nc = 3\n[want.more]\nd = [\n  1,\n]\n[wanted]\ne = 5', 'want'), '[want]\nb = 2\n[want.more]\nd = [\n  1,\n]');
  assert.deepEqual(['Context7 MCP', 'context7', 'mcp-context7'].map(alike), ['context7', 'context7', 'context7']);
});
