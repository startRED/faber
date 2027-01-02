import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after as afterAll, test } from 'node:test';
import type { GuardedCopy } from '../../../src/drivers/claude/approvals.ts';
import { ASIDE_FORKED, ASIDE_TOOLS, claudeForkArgs, leanEnv, personEnv, startAsked } from '../../../src/drivers/claude/args.ts';
import { PUBLISH_ENV, publishesAlone, publishSettings } from '../../../src/drivers/claude/artifact.ts';
import { fullAccessDeny, toolDeny } from '../../../src/drivers/claude/deny.ts';
import { CLAUDE_MCP_CONFIG, type Helper } from '../../../src/drivers/claude/faber_server.ts';
import { listHooks } from '../../../src/drivers/claude/hooks.ts';
import { autocompactTokens, flagsFromHelp, modeForClaude, NO_TOOLS, type ServerLaunch, supportsFork } from '../../../src/drivers/claude/launch.ts';
import { privateConfig } from '../../../src/drivers/claude/private_config.ts';
import { startClaudeInCopy } from '../../../src/drivers/claude/session.ts';
import type { Area, NativePoint, Permissions } from '../../../src/drivers/contract.ts';
import { sandboxFolder } from '../../../src/projects/project/copy.ts';
import { checkedInput } from '../../../src/store/permissions.ts';
import { after, argsOf, denyRules, launch, NEWER, openChecks, options, paths, settingsOf, world } from './claude_support.ts';
import { FakeProcess, fixtureText, Heard, heldClock, type Loose, TEMPORARY } from './replay.ts';

const AREAS: readonly Area[] = ['chat', 'project'];
const GUARDED: readonly Permissions[] = ['ask', 'acceptEdits', 'plan', 'auto'];
const MODES: readonly Permissions[] = [...GUARDED, 'dontAsk', 'isolated'];
/** What Full access keeps closed: the AI tools' own sign-in files and changes to Faber's approval records. */
const SIGN_INS = [
  'Read(~/.claude/.credentials.json)',
  'Read(~/.claude.json*)',
  'Read(~/.codex/auth.json)',
  'Read(~/.gemini/oauth_creds.json)',
  'Edit(~/.codex/auth.json)',
  'Edit(//**/decisions-kept.json)',
  'Edit(//**/local-models.json)',
];
const FOLDERS = ['.claude', '.codex', '.gemini', '.ssh', '.aws', '.docker', '.azure', '.kube', '.config/gh', 'AppData/Roaming/GitHub CLI'];
const has = (args: readonly string[], flag: string, value: string): boolean => args.some((arg, i) => arg === flag && args[i + 1] === value);
const count = (args: readonly string[], one: string): number => args.filter((arg) => arg === one).length;
const words = (args: readonly string[]): string => after(args, '--append-system-prompt') ?? '';

mkdirSync(TEMPORARY, { recursive: true });
// The real path: a worktree may share node_modules through a junction, and no copy behind a link is the conversation's own.
const folder = realpathSync(mkdtempSync(join(TEMPORARY, 'launch-')));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

test('every start names its permission mode, model and effort', () => {
  const starts = AREAS.flatMap((area) => MODES.map((permissions) => launch(area, { permissions })));
  starts.push(launch('chat', { instructions: 'Classify.', permissions: 'isolated' }), launch('chat', { helper: 'aside', permissions: 'isolated' }));
  for (const start of starts) {
    const { model: _, ...unchosen } = start;
    const args = argsOf(unchosen);
    assert.ok(after(args, '--permission-mode'), start.permissions);
    assert.deepEqual([after(args, '--model'), after(args, '--effort')], ['claude-sonnet-5-6', 'medium']);
    const chosen = argsOf({ ...start, model: 'claude-opus-5-6', effort: 'high' });
    assert.deepEqual([after(chosen, '--model'), after(chosen, '--effort')], ['claude-opus-5-6', 'high']);
  }
});

test('each mode names the native one in both areas, and Auto falls back to the nearest safer one', () => {
  const native = { ask: 'default', acceptEdits: 'acceptEdits', plan: 'plan', auto: 'auto', dontAsk: 'bypassPermissions', isolated: 'bypassPermissions' };
  for (const area of AREAS) {
    for (const permissions of MODES) {
      const args = argsOf(launch(area, { permissions, flags: NEWER }));
      assert.equal(after(args, '--permission-mode'), native[permissions], `${area} ${permissions}`);
      assert.equal(count(args, '--permission-mode'), 1);
      assert.equal(args.includes('--restricted'), area === 'chat' && GUARDED.includes(permissions));
      assert.ok(has(args, '--permission-prompt-tool', 'stdio') && !args.includes('--permission-prompts'), 'the host always answers');
      for (const never of ['--disallowedTools', '--dangerously-skip-permissions', '--allow-dangerously-skip-permissions']) assert.ok(!args.includes(never));
    }
  }
  assert.equal(after(argsOf(launch('chat', { permissions: 'auto', flags: { autocompact: true } })), '--permission-mode'), 'acceptEdits');
  assert.deepEqual([modeForClaude('auto', {}), modeForClaude('auto', NEWER)], ['acceptEdits', 'auto']);
  for (const other of ['ask', 'acceptEdits', 'plan', 'dontAsk'] as const) assert.equal(modeForClaude(other, {}), other);
});

test('Chat is lean and guarded projects load no settings file, without hooks', () => {
  const chat = argsOf(launch('chat', { resume: 'abc', model: 'haiku', flags: NEWER }));
  assert.ok(chat.includes('--restricted') && chat.includes('--strict-mcp-config'));
  assert.equal(after(chat, '--tools'), 'Read,Write,Edit,Glob,Grep,PowerShell,WebSearch,WebFetch,AskUserQuestion,Artifact');
  assert.deepEqual([after(chat, '--resume'), after(chat, '--model'), after(chat, '--autocompact')], ['abc', 'haiku', '150k']);
  for (const userHooks of [false, true]) {
    const project = argsOf(launch('project', { userHooks }));
    assert.ok(!project.includes('--autocompact') && !project.includes('--restricted') && project.includes('--strict-mcp-config'));
    assert.equal(after(project, '--setting-sources'), '');
    assert.equal(settingsOf(project).disableAllHooks, true);
  }
  const plan = argsOf(launch('chat', { permissions: 'plan', flags: NEWER }));
  assert.ok(after(plan, '--tools')?.split(',').includes('ExitPlanMode') && plan.includes('--restricted'));
  assert.equal(count(argsOf(launch('chat')), '--no-session-persistence'), 0);
  assert.equal(count(argsOf(launch('chat', { temporary: true })), '--no-session-persistence'), 1);
});

test('Claude Code writes the draft of a plan where it may, so the card has a plan to show', () => {
  // Its own place, `~/.claude/plans`, is denied with the sign-ins beside it. Full access denies only the sign-in files.
  for (const permissions of GUARDED) assert.equal(settingsOf(argsOf(launch('project', { permissions }))).plansDirectory, '.faber/verify/plans');
});

