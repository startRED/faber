// Codex behind the engine's one driver shape: which conversations share a server, when one is let go of, and what a launch
// becomes on the wire.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { codexDriver, type CodexParts, deliveryOf, rulesOf } from '../../../src/drivers/codex/open.ts';
import type { Driver, Launch, ServerKey, Session, SessionOpen } from '../../../src/drivers/contract.ts';
import { connectStoreRoots } from '../../../src/store/permissions.ts';
import { rules, threadOf } from './codex-rules.ts';
import { bench as serverBench, FakeServer, flush, greet, Heard, type Message, noRunner, openAs, TestClock, turnStarted, work } from './codex-wire.ts';
import { identityOf, launcherOf, launchOf, NOTHING, TOKEN, toolServer } from './open_support.ts';

connectStoreRoots({ dataRoots: () => [], profileDataRoots: () => [], externalDataRoots: () => [] });

const bench = (more: Partial<CodexParts> = {}) => {
  const wires: FakeServer[] = [];
  const launcher = launcherOf(() => {
    const wire = new FakeServer();
    wires.push(wire);
    return wire;
  });
  const parts: CodexParts = {
    launcher,
    spawn: async () => assert.fail('nothing runs here'),
    dataDir: 'data',
    apps: () => false,
    codexFolders: (folder) => [folder],
    tools: rules.tools,
    runner: noRunner,
    clock: new TestClock(),
    ...more,
  };
  return { driver: codexDriver(parts), launcher, wires };
};
const at = (wires: readonly FakeServer[], index: number): FakeServer => wires[index] ?? assert.fail(`no server ${index}`);
const open = (driver: Driver, launch: Partial<Launch> = {}, more: Partial<SessionOpen> = {}): { readonly session: Session; readonly heard: Heard } => {
  const heard = new Heard();
  return { session: driver.open({ launch: launchOf(launch), sink: heard.sink, ...more }), heard };
};
const CHAT: ServerKey = { area: 'chat', userHooks: false, permissions: 'ask' };

test('conversations share a server only when area, hooks and permissions are the same', async () => {
  const { driver, launcher, wires } = bench();
  for (const launch of [{}, {}, { area: 'chat' }, { permissions: 'ask' }, { permissions: 'ask', userHooks: true }] as const) open(driver, launch);
  await flush();
  assert.equal(wires.length, 4);
  assert.equal(launcher.starts[0]?.cwd, 'data');
  assert.deepEqual([launcher.starts[0]?.env['FABER_AGENT_TOKEN'], launcher.starts[0]?.env['CLAUDECODE']], [null, null], 'the shared process speaks for nobody');
});

test('a prepared server serves the conversation it waited for, and outlives the preparation', async () => {
  const { driver, wires } = bench();
  const release = driver.prepare?.(CHAT, NOTHING);
  await flush();
  assert.equal(wires.length, 1);
  await greet(at(wires, 0));
  const { session, heard } = open(driver, CHAT);
  await openAs(at(wires, 0), 'thread');
  release?.();
  await flush();
  assert.equal(at(wires, 0).kills, 0, 'a conversation runs on it');
  open(driver, CHAT);
  await flush();
  assert.equal(wires.length, 1, 'and the next one still joins it');
  assert.equal(heard.fatal.length, 0);
  session.close();
});

test('a prepared server nobody used ends when its last preparation is let go of', async () => {
  const { driver, wires } = bench();
  const [first, second] = [driver.prepare?.(CHAT, NOTHING), driver.prepare?.(CHAT, NOTHING)];
  await flush();
  await greet(at(wires, 0));
  first?.();
  first?.();
  await flush();
  assert.equal(at(wires, 0).kills, 0, 'somebody still waits for it');
  second?.();
  await flush();
  assert.ok(at(wires, 0).kills > 0);
});

test('a retired server keeps the conversations it has, and new ones go to a fresh one', async () => {
  const { driver, wires } = bench();
  const old = open(driver);
  await flush();
  await greet(at(wires, 0));
  await openAs(at(wires, 0), 'old');
  driver.retireServer?.({ area: 'project', userHooks: false, permissions: 'dontAsk' });
  open(driver);
  await flush();
  assert.equal(wires.length, 2);
  assert.deepEqual([at(wires, 0).kills, old.heard.exits], [0, []]);
});

