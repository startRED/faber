import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appAnswer, appRequest, codexArgs, initializeParams } from '../../../src/drivers/codex/args.ts';
import type { Area, Permissions } from '../../../src/drivers/contract.ts';
import { at } from '../../../src/drivers/json.ts';
import { addServers, codexThread, holdProjectConfig, skipSkills, startParams, steerParams, threadParams } from '../../../src/drivers/codex/params.ts';
import { NO_DELIVERY } from '../../../src/drivers/codex/rules.ts';
import type { CodexThread } from '../../../src/drivers/codex/rules.ts';
import { skillsIn } from '../../../src/drivers/codex/outside.ts';
import { checkedRelease, cliVersion, skillCommands } from '../../../src/drivers/codex/words.ts';
import { rules, threadOf } from './codex-rules.ts';

const AREAS: readonly Area[] = ['chat', 'project'];
const GUARDED: readonly Permissions[] = ['ask', 'acceptEdits', 'plan', 'auto'];
const EVERY: readonly Permissions[] = [...GUARDED, 'dontAsk', 'isolated'];
const pair = (args: readonly string[], a: string, b: string): boolean => args.some((arg, i) => arg === a && args[i + 1] === b);
const params = (area: Area, t: CodexThread) => threadParams(area, t, rules).params;
const names = (p: unknown): unknown[] => ((at(p, 'dynamicTools') ?? []) as unknown[]).map((tool) => at(tool, 'name'));
const filesystem = (p: unknown): unknown => at(p, 'config', 'permissions.faber', 'filesystem');
const words = (area: Area, t: CodexThread): string => String(params(area, t)['developerInstructions'] ?? '');

test('chat is lean, and guarded projects run no hooks', () => {
  const chat = codexArgs('chat', false, false, 'ask');
  assert.ok(pair(chat, '--disable', 'plugins') && pair(chat, '--disable', 'apps') && pair(chat, '-c', 'project_doc_max_bytes=0'));
  assert.ok(pair(chat, '--disable', 'hooks') && !chat.join(' ').includes('windows.sandbox'));
  const project = codexArgs('project', true, false, 'ask').join(' ');
  assert.ok(project.includes('windows.sandbox="unelevated"') && project.includes('--disable hooks'));
  assert.ok(!project.includes('apps'), 'the maker\'s own tools stay');
  assert.ok(!codexArgs('project', false, true, 'ask').join(' ').includes('hooks'));
  for (const area of AREAS) {
    const thread = codexThread(area, undefined, 'ask', rules.access);
    assert.deepEqual([thread['sandbox'], thread['approvalPolicy']], ['workspace-write', 'untrusted']);
    assert.equal('baseInstructions' in thread, area === 'chat');
  }
});

test('full access leaves out only what is installed in Codex itself, and isolated keeps every restriction', () => {
  for (const area of AREAS) {
    for (const hooks of [false, true]) assert.deepEqual(codexArgs(area, true, hooks, 'dontAsk'), ['app-server', '--disable', 'plugins', '-c', 'notify=[]']);
    const isolated = codexArgs(area, true, true, 'isolated');
    for (const feature of ['apps', 'plugins', 'computer_use', 'browser_use', 'hooks', 'skill_mcp_dependency_install']) {
      assert.ok(pair(isolated, '--disable', feature), `${area} ${feature}`);
    }
    assert.ok(isolated.includes('windows.sandbox="mxc"'));
  }
});

test('every protected Windows shell skips login profiles', () => {
  for (const area of AREAS) {
    for (const mode of [...GUARDED, 'isolated'] as const) {
      for (const windows of [false, true]) {
        assert.equal(pair(codexArgs(area, windows, true, mode), '-c', 'allow_login_shell=false'), windows, `${area} ${mode}`);
      }
    }
  }
});

test('every guarded mode starts the server the way Ask does', () => {
  for (const mode of GUARDED) {
    for (const area of AREAS) {
      for (const windows of [false, true]) assert.deepEqual(codexArgs(area, windows, false, mode), codexArgs(area, windows, false, 'ask'));
    }
    assert.ok(!codexArgs('project', false, true, mode).join(' ').includes('hooks'));
  }
});

test('each mode maps to the nearest Codex policy, sandbox and reviewer', () => {
  const table: readonly [Permissions, string, string | undefined][] = [
    ['ask', 'untrusted', 'user'],
    ['acceptEdits', 'on-request', 'user'],
    ['plan', 'on-request', 'user'],
    ['auto', 'on-request', 'auto_review'],
    ['dontAsk', 'never', undefined],
  ];
  for (const area of AREAS) {
    for (const [mode, approval, reviewer] of table) {
      for (const more of [{}, { resume: 't1' }]) {
        const p = params(area, threadOf(mode, more));
        assert.deepEqual([p['approvalPolicy'], p['approvalsReviewer']], [approval, reviewer]);
        if (mode === 'dontAsk') assert.equal(p['sandbox'], 'danger-full-access');
        else {
          assert.ok(!('sandbox' in p));
          assert.equal(at(filesystem(p), ':workspace_roots', '.'), mode === 'plan' ? 'read' : 'write');
        }
      }
    }
  }
});

