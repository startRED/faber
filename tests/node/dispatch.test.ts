import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AllHandlers } from '../../src/contract/handlers.ts';
import { argumentType, commandList, exportedCommands, specOf } from '../../src/contract/info.ts';
import { askBook } from '../../src/host/asks.ts';
import { type Access, type DispatchOptions, dispatcher } from '../../src/host/dispatch.ts';
import { LOST } from '../../src/host/lost.ts';
import { type Caller, familyRoot, followsMode, PERSON_SETTINGS, refusalOf } from '../../src/host/reach.ts';
import { Fail, failureOnWire } from '../../src/shared/failure.ts';

const STARTED: Record<string, string | null> = { root: null, child: 'root', other: null };
const family = (id: string): string | undefined => familyRoot(id, (at) => STARTED[at]);
const agent = (conversation: string): Caller => ({ kind: 'agent', conversation });
const SCREEN: Caller = { kind: 'screen' };
const PERSON: Caller = { kind: 'person' };

const setup = (handlers: AllHandlers, access: Partial<Access> = {}, more: Partial<DispatchOptions> = {}) => {
  let ids = 0;
  const said: unknown[] = [];
  const notes: unknown[] = [];
  const crashes: unknown[] = [];
  const asks = askBook(() => 0, () => `ask${ids++}`);
  const send = dispatcher({
    handlers,
    asks,
    access: { familyOf: family, fullAccess: () => false, backgroundOwner: () => undefined, whyNoOthers: () => undefined, looser: () => false, noteRanUnasked: (...n) => notes.push(n), ...access },
    announce: (e) => said.push(e),
    crashed: (command) => crashes.push(command),
    ...more,
  });
  return { send, asks, said, notes, crashes };
};
const fails = async (run: Promise<unknown>, key: string): Promise<Fail> => {
  const e = await run.then(() => assert.fail('it answered'), (e: unknown) => e);
  assert.ok(e instanceof Fail);
  assert.equal(e.key, key);
  return e;
};

test('the requests of one conversation never push out what the person allowed another', () => {
  let ids = 0;
  const asks = askBook(() => 0, () => `ask${ids++}`);
  const allowed = asks.record('chat', 'show_panel', { panel: 'look' });
  assert.ok(asks.answer(allowed, true));
  const first = asks.record('project', 'show_panel', { n: -1 });
  for (let n = 0; n < 20; n++) asks.record('project', 'show_panel', { n });
  assert.equal(asks.forConversation('project').length, 20);
  assert.ok(!asks.answer(first, true), 'its own oldest went');
  assert.ok(asks.spend('chat', 'show_panel', { panel: 'look' }));
  for (let n = 0; n < 400; n++) asks.record(`c${n}`, 'show_panel', {});
  assert.equal(asks.pending().length, 200);
});

test('arguments are checked before the handler runs, and answers take the shape of the table', async () => {
  const seen: unknown[] = [];
  const { send } = setup({ rename: (args) => { seen.push(args); }, start_card: () => null });
  assert.equal(await send(SCREEN, 'rename', { id: 'root', title: 'T', extra: 1 }), null);
  assert.deepEqual(seen, [{ id: 'root', title: 'T' }]);
  await fails(send(SCREEN, 'rename', { id: 'root' }), 'error.host.badArgs');
  await fails(send(SCREEN, 'rename', ['root', 'T']), 'error.host.badArgs');
  await fails(send(SCREEN, 'nothing_like_it', {}), 'error.host.unknownCommand');
  await fails(send(SCREEN, 'toString', {}), 'error.host.unknownCommand');
  await fails(send(SCREEN, 'projects', null), 'error.host.notPorted');
  await fails(send(SCREEN, 'visual_policy', {}), 'error.host.unknownCommand');
});

test('malformed command identifiers fail before dispatch', async () => {
  const { send } = setup({});
  for (const command of ['terminal_status', 'run_app_output', 'run_app_status']) await fails(send(SCREEN, command, { id: 'bad id' }), 'error.journal.badId');
  for (const command of ['project_settings', 'project_skills', 'project_lessons', 'project_memory']) await fails(send(SCREEN, command, { projectId: 'bad id' }), 'error.journal.badId');
});

test('a command that broke says what it did not do, in words the screen has', async () => {
  const { en } = await import('../../ui/locales/en.ts');
  // Two keys the first app had no words for either: the player and the list of hooks say it their own way.
  const wordless = ['error.media.gone', 'error.settings.loadFailed'];
  for (const [command, key] of LOST) assert.ok(specOf(command) && (key in en || wordless.includes(key)), `${command}: ${key}`);
  const broke = () => { throw new Error('EPERM'); };
  const { send, crashes } = setup({ pr_view: broke, project_settings: broke, trust_project_rules: broke, show_damaged_conversation: broke, project_skills: broke });
  await fails(send(SCREEN, 'pr_view', { id: 'root', fresh: true }), 'error.pr.read');
  await fails(send(SCREEN, 'project_settings', { projectId: 'p' }), 'error.projectSettings.read');
  await fails(send(SCREEN, 'trust_project_rules', { projectId: 'p', revision: 'r' }), 'error.projectSettings.write');
  await fails(send(SCREEN, 'show_damaged_conversation', { id: 'root' }), 'error.file.show');
  await fails(send(SCREEN, 'project_skills', { projectId: 'p' }), 'error.skills.read');
  assert.equal(crashes.length, 5, 'the reason goes to the log');
});