test('a server that died is started again for the next conversation', async () => {
  const { driver, wires } = bench();
  const first = open(driver);
  await flush();
  at(wires, 0).close();
  await flush();
  assert.equal(first.heard.fatal.length, 1);
  const { heard } = open(driver);
  await flush();
  assert.equal(wires.length, 2);
  await greet(at(wires, 1));
  await openAs(at(wires, 1), 'second');
  assert.equal(heard.of('started')[0]?.sessionId, 'second');
});

test('a changed apps setting takes a new server, for a project in Full access alone', async () => {
  let apps = false;
  const { driver, wires } = bench({ apps: () => apps });
  const drawn = async (index: number): Promise<boolean> => JSON.stringify(await at(wires, index).expect('initialize')).includes('mcp-app');
  open(driver);
  open(driver, { permissions: 'ask' });
  await flush();
  assert.deepEqual([await drawn(0), await drawn(1)], [false, false]);
  apps = true;
  open(driver);
  open(driver, { permissions: 'ask' });
  await flush();
  assert.equal(wires.length, 3);
  assert.equal(await drawn(2), true);
});

const told = {
  ...NOTHING,
  ownConfig: false,
  servers: [toolServer('faber-docs')],
  own: { servers: [toolServer('own-notes')], folder: '' },
  startCard: 'START CARD',
  skillInstructions: 'SKILL WORDS',
  guideNote: 'GUIDE NOTE',
  codexInstructions: 'AGENTS TEXT',
  projectSkills: { inUse: [], off: ['skip/SKILL.md'], offNames: ['skip'], descriptions: 'SKILL LIST', uncovered: false },
};
test('a launch opens its thread with its own tools, its token and no config of the project', async () => {
  const { driver, wires } = bench();
  const tools = { ...told, disabledServers: ['faber-docs'] };
  const identity = identityOf();
  const { heard, session } = open(driver, { tools, title: 'A title', model: 'gpt-x' }, { identity });
  await flush();
  await greet(at(wires, 0));
  const { params }: Message = await openAs(at(wires, 0), 'thread');
  for (const words of ['START CARD', 'SKILL LIST', 'SKILL WORDS', 'GUIDE NOTE', 'AGENTS TEXT', '# Helpers']) assert.ok(params.developerInstructions.includes(words), words);
  const { config } = params;
  assert.deepEqual([config.mcp_servers['faber-docs'].enabled, config.mcp_servers['own-notes'].enabled], [false, true]);
  assert.deepEqual(config['skills.config'], [{ path: 'skip/SKILL.md', enabled: false }]);
  assert.deepEqual(config['projects'], { [process.cwd()]: { trust_level: 'untrusted' } });
  assert.equal(config['shell_environment_policy.set'].FABER_AGENT_TOKEN, TOKEN);
  assert.equal(params.model, 'gpt-x');
  assert.ok(!JSON.stringify(heard.events).includes(TOKEN));
  session.close();
  assert.equal(identity.revoked, 1);
});

test('what the reply lists as given is what the thread was opened with, piece by piece', async () => {
  const { driver, wires } = bench();
  const launch = { tools: told, groupInstructions: 'GROUP WORDS' };
  open(driver, launch);
  await flush();
  await greet(at(wires, 0));
  const { params }: Message = await openAs(at(wires, 0), 'thread');
  const given = (await driver.given?.(launchOf(launch))) ?? [];
  assert.deepEqual(given.map(({ kind, text }) => (kind === 'instructions' ? kind : [kind, text])), ['instructions', ['group', 'GROUP WORDS'], ['card', 'START CARD'], ['skills', 'SKILL LIST\n\nSKILL WORDS'], ['guide', 'GUIDE NOTE'], ['projectFile', 'AGENTS TEXT']]);
  const [words, , ...added] = given.map(({ text }) => text);
  assert.equal(params.developerInstructions.replace('\nGROUP WORDS', '').trim(), [words, ...added].join('\n\n'), 'nothing it was told is left out');
  const kinds = async (more: Partial<Launch>) => ((await driver.given?.(launchOf({ ...launch, ...more }))) ?? []).map(({ kind }) => kind);
  assert.deepEqual(await kinds({ resume: 'saved' }), ['instructions', 'group', 'card', 'skills', 'projectFile'], 'a resumed thread hears the guide in a message');
  assert.deepEqual(await kinds({ area: 'chat', tools: { ...told, ownConfig: true } }), ['instructions', 'group', 'skills', 'guide'], 'its own config brings its own file');
});