test("a project's own settings load only in the project sessions cleared to", () => {
  const tuning = { projectSettings: true };
  const sources = (args: readonly string[]): string | undefined => after(args, '--setting-sources');
  for (const permissions of [...GUARDED, 'dontAsk'] as const) {
    const args = argsOf(launch('project', { permissions, tuning }));
    assert.equal(sources(args), 'project,local');
    if (permissions !== 'dontAsk') assert.ok(settingsOf(args).disableAllHooks && args.includes('--strict-mcp-config'));
    assert.ok(!('CLAUDE_CODE_DISABLE_CRON' in (settingsOf(args).env ?? {})), 'the scheduler comes back with the trust');
    assert.equal(sources(argsOf(launch('chat', { permissions, tuning }))), '');
    assert.equal(sources(argsOf(launch('project', { permissions, tuning, instructions: 'Route.' }))), '');
    assert.equal(sources(argsOf(launch('project', { permissions, tuning, helper: 'aside' }))), '');
  }
  assert.equal(sources(argsOf(launch('project', { permissions: 'isolated', tuning }))), '');
});

test('Full access bypasses approvals, has only the integrations of Faber and denies only the sign-in files', () => {
  for (const area of AREAS) {
    const args = argsOf(launch(area, { permissions: 'dontAsk' }));
    const deny = denyRules(args);
    for (const rule of SIGN_INS) assert.ok(deny.includes(rule), rule);
    for (const open of ['Read(~/.claude/**)', 'Read(~/.codex/**)', 'Read(~/.ssh/**)', 'Edit(//**/.git/**)']) assert.ok(!deny.includes(open), open);
    const settings = settingsOf(args);
    assert.deepEqual(settings.env, { CLAUDE_CODE_DISABLE_CRON: '1', ...publishSettings(() => undefined) });
    assert.deepEqual(Object.keys(settings).sort(), ['env', 'permissions'], 'no sandbox, and nothing that turns the own hooks off');
    assert.deepEqual(Object.keys(settings.permissions), ['deny']);
    assert.equal(count(args, '--strict-mcp-config'), 1);
    for (const flag of ['--safe-mode', '--restricted', '--bare', '--allowedTools']) assert.ok(!args.includes(flag), flag);
    assert.equal(after(args, '--setting-sources'), '', "neither the person's nor a folder's own settings file loads");
    assert.deepEqual(args, argsOf(launch(area, { permissions: 'dontAsk', flags: NEWER })), 'the newer flags change nothing');
  }
  const chat = argsOf(launch('chat', { permissions: 'dontAsk' }));
  assert.equal(after(chat, '--tools'), 'Read,Write,Edit,Glob,Grep,Bash,WebSearch,WebFetch,AskUserQuestion,ToolSearch,Artifact');
});

test('the isolated mode covers both areas and keeps its denies', () => {
  for (const area of AREAS) {
    const args = argsOf(launch(area, { permissions: 'isolated', userHooks: true }));
    const settings = settingsOf(args);
    assert.ok(args.includes('--safe-mode') && !args.includes('--restricted'), 'restricted refuses bypassPermissions');
    assert.equal(count(args, '--strict-mcp-config'), 1);
    assert.deepEqual([settings.disableAllHooks, settings.permissions.blockReadsOutsideWorkingDirectories], [true, true]);
    assert.deepEqual(settings.permissions.ask, ['Read(//**)', 'Edit(//**)', 'Bash', 'PowerShell', '*']);
    assert.equal(settings.env.GIT_TERMINAL_PROMPT, '0');
    assert.deepEqual(args, argsOf(launch(area, { permissions: 'isolated', userHooks: true, tuning: { web: 'off' } })), 'the web setting has no part');
  }
});

test('each deny rule travels whole in the settings and covers edits too', () => {
  const loose = ['ScheduleWakeup', 'ReportFindings', 'ListAgents'];
  for (const area of AREAS) {
    for (const permissions of MODES) {
      const deny = denyRules(argsOf(launch(area, { permissions })));
      const full = permissions === 'dontAsk';
      for (const tool of ['Read', 'Edit']) {
        for (const dir of FOLDERS) assert.equal(deny.includes(`${tool}(~/${dir}/**)`), !full, `${permissions} ${tool} ${dir}`);
        for (const file of ['~/.git-credentials', '~/.npmrc']) assert.equal(deny.includes(`${tool}(${file})`), !full);
        assert.ok(deny.includes(`${tool}(~/.claude.json*)`) && deny.includes(`${tool}(//**/*updater.key*)`));
      }
      assert.equal(deny.includes('Edit(//**/.git/**)'), !full);
      for (const tool of loose) assert.ok(deny.includes(tool));
      assert.ok(!deny.includes('Agent'));
      for (const rule of deny.filter((one) => !loose.includes(one))) {
        if (rule === 'Monitor' || rule === 'Bash') assert.ok(GUARDED.includes(permissions), rule);
        else assert.match(rule, /^(Read|Edit|Write)\([^()]+\)$/, rule);
      }
    }
  }
});

test('a sign-in folder the person moved is denied where it now is', () => {
  const moved: Record<string, string> = {
    CLAUDE_CONFIG_DIR: 'E:\\Accounts\\work\\',
    CODEX_HOME: '/home/me/codex-home',
    AWS_SHARED_CREDENTIALS_FILE: '/srv/aws/credentials',
    GEMINI_CLI_HOME: '/home/me/gem',
    DOCKER_CONFIG: 'relative/docker',
  };
  const rules = toolDeny(paths, (name) => moved[name]);
  for (const tool of ['Read', 'Edit']) {
    for (const path of ['//e/Accounts/work/**', '//home/me/codex-home/**', '//srv/aws/credentials', '//home/me/gem/.gemini/**']) {
      assert.ok(rules.includes(`${tool}(${path})`), path);
    }
  }
  assert.ok(!rules.some((rule) => rule.includes('relative')), 'a relative value names nothing fixed');
  const full = fullAccessDeny(paths, (name) => moved[name]);
  assert.ok(full.includes('Read(//e/Accounts/work/.credentials.json)') && !full.some((rule) => rule.includes('aws')));
  for (const all of [rules, full]) assert.ok(all.includes('Read(//**/faber-trust/own-mcp/**)'));
  assert.ok(!toolDeny(paths, () => undefined).some((rule) => rule.includes('Accounts')));
});

test("the person's never-touch paths are denied to the file tools in every mode of theirs", () => {
  for (const permissions of [...GUARDED, 'dontAsk'] as const) {
    const deny = denyRules(argsOf(launch('project', { permissions, tuning: { protected: ['C:\\work\\shop\\legacy'] } })));
    for (const rule of ['Edit(//c/work/shop/legacy)', 'Edit(//c/work/shop/legacy/**)']) assert.ok(deny.includes(rule), permissions);
  }
});