test('full access has no sandbox, no approvals, no host command tool and only the web setting', () => {
  for (const area of AREAS) {
    for (const more of [{}, { resume: 't1' }]) {
      const p = params(area, threadOf('dontAsk', more));
      assert.deepEqual([p['sandbox'], p['approvalPolicy'], p['config']], ['danger-full-access', 'never', { web_search: 'disabled' }]);
      assert.ok(!('runtimeWorkspaceRoots' in p) && !names(p).includes('run_command'));
    }
  }
});

test('an isolated thread keeps the offline sandbox and the one command tool', () => {
  for (const area of AREAS) {
    const p = params(area, threadOf('isolated'));
    assert.ok(!('sandbox' in p));
    assert.equal(p['approvalPolicy'], 'never');
    assert.equal(at(p, 'config', 'sandbox_workspace_write.network_access'), false);
    assert.equal(at(p, 'config', 'features.shell_tool'), false);
    assert.equal(names(p)[0], 'run_command');
  }
});

test('a side question is isolated whatever mode the person chose, asks nothing and is not saved', () => {
  for (const area of AREAS) {
    for (const mode of EVERY) {
      for (const helper of ['off', 'aside'] as const) {
        const asks = threadOf(mode, { instructions: 'Route.', helper, browse: true, verify: true, userName: 'Ana' }, { web: 'live', summary: 'detailed' });
        const p = params(area, asks);
        assert.ok(!('sandbox' in p) && !('dynamicTools' in p) && !('developerInstructions' in p), mode);
        assert.deepEqual([p['baseInstructions'], p['approvalPolicy'], p['ephemeral']], ['Route.', 'never', true]);
        const profile = at(p, 'config', 'permissions.faber');
        assert.equal(at(p, 'config', 'features.shell_tool'), false);
        assert.equal(at(p, 'config', 'web_search'), 'disabled');
        assert.equal(at(profile, 'network', 'enabled'), false);
        assert.equal(at(profile, 'filesystem', ':workspace_roots', '.'), 'read');
      }
    }
  }
});

test('web search is always named; summary and verbosity only when chosen', () => {
  for (const [web, name] of [['off', 'disabled'], ['cached', 'cached'], ['live', 'live']] as const) {
    assert.deepEqual(params('project', threadOf('dontAsk', {}, { web }))['config'], { web_search: name });
  }
  const chosen = { web: 'live', summary: 'detailed', replyStyle: 'short' } as const;
  const config = params('chat', threadOf('auto', {}, chosen))['config'];
  assert.deepEqual([at(config, 'web_search'), at(config, 'model_reasoning_summary'), at(config, 'model_verbosity')], ['live', 'detailed', 'low']);
  assert.equal(at(params('chat', threadOf('dontAsk', {}, { summary: 'none' })), 'config', 'model_reasoning_summary'), 'none');
  assert.equal(at(params('chat', threadOf('dontAsk', {}, { replyStyle: 'explained' })), 'config', 'model_verbosity'), 'high');
  assert.equal(at(params('chat', threadOf('isolated', {}, chosen)), 'config', 'web_search'), 'disabled');
});

test('a thread always names its model, and a resumed one says the same words without tools', () => {
  const start = threadParams('project', threadOf('ask', { userName: 'Ana' }), rules);
  const resume = threadParams('project', threadOf('ask', { userName: 'Ana', resume: 't1' }), rules);
  assert.deepEqual([start.method, resume.method], ['thread/start', 'thread/resume']);
  assert.equal(start.params['model'], 'gpt-6-luna');
  assert.equal(params('chat', threadOf('ask', { model: '' }))['model'], 'gpt-6-luna');
  assert.equal(resume.params['threadId'], 't1');
  assert.equal(resume.params['developerInstructions'], start.params['developerInstructions']);
  assert.ok(String(start.params['developerInstructions']).includes('called Ana.'));
  assert.ok('dynamicTools' in start.params && !('dynamicTools' in resume.params));
  assert.equal(params('chat', threadOf('ask', { temporary: true }))['ephemeral'], true);
});

