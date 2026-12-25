// Claude Code and Antigravity behind the engine's one driver shape: what a launch becomes, and the conversation's token, which
// goes to its own process alone and never shows.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { antigravityDriver, type AntigravityParts, toolsOf } from '../../../src/drivers/agy/open.ts';
import { claudeDriver } from '../../../src/drivers/claude/open.ts';
import type { Launch, SessionOpen } from '../../../src/drivers/contract.ts';
import { drivers, type DriverParts } from '../../../src/drivers/index.ts';
import { lateSession } from '../../../src/drivers/late_session.ts';
import { WORDS } from '../../../src/drivers/persona.ts';
import type { EnvChanges } from '../../../src/native/types.ts';
import { home } from '../../../src/projects/project/copy.ts';
import { Fail } from '../../../src/shared/failure.ts';
import { agentEnvironment, modelOf } from '../../../src/store/local_models.ts';
import { claudeRulePath, connectStoreRoots } from '../../../src/store/permissions.ts';
import { temporaryFolder } from '../temp.ts';
import { folder, recording, server } from './agy_support.ts';
import { identityOf, launcherOf, launchOf, NOTHING, type PlayedLauncher, TOKEN, toolServer } from './open_support.ts';
import { FakeProcess, Heard, heldClock, type Loose, settle } from './replay.ts';

connectStoreRoots({ dataRoots: () => [], profileDataRoots: () => [], externalDataRoots: () => [] });

test('a Stop before the process runs drops the messages that waited for it, and nothing else', async () => {
  let stops = 0;
  const late = lateSession(undefined, () => void (stops += 1));
  late.session.compact();
  late.session.steer({ text: 'In Lisbon' }, 'joins');
  late.session.interrupt();
  await settle();
  const sent: string[] = [];
  late.attach(({ kind }) => void sent.push(kind), undefined);
  assert.deepEqual([stops, sent], [1, ['compact']]);
  const gone = lateSession(undefined, () => void (stops += 1));
  gone.session.send({ text: 'In Lisbon' });
  gone.session.interrupt();
  gone.session.close();
  await settle();
  assert.equal(stops, 1, 'nobody is there to hear of one that is closed');
});

const envOf = ({ starts }: PlayedLauncher): EnvChanges => starts[0]?.env ?? assert.fail('nothing started');

const plain = recording('plain');
const answerOf = (id: number): Loose =>
  plain.filter(({ dir }) => dir === 'stdout').map(({ msg }) => JSON.parse(msg)).find((msg) => msg.id === id && msg.method === undefined);

const antigravity = (t: TestContext, launch: Partial<Launch>, more: Partial<SessionOpen> = {}, parts: Partial<AntigravityParts> = {}) => {
  const [process, heard, identity] = [new FakeProcess(), new Heard(), identityOf()];
  const launcher = launcherOf(() => process);
  const driver = antigravityDriver({
    launcher,
    server,
    dataDir: folder(t),
    toolServer: { command: 'faber.exe', args: ['serve'] },
    bringsOwnConfig: async () => false,
    timers: heldClock(),
    ...parts,
  });
  const session = driver.open({ launch: launchOf(launch), sink: heard.sink, identity, ...more });
  t.after(async () => {
    session.close();
    await settle();
  });
  return { process, heard, identity, launcher, driver, session };
};
/** Answers the start and gives what it opened and the first prompt. */
const prompted = async ({ process, session }: ReturnType<typeof antigravity>): Promise<{ readonly opened: Loose; readonly prompt: string }> => {
  session.send({ text: 'REQUEST' });
  assert.equal((await process.read()).method, 'initialize');
  process.say(answerOf(1));
  const opened = await process.read();
  process.say({ ...answerOf(2), id: opened.id });
  for (;;) {
    const msg = await process.read();
    if (msg.method === 'session/prompt') return { opened, prompt: msg.params.prompt[0].text };
    process.say({ id: msg.id, result: {} });
  }
};