test("Faber's own data is closed in every mode but Full access", () => {
  const where = { ...world, dataRoots: ['\\\\?\\C:\\Data\\Faber'] };
  for (const permissions of MODES) {
    const deny = denyRules(argsOf(launch('project', { permissions }), where));
    assert.equal(deny.includes('Edit(//c/Data/Faber/**)'), permissions !== 'dontAsk', permissions);
  }
});

test('the web setting changes the tools and the deny rules', () => {
  const web = (args: readonly string[]): string[] => denyRules(args).filter((rule) => rule.startsWith('Web'));
  for (const permissions of GUARDED) {
    const chat = (value: 'live' | 'cached' | 'off'): string[] => argsOf(launch('chat', { permissions, flags: NEWER, tuning: { web: value } }));
    assert.deepEqual([after(chat('live'), '--allowedTools'), web(chat('live'))], ['WebSearch,WebFetch', []]);
    assert.deepEqual([after(chat('cached'), '--allowedTools'), web(chat('cached'))], ['WebSearch', ['WebFetch']]);
    assert.deepEqual([after(chat('off'), '--allowedTools'), web(chat('off'))], [undefined, ['WebSearch', 'WebFetch']]);
  }
  for (const area of AREAS) {
    assert.deepEqual(web(argsOf(launch(area, { permissions: 'dontAsk', tuning: {} }))), ['WebSearch', 'WebFetch'], 'nobody chose: no web');
    assert.deepEqual(web(argsOf(launch(area, { permissions: 'dontAsk' }))), []);
  }
});

test("a question of Faber's own runs without hooks, settings, servers or tools", () => {
  for (const area of AREAS) {
    for (const permissions of MODES) {
      const start = launch(area, { permissions, userHooks: true, instructions: 'Route.', userName: 'Ana', flags: NEWER });
      const args = argsOf({ ...start, tuning: { web: 'off', replyStyle: 'own' } });
      assert.deepEqual(args, argsOf(start), 'no setting of the person reaches it');
      assert.ok(args.includes('--safe-mode') && args.includes('--strict-mcp-config') && args.includes('--no-session-persistence'));
      assert.deepEqual([after(args, '--system-prompt'), after(args, '--tools'), after(args, '--setting-sources')], ['Route.', '', '']);
      assert.equal(after(args, '--mcp-config'), '{"mcpServers":{}}');
      assert.equal(after(args, '--settings'), '{"disableAllHooks":true}');
      assert.equal(after(args, '--permission-mode'), 'dontAsk', 'what it asks for is refused, never asked');
      for (const never of ['--append-system-prompt', '--autocompact', CLAUDE_MCP_CONFIG, 'bypassPermissions']) assert.ok(!args.includes(never), never);
    }
  }
});

test('a quick question on the side forks the session and only reads', () => {
  assert.equal(ASIDE_TOOLS, 'Read,Grep,Glob');
  for (const area of AREAS) {
    const more = { helper: 'aside', browse: true, verify: true, permissions: 'dontAsk' } as const;
    const args = argsOf(launch(area, { ...more, resume: 's1', effort: 'low' }));
    assert.ok(has(args, '--resume', 's1') && args.includes('--fork-session') && args.includes('--no-session-persistence'));
    assert.ok(has(args, '--tools', ASIDE_TOOLS) && count(args, '--tools') === 1, 'no second list widens it');
    assert.ok(has(args, '--append-system-prompt', ASIDE_FORKED) && has(args, '--effort', 'low') && has(args, '--setting-sources', ''));
    for (const gone of [CLAUDE_MCP_CONFIG, '--replay-user-messages', '--plugin-dir', '--system-prompt']) assert.ok(!args.includes(gone), gone);
    const { disableAllHooks, permissions } = settingsOf(args);
    assert.ok(disableAllHooks && permissions.blockReadsOutsideWorkingDirectories && permissions.deny.length > 0);
    assert.deepEqual(permissions.ask, ['Read(//**)', '*'], 'every read asks, so the driver checks it');
    const recorded = argsOf(launch(area, { helper: 'aside', instructions: 'Record.' }));
    assert.ok(!recorded.includes('--fork-session') && has(recorded, '--append-system-prompt', 'Record.'));
  }
});

test("Faber's own server reaches the sessions that hold one of its tools", () => {
  const config = (helper: Helper, more = {}): string | undefined => after(argsOf(launch('project', { helper, ...more })), '--mcp-config');
  for (const helper of ['offers', 'off', 'is'] as const) assert.equal(config(helper), CLAUDE_MCP_CONFIG, helper);
  assert.equal(config('reviewer'), undefined);
  assert.equal(config('reviewer', { browse: true }), CLAUDE_MCP_CONFIG);
  assert.equal(count(argsOf(launch('project', { helper: 'offers', browse: true })), CLAUDE_MCP_CONFIG), 1, 'one server for all');
  for (const permissions of ['ask', 'plan', 'dontAsk'] as const) assert.equal(after(argsOf(launch('chat', { permissions })), '--mcp-config'), CLAUDE_MCP_CONFIG);
  for (const helper of ['is', 'reviewer'] as const) assert.ok(argsOf(launch('project', { helper })).includes('--no-session-persistence'));
});

const program: ServerLaunch = { name: 'own-files', command: 'node', args: ['server.js', 'a b & c'], env: { TOKEN: 't' } };
const web: ServerLaunch = { name: 'own-docs', command: '', args: [], env: {}, remote: { url: 'https://example.com/mcp', headers: { 'X-Key': 'k' } } };
test("the catalog's and the person's servers join Faber's own only in Full access", () => {
  const tools = { ...NO_TOOLS, servers: [{ ...program, name: 'measure' }], own: { servers: [program, web], folder } };
  for (const area of AREAS) {
    const args = argsOf(launch(area, { permissions: 'dontAsk', tools }));
    assert.equal(count(args, '--mcp-config'), 1);
    const servers = JSON.parse(after(args, '--mcp-config') ?? '').mcpServers;
    assert.deepEqual(servers, {
      faber: { type: 'sdk', name: 'faber' },
      measure: { type: 'stdio', command: 'node', args: ['server.js', 'a b & c'], env: { TOKEN: 't' } },
      'own-files': { type: 'stdio', command: 'node', args: ['server.js', 'a b & c'], env: { TOKEN: 't' } },
      'own-docs': { type: 'http', url: 'https://example.com/mcp', headers: { 'X-Key': 'k' } },
    });
    assert.equal(settingsOf(args).env.CLAUDE_CODE_MCP_ALLOWLIST_ENV, '1');
    const less = argsOf(launch(area, { permissions: 'dontAsk', tools: { ...tools, disabledServers: ['own-docs'] } }));
    assert.ok(!less.some((arg) => arg.includes('own-docs')), 'one turned off stays off');
    for (const permissions of [...GUARDED, 'isolated'] as const) {
      assert.ok(!argsOf(launch(area, { permissions, tools })).some((arg) => /measure|own-(files|docs)/.test(arg)), 'a server runs outside the sandbox');
    }
  }
});

