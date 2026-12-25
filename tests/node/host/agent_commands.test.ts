// The agent's `faber` tool over the real table, dispatcher and rules, with real conversations at work.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Permissions } from '../../../src/contract/driver.ts';
import type { AllHandlers } from '../../../src/contract/handlers.ts';
import { commandList, specOf } from '../../../src/contract/info.ts';
import { MAX_FOUND, type Scope } from '../../../src/core/commands.ts';
import { accessOf, accessParts, loadedFirst } from '../../../src/host/access.ts';
import { agentCommands, PROJECT_ONLY, READS_IN_NAME_ONLY, refusedIn } from '../../../src/host/agent_commands.ts';
import { askBook } from '../../../src/host/asks.ts';
import { type Dispatch, dispatcher } from '../../../src/host/dispatch.ts';
import { Fail, failureOnWire } from '../../../src/shared/failure.ts';
import type { BackgroundList, Conversation, PermissionMode as Level } from '../../../src/shared/model.ts';
import { openDesk } from '../engine/support/desk.ts';
import { temporaryFolder } from '../temp.ts';

const CHAT: Scope = { readOnly: false, project: false };
const PROJECT: Scope = { readOnly: false, project: true };
const SCOPES: readonly Scope[] = [CHAT, PROJECT, { readOnly: true, project: false }, { readOnly: true, project: true }];

type Found = { name: string; about: string; kind: string; inputSchema: { properties: Record<string, unknown>; required: string[] } };
const nowhere: Dispatch = async () => assert.fail('it reached the dispatcher');
const find = (words: string, scope: Scope): Found[] => agentCommands(nowhere).find(words, scope) as Found[];
const names = (words: string, scope: Scope): string[] => find(words, scope).map(({ name }) => name);
const keyOf = (work: Promise<unknown>): Promise<unknown> => work.then((v) => ({ ran: v }), (e: unknown) => (e instanceof Fail ? failureOnWire(e) : assert.fail(String(e))));

test('a command is found by its words, the rare word first, without the name the host fills in', () => {
  const found = find('rename a conversation', CHAT);
  assert.equal(found[0]?.name, 'rename');
  assert.equal(found[0]?.kind, 'write');
  assert.ok(found.length <= MAX_FOUND && typeof found[0]!.about === 'string' && found[0]!.inputSchema.properties.title);
  const archive = find('archive', CHAT)[0]!;
  assert.ok(Object.hasOwn(specOf('archive')!.args, 'by'), 'the table has it');
  assert.ok(!('by' in archive.inputSchema.properties) && !archive.inputSchema.required.includes('by'));
  assert.deepEqual([find('', PROJECT), find('zzqx', PROJECT)], [[], []]);
  assert.ok(names('project goals', PROJECT).includes('project_goals'));
  assert.ok(!names('project goals', CHAT).some((name) => name.startsWith('project_')));
});

test('what only the person or the screen does is found by no words', () => {
  const words = ['sign in', 'approve credits', 'answer permission', 'open state', 'cookie import', 'branch', 'terminal', 'type into the terminal', 'powershell', 'run a command', 'commit', 'save a local commit', 'merge pr'];
  for (const scope of SCOPES) {
    for (const said of words) {
      for (const name of names(said, scope)) {
        assert.ok(!['person', 'screen'].includes(specOf(name)!.reach), `${said}: ${name}`);
        assert.doesNotMatch(name, /^(terminal|commit|pr)_/, said);
      }
    }
  }
});

test('find never lists what run refuses, in any scope, and run refuses it before the host is asked', async () => {
  const commands = agentCommands(nowhere);
  const table = new Map(commandList().map((command) => [command.name, command]));
  let refusals = 0;
  for (const scope of SCOPES) {
    for (const command of table.values()) {
      const why = refusedIn(command, scope);
      const listed = names(command.name.replaceAll('_', ' '), scope);
      for (const name of listed) assert.equal(refusedIn(table.get(name)!, scope), undefined, name);
      if (why === undefined) continue;
      refusals += 1;
      assert.ok(!listed.includes(command.name));
      assert.equal(await keyOf(commands.run('c1', command.name, {}, scope)), why, command.name);
    }
    assert.equal(refusedIn({ name: 'send', reach: 'free', kind: 'startsTurn' }, scope), 'error.session.useSession');
  }
  assert.ok(refusals > 100);
  for (const name of [...READS_IN_NAME_ONLY, ...PROJECT_ONLY]) assert.ok(specOf(name), `${name} is not in the table`);
});