test('a wrong answer or a crash is told apart from a refusal', async () => {
  const { send, crashes } = setup({
    start_card: () => 5 as never,
    interrupt: () => { throw new Error('bug'); },
    archive: () => { throw new Fail('error.x', 'why'); },
  });
  await fails(send(SCREEN, 'start_card', { id: 'root' }), 'error.host.badReply');
  await fails(send(SCREEN, 'interrupt', { id: 'root' }), 'error.host.badReply');
  assert.deepEqual(crashes, ['start_card', 'interrupt']);
  assert.deepEqual(failureOnWire(await fails(send(SCREEN, 'archive', { id: 'root', on: true }), 'error.x')), { key: 'error.x', detail: 'why' });
  assert.equal(failureOnWire(new Fail('error.y')), 'error.y');
});

test('a caller whose access was taken away changes nothing, and may still read', async () => {
  let ran = 0;
  const { send } = setup({ rename: () => { ran++; }, projects: () => [] });
  const revoked = AbortSignal.abort();
  await fails(send(PERSON, 'rename', { id: 'root', title: 'T' }, { revoked }), 'error.channel.revoked');
  assert.equal(ran, 0);
  assert.deepEqual(await send(PERSON, 'projects', {}, { revoked }), []);
});

test('an agent asks the person, and one yes allows one identical retry', async () => {
  let ran = 0;
  const { send, asks, said } = setup({ remove_project: () => { ran++; } });
  const args = { projectId: 'p' };
  const name = Object.keys(specOf('remove_project')!.args)[0]!;
  const given = name === 'projectId' ? args : { [name]: 'p' };
  const refused = await fails(send(agent('root'), 'remove_project', given), 'error.reach.ask');
  const { request } = refused.data as { request: string };
  assert.equal(said.length, 1);
  assert.equal(asks.answer(request, true), true);
  await fails(send(agent('root'), 'remove_project', { [name]: 'q' }), 'error.reach.ask');
  await send(agent('root'), 'remove_project', given);
  assert.equal(ran, 1);
  await fails(send(agent('root'), 'remove_project', given), 'error.reach.ask');
});

test('in Full access what is the agent’s own runs at once and the conversation says so', async () => {
  const { send, notes } = setup({ show_conversation: () => undefined }, { fullAccess: () => true });
  await send(agent('root'), 'show_conversation', { id: 'child' });
  assert.deepEqual(notes, [['root', 'organize', true]]);
  await fails(send(agent('root'), 'show_conversation', { id: 'other' }), 'error.reach.ask');
});

test('an agent never drives a conversation with more access than its own', async () => {
  const own = commandList().find((c) => c.reach === 'own' && c.kind === 'write' && c.conversation === '/id')!;
  const { send } = setup({}, { looser: (_, target) => target === 'child' });
  await fails(send(agent('root'), own.name, { id: 'child' }), 'error.reach.ask');
});

test('nobody acts in another conversation’s name', async () => {
  const seen: unknown[] = [];
  const { send } = setup({ conversation_steps: (args) => { seen.push(args.by); return null; } });
  await send(PERSON, 'conversation_steps', { by: 'root', from: 1 });
  await send(agent('child'), 'conversation_steps', { by: 'root', from: 1 });
  assert.deepEqual(seen, [undefined, 'child']);
});

test('an agent sees the background commands of its own family alone', async () => {
  const item = (id: string, conversationId: string) => ({ id, conversationId }) as never;
  const list = { revision: 1, items: [item('a', 'child'), item('b', 'other')] };
  const { send } = setup({ background_commands: () => list }, {}, { crashed: () => {} });
  // The items are cut short, so only the filter is under test: an empty list passes the shape.
  await fails(send(agent('root'), 'background_commands', {}), 'error.host.badReply');
  assert.deepEqual(await send({ kind: 'agent' }, 'background_commands', {}), { revision: 1, items: [] });
});

const refused = (caller: Caller, command: string, args: unknown): string | undefined => refusalOf(caller, command, specOf(command)!, args, family);

test('only the screen can show or remove a damaged conversation', () => {
  for (const caller of [PERSON, agent('x')])
    for (const command of ['show_damaged_conversation', 'remove_damaged_conversation'] as const)
      assert.equal(refused(caller, command, { id: 'x' }), 'error.reach.screen');
});