test('a server Claude Code finds by itself never starts where the project switched it off', () => {
  const off = (disabledServers: string[]) => settingsOf(argsOf(launch('project', { permissions: 'dontAsk', tools: { ...NO_TOOLS, disabledServers } }))).deniedMcpServers;
  assert.deepEqual(off(['claude/maps', 'own-docs', 'faber-context7']), [{ serverName: 'maps' }], "the catalog's and the person's own in Faber are left out in another way");
  // An older Claude Code drops every setting over a name it does not take.
  assert.equal(off(['own-docs', 'claude/claude.ai Slack', 'claude/']), undefined);
});

test("the person's servers go in a file that leaves with the session, never on the command line", async () => {
  const own = { servers: [program, web], folder };
  const args = argsOf(launch('project', { permissions: 'dontAsk', tools: { ...NO_TOOLS, own } }));
  const kept = await privateConfig(args, own);
  assert.ok(!kept.args.some((arg) => /own-docs|TOKEN|X-Key/.test(arg)));
  const file = after(kept.args, '--mcp-config') ?? '';
  assert.ok(file.startsWith(join(folder, 'launch')));
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).mcpServers['own-files'].env.TOKEN, 't');
  await kept.remove();
  assert.deepEqual(readdirSync(join(folder, 'launch')), []);

  const taken = join(folder, 'taken');
  writeFileSync(taken, 'a file where the folder should be');
  const without = await privateConfig(args, { ...own, folder: taken });
  assert.equal(after(without.args, '--mcp-config'), CLAUDE_MCP_CONFIG, 'left out rather than shown');
  const plain = argsOf(launch('project'));
  assert.equal((await privateConfig(plain, own)).args, plain, 'nothing of theirs in it: as it was');
});

test('only a plugin of the catalog, the guide and the project skills load, where the CLI can', () => {
  const guide = { kind: 'plugin', dir: 'C:/data/guide' } as const;
  const tools = { ...NO_TOOLS, plugin: 'C:/data/plugin', guide, projectSkills: { plugin: 'C:/data/skills', inUse: ['tidy'] } };
  const flags = { ...NEWER, pluginDir: true };
  const loaded = (args: readonly string[]): (string | undefined)[] => args.flatMap((arg, i) => (arg === '--plugin-dir' ? [args[i + 1]] : []));
  for (const permissions of MODES) {
    const args = argsOf(launch('project', { permissions, flags, tools }));
    assert.deepEqual(loaded(args), permissions === 'isolated' ? [] : ['C:/data/plugin', 'C:/data/guide', 'C:/data/skills'], permissions);
    assert.equal(startAsked(args, launch('project', { tools })).guide, permissions !== 'isolated');
    assert.deepEqual(loaded(argsOf(launch('chat', { permissions, flags, tools }))), []);
    assert.deepEqual(loaded(argsOf(launch('project', { permissions, flags: NEWER, tools }))), [], 'an older CLI starts as before');
  }
  const ask = argsOf(launch('project', { flags, tools }));
  const at = ask.indexOf('--allowedTools');
  assert.deepEqual(ask.slice(at + 1, at + 4), ['Skill(faber-guide:guide)', 'Skill(faber-guide:garden)', 'Skill(project-skills:tidy)']);
  assert.ok(denyRules(ask).includes('Edit(//c/data/guide/**)') && denyRules(ask).includes('Write(//c/data/skills/**)'));
  const index = argsOf(launch('chat', { tools: { ...NO_TOOLS, guide: { kind: 'index', dir: 'C:/data/guide' } } }));
  assert.ok(index.includes('Read(//c/data/guide/skills/guide/SKILL.md)'));
});

test('each model compacts at its own window, once, where the CLI has the flag', () => {
  const rows = { haiku: 150, 'claude-haiku-5-5': 150, 'Haiku[1m]': 150, sonnet: 300, 'claude-opus-5-6': 400, 'claude-fable-5-2': 400 };
  for (const [model, window] of Object.entries(rows)) {
    for (const permissions of MODES) {
      const args = argsOf(launch('project', { model, permissions, flags: NEWER }));
      assert.deepEqual([after(args, '--autocompact'), count(args, '--autocompact')], [`${window}k`, 1]);
      assert.ok(!argsOf(launch('project', { model, permissions })).includes('--autocompact'), 'an older CLI is not given the flag');
    }
  }
  assert.equal(autocompactTokens('mythos'), undefined);
  assert.ok(!argsOf(launch('project', { model: 'mythos', flags: NEWER })).includes('--autocompact'));
});

test("nothing of the person's own setup loads but their settings that are no tool, and a trusted project adds its servers alone", () => {
  const person = { settings: { language: 'pt', permissions: { allow: ['Bash(git *)'], deny: ['Read(secret)'] } }, env: { HTTP_PROXY: 'http://proxy' } };
  const server = { name: 'docs', command: 'node', args: [], env: {} };
  const tools = { ...NO_TOOLS, person, servers: [server], projectServers: ['C:/work/.mcp.json', 'C:/work/app/.mcp.json'], projectInstructions: 'C:/data/person.md' };
  const flags = { ...NEWER, promptSnapshot: true };
  for (const area of AREAS) {
    const full = launch(area, { permissions: 'dontAsk', tools, flags });
    const args = argsOf(full);
    const settings = settingsOf(args);
    assert.equal(count(args, '--strict-mcp-config'), 1);
    assert.deepEqual([settings.language, settings.permissions.allow, settings.allowedMcpServers], ['pt', ['Bash(git *)'], undefined]);
    assert.ok(settings.permissions.deny.includes('Read(secret)') && settings.permissions.deny.length > 1, 'both lists count');
    assert.deepEqual([after(args, '--append-system-prompt-file'), after(args, '--system-prompt-snapshot')], ['C:/data/person.md', 'off']);
    assert.equal(personEnv(full)['HTTP_PROXY'], 'http://proxy', 'their settings win over the system, as in the CLI');
    assert.ok(!args.join(' ').includes('http://proxy'), 'on the process, never on its command line');
    for (const aside of [{ helper: 'aside' }, { instructions: 'Route.' }, { tuning: { local: { server: 1, port: 1, context: 1, name: 'own' } } }] as const) assert.equal(personEnv({ ...full, ...aside })['HTTP_PROXY'], undefined);
  }
  const trusted = argsOf(launch('project', { permissions: 'dontAsk', tools, flags, tuning: { projectSettings: true } }));
  const configs = (args: readonly string[]): string[] => args.flatMap((arg, i) => (arg === '--mcp-config' ? [args[i + 1]!] : []));
  assert.equal(count(trusted, '--strict-mcp-config'), 1, 'the servers the person has for this folder alone stay out too');
  assert.deepEqual(configs(trusted).slice(0, 2), ['C:/work/.mcp.json', 'C:/work/app/.mcp.json']);
  assert.ok(configs(trusted).length === 3 && configs(trusted)[2]!.includes('"docs"'), 'Faber\'s come last, which wins');
  assert.deepEqual(settingsOf(argsOf(launch('project', { permissions: 'isolated', tools, flags }))).permissions.allow, undefined, 'what they allow does not open Isolated');
  for (const area of AREAS) for (const permissions of ['ask', 'plan', 'acceptEdits', 'isolated'] as const) {
    const args = argsOf(launch(area, { permissions, tools, flags }));
    assert.ok(count(args, '--strict-mcp-config') === 1 && !args.includes('C:/work/.mcp.json'), `${area} ${permissions}`);
  }
  assert.equal(after(argsOf(launch('project', { permissions: 'isolated', tools, flags })), '--append-system-prompt-file'), undefined);
});