/** Conversations at work, the real rules over them, and the tool of each one's agent. */
const office = async (stored: Level = 'ask', list: BackgroundList = { revision: 1, items: [] }) => {
  const desk = await openDesk({ folder: temporaryFolder('agent-commands'), settings: { permissions: stored } });
  const { s, engine } = desk;
  const shown: unknown[] = [];
  let requests = 0;
  const asks = askBook(() => 0, () => `ask${(requests += 1)}`);
  const handlers: AllHandlers = {
    ...engine.handlers,
    projects: () => [],
    show_panel: ({ panel }) => {
      if (panel === 'x') throw new Fail('error.host.badArgs');
      shown.push(panel);
    },
    show_conversation: ({ id }) => void shown.push(id),
    keep_going: () => {},
    background_commands: () => list,
    stop_background: ({ id }) => void shown.push(id),
    rename: ({ title }) => void shown.push(title),
  };
  const run = loadedFirst(s, dispatcher({ handlers, asks, access: accessOf(s, accessParts(s, handlers)), announce: () => {}, crashed: (name, e) => assert.fail(`${name}: ${String(e)}`) }));
  const commands = agentCommands(run);
  return {
    ...desk,
    asks,
    shown,
    run,
    as: (id: string, command: string, args: unknown = {}) => keyOf(run({ kind: 'agent', conversation: id }, command, args)),
    tool: (id: string, command: string, args: unknown = {}, scope = PROJECT) => keyOf(commands.run(id, command, args, scope)),
    level: (permissions: Level) => s.store.settings.change((now) => ({ ...now, permissions })),
    /** A conversation whose session runs in this mode. */
    async at(mode: Permissions, first: Partial<Conversation> = {}): Promise<string> {
      desk.mode.now = mode;
      return (await desk.working('chat', first)).id;
    },
    lines: (id: string) => (desk.lastOf(id).acts ?? []).map((act) => act.what),
  };
};
const asked = (answer: unknown): string | undefined => {
  const { key, data } = answer as { key?: string; data?: { request?: string } };
  return key === 'error.reach.ask' ? data?.request : undefined;
};

test('a read runs, an unknown name is told, and signing in, money and its own permissions stay with the person', async () => {
  const o = await office('dontAsk');
  const id = await o.at('dontAsk');
  assert.deepEqual(await o.tool(id, 'projects', {}, SCOPES[2]), { ran: [] });
  for (const unknown of ['no_such_command', 'hello', '']) assert.equal(await o.tool(id, unknown), 'error.host.unknownCommand');
  const vault: [string, unknown][] = [
    ['setup_sign_in', { vendor: 'claude' }],
    ['cookie_import', { id, ticket: 't', sites: [] }],
    ['approve_credits', { id, turnId: 't1', vendor: 'claude' }],
    ['branch_here', { conversationId: id, messageId: 'm1' }],
    ['send_queued', { id, turnId: 't1' }],
    ['start_environment', { id: 'e1' }],
    ['project_copies', { projectId: 'p', on: true }],
    ['forget_grant', { id, tool: 'Bash' }],
    ['answer', { id, turnId: 't1', requestId: 'r1', allow: true, always: true }],
    ['set_access', { id, level: 'dontAsk' }],
    ['save_settings', { patch: { permissions: 'dontAsk' } }],
    ['save_settings', { patch: { faberTrust: true } }],
    ['save_settings', { patch: { userHooks: true, language: 'de' } }],
    ['set_project_skill', { projectId: 'p', name: 'deploy', on: true, revision: 'r' }],
    ['trust_project_rules', { projectId: 'p', revision: 'r' }],
    ['answer_lesson', { id, lessonId: 'l1', keep: true }],
    ['dictation_start', { appLanguage: 'en', hints: [] }],
  ];
  for (const [command, args] of vault) assert.equal(await o.tool(id, command, args), 'error.reach.person', command);
  assert.deepEqual(o.asks.pending(), [], 'nothing is left for a yes that is not theirs to ask');
  assert.ok(asked(await o.tool(id, 'tools_remove', { id: 'x' })), 'even in Full access a tool is taken out one by one');
});