test('a project session of Antigravity gets the persona, the group words, its tools and the servers of the launch', async (t) => {
  const tools = { ...NOTHING, servers: [toolServer('faber-docs')], own: { servers: [toolServer('own-notes')], folder: '' } };
  const played = antigravity(t, { tools, progress: true, leads: true, groupInstructions: 'GROUP WORDS', userName: 'Ana' });
  const { opened, prompt } = await prompted(played);
  const names = opened.params.mcpServers.map((one: Loose) => one.name.replace(/^faber[0-9a-f]{32}$/, '(relay)'));
  assert.deepEqual(names, ['faber-docs', 'own-notes', '(relay)']);
  for (const part of ['called Ana', "instructions for this chat group:\nGROUP WORDS", '# Leading a team', '# Helpers', 'REQUEST']) assert.ok(prompt.includes(part), part);
  assert.deepEqual(opened.params.mcpServers.at(-1).args.slice(0, 1), ['serve']);
});

test('a helper on Antigravity hears only its job, and holds no server and no tool', async (t) => {
  const tools = { ...NOTHING, servers: [toolServer('faber-docs')] };
  const { opened, prompt } = await prompted(antigravity(t, { tools, helper: 'is', leads: true, progress: true }));
  assert.deepEqual(opened.params.mcpServers, []);
  assert.equal(prompt, 'REQUEST');
});

test('Chat draws and nothing else, and no session of Antigravity gets the team tool', () => {
  const all = { browse: true, conversations: true, verify: true, progress: true, faber: true } as const;
  const names = (launch: Launch): string[] => Object.entries(toolsOf(launch)).filter(([, on]) => on).map(([name]) => name);
  assert.deepEqual(names(launchOf({ area: 'chat', ...all })), ['views']);
  assert.deepEqual(names(launchOf(all)), ['helper', 'browse', 'conversation', 'verify', 'map', 'progress', 'faber', 'views']);
});

test("the conversation's token goes to its own process, never to the screen, and dies with it", async (t) => {
  const played = antigravity(t, {});
  await prompted(played);
  const env = envOf(played.launcher);
  assert.deepEqual([env['FABER_AGENT_TOKEN'], env['FABER_CONVERSATION'], env['CLAUDECODE'], env['GEMINI_API_KEY']], [TOKEN, 'conversation', null, null]);
  played.process.say({ method: 'session/update', params: { sessionId: answerOf(2).result.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `it is ${TOKEN}.` } } } });
  await settle();
  assert.equal(played.heard.text, 'it is [redacted].');
  assert.equal(played.identity.revoked, 0);
  played.process.exit();
  assert.equal((await played.heard.until('writerExit')).confirmed, true);
  assert.ok(played.identity.revoked > 0);
});

test('what Antigravity cannot do is refused before anything starts', async (t) => {
  const start = { launch: launchOf(), sink: new Heard().sink };
  const { driver, launcher, process } = antigravity(t, {}, {}, { bringsOwnConfig: async () => true });
  assert.throws(() => driver.open({ ...start, fork: { session: 's', cursor: {} } as Loose }), { key: 'error.sessionLost' });
  assert.throws(() => driver.open({ ...start, beforeTurn: 'turn' }), { key: 'error.sessionLost' });
  assert.throws(() => driver.open({ ...start, launch: launchOf({ instructions: 'route this' }) }), { key: 'error.notConnected' });
  await process.read();
  const waiting = antigravity(t, { tools: { ...NOTHING, ownConfig: false } }, {}, { bringsOwnConfig: async () => true });
  await waiting.heard.until('writerExit');
  assert.deepEqual(waiting.heard.of('error').map(({ message }) => message), ['error.projectSettings.waiting']);
  assert.equal(launcher.starts.length + waiting.launcher.starts.length, 1, 'only the folder the person trusts started');
});