test('the flags are read from the option lines of the help, never from a sentence', () => {
  const none = { autocompact: false, permissionPrompts: false, autoMode: false, pluginDir: false, agents: false, promptSnapshot: false };
  const help = '  --autocompact <auto|tokens>           Auto-compact window size\n  --permission-prompt-tool <tool>  MCP tool\n';
  assert.deepEqual(flagsFromHelp(help), { ...none, autocompact: true });
  assert.deepEqual(flagsFromHelp(`${help}  --permission-prompts <target>         Who answers\n`), { ...none, autocompact: true, permissionPrompts: true });
  for (const text of [
    '',
    'use autocompact and --permission-prompts-x',
    'define agents with --agents',
    'Use --plugin-dir to load a plugin',
    'error: --permission-prompts is unavailable in this build\n',
    '  --permission-prompts is unavailable in this build\n',
    'Warning: --autocompact <auto|tokens> was removed\n',
    '  --other-flag   Same as --permission-prompts <target> and --autocompact <x>\n',
    '  --permission-prompts-extra <x>  Not the flag\n',
    '--autocompact <x> at the start of the text, not indented\n',
    '  --other <x>   uses "auto" mode\n  --permission-mode <mode>  Permission mode (choices: "plan")\n',
  ]) {
    assert.deepEqual(flagsFromHelp(text), none, text);
  }
  assert.ok(flagsFromHelp('  -a, --autocompact <auto|tokens>  Window\n').autocompact);
  assert.ok(flagsFromHelp('  --permission-prompts\n').permissionPrompts);
  assert.ok(flagsFromHelp('\t--permission-prompts [target]\tWho\n').permissionPrompts);
  assert.ok(flagsFromHelp('  --agents <json>          JSON object defining custom agents\n').agents);
  assert.ok(flagsFromHelp('  --plugin-dir <path>   Load a plugin from a directory').pluginDir);
  const modes = `  --permission-mode <mode>              Permission mode to use for the session
                                        (choices: "acceptEdits", "auto",
                                        "bypassPermissions", "plan")
  --permission-prompts <target>         Who answers
`;
  assert.ok(flagsFromHelp(modes).autoMode);
  assert.ok(!flagsFromHelp(modes.replace('"auto",', '')).autoMode);
  assert.ok(supportsFork('  --fork-session                        Create a new session\n'));
  assert.ok(!supportsFork('  --resume <id>   see --fork-session\n'));
});

test('a fork goes on from one point, and only a conversation of the person can', () => {
  const point: NativePoint = { session: 's1', cursor: { entry: 'e1', turn: null } };
  const fork = (more = {}, at = point, supported = true, valid = true): string[] =>
    claudeForkArgs(launch('project', more), world, at, supported, () => valid);
  const args = fork();
  assert.ok(has(args, '--resume', 's1') && args.includes('--fork-session') && args.includes('--resume-session-at=e1'));
  const lost = { message: 'error.sessionLost' };
  assert.throws(() => fork({}, point, false), lost);
  assert.throws(() => fork({}, point, true, false), lost);
  assert.throws(() => fork({}, { ...point, cursor: { entry: null, turn: 't' } }), lost);
  for (const more of [{ helper: 'is' }, { helper: 'aside' }, { instructions: 'Route.' }]) assert.throws(() => fork(more), lost);
});