test('Plan runs only what reads; outside it the same write runs, and an ask names its request', async () => {
  const o = await office('ask');
  const id = await o.at('ask');
  assert.equal(await o.tool(id, 'rename', { id, title: 'Renamed' }, SCOPES[2]), 'error.reach.readOnly');
  assert.equal(await o.tool(id, 'setup_check', {}, SCOPES[2]), 'error.reach.readOnly', 'a read in name only runs a program');
  assert.deepEqual(o.shown, []);
  assert.deepEqual(await o.tool(id, 'rename', { id, title: 'Renamed' }, CHAT), { ran: null });
  assert.ok(asked(await o.tool(id, 'show_panel', { panel: 'privacy' }, CHAT)));
});

test('in Full access a command that asks runs at once and the conversation says so, failed or not', async () => {
  const o = await office('dontAsk');
  const id = await o.at('dontAsk');
  assert.deepEqual(await o.tool(id, 'show_panel', { panel: 'privacy' }), { ran: null });
  assert.equal(await o.tool(id, 'show_panel', { panel: 'x' }), 'error.host.badArgs');
  await new Promise((done) => setImmediate(done));
  assert.deepEqual([o.shown, o.lines(id), o.asks.pending()], [['privacy'], ['act.reach.panel', 'act.reach.failed.panel'], []]);
  for (const mode of ['ask', 'acceptEdits', 'auto'] as const) {
    await o.level(mode);
    assert.ok(asked(await o.tool(id, 'show_panel', { panel: 'privacy' })), mode);
  }
  assert.equal(o.lines(id).length, 2, 'a request leaves no line');
});

test('Full access is what the engine holds: the stored level and the running session, never what the agent says', async () => {
  const o = await office('ask');
  const id = await o.at('dontAsk');
  assert.ok(asked(await o.as(id, 'show_panel', { panel: 'privacy', permissions: 'dontAsk', fullAccess: true })));
  await o.level('dontAsk');
  for (const mode of ['plan', 'isolated'] as const) assert.ok(asked(await o.as(await o.at(mode), 'show_panel', { panel: 'privacy' })), mode);
  o.live.delete(id);
  assert.ok(asked(await o.as(id, 'show_panel', { panel: 'privacy' })), 'no session');
  assert.ok(asked(await o.as('gone', 'show_panel', { panel: 'privacy' })), 'no such conversation');
  assert.deepEqual(o.shown, []);
});

test('the level of the conversation itself counts, not the default', async () => {
  const o = await office('dontAsk');
  const id = await o.at('dontAsk');
  const set = (level: Level) => o.run({ kind: 'screen' }, 'set_access', { id, level });
  const session = o.live.get(id)!;
  await set('ask');
  o.live.set(id, session);
  assert.ok(asked(await o.as(id, 'show_panel', { panel: 'access' })));
  await o.level('ask');
  await set('dontAsk');
  // The stricter level ended the session: the next one runs in the level given now.
  o.live.set(id, { ...session, permissions: 'dontAsk' });
  assert.deepEqual(await o.as(id, 'show_panel', { panel: 'access' }), { ran: null });
});