test('the record of an Antigravity start has the words that go ahead of its first request', async (t) => {
  const { driver } = antigravity(t, {});
  const given = async (more: Partial<Launch>) => (await driver.given?.(launchOf({ groupInstructions: 'GROUP WORDS', progress: true, ...more }))) ?? [];
  const [part, ...others] = await given({});
  assert.deepEqual([part?.kind, others], ['instructions', []]);
  for (const words of ['GROUP WORDS', 'registered under mcp_faber_']) assert.ok(part?.text?.includes(words), words);
  assert.ok(!/User request:$/.test(part?.text ?? ''));
  assert.match((await given({ resume: 's' }))[0]?.text ?? '', /^Faber's tools are now registered under mcp_faber_;/);
});

test('an Antigravity that is not installed says so in the reply', async (t) => {
  const { heard } = antigravity(t, {}, {}, { launcher: launcherOf(() => new FakeProcess(), []) });
  await heard.until('writerExit');
  assert.deepEqual(heard.of('error').map(({ message }) => message), ['error.notConnected']);
});

const claudeParts = (process: FakeProcess): DriverParts & { readonly launcher: ReturnType<typeof launcherOf> } => ({
  launcher: launcherOf(() => process),
  programs: { run: async () => ({ code: 0, stdout: new Uint8Array(), stderr: new Uint8Array(), cut: false }) },
  words: WORDS,
  server,
  shorten: async () => undefined,
  dataRoots: () => [],
  dataDir: 'data',
  originalSkills: [],
  localEnvironment: () => assert.fail('no model of this PC was asked for'),
});

test("a guarded session writes in its conversation's own copy, asked each time, and nowhere else in Faber's data", { skip: process.platform !== 'win32' }, async (t) => {
  const dataDir = temporaryFolder('driver-copy');
  connectStoreRoots({ dataRoots: () => [dataDir], profileDataRoots: () => [dataDir], externalDataRoots: () => [] });
  t.after(() => connectStoreRoots({ dataRoots: () => [], profileDataRoots: () => [], externalDataRoots: () => [] }));
  const [own, other] = ['one', 'two'].map((id) => join(home(dataDir), id)) as [string, string];
  for (const path of [own, other]) mkdirSync(path, { recursive: true });
  const [agent, heard] = [new FakeProcess(), new Heard()];
  const driver = claudeDriver('claude', { ...claudeParts(agent), dataRoots: () => [dataDir] });
  const copy = { dataDir, conversation: 'one', copy: { path: own, branch: 'faber/one', root: join(dataDir, 'source') } };
  const session = driver.open({ launch: launchOf({ cwd: own, permissions: 'ask' }), sink: heard.sink, copy });
  session.send({ text: 'Hi' });
  for (let i = 0; i < 2; i += 1) await agent.read();
  const write = (id: string, file: string): void => agent.say({ type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name: 'Write', input: { file_path: file, content: 'x' } } });
  const answer = async (): Promise<string> => (await agent.read()).response.response.behavior;
  write('other', join(other, 'a.txt'));
  assert.equal(await answer(), 'deny');
  write('own', join(own, 'a.txt'));
  await heard.until('permission');
  const allowed = session.answer('own', true);
  assert.equal(await answer(), 'allow');
  assert.equal(await allowed.value, 'delivered');
  write('gone', join(own, 'a.txt'));
  await heard.until('permission', (e) => e.requestId === 'gone');
  rmSync(own, { recursive: true });
  session.answer('gone', true);
  assert.equal(await answer(), 'deny', 'the copy left while its card waited');
  session.close();
  agent.exit();
});

/** What a deny rule of Claude Code's settings closes, by the CLI's own meaning of its signs (checked with 2.1.335). */
const closes = (rules: readonly string[], file: string): boolean =>
  rules.some((rule) => {
    const [, place] = /^Edit\((.*)\)$/.exec(rule) ?? [];
    if (place === undefined) return false;
    const pattern = place.replace(/\*\*\/|\*\*|\*|\?|\[[^\]]+\]|[^*?[]/g, (part) =>
      part === '**/' ? '(?:.*/)?' : part === '**' ? '.*' : part === '*' ? '[^/]*' : part === '?' ? '[^/]' : part.length > 1 ? part : part.replace(/[.+^${}()|\\]/, '\\$&'));
    return new RegExp(`^${pattern}(?:/|$)`, 'i').test(claudeRulePath(file));
  });