test('each role hears its own words after the persona', () => {
  const offers = launch('project', { helper: 'offers', progress: true, leads: true, verify: true, userName: 'Ana', tuning: { assumptions: true } });
  assert.equal(words(argsOf(offers)), 'PERSONA called Ana. VIEWS PAGES DETAILS verify HELPERS BIGGER_OFFER ASSUMPTIONS LEADS');
  assert.equal(words(argsOf(launch('project', { helper: 'is' }))), 'PERSONA DETAILS helper NO_SHELL');
  assert.equal(words(argsOf(launch('chat', { leads: true, progress: true, tuning: { assumptions: true } }))), 'PERSONA VIEWS PAGES');
  const group = argsOf(launch('chat', { groupInstructions: 'Be brief.' }));
  assert.ok(words(group).endsWith("The person's instructions for this chat group:\nBe brief."));
  const tools = { ...NO_TOOLS, startCard: 'CARD', projectInstructions: 'C:/data/rules.md' };
  assert.equal(after(argsOf(launch('project', { tools, flags: NEWER })), '--append-system-prompt-file'), 'C:/data/rules.md');
  assert.match(words(argsOf(launch('project', { tools }))), /\n\nCARD[^]*read the project's own instructions/);
  const trusted = argsOf(launch('project', { tools, flags: NEWER, tuning: { projectSettings: true } }));
  assert.equal(after(trusted, '--append-system-prompt-file'), 'C:/data/rules.md', "the person's come this way there too");
  // The person's instructions for the model go in the one file the CLI takes, with the project's where Faber gives those.
  const modelInstructions = { text: 'MINE', file: 'C:/data/mine.md', withProject: 'C:/data/both.md' };
  const file = (more: Loose, area: 'chat' | 'project' = 'project'): string | undefined => after(argsOf(launch(area, { tools, flags: NEWER, modelInstructions, ...more })), '--append-system-prompt-file');
  assert.deepEqual([file({}), file({ tuning: { projectSettings: true } }), file({ tools: NO_TOOLS }, 'chat')], ['C:/data/both.md', 'C:/data/both.md', 'C:/data/mine.md']);
  assert.ok(words(argsOf(launch('chat', { modelInstructions }))).endsWith('\n\nMINE'), 'an older CLI hears them in words');
});

test("a project lead sets its own subagents' models by role, and no other session does", () => {
  const subagents = { read: { model: 'claude-haiku-5-5', effort: 'medium' }, build: { model: 'claude-sonnet-5-6', effort: 'high' } };
  const flags = { ...NEWER, agents: true };
  const model = (args: readonly string[]): unknown => settingsOf(args).env?.CLAUDE_CODE_SUBAGENT_MODEL;
  for (const permissions of ['dontAsk', 'ask', 'auto', 'isolated'] as const) {
    const lead = argsOf(launch('project', { helper: 'offers', permissions, flags, subagents }));
    assert.equal(model(lead), 'claude-sonnet-5-6');
    const reader = JSON.parse(after(lead, '--agents') ?? '').Explore;
    assert.deepEqual([reader.model, reader.effort, reader.tools], ['claude-haiku-5-5', 'medium', ['Read', 'Grep', 'Glob']]);
    const older = argsOf(launch('project', { helper: 'offers', permissions, flags: NEWER, subagents }));
    assert.deepEqual([model(older), older.includes('--agents')], ['claude-sonnet-5-6', false]);
    for (const [area, helper] of [['project', 'is'], ['project', 'reviewer'], ['chat', 'off']] as const) {
      const other = argsOf(launch(area, { helper, permissions, flags, subagents }));
      assert.deepEqual([model(other), other.includes('--agents')], [undefined, false]);
    }
  }
});

test("apps are announced only in the person's own project session in Full access", () => {
  const told = (area: Area, more = {}): boolean =>
    argsOf(launch(area, { permissions: 'dontAsk', tuning: { apps: true }, ...more })).some((arg) => arg.includes('CLAUDE_CODE_MCP_APPS_HOST'));
  assert.ok(told('project'));
  for (const more of [{ tuning: {} }, { permissions: 'ask' }, { instructions: 'route' }, { helper: 'is' }]) assert.ok(!told('project', more));
  assert.ok(!told('chat'));
});

test('a helper whose requests nobody sees is offered no tool that is always refused', () => {
  const shells = ['Bash', 'PowerShell'];
  const writers = ['Edit', 'Write', 'NotebookEdit', 'ExitPlanMode'];
  for (const windows of [true, false]) {
    const start = (helper: 'is' | 'reviewer' | 'offers', permissions: 'plan' | 'ask' | 'dontAsk'): string[] => argsOf(launch('project', { helper, permissions }), { ...world, windows });
    for (const helper of ['is', 'reviewer'] as const) {
      const deny = denyRules(start(helper, 'plan'));
      for (const tool of [...shells, ...writers]) assert.ok(deny.includes(tool), `${helper} ${tool}`);
      assert.ok(!deny.includes('Read') && !deny.includes('WebSearch'));
      assert.ok(after(start(helper, 'plan'), '--append-system-prompt')?.includes('NO_SHELL'));
    }
    const editing = denyRules(start('is', 'ask'));
    assert.deepEqual([shells.every((tool) => editing.includes(tool)), writers.some((tool) => editing.includes(tool))], [true, false]);
    // The person answers a lead's cards, and a helper with Full access asks nobody.
    for (const args of [start('offers', 'plan'), start('is', 'dontAsk')]) {
      assert.ok(!denyRules(args).includes('PowerShell') && !after(args, '--append-system-prompt')?.includes('NO_SHELL'));
    }
  }
});

test('a project that asks before publishing keeps the shell asking and the CLI agents out', () => {
  for (const more of [{}, { resume: 'saved' }]) {
    const { permissions, sandbox } = settingsOf(argsOf(launch('project', { ...more, tuning: { publishApproval: true } })));
    assert.deepEqual([permissions.ask, sandbox], [['Bash', 'PowerShell'], { autoAllowBashIfSandboxed: false }]);
    assert.ok(permissions.deny.includes('Agent') && permissions.deny.includes('Workflow'));
  }
});

test('a guarded session on Windows is offered the shell its sandbox can start', () => {
  for (const windows of [true, false]) {
    for (const permissions of MODES) {
      const swapped = windows && GUARDED.includes(permissions);
      const where = { ...world, windows };
      const args = argsOf(launch('project', { permissions }), where);
      assert.equal(denyRules(args).includes('Bash'), swapped);
      assert.equal(settingsOf(args).env?.CLAUDE_CODE_USE_POWERSHELL_TOOL === '1', swapped);
      const tools = after(argsOf(launch('chat', { permissions }), where), '--tools')?.split(',') ?? [];
      assert.deepEqual([tools.includes('Bash'), tools.includes('PowerShell')], [!swapped, swapped]);
    }
  }
});

test('a model on this PC gets only what Faber hands over', () => {
  const tuning = { local: { server: 1, port: 1, context: 1, name: 'own' }, web: 'live' as const };
  for (const area of AREAS) {
    for (const permissions of MODES) {
      const args = argsOf(launch(area, { permissions, tuning, flags: NEWER, model: 'claude-opus-5-6' }));
      assert.equal(count(args, '--strict-mcp-config'), 1, `${area} ${permissions}`);
      assert.deepEqual([after(args, '--setting-sources'), settingsOf(args).disableAllHooks], ['', true]);
      assert.equal(settingsOf(args).skipWebFetchPreflight, true, 'the maker is not told which sites it reads');
      assert.equal(settingsOf(argsOf(launch(area, { permissions, flags: NEWER }))).skipWebFetchPreflight, undefined, "the maker's own models keep its check");
      assert.equal(after(args, '--system-prompt'), `LOCAL ${area}`);
      assert.ok(!after(args, '--tools')?.includes('WebSearch'));
      const hard = { local: { ...tuning.local, effort: 'xhigh' } };
      assert.equal(after(argsOf(launch(area, { permissions, tuning: hard, flags: NEWER, effort: 'low' })), '--effort'), 'xhigh', 'its own setting, never the conversation’s');
      for (const flag of ['--effort', '--autocompact', '--append-system-prompt', '--mcp-config']) assert.ok(!args.includes(flag), flag);
    }
  }
});

test('each role starts without the text it never uses, and a value the person set stays theirs', () => {
  const [flows, cache, skills] = ['CLAUDE_CODE_DISABLE_WORKFLOWS', 'CLAUDE_CODE_PROMPT_CACHE_TTL', 'SLASH_COMMAND_TOOL_CHAR_BUDGET'];
  const names = (more = {}, own: readonly string[] = [], area: Area = 'project'): string[] => Object.keys(leanEnv(launch(area, more), (name) => own.includes(name)));
  const pages = Object.keys(PUBLISH_ENV);
  assert.deepEqual(names({ helper: 'offers' }), [...pages, flows]);
  assert.deepEqual(names({ helper: 'off' }), [...pages, flows]);
  assert.deepEqual(names({ helper: 'is' }), [flows, cache]);
  assert.deepEqual(names({ helper: 'reviewer' }), [flows, cache, skills]);
  for (const other of [{ instructions: 'route' }, { helper: 'aside' }, { tuning: { local: { server: 1, port: 1, context: 1, name: 'own' } } }]) assert.deepEqual(names(other), []);
  assert.deepEqual(names({}, [], 'chat'), pages);
  assert.deepEqual(names({}, ['CLAUDE_CODE_ARTIFACT'], 'chat'), ['CLAUDE_CODE_ARTIFACT_AUTO_OPEN'], 'who set it keeps their own value');
  const reviewer = { helper: 'reviewer' };
  assert.deepEqual(names(reviewer, [flows as string]), [cache, skills]);
  assert.deepEqual(names(reviewer, [cache as string]), [flows, skills]);
  assert.deepEqual(names(reviewer, ['ENABLE_PROMPT_CACHING_1H']), [flows, skills]);
  assert.deepEqual(names(reviewer, [skills as string]), [flows, cache]);
});

test('a private page is offered to the person\'s own sessions, with the other traffic off', () => {
  const quiet = 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC';
  const env = (area: Area, more = {}, where = world): Loose => settingsOf(argsOf(launch(area, more), where)).env ?? {};
  for (const area of AREAS) {
    for (const permissions of [...GUARDED, 'dontAsk'] as const) {
      const set = env(area, { permissions });
      assert.deepEqual([set[quiet], set.DISABLE_TELEMETRY, set.DISABLE_ERROR_REPORTING, set.DISABLE_AUTOUPDATER], ['', '1', '1', undefined]);
    }
    assert.equal(env(area, { permissions: 'isolated' })[quiet], undefined, 'Isolated keeps the network closed');
    assert.ok(!('CLAUDE_CODE_ARTIFACT' in leanEnv(launch(area, { permissions: 'isolated' }), () => false)));
  }
  assert.equal(env('project', { helper: 'is' })[quiet], undefined, 'a helper reports to its lead');
  assert.equal(env('project', {}, { ...world, env: (name) => (name === quiet ? '1' : undefined) }).DISABLE_AUTOUPDATER, '1');
});

test('a new plain private page needs no card, and anything more keeps it', async () => {
  const [work, session] = [join(folder, 'pages'), `faber-test-${process.pid}`];
  const scratch = join(tmpdir(), 'claude', 'faber-test', session, 'scratchpad');
  const other = join(tmpdir(), 'claude', 'faber-test', `${session}-other`, 'scratchpad');
  const outside = join(folder, 'outside');
  for (const dir of [work, scratch, other, outside]) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'page.html'), '<title>Sales</title>');
  }
  symlinkSync(outside, join(work, 'link'), 'junction');
  const checks = { checkedInput: async (root: string, tool: string, input: unknown) => (await checkedInput({ root, tool, input, sandbox: undefined, resolve: () => null } as never)) ?? undefined };
  const alone = (input: unknown, more = {}, tool = 'Artifact'): Promise<boolean> => publishesAlone(launch('project', { permissions: 'ask', ...more }), checks, { cwd: work, session, tool, input });
  const page = { file_path: join(work, 'page.html'), icon: 'chart', description: 'Sales', __artifactPublishTarget: null, __artifactPlanConsentAsk: false };
  try {
    for (const permissions of ['ask', 'acceptEdits', 'auto', 'dontAsk']) assert.equal(await alone(page, { permissions }), true, permissions);
    assert.equal(await alone({ ...page, file_path: 'page.html' }), true, 'a path from the working folder');
    assert.equal(await alone({ ...page, file_path: join(scratch, 'page.html') }), true, "the session's own scratch folder");
    for (const more of [
      { file_path: join(other, 'page.html') }, { file_path: join(outside, 'page.html') }, { file_path: 'link/page.html' }, { file_path: '../outside/page.html' }, { file_path: 'missing.html' }, { file_path: undefined },
      { url: 'https://claude.ai/code/artifact/x' }, { __artifactPublishTarget: { shared: true } }, { __artifactPublishTarget: undefined }, { capabilities: ['mcp'] }, { files: ['b.js'] }, { force: true }, { action: 'delete_asset' },
    ]) assert.equal(await alone({ ...page, ...more }), false, JSON.stringify(more));
    for (const more of [{ permissions: 'plan' }, { permissions: 'isolated' }, { helper: 'is' }, { tuning: { publishApproval: true } }]) assert.equal(await alone(page, more), false, JSON.stringify(more));
    assert.equal(await alone(page, {}, 'Write'), false);
    const served = 'mcp__claude-artifacts__publish_files';
    const files = { files: [{ as: 'index.html', path: page.file_path }], icon: 'page', title: 'Test page' };
    assert.equal(await alone(files, {}, served), true, "the CLI's other way to the same page");
    for (const more of [{ files: [...files.files, { as: 'x', path: join(outside, 'page.html') }] }, { files: [] }, { files: [{ path: page.file_path, run: true }] }, { url: 'x' }, { base_version: '1' }, { capabilities: {} }]) assert.equal(await alone({ ...files, ...more }, {}, served), false, JSON.stringify(more));
    assert.equal(await alone(files, { permissions: 'plan' }, served), false);
    assert.equal(await alone({ topic: 'pages' }, { permissions: 'plan' }, 'mcp__claude-artifacts__guide'), true, 'its rules are only read');
  } finally {
    for (const id of [session, `${session}-other`]) rmSync(join(tmpdir(), 'claude', 'faber-test', id), { recursive: true, force: true });
  }
});