test('project words reach only the agent they are for', () => {
  const agent = threadOf('ask', { progress: true }, { assumptions: true });
  assert.ok(words('project', agent).endsWith('BIGGER ASSUMPTIONS '));
  assert.ok(!words('project', threadOf('ask', {}, { assumptions: true })).includes('ASSUMPTIONS'), 'a helper never lists');
  assert.ok(!words('chat', { ...agent, leads: true }).includes('LEADS'));
  assert.ok(words('project', { ...agent, leads: true }).endsWith('LEADS '));
  assert.ok(words('chat', threadOf('ask', { groupInstructions: 'Be brief.' })).endsWith('for this chat group:\nBe brief.'));
  assert.ok(!('developerInstructions' in params('project', threadOf('ask', {}, { benchPersonaOff: true }))));
});

test('only a project agent gets the helper tool, and a helper keeps no history', () => {
  const offers = params('project', threadOf('isolated', { helper: 'offers' }));
  assert.deepEqual(names(offers), ['run_command', 'helper', 'show_view', 'view_guide']);
  assert.ok(!('ephemeral' in offers));
  const helper = params('project', threadOf('isolated', { helper: 'is' }));
  assert.deepEqual([names(helper), helper['ephemeral']], [['run_command', 'team'], true]);
  assert.equal(params('project', threadOf('ask', { helper: 'reviewer' }))['ephemeral'], true);
  const all = { browse: true, conversations: true, verify: true, progress: true, faber: true };
  const everything = ['browse', 'conversation', 'verify', 'map', 'review', 'plan', 'status', 'wrap_up', 'quota', 'catalog', 'creative', 'show_view', 'view_guide', 'faber'];
  assert.deepEqual(names(params('project', threadOf('dontAsk', all))), everything);
  const less = names(params('project', threadOf('dontAsk', all, { benchChecksOff: true, benchReviewOff: true, benchCreativeOff: true })));
  assert.deepEqual(less, everything.filter((name) => !['verify', 'review', 'creative'].includes(name)));
});

test("Codex's own subagents take the team's model only from the agent that offers helpers", () => {
  const run = { model: 'gpt-6.1-terra', effort: 'high' };
  for (const mode of ['dontAsk', 'ask', 'isolated'] as const) {
    const offers = threadOf(mode, { helper: 'offers', subagents: { read: run, build: run } });
    const { config } = params('project', offers);
    assert.equal(at(config, 'agents.default_subagent_model'), 'gpt-6.1-terra', mode);
    assert.equal(at(config, 'agents.default_subagent_reasoning_effort'), 'high');
    assert.ok(words('project', offers).includes('HELPERS'));
    assert.equal(at(params('project', { ...offers, helper: 'is' }), 'config', 'agents.default_subagent_model'), null);
    assert.equal(at(params('chat', offers), 'config', 'agents.default_subagent_model'), null);
  }
  const gated = params('project', threadOf('ask', { helper: 'offers' }, { publishApproval: true }))['config'];
  assert.deepEqual([at(gated, 'agents.enabled'), at(gated, 'features.multi_agent_v2')], [false, false]);
});

test('a turn names its effort, and collaboration mode only to enter or leave Plan', () => {
  const launch = { leavePlan: false, effort: 'medium' };
  const turn = { text: 'go', images: [{ mediaType: 'image/png', base64: 'AA' }] };
  const plain = startParams('t', threadOf('ask'), 'gpt', turn, launch);
  assert.equal(plain['effort'], 'medium');
  assert.deepEqual(plain['input'], [{ type: 'image', url: 'data:image/png;base64,AA' }, { type: 'text', text: 'go', text_elements: [] }]);
  assert.ok(!('collaborationMode' in plain));
  const plan = startParams('t', threadOf('plan', { effort: 'high' }), 'gpt', turn, launch);
  assert.deepEqual(plan['collaborationMode'], { mode: 'plan', settings: { model: 'gpt', reasoning_effort: 'high', developer_instructions: null } });
  assert.ok(!('collaborationMode' in startParams('t', threadOf('plan'), '', turn, launch)), 'never with a guessed model');
  assert.equal(at(startParams('t', threadOf('ask'), 'gpt', turn, { ...launch, leavePlan: true }), 'collaborationMode', 'mode'), 'default');
  const steer = steerParams('t', 'turn-1', turn, 'tag');
  assert.deepEqual([steer['expectedTurnId'], steer['clientUserMessageId'], 'effort' in steer], ['turn-1', 'tag', false]);
});