test('Claude Code starts with the rules that open its own copy and nothing else of the data, whoever asks and in every guarded mode', { skip: process.platform !== 'win32' }, async (t) => {
  // The second holds the copies when the person chose another drive for them.
  const [data, chosen] = [temporaryFolder('copy-rules'), temporaryFolder('copy-rules-chosen')];
  connectStoreRoots({ dataRoots: () => [data, chosen], profileDataRoots: () => [data], externalDataRoots: () => [chosen] });
  t.after(() => connectStoreRoots({ dataRoots: () => [], profileDataRoots: () => [], externalDataRoots: () => [] }));
  const [id, other] = ['5f1d0000-0000-4000-8000-000000000001', '5f1d0000-0000-4000-8000-000000000002'];
  for (const root of [data, chosen]) {
    const own = join(home(root), id);
    for (const path of [join(own, 'src'), join(home(root), other)]) mkdirSync(path, { recursive: true });
    const rulesOf = async (launch: Partial<Launch>, copy: SessionOpen['copy'] | null = { dataDir: root, conversation: id, copy: { path: own, branch: 'faber/one', root: join(data, 'source') } }): Promise<string[]> => {
      const parts = claudeParts(new FakeProcess());
      const session = claudeDriver('claude', { ...parts, dataRoots: () => [data, chosen] }).open({ launch: launchOf({ cwd: own, ...launch }), sink: () => {}, ...(copy ? { copy } : {}) });
      for (const until = performance.now() + 5000; parts.launcher.starts.length === 0 && performance.now() < until; ) await new Promise((done) => setTimeout(done, 2));
      session.close();
      const args = parts.launcher.starts[0]?.args ?? assert.fail('nothing started');
      return JSON.parse(args[args.indexOf('--settings') + 1] ?? '').permissions.deny;
    };
    for (const permissions of ['ask', 'acceptEdits', 'plan', 'auto'] as const) {
      for (const [who, launch] of [['lead', {}], ['helper', { helper: 'is' }], ['resumed', { resume: 'session' }]] as const) {
        const rules = await rulesOf({ permissions, ...launch });
        const at = `${who} ${permissions} ${root === data ? 'beside the data' : 'on a chosen drive'}`;
        assert.ok(!rules.includes(`Edit(${claudeRulePath(root)}/**)`), `${at}: the whole store is not closed`);
        for (const file of [join(own, 'a.txt'), join(own, 'src', 'deep', 'b.ts')]) assert.ok(!closes(rules, file), `${at}: ${file}`);
        const others = [join(own, '.git'), join(own, 'src', '.git'), join(home(root), other, 'a.txt'), join(home(root), `${id}2`, 'a.txt'), join(root, 'settings.json'), join(root, 'conversations', 'x.json'), join(root === data ? chosen : data, 'copies', id, 'a.txt')];
        for (const file of others) assert.ok(closes(rules, file), `${at}: ${file}`);
      }
    }
    // Nothing says which copy it works in, or the folder is not that one.
    for (const [launch, copy] of [[{}, null], [{ cwd: join(home(root), other) }, undefined]] as const) {
      const rules = await rulesOf({ permissions: 'ask', ...launch }, copy);
      assert.ok(closes(rules, join(own, 'a.txt')) && closes(rules, join(home(root), other, 'a.txt')));
    }
  }
});