test("a preview of the person's hooks keeps the first word alone", async () => {
  const file = (name: string, value: unknown): string => {
    const path = join(folder, name);
    writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value));
    return path;
  };
  const hook = (command: string): Loose => ({ hooks: [{ type: 'command', command }, { type: 'prompt' }] });
  const good = file('good.json', { hooks: { Stop: [hook('notify --token secret')], PreToolUse: [hook('  é x')] }, other: 1 });
  const broken = file('broken.json', '{');
  const odd = file('odd.json', { hooks: { Stop: 'x' } });
  const rows = await listHooks([good, join(folder, 'missing.json'), broken, odd]);
  assert.deepEqual(rows, [
    { file: good, event: 'PreToolUse', command: 'é', length: 5, unreadable: false },
    { file: good, event: 'Stop', command: 'notify', length: 21, unreadable: false },
    { file: broken, event: '', command: '', length: 0, unreadable: true },
    { file: odd, event: '', command: '', length: 0, unreadable: true },
  ]);
  const many = file('many.json', { hooks: { Stop: Array.from({ length: 40 }, () => hook('a')) } });
  assert.equal((await listHooks([many, good])).length, 30);
});

// ------------------------------------------------------------------------------------------------------- the separate copy

test("a guarded session in its copy has the copy's own rules, and a stop discards an approval being prepared", async () => {
  const copyPath = join(folder, 'copies', 'one');
  mkdirSync(copyPath, { recursive: true });
  const real = (await sandboxFolder(folder, 'one', { path: copyPath, branch: 'faber/one', root: folder }, copyPath)) ?? assert.fail('the copy is there');
  let here: string | undefined = real;
  const copy: GuardedCopy = { path: copyPath, folder: () => here };
  let pause: Promise<void> | undefined;
  const checks = {
    ...openChecks,
    deniesDataWrite: () => true,
    editsOwnCopy: (root: string, _cwd: string, _tool: string, input: unknown) => root === copyPath && (input as Loose).file_path?.startsWith(copyPath) === true,
    guardedCopyInput: async (_cwd: string, _mode: Permissions, _tool: string, _input: unknown) => {
      await pause;
      return { command: 'wrapped', run_in_background: false };
    },
  };
  const [process, heard, clock] = [new FakeProcess(), new Heard(), heldClock()];
  let args: readonly string[] = [];
  const spawn = async (_bin: string, given: readonly string[]): Promise<FakeProcess> => {
    args = given;
    return process;
  };
  const opts = options(process, clock, launch('project', { progress: true }), { spawn, checks, cwd: copyPath, world: { ...world, dataRoots: [folder] } });
  const session = startClaudeInCopy(opts, heard.sink, copy);
  assert.equal((await process.read()).request.subtype, 'initialize');
  assert.ok(denyRules(args).some((rule) => rule.endsWith('/copies/????*)')), "the copy's own rules, not the whole folder closed");
  session.send({ text: 'work' });
  await process.read();
  const ask = (id: string, tool: string, input: unknown): void =>
    process.say({ type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name: tool, input } });
  const behavior = async (): Promise<string> => (await process.read()).response.response.behavior;

  ask('outside', 'PowerShell', { command: 'x', dangerouslyDisableSandbox: true });
  assert.equal(await behavior(), 'deny');
  for (const [tool, input, expected] of [
    ['mcp__faber__plan', { steps: [{ text: 'Write a.txt', files: ['a.txt'] }] }, 'allow'],
    ['mcp__faber__plan', { steps: [{ text: 'Write', files: ['faber-trust/a.json'] }] }, 'deny'],
    ['Write', { file_path: '../two/a.txt', content: 'x' }, 'deny'],
    ['Write', { file_path: 'taste.md', content: 'x' }, 'deny'],
  ] as const) {
    ask('early', tool, input);
    assert.equal(await behavior(), expected, `${tool} ${JSON.stringify(input)}`);
  }

  const edit = { file_path: join(copyPath, 'new.txt'), content: 'x' };
  for (const [gone, expected] of [[false, 'allow'], [true, 'deny']] as const) {
    here = real;
    ask('edit', 'Write', edit);
    await heard.until('permission', (e) => e.requestId === 'edit');
    if (gone) here = undefined;
    const ack = session.answer('edit', true);
    assert.equal(await behavior(), expected, 'the copy may leave while the card waits');
    assert.equal(await ack.value, 'delivered');
  }
  here = real;

  ask('approved', 'PowerShell', { command: 'Write-Output ready' });
  await heard.until('permission');
  assert.equal(await session.answer('approved', true).value, 'delivered');
  assert.deepEqual((await process.read()).response.response, { behavior: 'allow', updatedInput: { command: 'wrapped', run_in_background: false } });

  let release = (): void => {};
  pause = new Promise((resolve) => (release = resolve));
  ask('stopped', 'PowerShell', { command: 'Write-Output ready' });
  await heard.until('permission');
  const ack = session.answer('stopped', true);
  session.interrupt();
  assert.equal((await process.read()).request.subtype, 'interrupt', 'the session keeps taking a stop meanwhile');
  release();
  assert.equal(await ack.value, 'unknown');
  assert.equal(process.unread, 0);
});