test('an isolated thread is held by the real rules, and one whose rules fail opens nothing', async () => {
  const { driver, wires } = bench();
  const isolated = { permissions: 'isolated', cwd: 'F:/nowhere/at/all' } as const;
  open(driver, isolated);
  await flush();
  const wire = at(wires, 0);
  wire.has.config = { config: { mcp_servers: { theirs: { command: 'x' } } } };
  await greet(wire);
  const { params } = await wire.expect('thread/start');
  assert.equal(params.config[`permissions.${params.config.default_permissions}`].network.enabled, false);
  assert.deepEqual([params.config['features.shell_tool'], params.config['mcp_servers']], [false, { theirs: { enabled: false } }]);
  assert.equal(params.sandbox, undefined);

  const broken = bench({ codexFolders: async () => Promise.reject(new Error('unreadable')) });
  const refused = open(broken.driver);
  await flush();
  await greet(at(broken.wires, 0));
  await flush();
  assert.deepEqual([refused.heard.fatal, refused.heard.exits], [['error.projectSandbox'], [true]]);
  assert.ok(!at(broken.wires, 0).bytes.includes('thread/start'));
});

test("nothing installed in Codex itself reaches a thread, and a trusted project's own stays but for what it switched off", async () => {
  const origins = Object.fromEntries(['user.maps', 'user.search', 'project.docs', 'project.off'].map((one) => {
    const [type, name] = one.split('.');
    return [`mcp_servers.${name}.command`, { name: { type } }];
  }));
  const has = {
    config: { config: { mcp_servers: { maps: { command: 'x' }, search: { command: 'y' }, docs: {}, off: {} } }, origins },
    skills: { data: [{ skills: [{ scope: 'user', path: 'a/SKILL.md' }, { scope: 'repo', path: 'b/SKILL.md' }] }] },
    hooks: { data: [{ hooks: [{ source: 'user', key: 'mine' }, { source: 'project', key: 'its' }] }] },
  };
  const opened = async (ownConfig: boolean, hooks: unknown = has.hooks): Promise<[Message, Record<string, any>]> => {
    const { driver, wires } = bench();
    open(driver, { permissions: 'dontAsk', tools: { ...told, disabledServers: ['claude/search', 'codex/gone', 'codex/off', 'faber-docs'], ownConfig } });
    await flush();
    const wire = at(wires, 0);
    wire.has = { ...has, config: 'ask', hooks };
    await greet(wire);
    const read = await wire.expect('config/read');
    wire.reply(read, has.config);
    return [read, (await wire.expect('thread/start'))['params'].config];
  };
  const offIn = (config: Record<string, any>): string[] => Object.entries(config['mcp_servers']).filter(([, server]) => (server as Message)['enabled'] === false).map(([name]) => name).sort();
  const [read, config] = await opened(true);
  assert.equal(read['params'].cwd, process.cwd());
  assert.deepEqual(offIn(config), ['faber-docs', 'maps', 'off', 'search'], 'never a name it does not have, which would refuse the thread');
  assert.deepEqual(config['skills.config'].map(({ path }: Message) => path), ['skip/SKILL.md', 'a/SKILL.md']);
  assert.deepEqual([config['hooks'], config['features.hooks']], [{ state: { mine: { enabled: false } } }, undefined]);
  assert.equal((await opened(true, {}))[1]['features.hooks'], false, 'hooks that cannot be told apart do not run');
  const [plain, held] = await opened(false);
  assert.equal(plain['params'].cwd, undefined, 'a project whose config stays out has no server to name');
  assert.equal(held['features.hooks'], false);
});

test('a goal the saved thread may hold is checked as it resumes, and forgotten for a new thread', async () => {
  const { driver, wires } = bench();
  open(driver, { resume: 'saved' }, { nativeGoal: 'checkStopped' });
  open(driver, {}, { nativeGoal: 'checkStopped' });
  await flush();
  const wire = at(wires, 0);
  await greet(wire);
  const methods = (await wire.unread()).map(({ method }) => method);
  assert.ok(methods.includes('thread/unsubscribe'), 'the saved thread is let go of, then asked for its goal');
  assert.ok(methods.includes('thread/start'), 'the new one just opens');
  open(driver, { resume: 'source' }, { nativeGoal: 'checkStopped', fork: { session: 'source', cursor: { entry: null, turn: 'turn' } } });
  assert.deepEqual((await wire.unread()).map(({ method }) => method), ['thread/fork'], "a branch leaves the source's goal alone");
});