test('usage alone keeps the smaller reported context window', async () => {
  const [process, heard] = [new FakeProcess(), new Heard()];
  const stdout = new TextEncoder().encode('Options:\n  --autocompact <auto|tokens>            Compact at that size\n');
  const driver = claudeDriver('claude', { ...claudeParts(process), timers: heldClock(), programs: { run: async () => ({ code: 0, stdout, stderr: new Uint8Array(), cut: false }) } });
  await driver.probe();
  const session = driver.open({ launch: launchOf({ area: 'chat', helper: 'off', model: 'sonnet' }), sink: heard.sink });
  session.send({ text: 'first' });
  await settle();
  process.say({ type: 'result', subtype: 'success', modelUsage: { sonnet: { contextWindow: 200_000 } } });
  session.send({ text: 'next' });
  process.say({ type: 'assistant', message: { usage: { input_tokens: 42 } } });
  await settle();
  assert.deepEqual(heard.of('context').at(-1), { type: 'context', used: 42, window: 200_000 });
  session.close();
});

test('Claude Code gets the same token, hidden and ended the same way', async () => {
  const [process, heard, identity] = [new FakeProcess(), new Heard(), identityOf()];
  const parts = claudeParts(process);
  claudeDriver('claude', parts).open({ launch: launchOf({ area: 'chat', helper: 'off' }), sink: heard.sink, identity });
  await settle();
  const env = envOf(parts.launcher);
  assert.deepEqual([env['FABER_AGENT_TOKEN'], env['FABER_AGENT_DEPTH'], env['CLAUDECODE']], [TOKEN, '1', null]);
  process.ending = { code: '1', stderr: `bad ${TOKEN}` };
  process.exit();
  assert.equal((await heard.until('writerExit')).confirmed, true);
  assert.ok(!JSON.stringify(heard.all).includes(TOKEN));
  assert.ok(identity.revoked > 0);
});

test('a message whose process still starts never goes to it after a Stop or a close', async (t) => {
  for (const vendor of ['claude', 'gemini'] as const) {
    for (const ends of ['stop', 'close'] as const) {
      const [process, heard, spawned] = [new FakeProcess(), new Heard(), Promise.withResolvers<void>()];
      const played = launcherOf(() => process);
      const launcher = { ...played, open: async (start: Parameters<PlayedLauncher['open']>[0]) => (await spawned.promise, played.open(start)) };
      const start = { launch: launchOf({ area: 'chat', helper: 'off' }), sink: heard.sink, identity: identityOf() };
      const session =
        vendor === 'claude'
          ? claudeDriver('claude', { ...claudeParts(process), launcher }).open(start)
          : antigravityDriver({ launcher, server, dataDir: folder(t), toolServer: { command: 'faber.exe', args: ['serve'] }, bringsOwnConfig: async () => false, timers: heldClock() }).open(start);
      session.send({ text: 'SECRET WORK' });
      if (ends === 'stop') {
        session.interrupt();
        await settle();
        const said = heard.all.map((event) => (event.type === 'error' ? `${event.message} ${event.fatal}` : event.type));
        assert.deepEqual(said, ['unsent', 'error.cli.interruptTimeout true'], `${vendor}: the reply does not wait for the process`);
      }
      session.close();
      await settle();
      assert.deepEqual(heard.of('unsent').length, ends === 'stop' ? 1 : 0, `${vendor} ${ends}: said once`);
      spawned.resolve();
      await heard.until('writerExit');
      assert.ok(!JSON.stringify(process.written).includes('SECRET WORK'), `${vendor} ${ends}`);
    }
  }
});

test('Claude Code does not start for a session closed right after it was asked for', async () => {
  const [process, heard] = [new FakeProcess(), new Heard()];
  const parts = claudeParts(process);
  const session = claudeDriver('claude', parts).open({ launch: launchOf({ area: 'chat', helper: 'off' }), sink: heard.sink, identity: identityOf() });
  session.close();
  assert.equal((await heard.until('writerExit')).confirmed, true);
  assert.equal(parts.launcher.starts.length, 0);
});