test('in Full access it acts on its own family; what is another\'s, or nobody\'s, keeps the card', async () => {
  const running = (id: string, conversationId: string) => ({ id, conversationId, vendor: 'codex', command: 'x', started: 1, output: '', state: 'running', stoppable: true }) as const;
  const list: BackgroundList = { revision: 1, items: [] };
  const o = await office('dontAsk', list);
  const mine = await o.at('dontAsk');
  const child = await o.at('dontAsk', { startedBy: mine });
  const other = await o.at('dontAsk');
  list.items = [running('b1', child), running('b2', other)];
  assert.ok(asked(await o.as(mine, 'show_conversation', { id: other })));
  assert.deepEqual(await o.as(mine, 'show_conversation', { id: child }), { ran: null });
  for (const id of ['b2', 'nobody']) assert.ok(asked(await o.as(mine, 'stop_background', { id })), id);
  assert.deepEqual(await o.as(mine, 'stop_background', { id: 'b1' }), { ran: null }, 'its child\'s');
  assert.deepEqual(o.shown, [child, 'b1']);
  assert.deepEqual(o.lines(other), []);
  const reads = async (id: string) => ((await o.tool(id, 'background_commands', {}, CHAT)) as { ran: BackgroundList }).ran.items.map((item) => item.id);
  assert.deepEqual([await reads(child), await reads(other), await reads('gone')], [['b1'], ['b2'], []]);
});

test('the AI of a private chat asks also in Full access, as it is in no family', async () => {
  const o = await office('dontAsk');
  const id = await o.at('dontAsk', { temporary: true });
  assert.ok(asked(await o.tool(id, 'show_panel', { panel: 'look' })));
  assert.ok(asked(await o.tool(id, 'save_settings', { patch: { language: 'en' } })));
  assert.deepEqual(o.shown, []);
});

test('an AI that leaves its token out may do nothing it may not do with it', async () => {
  const o = await office('dontAsk');
  const id = await o.at('dontAsk');
  const as = (kind: 'agent' | 'person', command: string, on: boolean): Promise<unknown> => keyOf(o.run({ kind }, command, { id, on }));
  await as('person', 'pin', true);
  assert.deepEqual(await as('agent', 'pin', false), { key: 'error.session.refused', detail: 'only the person unpins a conversation' });
  await as('person', 'pin', false);
  assert.equal(await as('agent', 'archive', true), 'error.session.agentOnly');
  o.s.turns.interrupt(id, true);
  await as('person', 'archive', true);
  assert.equal(((await as('agent', 'archive', false)) as { key: string }).key, 'error.session.refused');
  assert.ok(o.s.conversations.get(id)?.archivedAt);
});

test('an agent never drives a conversation of its family with more access, also one that was not in memory', async () => {
  const o = await office('ask');
  const lead = await o.at('ask', { access: { level: 'dontAsk', epoch: 'e', revision: 'r' } });
  const child = await o.at('ask', { startedBy: lead });
  assert.equal(await o.as(child, 'keep_going', { id: lead, on: true }), 'error.reach.ask');
  assert.deepEqual(await o.as(lead, 'keep_going', { id: child, on: true }), { ran: null });
  assert.deepEqual(await o.as(child, 'keep_going', { id: child, on: true }), { ran: null });
  // Two more on the disk alone.
  const base = { ...structuredClone(o.s.conversations.get(child)!), messages: [], startedBy: lead } as unknown as Conversation;
  o.disk.set('loose', { ...base, id: 'loose', access: { level: 'dontAsk', epoch: 'e', revision: 'r' } });
  o.disk.set('strict', { ...base, id: 'strict' });
  assert.equal(o.s.conversations.get('strict'), undefined);
  assert.equal(await o.as(child, 'keep_going', { id: 'loose', on: true }), 'error.reach.ask');
  assert.deepEqual(await o.as(child, 'keep_going', { id: 'strict', on: true }), { ran: null });
});

test('a model on this PC starts no other agent\'s turn', async () => {
  const o = await office('dontAsk');
  const id = await o.at('dontAsk');
  o.live.set(id, { ...o.live.get(id)!, vendor: 'local' });
  assert.match((await o.as(id, 'start_conversation', { projectId: 'p', text: 'go' }) as { detail: string }).detail, /^a model on this PC cannot start/);
  o.live.delete(id);
  assert.notEqual(((await o.as(id, 'tell_helper', { id, callId: 'x', text: 'go' })) as { key?: string }).key, 'error.session.refused', 'its last answer came from a subscription');
  o.s.conversations.append(id, [{ id: 'here', role: 'assistant', text: 'done', at: 1, vendor: 'local' }]);
  assert.equal(((await o.as(id, 'tell_helper', { id, callId: 'x', text: 'go' })) as { key?: string }).key, 'error.session.refused');
});