test('a permission check that breaks refuses the request, and the shared server goes on', async () => {
  const touchesCredentials = (): never => assert.fail('the check broke');
  const { wire, open: openThread } = serverBench({ rules: { ...rules, access: { ...rules.access, touchesCredentials } } });
  await greet(wire);
  const { heard } = openThread(threadOf('ask'));
  await openAs(wire, 'thread');
  heard.clear();
  wire.emit(turnStarted('thread', 'turn'));
  const params = { threadId: 'thread', turnId: 'turn', itemId: 'item', command: 'cat secret' };
  wire.emit({ id: 'card', method: 'item/commandExecution/requestApproval', params });
  const answers = (await wire.unread()).filter(({ id }) => id === 'card');
  assert.deepEqual(answers.map(({ result }) => result), [{ decision: 'decline' }]);
  assert.deepEqual([heard.of('permission'), heard.fatal], [[], []]);
});

test('a request to apply a patch is judged and shown by the files its item started with', async () => {
  const { wire, open: openThread } = serverBench({ rules });
  await greet(wire);
  const { heard } = openThread(threadOf('ask', {}, { protected: ['never/touch'] }));
  await openAs(wire, 'thread');
  wire.emit(turnStarted('thread', 'turn'));
  // As codex-cli 0.180.0 sends them: the request names its item, and no file.
  const news = (method: string, id: string, changes: unknown) =>
    wire.emit({ method, params: { threadId: 'thread', turnId: 'turn', item: { type: 'fileChange', id, changes, status: 'inProgress' } } });
  const asks = async (id: string, more: object = {}): Promise<unknown> => {
    heard.clear();
    wire.emit({ id, method: 'item/fileChange/requestApproval', params: { threadId: 'thread', turnId: 'turn', itemId: id, startedAtMs: 1, reason: null, grantRoot: null, ...more } });
    const answers = (await wire.unread()).filter((message) => message.id === id).map(({ result }) => result);
    return answers[0] ?? heard.of('permission').map(({ input }) => input);
  };
  const change = (path: string, diff = '-a\n+b') => [{ path, kind: { type: 'update', move_path: null }, diff }];
  const declined = { decision: 'decline' };
  for (const path of ['data-folder/projects.json', 'never/touch/a.txt', '.codex/auth.json']) {
    news('item/started', path, change(path));
    assert.deepEqual(await asks(path), declined, path);
  }
  news('item/started', 'plain', change('a.txt'));
  assert.deepEqual(await asks('plain'), [{ changes: change('a.txt') }], 'the card says what is written');
  const mentions = change('docs/a.md', '+Never commit `.codex/auth.json`, data-folder or never/touch');
  news('item/started', 'mentions', mentions);
  assert.deepEqual(await asks('mentions'), [{ changes: mentions }], 'what it writes there is no place');
  wire.emit({ method: 'item/fileChange/patchUpdated', params: { threadId: 'thread', turnId: 'turn', itemId: 'plain', changes: change('data-folder/x') } });
  assert.deepEqual(await asks('plain'), declined, 'the last list counts');
  news('item/started', 'plain', change('a.txt'));
  news('item/started', 'keyed', { 'a.txt': { update: { unified_diff: '+never/touch' } } });
  assert.equal((await asks('keyed') as unknown[]).length, 1, 'keyed by path, a card of its own');
  news('item/started', 'keyed', { 'never/touch': { add: { content: 'x' } } });
  assert.deepEqual(await asks('keyed'), declined, 'a key is a file too');
  assert.deepEqual(await asks('plain', { grantRoot: 'data-folder' }), declined, 'the folder it asks for still counts');
  news('item/completed', 'plain', change('a.txt'));
  assert.deepEqual(await asks('plain'), [{}], 'a patch nobody told of goes to the engine without a file');
});