test("the store's servers, skipped skills and held project config go into this thread alone", () => {
  const p = params('project', threadOf('ask'));
  addServers(p, [
    { name: 'docs', command: 'node', args: ['a'], env: { K: 'v' } },
    { name: 'web', command: '', args: [], env: {}, remote: { url: 'https://example.test', headers: { H: 'x' } } },
  ], ['theirs.one'], ['web']);
  skipSkills(p, { skillsOff: ['a/SKILL.md'] }, ['b/SKILL.md', 'a/SKILL.md']);
  holdProjectConfig(p, ['project'], { ...NO_DELIVERY, codexInstructions: 'AGENTS' }, false);
  const config = p['config'];
  assert.deepEqual(at(config, 'mcp_servers', 'docs'), { command: 'node', args: ['a'], env: { K: 'v' }, env_vars: [], enabled: true });
  assert.deepEqual(at(config, 'mcp_servers', 'web'), { url: 'https://example.test', http_headers: { H: 'x' }, enabled: false });
  assert.deepEqual(at(config, 'mcp_servers', 'theirs.one'), { enabled: false });
  assert.deepEqual(at(config, 'skills.config'), [{ path: 'a/SKILL.md', enabled: false }, { path: 'b/SKILL.md', enabled: false }]);
  assert.deepEqual(at(config, 'projects'), { project: { trust_level: 'untrusted' } });
  assert.ok(String(p['developerInstructions']).endsWith('\n\nAGENTS'));
  const trusted = params('project', threadOf('ask'));
  holdProjectConfig(trusted, ['project'], { ...NO_DELIVERY, ownConfig: true }, false);
  assert.equal(at(trusted, 'config', 'projects'), null);
  holdProjectConfig(trusted, ['project'], { ...NO_DELIVERY, ownConfig: true }, true);
  assert.ok(at(trusted, 'config', 'projects') !== null, 'a side question never loads it');
});

test('only a server that may draw apps hears the extension', () => {
  assert.equal(at(initializeParams(false), 'capabilities', 'extensions'), null);
  assert.deepEqual(at(initializeParams(true), 'capabilities', 'extensions', 'io.modelcontextprotocol/ui', 'mimeTypes'), ['text/html;profile=mcp-app']);
});

test("the host's requests are the app server's own, and a call is never one", () => {
  const tools = { kind: 'tools', server: 'own-maps' } as const;
  assert.equal(appRequest('t', tools)?.method, 'mcpServerStatus/list');
  const answer = { result: { data: [{ name: 'own-maps', tools: { add: { _meta: {} } } }] } };
  assert.deepEqual(appAnswer(tools, answer), { ok: { tools: [{ _meta: {}, name: 'add' }] } });
  assert.deepEqual(appAnswer(tools, { result: { data: [] } }), { error: 'server not connected' });
  assert.equal(appRequest('t', { kind: 'call', server: 'own-maps', tool: 'add', arguments: {} }), undefined);
  const read = { kind: 'read', server: 'own-maps', uri: 'ui://a' } as const;
  assert.deepEqual(appRequest('t', read), { method: 'mcpServer/resource/read', params: { threadId: 't', server: 'own-maps', uri: 'ui://a' } });
  assert.deepEqual(appAnswer(read, { error: { message: 'no' } }), { error: 'no' });
});

test('the version is read only from a plain three-part greeting', () => {
  const version = (userAgent: string) => cliVersion({ userAgent });
  assert.deepEqual(version('faber/0.166.0 (Windows)'), [0, 166, 0]);
  for (const odd of ['faber/0.166', 'faber/0.166.0-alpha', 'faber/00.166.0', 'codex/0.166.0', '']) assert.equal(version(odd), undefined, odd);
  assert.deepEqual([[0, 165, 9], [0, 166, 0], [1, 0, 0]].map((v) => checkedRelease(v as [number, number, number])), [false, true, true]);
  assert.equal(checkedRelease(undefined), false);
});

test('skills of the thread folder become commands with bounded notes', () => {
  const skills = [
    { name: 'long', enabled: true, shortDescription: 'é'.repeat(140) },
    { name: 'tidy', enabled: true, description: 'Tidy the folder. Then more.' },
    { name: 'off', enabled: false },
    { name: 'theirs', enabled: true, path: 'C:\\me\\theirs\\SKILL.md' },
  ];
  const commands = skillCommands({ data: [{ cwd: 'project', skills }] }, 'project', ['C:\\me\\theirs\\SKILL.md']);
  assert.equal([...(commands?.[0]?.note ?? '')].length, 120);
  assert.deepEqual(commands?.slice(1), [{ name: 'tidy', skill: true, note: 'Tidy the folder.' }]);
  assert.equal(skillCommands({ data: [{ cwd: 'other', skills: [] }] }, 'project'), undefined);
  assert.equal(skillCommands({ data: null }, 'project'), undefined);
});

test("the person's own skills are told off, never Faber's folder of them, which Codex lists the same way", () => {
  const skills = ['C:\\data\\faber\\skills\\careful\\SKILL.md', 'C:\\data\\faber\\skills-mine\\x\\SKILL.md', 'C:\\me\\.agents\\skills\\y\\SKILL.md'].map((path) => ({ scope: 'user', path }));
  assert.deepEqual(skillsIn({ data: [{ skills }] }, 'C:/data/faber/skills'), skills.slice(1).map(({ path }) => path));
});