const RUN = { server: 1, port: 41_234, context: 65_536, name: 'Big' };
test('an agent on a model of this PC is sent to its server, and to nothing of the sign-in of the person', async () => {
  const parts = { ...claudeParts(new FakeProcess()), localEnvironment: ({ port }: typeof RUN) => agentEnvironment(modelOf('C:/big.gguf', 'local-big'), port, 'key-of-the-server') };
  claudeDriver('local', parts).open({ launch: launchOf({ tuning: { local: RUN } }), sink: () => {}, identity: identityOf() });
  await settle();
  const env = envOf(parts.launcher);
  const names = ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST'];
  assert.deepEqual(names.map((name) => env[name]), ['http://127.0.0.1:41234', 'key-of-the-server', 'key-of-the-server', null, null, '1']);
  assert.equal(env['FABER_AGENT_TOKEN'], TOKEN);
});

test('with no server of its own an agent on a model of this PC never starts', async (t) => {
  const gone = { key: 'error.localModel.gone' };
  let up = false;
  const parts = {
    ...claudeParts(new FakeProcess()),
    localEnvironment: () => {
      if (!up) throw new Fail('error.localModel.gone');
      return {};
    },
  };
  const local = claudeDriver('local', parts);
  const heard = new Heard();
  const start = (tuning: Launch['tuning']) => ({ launch: launchOf({ tuning }), sink: heard.sink });
  assert.throws(() => local.open(start({})), gone, 'nothing served it');
  assert.throws(() => local.open(start({ local: RUN })), gone, 'its server went');
  up = true;
  assert.throws(() => claudeDriver('claude', parts).open(start({ local: RUN })), gone, 'a run of this PC under the sign-in of the maker');
  const session = local.open(start({ local: RUN }));
  t.after(() => session.close());
  up = false;
  await settle();
  assert.equal(heard.of('error')[0]?.fatal, true, 'its server went between the look and the start');
  assert.equal(parts.launcher.starts.length, 0);
});

test('a CLI whose parts are not here yet opens nothing and says why', () => {
  const all = drivers(claudeParts(new FakeProcess()));
  for (const vendor of ['codex', 'gemini'] as const) {
    assert.throws(() => all[vendor].open({ launch: launchOf(), sink: () => {} }), { key: 'error.host.notPorted' });
  }
});

test('a Claude Code that refuses a flag gets none of the newer ones at once, and its help is read again', async () => {
  const help = 'Options:\n  --plugin-dir <path>                    Load a plugin from a folder\n  --fork-session                         Fork\n';
  const reads: ((help: string) => void)[] = [];
  let process = new FakeProcess();
  const parts: DriverParts = {
    ...claudeParts(process),
    launcher: launcherOf(() => process),
    programs: { run: () => new Promise((read) => reads.push((said) => read({ code: 0, stdout: new TextEncoder().encode(said), stderr: new Uint8Array(), cut: false }))) },
  };
  const driver = claudeDriver('claude', parts);
  const first = driver.probe();
  reads[0]?.(help);
  await first;
  const dies = async (stderr: string): Promise<void> => {
    process = new FakeProcess();
    process.ending = { code: '1', stderr };
    const heard = new Heard();
    driver.open({ launch: launchOf(), sink: heard.sink });
    await settle();
    process.exit();
    await heard.until('error');
  };
  await dies('error: something else');
  assert.deepEqual([driver.takesPlugins(), driver.canFork(), reads.length], [true, true, 1], 'any other failure keeps them');
  await dies("error: unknown option '--plugin-dir'");
  assert.deepEqual([driver.takesPlugins(), driver.canFork(), reads.length], [undefined, false, 2]);
  reads[1]?.(help);
  await settle();
  assert.deepEqual([driver.takesPlugins(), driver.canFork()], [true, true]);
});