test('a yes belongs to the files the card showed: when they change, the card goes and the new list is asked', async () => {
  const { wire, open: openThread } = serverBench({ rules });
  await greet(wire);
  const { heard, session } = openThread(threadOf('ask', {}, { protected: ['never/touch'] }));
  await openAs(wire, 'thread');
  wire.emit(turnStarted('thread', 'turn'));
  const change = (path: string) => [{ path, kind: { type: 'update', move_path: null }, diff: '-a\n+b' }];
  const start = (changes?: unknown) => wire.emit({ method: 'item/started', params: { threadId: 'thread', turnId: 'turn', item: { type: 'fileChange', id: 'item', changes, status: 'inProgress' } } });
  const update = (changes: unknown) => wire.emit({ method: 'item/fileChange/patchUpdated', params: { threadId: 'thread', turnId: 'turn', itemId: 'item', changes } });
  const request = (id: number, itemId: unknown = 'item') => wire.emit({ id, method: 'item/fileChange/requestApproval', params: { threadId: 'thread', turnId: 'turn', itemId } });
  const cards = async () => {
    await flush();
    const seen = [heard.of('permission').map(({ requestId, input }) => [requestId, input]), heard.of('permissionWithdrawn').map(({ requestId }) => requestId)];
    heard.clear();
    return seen;
  };
  update(change('draft'));
  start(change('a.txt'));
  request(1);
  assert.deepEqual(await cards(), [[['1', { changes: change('a.txt') }]], []], 'the draft before the start is not the patch');
  update(change('a.txt'));
  assert.deepEqual(await cards(), [[], []], 'the same list again changes nothing');
  update(change('b.txt'));
  assert.deepEqual(await cards(), [[['1#2', { changes: change('b.txt') }]], ['1']]);
  assert.equal(await session.answer('1', true).value, 'unknown', 'a yes to the first card, on its way');
  start();
  assert.deepEqual(await cards(), [[['1#3', {}]], ['1#2']], 'a start with no list leaves none of the old one');
  update(change('never/touch'));
  assert.deepEqual(await cards(), [[], ['1#3']]);
  assert.deepEqual((await wire.unread()).filter(({ id }) => id === 1).map(({ result }) => result), [{ decision: 'decline' }], 'one answer, and no yes');

  start(change('a.txt'));
  request(2);
  update(change('c.txt'));
  await cards();
  assert.equal(await session.answer('2#2', true).value, 'delivered');
  assert.deepEqual((await wire.unread()).filter(({ id }) => id === 2).map(({ result }) => result), [{ decision: 'accept' }]);
  update(change('d.txt'));
  assert.deepEqual(await cards(), [[], []], 'answered already');
  request(3);
  update(change('e.txt'));
  await cards();
  wire.emit({ method: 'serverRequest/resolved', params: { threadId: 'thread', requestId: 3 } });
  assert.deepEqual(await cards(), [[], ['3#2']], 'Codex takes its request back by its own id');

  request(7);
  request(8);
  await cards();
  update(change('f.txt'));
  assert.deepEqual(await cards(), [[['7#2', { changes: change('f.txt') }], ['8#2', { changes: change('f.txt') }]], ['7', '8']], 'each request that waits for it');
  wire.emit({ method: 'item/completed', params: { threadId: 'thread', turnId: 'turn', item: { type: 'fileChange', id: 'item', changes: change('f.txt'), status: 'completed' } } });
  assert.deepEqual(await cards(), [[], []]);
  start(change('g.txt'));
  assert.deepEqual(await cards(), [[['7#3', { changes: change('g.txt') }], ['8#3', { changes: change('g.txt') }]], ['7#2', '8#2']], 'the item started again under its cards');
  wire.emit({ method: 'item/started', params: { threadId: 'thread', turnId: 'turn', item: { type: 'fileChange', id: '', changes: change('a.txt') } } });
  for (const [id, itemId] of [[4, ''], [5, 7], [6, null]] as const) request(id, itemId);
  assert.deepEqual((await cards())[0], [['4', {}], ['5', {}], ['6', {}]], 'an item with no name lends its files to none');
});

test('the account and the models are read from a server of their own, which then ends', async () => {
  const { driver, wires, launcher } = bench();
  const models = driver.models?.();
  await flush();
  const wire = at(wires, 0);
  await greet(wire);
  wire.reply(await wire.expect('model/list'), { data: [{ id: 'a' }, { id: 'b', isDefault: true }, { id: 'c', hidden: true }] });
  assert.deepEqual((await models)?.map(({ id, isDefault }) => [id, isDefault]), [['a', false], ['b', true]]);
  assert.equal(wire.kills, 1);

  const account = driver.readAccount?.();
  await flush();
  assert.deepEqual(launcher.starts.map((start) => !!start.belowNormal), [false, true]);
  const second = at(wires, 1);
  await greet(second);
  second.refuse(await second.expect('account/rateLimits/read'), 'no');
  second.reply(await second.expect('account/read'), { account: { type: 'chatgpt', planType: 'plus' } });
  assert.ok((await account)?.some(({ type }) => type === 'signals'));

  const none = bench({ launcher: launcherOf(() => new FakeServer(), []) }).driver;
  assert.deepEqual([await none.models?.(), await none.readAccount?.()], [[], []]);
  const { heard } = open(none);
  await flush();
  assert.equal(heard.fatal.length, 1, 'an open says that Codex is missing');
});

