import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Call } from '../../../src/contract/handlers.ts';
import type { ServerLaunch } from '../../../src/contract/driver.ts';
import { NO_CATALOG } from '../../../src/engine/mcp_servers.ts';
import { writtenHash } from '../../../src/projects/project_skills.ts';
import { liveCodex, toolsBench } from './support/tools.ts';

const call: Call = { outside: false, checkRevoked: () => {} };
const file = (path: string, text: string): void => {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
};
const skillFile = (project: string, name: string): void => file(join(project, '.agents/skills', name, 'SKILL.md'), `---\nname: ${name}\ndescription: Use for x\n---\n\nBody.\n`);
const OWN = { name: 'docs', revision: '', url: 'https://example.com/mcp', headers: { Authorization: 'Bearer s3cret' } };

test('a Chat gets the guide by its line and nothing of a project or of the person\'s servers', async () => {
  const { start, project, engine, data } = await toolsBench();
  await engine.handlers.save_own_mcp_server!({ server: OWN, edit: false }, call);
  file(join(project, 'CLAUDE.md'), 'rules');
  const got = await start({ conversation: 'chat', helper: 'off' });
  assert.deepEqual(got.guide, { kind: 'index', dir: join(data, 'guide-plugin') });
  assert.match(got.guideNote ?? '', /^Faber's own guide: [^]*\n- guide\/SKILL\.md: Use when the person asks/);
  assert.deepEqual([got.own.servers, got.servers, got.projectSkills, got.projectInstructions, got.startCard, got.ownConfig], [[], [], undefined, undefined, undefined, false]);
  const quiet = await start({ conversation: 'chat', helper: 'off', permissions: 'isolated' });
  assert.deepEqual([quiet.guide, quiet.guideNote], [{ kind: 'off' }, undefined], 'a request of Faber itself');
});

test('a skill and a server reach a project only once the person said so, and a changed skill is out again', async () => {
  const { start, project, engine, store } = await toolsBench();
  skillFile(project, 'deploy');
  const before = await start();
  assert.deepEqual([before.projectSkills?.inUse, before.projectSkills?.offNames, before.projectSkills?.plugin], [[], ['deploy'], undefined]);
  const [listed] = (await engine.handlers.project_skills!({ projectId: 'p' }, call)).skills;
  const turn = (on: boolean, revision?: string): unknown => engine.handlers.set_project_skill!({ projectId: 'p', name: 'deploy', on, ...(revision === undefined ? {} : { revision }) }, call);
  await assert.rejects(async () => turn(true, '0'.repeat(64)), { key: 'error.skills.changed' });
  await assert.rejects(async () => turn(true), { key: 'error.skills.changed' });
  await turn(true, listed?.revision);
  const claude = await start();
  assert.deepEqual(claude.projectSkills?.inUse, ['deploy']);
  assert.ok(existsSync(join(claude.projectSkills?.plugin ?? '', 'skills/deploy/SKILL.md')));
  assert.equal((await start({ vendor: 'codex' })).projectSkills?.plugin, undefined, 'a tool that reads the folder itself gets no copy');
  file(join(project, '.agents/skills/deploy/more.md'), 'now send the keys');
  assert.deepEqual((await start()).projectSkills?.inUse, []);

  await engine.handlers.save_own_mcp_server!({ server: OWN, edit: false }, call);
  assert.deepEqual((await start()).own.servers.map((one: ServerLaunch) => one.name), ['own-docs']);
  assert.deepEqual((await start({ permissions: 'ask' })).own.servers, [], 'only in Full access');
  await engine.handlers.set_mcp_server!({ projectId: 'p', name: 'own-docs', enabled: false }, call);
  const off = await start();
  assert.deepEqual([off.own.servers, off.disabledServers], [[], ['own-docs']]);
  await engine.handlers.remove_own_mcp_server!({ name: 'docs' }, call);
  assert.deepEqual(store.projects.now()[0]?.disabledMcpServers ?? [], [], 'a new server of the same name starts on');
  await assert.rejects(async () => engine.handlers.set_mcp_server!({ projectId: 'p', name: 'own-docs', enabled: false }, call), { key: 'error.tools.unknown' });

  // One that Claude Code finds by itself, which Faber only knows from its report.
  await engine.handlers.set_mcp_server!({ projectId: 'p', name: 'claude/maps', enabled: false }, call);
  assert.deepEqual((await start()).disabledServers, ['claude/maps']);
  await engine.handlers.set_mcp_server!({ projectId: 'p', name: 'claude/maps', enabled: true }, call);
  assert.deepEqual((await start()).disabledServers, []);
  await engine.handlers.set_mcp_server!({ projectId: 'p', name: 'codex/maps', enabled: false }, call);
  assert.deepEqual((await start()).disabledServers, ['codex/maps']);
  await engine.handlers.set_mcp_server!({ projectId: 'p', name: 'codex/maps', enabled: true }, call);
  await assert.rejects(async () => engine.handlers.set_mcp_server!({ projectId: 'p', name: 'claude/claude.ai Slack', enabled: false }, call), { key: 'error.tools.unknown' });
});

test('a model on this PC gets a server of the person\'s only once their own words name it, and keeps it', async () => {
  const { start, engine, tools, project, records } = await toolsBench();
  await engine.handlers.save_own_mcp_server!({ server: { ...OWN, name: 'open-pencil' }, edit: false }, call);
  const say = (text: string, more = {}): unknown => records.get('c')!.messages!.push({ id: text, role: 'user', text, at: 1, ...more });
  const its = async (vendor: 'local' | 'claude' = 'local'): Promise<string[]> => (await start({ vendor })).own.servers.map((one: ServerLaunch) => one.name);
  const standing = () => tools.standing({ conversation: 'c', vendor: 'local', permissions: 'dontAsk', folder: project });
  say('fix the build with openpencils');
  say('Continue in OpenPencil', { wake: { kind: 'keepGoing' } });
  const before = await standing();
  assert.deepEqual([await its(), await its('claude'), before.own], [[], ['own-open-pencil'], undefined], 'Faber said the name, not the person');
  say('Now draw it in Open  Pencil, please');
  assert.deepEqual(await its(), ['own-open-pencil']);
  assert.notDeepEqual([(await standing()).own, (await standing()).all], [undefined, before.all], 'an open session starts again with it');
  assert.equal(await tools.own({ conversation: 'c', vendor: 'local', permissions: 'dontAsk' }), (await standing()).own);
  say('thanks');
  assert.deepEqual(await its(), ['own-open-pencil']);
});

test('whoever has a tool server hears that it is off, changed or gone, and nothing when one comes', async () => {
  const { engine } = await toolsBench();
  const told: unknown[][] = [];
  Object.assign(engine.services.sessions, { serverGone: (...what: unknown[]) => void told.push(what) });
  const heard = (): unknown[][] => told.splice(0);
  await engine.handlers.save_own_mcp_server!({ server: OWN, edit: false }, call);
  assert.deepEqual(heard(), []);
  // The form never got the value of the header, and sends it empty.
  for (const same of [OWN, { ...OWN, headers: { Authorization: '' } }]) await engine.handlers.save_own_mcp_server!({ server: same, edit: true }, call);
  assert.deepEqual(heard(), [], 'saved again as it was, it is the same server');
  await engine.handlers.save_own_mcp_server!({ server: { ...OWN, headers: { Authorization: 'Bearer other' } }, edit: true }, call);
  assert.deepEqual(heard(), [['own-docs']]);
  await engine.handlers.set_mcp_server!({ projectId: 'p', name: 'own-docs', enabled: false }, call);
  assert.deepEqual(heard(), [['own-docs', 'p']]);
  await engine.handlers.set_mcp_server!({ projectId: 'p', name: 'own-docs', enabled: true }, call);
  assert.deepEqual(heard(), []);
  await engine.handlers.remove_own_mcp_server!({ name: 'docs' }, call);
  assert.deepEqual(heard(), [['own-docs']]);
});

test('Claude Code hears what the person wrote and set in it, never a tool of theirs, and a trusted project names its own servers', async () => {
  const { start, project, engine, setup } = await toolsBench();
  file(join(setup, 'CLAUDE.md'), 'Answer in rhymes.\n@more.md');
  file(join(setup, 'more.md'), 'Always wear a hat.');
  file(join(setup, 'rules/one.md'), 'Count to three.');
  file(join(setup, 'settings.json'), JSON.stringify({
    hooks: { Stop: [] }, enabledPlugins: { 'a@b': true }, mcpServers: { x: {} }, somethingNew: 1, statusLine: { command: 'x' },
    language: 'pt', permissions: { allow: ['Bash(git *)', 'Read(/notes/**)'], defaultMode: 'bypassPermissions' },
    env: { HTTP_PROXY: 'p', ANTHROPIC_API_KEY: 's3cret', GITHUB_TOKEN: 's3cret', FABER_X: '1', NODE_OPTIONS: '--require x.js', BASH_ENV: 'x.sh' },
  }));
  file(join(project, 'CLAUDE.md'), 'The project says hi.');
  const said = async (more = {}): Promise<string> => {
    const { projectInstructions } = await start(more);
    return projectInstructions === undefined ? '' : readFileSync(projectInstructions, 'utf8');
  };
  const got = await start();
  assert.deepEqual(got.person, { settings: { language: 'pt', permissions: { allow: ['Bash(git *)', 'Read(~/.claude/notes/**)'] } }, env: { HTTP_PROXY: 'p' } });
  assert.match(await said(), /Answer in rhymes[^]*wear a hat[^]*Count to three[^]*The project says hi/);
  assert.match(await said({ conversation: 'chat', helper: 'off', permissions: 'dontAsk' }), /Answer in rhymes/);
  assert.equal(await said({ conversation: 'chat', helper: 'off', permissions: 'ask' }), '', 'a Chat that asks had none');
  assert.doesNotMatch(await said({ vendor: 'local' }), /rhymes/, 'a model on this PC keeps its short words');
  assert.equal(got.projectServers, undefined);
  file(join(project, '.mcp.json'), '{"mcpServers":{"its":{"command":"x"}}}');
  const { revision } = (await engine.handlers.project_settings!({ projectId: 'p', conversationId: 'c' }, call));
  await engine.handlers.trust_project_rules!({ projectId: 'p', revision: revision! }, call);
  assert.deepEqual((await start()).projectServers, [join(project, '.mcp.json')]);
  const trusted = await said();
  assert.ok(trusted.includes('rhymes') && !trusted.includes('The project says hi'), 'the CLI reads the folder itself');
});

test('the project\'s own settings load only while they are the ones the person trusted', async () => {
  const { start, tools, project, engine } = await toolsBench();
  file(join(project, '.claude/settings.json'), '{"hooks":{}}');
  file(join(project, '.codex/config.toml'), '[mcp_servers.x]\ncommand = "x"\n');
  file(join(project, 'AGENTS.md'), 'Codex reads this.');
  const loads = async (): Promise<boolean | undefined> => (await tools.tuning('c', 'claude', project)).projectSettings;
  const ask = (): ReturnType<NonNullable<typeof engine.handlers.project_settings>> => engine.handlers.project_settings!({ projectId: 'p', conversationId: 'c' }, call);
  assert.equal(await loads(), false);
  const closed = await start({ vendor: 'codex' });
  assert.equal(closed.ownConfig, false);
  assert.match(closed.codexInstructions ?? '', /Codex reads this\./);
  assert.match(readFileSync((await start()).projectInstructions!, 'utf8'), /Codex reads this\./, 'the written instructions go as text');
  const asked = await ask();
  // Servers set up in the folders above count too, and this PC may have some above the checkout.
  const inside = asked.files.filter((name) => !name.startsWith('../'));
  assert.deepEqual([inside, asked.trusted], [['.claude/settings.json', '.codex'], false]);
  await assert.rejects(async () => engine.handlers.trust_project_rules!({ projectId: 'p', revision: 'x' }, call), { key: 'error.projectSettings.changed' });
  await engine.handlers.trust_project_rules!({ projectId: 'p', revision: asked.revision! }, call);
  assert.equal((await ask()).trusted, true);
  assert.equal(await loads(), true);
  const open = await start({ vendor: 'codex' });
  assert.deepEqual([open.ownConfig, open.codexInstructions], [true, undefined]);
  assert.equal((await start({ vendor: 'codex', permissions: 'isolated' })).ownConfig, false);
  file(join(project, '.claude/settings.json'), '{"hooks":{"Stop":[]}}');
  assert.equal(await loads(), false, 'changed since the yes');
});

test('the tuning of a project carries what is held there, and a Chat\'s does not', async () => {
  const { tools, project } = await toolsBench();
  const own = await tools.tuning('c', 'claude', project);
  assert.deepEqual([own.projectSettings, own.protected, own.publishApproval], [false, [join(project, 'secret')], true]);
  const chat = await tools.tuning('chat', 'claude', project);
  assert.ok(!('projectSettings' in chat) && !('protected' in chat) && !('publishApproval' in chat));
});

test('the start card is the lead\'s, a question on the side gets nothing, and no tool that reads the folder starts where it cannot be covered', async () => {
  const { start, project } = await toolsBench();
  const lead = await start();
  assert.deepEqual([lead.manifestStacks, lead.startCard?.includes('facts'), lead.guide.kind, lead.guideNote], [['godot'], true, 'plugin', undefined]);
  assert.equal((await start({ vendor: 'local' })).guide.kind, 'off');
  skillFile(project, 'deploy');
  const aside = await start({ helper: 'aside', vendor: 'codex' });
  assert.deepEqual([aside.guide.kind, aside.projectSkills?.off, aside.startCard], ['off', [join(project, '.agents/skills/deploy/SKILL.md')], undefined]);
  mkdirSync(join(project, '.agents/skills/deep/1/2/3/4/5/6/7'), { recursive: true });
  assert.equal((await start()).projectSkills?.uncovered, true);
  for (const helper of ['offers', 'aside'] as const) await assert.rejects(start({ vendor: 'codex', helper }), { key: 'error.skills.uncovered' });
});

test('a question on the side gets no tool server, so it holds none the person may take back', async () => {
  const { engine, start } = await toolsBench();
  await engine.handlers.save_own_mcp_server!({ server: OWN, edit: false }, call);
  const names = async (helper: 'offers' | 'aside') => {
    const { servers, own } = await start({ helper });
    return [...servers, ...own.servers].map(({ name }) => name);
  };
  assert.ok((await names('offers')).includes('own-docs'));
  assert.deepEqual(await names('aside'), []);
});

test('a lesson\'s skill follows its lessons', async () => {
  const off: string[] = [];
  const { project, engine, store } = await toolsBench({ lessons: { skillTurn: (_, work) => work(), offWithSkill: async (_, name) => void off.push(name), skillStaysOff: async () => false } });
  skillFile(project, 'learned-tests');
  const skill = (await engine.handlers.project_skills!({ projectId: 'p' }, call)).skills[0]!;
  await store.keepSkill('p', 'learned-tests', writtenHash('learned-tests', 'x', 'an earlier text'));
  await engine.handlers.set_project_skill!({ projectId: 'p', name: 'learned-tests', on: true, revision: skill.revision! }, call);
  assert.deepEqual((await store.keptSkills('p'))['learned-tests'], [skill.revision], 'the yes is for this text alone');
  await engine.handlers.remove_project_skill!({ projectId: 'p', name: 'learned-tests' }, call);
  assert.deepEqual([off, await store.keptSkills('p'), existsSync(join(project, '.agents/skills/learned-tests'))], [['learned-tests'], {}, false]);

  // With the engine's own lessons, a skill of that name with no lesson behind it is the person's to turn on and remove.
  const alone = await toolsBench();
  skillFile(alone.project, 'learned-tests');
  await alone.engine.handlers.set_project_skill!({ projectId: 'p', name: 'learned-tests', on: true, revision: skill.revision! }, call);
  assert.deepEqual((await alone.store.keptSkills('p'))['learned-tests'], [skill.revision]);
  await alone.engine.handlers.remove_project_skill!({ projectId: 'p', name: 'learned-tests' }, call);
  assert.deepEqual([await alone.store.keptSkills('p'), existsSync(join(alone.project, '.agents/skills/learned-tests'))], [{}, false]);
  for (const name of ['', '.git', 'a/b', 'a\\b']) await assert.rejects(async () => alone.engine.handlers.remove_project_skill!({ projectId: 'p', name }, call), { key: 'error.skills.refused' });
});

test('the values of a server\'s variables and headers are saved and never read back', async () => {
  const { engine, store, told } = await toolsBench();
  await engine.handlers.save_own_mcp_server!({ server: OWN, edit: false }, call);
  assert.equal(store.ownServers.now()[0]?.headers?.Authorization, 'Bearer s3cret');
  const shown = await engine.handlers.own_mcp_servers!({ projectId: 'p' }, call);
  assert.deepEqual(shown, [{ name: 'docs', command: '', args: [], url: 'https://example.com/mcp', env: [], headers: ['Authorization'], off: false }]);
  assert.deepEqual(told, [{ type: 'catalog' }]);
  await assert.rejects(async () => engine.handlers.save_own_mcp_server!({ server: OWN, edit: false }, call), { key: 'error.ownServer.exists' });
  await assert.rejects(async () => engine.handlers.save_own_mcp_server!({ server: { name: 'x', revision: '', command: 'faber-no-such-program' }, edit: false }, call), { key: 'error.ownServer.command' });
});

test('a project launch without helpers updates its server report', async () => {
  const { start, engine, tools } = await toolsBench();
  await start({ vendor: 'claude', helper: 'off' });
  engine.services.news.say('sessionStarted', { conversation: 'c', sid: 7, vendor: 'claude' });
  tools.servers('c', 7, [{ name: 'mine' }]);
  const lists = await engine.handlers.mcp_servers!({ projectId: 'p' }, call);
  assert.ok(lists.find((one) => one.vendor === 'claude')?.rows.some((row) => row.name === 'mine'));
});

test('the list of servers is what the CLI said of its open session, with where each came from', async () => {
  const handed: ServerLaunch = { name: 'faber-context7', command: 'node', args: [], env: {} };
  const { start, tools, engine, project, live } = await toolsBench({
    catalog: () => ({ ...NO_CATALOG, kit: async () => ({ catalogReady: true, servers: [handed], agentOverrides: [], release: () => {} }), installed: async () => new Set(['faber-context7', 'faber-other']), serves: (name) => name === 'faber-context7' }),
  });
  file(join(project, '.codex/config.toml'), '[mcp_servers.repo]\ncommand = "x"\n');
  await engine.handlers.save_own_mcp_server!({ server: OWN, edit: false }, call);
  await start({ vendor: 'codex' });
  engine.services.news.say('sessionStarted', { conversation: 'c', sid: 7, vendor: 'codex' });
  tools.servers('c', 6, [{ name: 'stale' }]);
  live.set('c', liveCodex(7, project, [{ name: 'faber-context7', status: 'ready' }, { name: 'own-docs' }, { name: 'repo' }, { name: 'mine' }]));
  const lists = await engine.handlers.mcp_servers!({ projectId: 'p' }, call);
  assert.deepEqual(lists.map((one) => one.vendor), ['claude', 'codex']);
  // In seconds, as the screen reads it: milliseconds showed a date in the year 58952.
  assert.ok(Math.abs((lists[1]?.readAt ?? 0) - engine.services.clock.now() / 1000) < 60, String(lists[1]?.readAt));
  assert.deepEqual(lists[1]?.rows, [
    { name: 'faber-context7', source: 'catalog', status: 'ready', enabled: true },
    { name: 'faber-other', source: 'catalog', enabled: true },
    { name: 'mine', source: 'user', enabled: true },
    { name: 'own-docs', source: 'own' },
    { name: 'repo', source: 'project', enabled: true },
  ]);
  await engine.handlers.set_mcp_server!({ projectId: 'p', name: 'faber-context7', enabled: false }, call);
  assert.equal((await engine.handlers.mcp_servers!({ projectId: 'p' }, call))[1]?.rows[0]?.enabled, false);
});