test('Claude Code takes a plugin folder only when its own help says so, and nothing is known before it was read', async () => {
  let help = '';
  let broken = false;
  const parts = { ...claudeParts(new FakeProcess()), pluginsOff: () => broken, programs: { run: async () => ({ code: 0, stdout: new TextEncoder().encode(help), stderr: new Uint8Array(), cut: false }) } };
  const driver = claudeDriver('claude', parts);
  assert.equal(driver.takesPlugins(), undefined);
  await driver.probe();
  assert.equal(driver.takesPlugins(), undefined, 'a help that names nothing is no answer');
  help = 'Options:\n  --autocompact <auto|tokens>            Compact at that size\n';
  await driver.probe();
  assert.equal(driver.takesPlugins(), false);
  help += '  --plugin-dir <path>                    Load a plugin from a folder\n';
  await driver.probe();
  assert.equal(driver.takesPlugins(), true);
  const passed = async (): Promise<number> => {
    driver.open({ launch: launchOf({ tools: { ...NOTHING, guide: { kind: 'plugin', dir: 'C:/guide' } } }), sink: () => {} });
    await settle();
    return parts.launcher.starts.at(-1)?.args.filter((arg) => arg === '--plugin-dir').length ?? 0;
  };
  assert.equal(await passed(), 1);
  broken = true;
  assert.equal(await passed(), 0, 'a version that did not load the guide gets none');
  assert.equal(driver.takesPlugins(), true, 'its help still says so');
});

test('the help of Claude Code has 20 seconds, as a slow first start needs', async () => {
  const waits: (number | undefined)[] = [];
  const run: DriverParts['programs']['run'] = async ({ withinMs }) => {
    waits.push(withinMs);
    return { code: 0, stdout: new Uint8Array(), stderr: new Uint8Array(), cut: false };
  };
  await claudeDriver('claude', { ...claudeParts(new FakeProcess()), programs: { run } }).probe();
  assert.deepEqual(waits, [20_000]);
});

test('only a help that ended well and came whole says what Claude Code takes', async () => {
  const text = 'Options:\n  --plugin-dir <path>                    Load a plugin from a folder\n  --fork-session                         Fork\n';
  for (const [code, cut, takes] of [[0, false, true], [1, false, undefined], [null, false, undefined], [0, true, undefined]] as const) {
    const parts = { ...claudeParts(new FakeProcess()), programs: { run: async () => ({ code, stdout: new TextEncoder().encode(text), stderr: new Uint8Array(), cut }) } };
    const driver = claudeDriver('claude', parts as never);
    await driver.probe();
    assert.deepEqual([driver.takesPlugins(), driver.canFork()], [takes, takes ?? false], `${code} ${cut}`);
  }
});

test('a temporary chat of Antigravity is kept in a profile of its own, gone when the chat is left', async (t) => {
  const data = folder(t);
  const profileOf = ({ launcher }: ReturnType<typeof antigravity>): string => {
    const args = launcher.starts[0]?.args ?? [];
    return args[args.indexOf('--gemini-dir') + 1] ?? assert.fail('no profile');
  };
  /** As the CLI does: it writes the conversation in the profile it was given. */
  const keeps = (profile: string): string => {
    const file = join(profile, 'antigravity-cli', 'conversations', 'chat.db');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, 'the words of the chat');
    return file;
  };
  // What a Faber that was killed left.
  const old = keeps(join(data, 'antigravity', 'temporary', '7-00000000-0000-4000-8000-000000000000'));
  const normal = antigravity(t, { area: 'chat', helper: 'off' }, {}, { dataDir: data });
  await prompted(normal);
  // It is removed behind the chat that starts: a busy disk may take its time.
  for (const end = Date.now() + 10_000; existsSync(old) && Date.now() < end; ) await new Promise((next) => setTimeout(next, 10));
  assert.ok(!existsSync(old), 'the start of Faber removed it');
  const shared = keeps(profileOf(normal));
  assert.equal(profileOf(normal), join(data, 'antigravity', 'profile'));

  normal.session.close();
  await normal.driver.close();

  const temporary = antigravity(t, { area: 'chat', helper: 'off', temporary: true }, {}, { dataDir: data });
  await prompted(temporary);
  const chat = keeps(profileOf(temporary));
  temporary.session.close();
  await temporary.driver.close();
  assert.ok(!existsSync(chat), 'closing Faber waits for it');
  assert.deepEqual(readdirSync(join(data, 'antigravity', 'temporary')), []);
  assert.ok(existsSync(shared), 'another conversation stays');
});