test('one server gives the models and, to who asks, the account too', async () => {
  const { driver, wires } = bench();
  const heard: string[] = [];
  const models = driver.models?.((events) => void heard.push(...events.map(({ type }) => type)));
  await flush();
  const wire = at(wires, 0);
  await greet(wire);
  wire.refuse(await wire.expect('account/rateLimits/read'), 'no');
  wire.reply(await wire.expect('account/read'), { account: { type: 'chatgpt', planType: 'plus' } });
  wire.reply(await wire.expect('model/list'), { data: [{ id: 'a' }] });
  assert.deepEqual([(await models)?.map(({ id }) => id), heard, wires.length], [['a'], ['signals'], 1]);
});

test('closing the driver ends every server, with what is open on it', async () => {
  const { driver, wires } = bench();
  const { heard } = open(driver);
  driver.prepare?.(CHAT, NOTHING);
  await flush();
  await greet(at(wires, 0));
  await greet(at(wires, 1));
  await openAs(at(wires, 0), 'thread');
  let over = false;
  void driver.close().then(() => (over = true));
  await flush();
  assert.ok(over);
  assert.ok(wires.every(({ kills }) => kills > 0));
  assert.equal(heard.exits.length, 1);
});

/** A driver with a turn that never ends: Codex said it began and answers nothing more, the interrupt included. */
const hanging = async () => {
  const clock = new TestClock();
  const b = bench({ clock });
  const { session, heard } = open(b.driver);
  await flush();
  const wire = at(b.wires, 0);
  await greet(wire);
  await openAs(wire, 'thread');
  await work(wire, { session, heard }, 'thread', 'turn');
  return { ...b, clock, heard, wire };
};

test('a turn that never answers its interrupt keeps Faber from closing for a moment only, and ends with all it started', async () => {
  const { driver, clock, heard, wire } = await hanging();
  let over = false;
  void driver.close().then(() => (over = true));
  await flush();
  assert.equal((await wire.expect('turn/interrupt')).params.turnId, 'turn');
  assert.deepEqual([over, wire.kills], [false, 0], 'it is asked first');
  await clock.advance(2_900);
  assert.deepEqual([over, wire.kills], [false, 0]);
  await clock.advance(200);
  assert.ok(wire.kills > 0, 'then its processes end');
  await clock.advance(3_000);
  assert.ok(over);
  assert.deepEqual(heard.fatal, [], 'Faber ended it: that is no failure to tell');
});

test('closing goes on also when nobody confirms that the processes of a hanging server are gone', async () => {
  const { driver, clock, wire } = await hanging();
  wire.kill = () => new Promise(() => {});
  let over = false;
  void driver.close().then(() => (over = true));
  await clock.advance(6_100);
  assert.ok(over);
});

test('once Faber closes no Codex server starts, neither for a conversation nor for a preparation', async () => {
  const { driver, wires } = bench();
  await driver.close();
  assert.throws(() => open(driver, CHAT), { key: 'error.driverStopped' });
  driver.prepare?.(CHAT, NOTHING)();
  await flush();
  assert.equal(wires.length, 0);
});

test('what the tools module prepared reaches the thread whole, and an absent part stays absent', () => {
  assert.deepEqual(deliveryOf(NOTHING), { launches: [], disabledServers: [], agentOverrides: [], skillsOff: [], ownConfig: true, drawsApps: false });
});

test('the rules are the engine\'s own: a sign-in file and Faber\'s data are refused', async () => {
  const { access, tools } = rulesOf({ tools: rules.tools, codexFolders: () => [] });
  assert.equal(await access.touchesCredentials({ command: 'cat ~/.codex/auth.json' }, undefined, () => undefined), true);
  assert.equal(await access.touchesCredentials({ command: 'ls' }, undefined, () => undefined), false);
  assert.deepEqual([tools.browser.NAME, tools.map.NAME, tools.review.NAME, tools.progress.toolOf('plan')], ['browse', 'map', 'review', 'Plan']);
});