/** A start in the copy `name`: how often the program started, with which rules, and what was heard. */
const inCopy = (name: string, folderOf: (path: string, look: () => Promise<string | undefined>) => string | undefined | Promise<string | undefined>) => {
  const path = join(folder, 'copies', name);
  mkdirSync(path, { recursive: true });
  const [process, heard, clock] = [new FakeProcess(), new Heard(), heldClock()];
  const starts: (readonly string[])[] = [];
  const spawn = async (_bin: string, given: readonly string[]): Promise<FakeProcess> => {
    starts.push(given);
    return process;
  };
  // The driver's own check: it answers with the long prefix of Windows.
  const look = async (): Promise<string | undefined> => (await sandboxFolder(folder, name, { path, branch: 'faber/one', root: folder }, path)) ?? undefined;
  const opts = options(process, clock, launch('project'), { spawn, cwd: path, world: { ...world, dataRoots: [folder] } });
  return { path, process, heard, clock, starts, session: startClaudeInCopy(opts, heard.sink, { path, folder: () => folderOf(path, look) }) };
};
const WHOLE = (args: readonly string[] | undefined): boolean => denyRules(args ?? []).some((rule) => /^Edit\(.*\/launch-[^/]*\/\*\*\)$/.test(rule));

test('a copy swapped while its start looks at it opens no other copy', { skip: process.platform !== 'win32' }, async () => {
  const other = join(folder, 'copies', 'swap-b');
  mkdirSync(other, { recursive: true });
  const swap = (path: string, to: string): void => {
    renameSync(path, `${path}-away`);
    symlinkSync(to, path, 'junction');
  };
  // Swapped after the first look, and back before the last one in some; the last case is swapped only after its real name was read.
  for (const [name, back, to] of [['swap-a', false, other], ['swap-c', true, join(folder, 'copies')], ['swap-d', true, other], ['swap-e', false, other]] as const) {
    let looks = 0;
    const started = inCopy(name, async (path, look) => {
      looks += 1;
      if (looks === 1 && name !== 'swap-e') {
        const own = (await look()) ?? assert.fail('the copy is in its place');
        swap(path, to);
        return own;
      }
      if (looks === 2 && name === 'swap-e') swap(path, to);
      if (back) {
        rmSync(path);
        renameSync(`${path}-away`, path);
      }
      return look();
    });
    await started.process.read();
    assert.ok(WHOLE(started.starts[0]), `${name}: all of the data stays closed`);
    started.session.close();
    started.process.exit();
  }
});

test('a look at the copy that never answers holds neither the start for ever nor a close', async () => {
  const never = (): Promise<undefined> => new Promise(() => {});
  const waited = inCopy('hung', never);
  await waited.clock.advance(9_999);
  assert.equal(waited.starts.length, 0);
  await waited.clock.advance(1);
  await waited.process.read();
  assert.ok(WHOLE(waited.starts[0]), 'started with every rule on the data');

  const closed = inCopy('hung', never);
  closed.session.send({ text: 'work' });
  closed.session.close();
  assert.equal((await closed.heard.until('writerExit')).confirmed, true);
  assert.equal(closed.starts.length, 0);
});

test('a session closed right after it opened starts no program', async () => {
  const { heard, starts, session } = inCopy('brief', (path) => path);
  session.close();
  assert.deepEqual([(await heard.until('writerExit')).confirmed, heard.all.length, starts.length], [true, 1, 0]);
});

test('the recorded start offers the tools a project never needs, so Faber says otherwise', () => {
  const start = fixtureText('claude/background.jsonl').split('\n')[1] ?? '';
  assert.ok(start.includes('"ListAgents"') && start.includes('"Workflow"'));
});