test('only the screen switches computer control on', () => {
  for (const caller of [PERSON, agent('root')]) {
    for (const [command, args] of [
      ['tools_install', { id: 'computer-control' }],
      ['tools_restore', { id: 'computer-control' }],
      ['tools_set_enabled', { id: 'computer-control', enabled: true }],
      ['tools_set_enabled', { id: 'computer-control' }],
      ['tools_replace', { plan: { item: { id: 'computer-control' } } }],
    ] as const) assert.equal(refused(caller, command, args), 'error.reach.person', command);
    assert.equal(refused(caller, 'tools_install', ['computer-control']), 'error.host.badArgs');
    assert.equal(refused(caller, 'tools_replace', { plan: [] }), 'error.host.badArgs');
  }
  assert.equal(refused(PERSON, 'tools_set_enabled', { id: 'computer-control', enabled: false }), undefined);
});

test('settings of the person stay the person’s', () => {
  for (const field of PERSON_SETTINGS) {
    assert.equal(refused(PERSON, 'save_settings', { patch: { [field]: null } }), 'error.reach.person', field);
  }
  assert.equal(refused(PERSON, 'save_settings', { patch: { language: 'en' } }), undefined);
  assert.equal(refused(PERSON, 'save_settings', { patch: ['x'] }), 'error.host.badArgs');
  assert.equal(refused(PERSON, 'send', { access: 'dontAsk' }), 'error.reach.person');
});

test('an agent drives its own family and asks for the others', () => {
  const own = commandList().filter((c) => c.reach === 'own' && c.conversation === '/id');
  assert.ok(own.length > 5);
  for (const { name } of own) {
    assert.equal(refused(agent('child'), name, { id: 'root' }), undefined, name);
    assert.equal(refused(agent('child'), name, { id: 'other' }), 'error.reach.ask', name);
    assert.equal(refused(agent('child'), name, { id: 7 }), 'error.host.badArgs', name);
    assert.equal(refused(agent('child'), name, {}), undefined, name);
    assert.equal(refused({ kind: 'agent' }, name, { id: 'root' }), 'error.reach.ask', name);
  }
});

test('Full access never turns a person’s command into an agent’s', () => {
  assert.equal(refused(agent('root'), 'continue_project_summary', { sourceId: 'root', sourceMessage: 'reply', projectId: 'destination', summary: 'Approved', choice: { vendor: 'auto' } }), 'error.reach.person');
  const always = () => true;
  assert.equal(followsMode(agent('root'), 'show_panel', 'ask', {}, 'error.reach.ask', true, always), true);
  assert.equal(followsMode(agent('root'), 'show_panel', 'ask', {}, 'error.reach.ask', false, always), false);
  assert.equal(followsMode(agent('root'), 'show_panel', 'person', {}, 'error.reach.person', true, always), false);
  assert.equal(followsMode({ kind: 'agent' }, 'show_panel', 'ask', {}, 'error.reach.ask', true, always), false);
  assert.equal(followsMode(agent('root'), 'save_settings', 'ask', { patch: { webSearch: 'live' } }, 'error.reach.ask', true, always), false);
  assert.equal(followsMode(agent('root'), 'remove_project', 'ask', {}, 'error.reach.ask', true, always), false);
});

test('the table keeps what callers already know', () => {
  assert.equal(new Set(commandList(true).map((c) => c.name)).size, commandList(true).length);
  assert.ok(exportedCommands().every((c) => c.reach !== 'screen'));
  assert.deepEqual(argumentType('Option<Vec<String>>'), { items: { type: 'string' }, type: 'array' });
  const info = commandList().find((c) => c.name === 'conversation_headers')!;
  assert.deepEqual(info.args, [['id', 'String'], ['from', 'Option<usize>'], ['limit', 'Option<usize>'], ['role', 'Option<Role>']]);
  assert.equal(
    JSON.stringify(info.inputSchema),
    '{"properties":{"from":{"type":"integer"},"id":{"type":"string"},"limit":{"type":"integer"},"role":{"enum":["user","assistant"],"type":"string"}},"required":["id"],"type":"object"}',
  );
});

test('a commit answers with the commit, and a size past its type never reaches the handler', async () => {
  const sizes: unknown[] = [];
  const { send } = setup({ commit_local: () => ({ commit: 'abc123', files: 2 }), terminal_resize: (args) => { sizes.push(args); } });
  assert.deepEqual(await send(SCREEN, 'commit_local', { id: 'root', paths: ['a'], message: 'm' }), { commit: 'abc123', files: 2 });
  await fails(send(SCREEN, 'terminal_resize', { id: 't', cols: 70_000, rows: 20 }), 'error.host.badArgs');
  assert.deepEqual(sizes, []);
});
