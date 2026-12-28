import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PassThrough, Writable } from 'node:stream';
import { test } from 'node:test';
import { approvalAction, approvalDetails, samePath, withFolder } from '../../../src/drivers/codex/approvals.ts';
import { MAX_FAILURE_SCAN_BYTES, TOOL_CALL } from '../../../src/drivers/contract.ts';
import type { EngineEvent } from '../../../src/drivers/contract.ts';
import { WireTokens } from '../../../src/drivers/codex/tokens.ts';
import { at } from '../../../src/drivers/json.ts';
import { commandNews, parseCodexNotification } from '../../../src/drivers/codex/notifications.ts';
import { driverProcess } from '../../../src/drivers/native_process.ts';
import { treeGone, writeLine } from '../../../src/drivers/codex/process.ts';
import { questionAnswers, questionCard } from '../../../src/drivers/codex/questions.ts';
import { redactSink } from '../../../src/drivers/codex/redact.ts';
import { cardAnswer, cardDropped, elicitationCard, PERMISSIONS, refusal } from '../../../src/drivers/codex/replies.ts';
import { CodexServer } from '../../../src/drivers/codex/server.ts';
import { childNews, subagentsAtWork, subagentWriters, trackSubagent } from '../../../src/drivers/codex/subagents.ts';
import type { Subagents } from '../../../src/drivers/codex/subagents.ts';
import { commandsUnknown, confirmGone, stoppable, trackCommand, turnState } from '../../../src/drivers/codex/turn-state.ts';
import type { NativeChild } from '../../../src/native/types.ts';
import { rules } from './codex-rules.ts';
import { flush, optionsWith, TestClock } from './codex-wire.ts';

const read = (message: unknown, state = turnState(false)): EngineEvent[] => parseCodexNotification(message, state, rules);
const completed = (item: object): unknown => ({ method: 'item/completed', params: { threadId: 'thread', item: { id: 'step', ...item } } });
const result = (item: object) => read(completed(item)).find((event) => event.type === 'toolResult');
const collect = (): [EngineEvent[], (event: EngineEvent) => void] => {
  const events: EngineEvent[] = [];
  return [events, (event) => void events.push(event)];
};

// ------------------------------------------------------------------------------------------------------------- the wire

test('the shared wire keeps ordinary lines and hides old tokens', () => {
  const tokens = new WireTokens();
  tokens.add('fa1.first');
  assert.equal(tokens.redact('{"text":"em uso"}'), '{"text":"em uso"}');
  tokens.add('fa1.later');
  assert.equal(tokens.redact('fa1.later and fa1.first'), '[redacted] and [redacted]');
  assert.equal(tokens.redact('unknown fa1.example'), 'unknown fa1.example');
  tokens.add('other-fixture');
  assert.equal(tokens.redact('old other-fixture or fa1.first'), 'old [redacted] or [redacted]');
});

/** A child of `src/native` over plain streams; `live` is how many of its processes still run. */
const childOver = (stdin: Writable, live: { count: number }): NativeChild => {
  const tree = {
    retired: false,
    activeCount: () => live.count,
    descendants: () => Array.from({ length: live.count }, (_, pid) => ({ pid, created: 1n })),
    terminate: () => {},
    finish: async () => live.count === 0,
  };
  const [stdout, stderr] = [new PassThrough(), new PassThrough()];
  return { pid: 1, stdin, stdout, stderr, tree, exited: Promise.resolve(3), kill: () => {}, close: () => {} } as unknown as NativeChild;
};

test('Codex pauses queued output until the server reads it', async () => {
  const child = childOver(new PassThrough(), { count: 0 });
  const stdout = child.stdout as PassThrough;
  CodexServer.start(optionsWith(() => driverProcess(child), new TestClock()));
  stdout.write(`{"method":"unused","params":"${'x'.repeat(524_288)}"}\n`);
  assert.ok(stdout.isPaused());
  await flush();
  assert.ok(!stdout.isPaused());
  stdout.end();
  await flush();
});

test('a server of a real process gives its lines and says whether its tree is gone', async () => {
  const live = { count: 2 };
  const child = childOver(new PassThrough(), live);
  const server = driverProcess(child);
  const lines: string[] = [];
  const over = new Promise<void>((resolve) => server.onExit(resolve));
  server.onLine((line) => void lines.push(line));
  (child.stdout as PassThrough).end('{"a":1}\ntail');
  await over;
  assert.deepEqual(lines, ['{"a":1}', 'tail']);
  assert.equal((await server.ended()).code, '3');
  assert.deepEqual([await server.kill(), treeGone(server), server.descendants?.().length], [false, false, 2]);
  live.count = 0;
  assert.deepEqual([treeGone(server), await server.kill()], [true, true]);
});

test('a write says whether some of it may be out, and one that never ends counts as torn', async () => {
  const write = (stdin: Writable, clock = new TestClock()) => writeLine(driverProcess(childOver(stdin, { count: 0 })), 'x\n', clock);
  assert.equal(await write(new PassThrough()), 'ok');
  const broken = new Writable({ write: (_chunk, _encoding, done) => done(new Error('closed')) });
  assert.equal(await write(broken), 'torn');
  assert.equal(await write(broken), 'failed', 'nothing of a later line goes out');
  const clock = new TestClock();
  const stuck = write(new Writable({ write: () => {} }), clock);
  await clock.advance(30_000);
  assert.equal(await stuck, 'torn');
});

// ---------------------------------------------------------------------------------------------------------- hidden tokens

const words = (events: readonly EngineEvent[]): string[] => events.flatMap((event) => (event.type === 'text' ? [event.text] : []));
const output = (text: string, capture: 'delta' | 'terminal'): EngineEvent => ({
  type: 'background',
  update: { kind: 'output', id: 'cmd', text, capture, sourceTruncated: false },
});

test('a fatal error follows held text and thoughts', () => {
  const [events, sink] = collect();
  const safe = redactSink(sink, 'fa1.secret');
  safe({ type: 'text', text: 'fa' });
  safe({ type: 'thinking', text: 'fa1.' });
  safe({ type: 'error', fatal: true, message: 'gone' });
  assert.deepEqual(events.map((event) => event.type), ['text', 'thinking', 'error']);
  assert.deepEqual(words(events), ['fa']);
});

test('a token streamed in pieces never shows, and held words come out before a break', () => {
  const [events, sink] = collect();
  const safe = redactSink(sink, 'fa1.secret');
  safe({ type: 'text', text: 'answer fa' });
  safe({ type: 'quota', window: 'test', used: 0, resetsAt: 0 });
  safe({ type: 'text', text: '1.sec' });
  safe({ type: 'text', text: 'ret done' });
  safe(output('fa1.', 'delta'));
  safe(output('secret', 'delta'));
  safe({ type: 'permission', requestId: 'r', tool: 'Bash', input: { command: 'echo fa1.secret', 'fa1.secret': 'x' } });
  safe({ type: 'toolResult', id: 'r', ok: true, declined: false, text: 'fa1.secret', parts: [{ type: 'json', value: { k: ['fa1.secret'] } }] });
  safe({ type: 'text', text: 'off' });
  safe({ type: 'break', finalAnswer: false });
  safe({ type: 'text', text: 'next' });
  assert.ok(!JSON.stringify(events).includes('secret'));
  assert.equal(words(events).join(''), 'answer [redacted] doneoffnext');
  const at = events.findIndex((event) => event.type === 'break');
  assert.deepEqual(words(events.slice(at - 1)), ['f', 'next']);
  assert.deepEqual(events.find((event) => event.type === 'permission')?.input, { command: 'echo [redacted]', '[redacted]': 'x' });
  assert.ok(events.some((event) => event.type === 'background' && event.update.kind === 'output' && event.update.text === '[redacted]'));
});

test('a terminal snapshot replaces the held command output, and an end lets the rest out', () => {
  const [events, sink] = collect();
  const safe = redactSink(sink, 'fa1.secret');
  safe(output('fa1.', 'delta'));
  safe(output('fa1.secret and fa1.', 'terminal'));
  safe({ type: 'background', update: { kind: 'end', id: 'cmd', state: 'done' } });
  assert.deepEqual(events[0], output('[redacted] and fa1.', 'terminal'));
  assert.equal(events.length, 2);
  safe(output('fa1.', 'delta'));
  safe({ type: 'background', update: { kind: 'end', id: 'cmd', state: 'done' } });
  assert.deepEqual(events[2], output('fa1.', 'delta'));
  safe({ type: 'childWords', parent: 'c', text: 'fa1.sec' });
  safe({ type: 'helperDone', id: 'c', ok: true, text: 'fa1.secret' });
  assert.deepEqual(events.slice(4), [
    { type: 'childWords', parent: 'c', text: 'fa1.sec' },
    { type: 'helperDone', id: 'c', ok: true, text: '[redacted]' },
  ]);
});

// ------------------------------------------------------------------------------------------------------------- approvals

const COMMAND = 'item/commandExecution/requestApproval';

test('a card keeps the reason and folder, and the guards read the action alone', () => {
  const params = { command: ['pwsh', '-Command', 'dir'], cwd: 'C:/work', reason: 'Read .npmrc', threadId: 'private' };
  const { tool, input } = approvalDetails(COMMAND, params);
  assert.equal(tool, 'command');
  assert.deepEqual(input, { command: params.command, cwd: 'C:/work', reason: 'Read .npmrc' });
  assert.deepEqual(approvalAction(params), params.command);
  const change = approvalDetails('item/fileChange/requestApproval', { changes: { 'app.ts': {} }, reason: 'Add' });
  assert.deepEqual(change, { tool: 'fileChange', input: { changes: { 'app.ts': {} }, reason: 'Add' } });
  assert.deepEqual(approvalAction({ changes: { 'link.txt': { add: { content: 'x' } } }, itemId: 'x' }), [{ change: { add: {} }, path: 'link.txt' }]);
  const listed = [{ path: 'a.txt', kind: { type: 'add' }, diff: 'x' }];
  assert.deepEqual(approvalAction({ changes: listed, grantRoot: 'C:/all' }), { changes: [{ path: 'a.txt', kind: { type: 'add' } }], grantRoot: 'C:/all' });
  const network = { host: 'upload.example.com', protocol: 'https' };
  assert.deepEqual(approvalDetails(COMMAND, { command: null, networkApprovalContext: network }).input, { networkApprovalContext: network });
  assert.deepEqual(approvalDetails(PERMISSIONS, { permissions: { a: 1 }, itemId: 'x' }), { tool: 'permissions', input: { permissions: { a: 1 } } });
});

test('only a retry without the sandbox is marked', () => {
  const input = (approvalId: unknown) => approvalDetails(COMMAND, { command: 'npm test', approvalId }).input;
  assert.deepEqual(input('sandbox-retry:1f'), { command: 'npm test', outsideSandbox: true });
  for (const id of [null, 'subcommand-1']) assert.deepEqual(input(id), { command: 'npm test' });
});

test('a card names another folder, not the conversation own one', () => {
  assert.deepEqual(withFolder({ a: 1 }, 'x/y', 'x/y/'), { a: 1 });
  assert.deepEqual(withFolder('ls', 'other', 'own'), { command: 'ls', cwd: 'other' });
  assert.deepEqual(withFolder([1], 'other', 'own'), { changes: [1], cwd: 'other' });
  assert.ok(samePath('a/./b', 'a/b') && !samePath('/a', 'a') && !samePath('a/b', 'a/c'));
});

test('a grant is the asked permissions or nothing', () => {
  const asked = { kind: 'grant', permissions: { network: { enabled: true }, fileSystem: null } } as const;
  assert.deepEqual(cardAnswer(asked, true), { permissions: { network: { enabled: true } }, scope: 'turn' });
  assert.deepEqual(cardAnswer(asked, false), { permissions: {}, scope: 'turn' });
  assert.deepEqual(cardDropped(asked), refusal(PERMISSIONS));
});

test('questions with the same words keep their own answers, and a secret one is never shown', () => {
  const card = questionCard({
    questions: [
      { id: 'a', header: 'Env', question: 'Which?', options: [{ label: 'Staging', description: '' }] },
      { id: 'b', header: 'Env', question: 'Which?', options: [] },
      { id: 'c', question: 'Password?', isSecret: true },
    ],
  });
  assert.deepEqual(card?.questions.map((one) => one.question), ['Which?', 'Which? (2)']);
  const reply = { 'Which?': 'Staging', 'Which? (2)': 'Production' };
  assert.deepEqual(questionAnswers(card?.asked ?? [], reply), { answers: { a: { answers: ['Staging'] }, b: { answers: ['Production'] } } });
  assert.deepEqual(questionAnswers(card?.asked ?? [], undefined), { answers: {} });
  assert.equal(questionCard({ questions: [{ id: 'c', question: 'Password?', isSecret: true }] }), undefined);
});

const form = (properties: object, more: object = {}): object => ({
  mode: 'form',
  serverName: 's',
  message: 'Run it?',
  requestedSchema: { type: 'object', properties, ...more },
});

test('integer forms send exact signed 64-bit numbers', () => {
  const card = elicitationCard(form({ rows: { type: 'integer' } }));
  assert.ok(card);
  const answer = (rows: string) => cardAnswer(card.reply, true, { 'Run it?\nrows': rows });
  for (const value of ['9007199254740993', '9223372036854775807', '-9223372036854775808']) {
    assert.equal(JSON.stringify(at(answer(value), 'content')), `{"rows":${value}}`);
  }
  for (const value of ['9223372036854775808', '-9223372036854775809']) assert.equal(at(answer(value), 'action'), 'decline');
});

test('a simple form is a question card and answers with typed content', () => {
  const env = { type: 'string', oneOf: [{ const: 'p', title: 'Production' }] };
  const card = elicitationCard(form({ rows: { type: 'integer', title: 'Rows' }, env }, { required: ['env'] }));
  assert.ok(card);
  assert.equal(card.tool, 'AskUserQuestion');
  const [first, second] = (at(card.input, 'questions') ?? []) as unknown[];
  assert.deepEqual([at(first, 'only'), at(first, 'optional')], [true, null], 'a listed value is the only answer');
  assert.deepEqual([at(second, 'only'), at(second, 'optional'), at(second, 'number')], [null, true, 'integer']);
  const said = { 'Run it?\nenv': 'Production', 'Run it?\nRows': '5' };
  assert.deepEqual(at(cardAnswer(card.reply, true, said), 'content'), { env: 'p', rows: 5 });
  for (const [allow, chosen] of [[true, {}], [true, { ...said, 'Run it?\nRows': 'five' }], [true, { ...said, 'Run it?\nenv': 'Dev' }], [false, said]] as const) {
    assert.equal(at(cardAnswer(card.reply, allow, chosen), 'action'), 'decline');
  }
});

test('a yes or no is an approval card, a tool approval shows its tool, and the rest is declined', () => {
  const plain = elicitationCard(form({}));
  assert.equal(plain?.tool, 'mcp__s__elicitation');
  assert.ok(plain && at(cardAnswer(plain.reply, true), 'action') === 'accept');
  const yes = elicitationCard(form({ ok: { type: 'boolean', title: 'Also delete backups' } }));
  assert.ok(yes);
  assert.deepEqual(at(cardAnswer(yes.reply, true), 'content'), { ok: true });
  assert.equal(at(yes.input, 'field'), 'Also delete backups', 'what Allow says yes to is on the card');
  const meta = { codex_approval_kind: 'mcp_tool_call', tool_title: 'Delete', tool_params: { id: 7 } };
  const posed = elicitationCard({ ...form({ deleteBackups: { type: 'boolean' } }), _meta: meta });
  assert.deepEqual([at(posed?.input, 'field'), at(posed?.input, TOOL_CALL)], ['deleteBackups', null], 'a question with a field is no tool approval');
  const call = elicitationCard({ ...form({}), _meta: meta });
  assert.deepEqual([at(call?.input, TOOL_CALL, 'title'), at(call?.input, TOOL_CALL, 'arguments')], ['Delete', { id: 7 }]);
  assert.equal(elicitationCard(form({ tags: { type: 'array' } })), undefined);
  assert.equal(elicitationCard({ mode: 'url', url: 'https://example.test' }), undefined);
});

// ------------------------------------------------------------------------------------------------------------- the steps

test('a message that arrives whole is still shown once', () => {
  const state = turnState(false);
  const done = (id: string) => ({ method: 'item/completed', params: { item: { type: 'agentMessage', id, text: 'hi' } } });
  assert.deepEqual(read(done('a'), state), [{ type: 'text', text: 'hi' }]);
  read({ method: 'item/agentMessage/delta', params: { itemId: 'b', delta: 'hi' } }, state);
  assert.deepEqual(read(done('b'), state), []);
});

test('only a user message after the first of a turn counts as taken in', () => {
  const started = (clientId: unknown) => ({ method: 'item/started', params: { item: { type: 'userMessage', id: 'u', clientId } } });
  const state = turnState(false);
  assert.deepEqual(read(started(null), state), []);
  assert.deepEqual(read(started(null), state), [{ type: 'injected' }]);
  assert.deepEqual(read(started('tag')), [{ type: 'injected', tag: 'tag' }]);
  read({ method: 'turn/started', params: { turn: { id: 't2' } } }, state);
  assert.deepEqual(read(started(null), state), []);
});

test('finished steps keep what was searched, what failed and how', () => {
  const search = (more: object) => ({ type: 'webSearch', query: '', ...more });
  const mcp = (more: object) => ({ type: 'mcpToolCall', status: 'failed', ...more });
  const command = (aggregatedOutput: string) => ({ type: 'commandExecution', status: 'failed', exitCode: 23, aggregatedOutput });
  const page = 'https://example.test/docs';
  const cases: readonly [object, boolean, string][] = [
    [mcp({ error: { message: 'Search timed out' } }), false, 'Search timed out'],
    [mcp({ result: { content: [{ type: 'image', data: 'x' }, { type: 'text', text: 'No page' }, { type: 'text', text: 'Try more' }] } }), false, 'No page\nTry more'],
    [mcp({ result: { content: [{ type: 'image', text: 'ignored' }] } }), false, 'failed'],
    [search({ query: 'docs', action: { type: 'search' } }), true, 'docs'],
    [search({ query: 'docs ...', action: { type: 'search', queries: ['docs', 'notes'] } }), true, 'docs\nnotes'],
    [search({ action: { type: 'search', queries: [' ', null], query: 'single term' } }), true, 'single term'],
    [search({ status: 'completed' }), true, ''],
    [search({ action: { type: 'openPage', url: page } }), true, page],
    [search({ query: 'x', action: { type: 'findInPage', url: page, pattern: 'quota' } }), true, `${page}\nquota`],
    [command(''), false, 'failed (23)'],
    [command('Actual stderr'), false, 'Actual stderr'],
    [{ type: 'imageView', path: 'look/phone.png' }, true, ''],
    [{ type: 'fileChange', status: 'completed', changes: [{ path: 'a.ts', kind: { type: 'add' } }] }, true, 'add a.ts'],
    [{ type: 'dynamicToolCall', status: 'completed', success: false, contentItems: [{ type: 'inputText', text: 'refused' }] }, false, 'refused'],
  ];
  for (const [item, ok, text] of cases) {
    const step = result(item);
    assert.deepEqual([step?.ok, step?.text], [ok, text], JSON.stringify(item));
  }
  const started = read({ method: 'item/started', params: { item: { id: 's', type: 'webSearch', action: { type: 'openPage', url: page }, results: [1] } } });
  assert.equal(started.find((event) => event.type === 'tool')?.input, page);
});

test('a long failure keeps its last line for the engine to mask, up to what it can scan', () => {
  const cause = 'The account has no access.';
  const long = 'é'.repeat(5000);
  const failed = (more: object) => result({ type: 'mcpToolCall', status: 'failed', ...more })?.text;
  const parts = (...texts: string[]) => ({ result: { content: texts.map((text) => ({ type: 'text', text })) } });
  assert.equal(failed({ error: { message: `${long}\n${cause}` } }), `${long}\n${cause}`);
  assert.equal(failed(parts(long, cause)), `${long}\n${cause}`);
  const exact = 'x'.repeat(MAX_FAILURE_SCAN_BYTES - cause.length) + cause;
  assert.ok(failed({ error: { message: exact } }) === exact);
  assert.equal(failed(parts(exact, cause)), 'x'.repeat(4000));
});

test('exit codes stand beside the output, and only Faber own command carries one in its items', () => {
  for (const [status, code, expected] of [['failed', 23, 23], ['completed', 0, 0], ['declined', 0, undefined]] as const) {
    const step = result({ type: 'commandExecution', status, exitCode: code, aggregatedOutput: 'Command output' });
    assert.deepEqual([step?.exitCode, step?.text], [expected, 'Command output']);
  }
  const own = (tool: string, ...texts: string[]) =>
    result({ type: 'dynamicToolCall', tool, status: 'completed', success: false, contentItems: texts.map((text) => ({ type: 'inputText', text })) });
  const said = 'Process exit code: 0';
  assert.deepEqual([own('run_command', said, 'Process exit code: 23')?.exitCode, own('run_command', said, 'Process exit code: 23')?.text], [23, said]);
  assert.equal(own('run_command', said)?.exitCode, undefined, 'the program wrote that itself');
  assert.equal(own('other', said, 'Process exit code: 23')?.text, `${said}\nProcess exit code: 23`);
});

test('a finished MCP call with an app keeps the whole result', () => {
  const item = { type: 'mcpToolCall', server: 'own-maps', tool: 'show', status: 'completed', mcpAppResourceUri: 'ui://maps/show', result: { content: [], structuredContent: { n: 1 }, _meta: { k: 1 } } };
  const app = read(completed(item)).find((event) => event.type === 'app');
  assert.deepEqual([app?.server, app?.uri, app?.result], ['own-maps', 'ui://maps/show', item.result]);
  for (const other of [{ status: 'declined' }, { mcpAppResourceUri: null }, { server: 'faber' }]) {
    assert.ok(!read(completed({ ...item, ...other })).some((event) => event.type === 'app'), JSON.stringify(other));
  }
});

// -------------------------------------------------------------------------------------------------- what is still running

test('a background command without an exit code is no proof it ended', () => {
  const state = turnState(false);
  const note = (exitCode: unknown, processId: unknown) => completed({ type: 'commandExecution', status: 'completed', processId, exitCode });
  for (const process of ['pty', null]) {
    const events = read(note(null, process), state);
    assert.ok(events.some((event) => event.type === 'toolDetached' && event.id === 'step'));
    assert.ok(!events.some((event) => event.type === 'toolResult' || (event.type === 'background' && event.update.kind === 'end')));
  }
  const events = read(note(23, null), state);
  assert.equal(events.find((event) => event.type === 'toolResult')?.text, 'completed (23)');
  assert.ok(events.some((event) => event.type === 'background' && event.update.kind === 'end' && event.update.state === 'failed'));
});

test('only a completed command with a snapshot has terminal output', () => {
  for (const [method, left, aggregatedOutput, expected] of [
    ['item/started', false, 'working', 'snapshot'],
    ['item/completed', true, 'working', 'snapshot'],
    ['item/completed', false, null, undefined],
    ['item/completed', false, '', 'terminal'],
  ] as const) {
    const item = { type: 'commandExecution', id: 'cmd', command: 'echo', status: 'completed', aggregatedOutput };
    const updates = commandNews({ method, params: { threadId: 'thread', item } }, left).flatMap((event) => (event.type === 'background' ? [event.update] : []));
    assert.equal(updates.find((update) => update.kind === 'output')?.capture, expected);
    assert.equal(updates.some((update) => update.kind === 'end'), method === 'item/completed' && !left);
  }
});

test('a command left behind stays unknown until Codex reports its exit', () => {
  const { commands } = turnState(false);
  const track = (method: string, item: object): void => trackCommand(commands, { method, params: { item: { type: 'commandExecution', id: 'cmd', ...item } } });
  track('item/started', {});
  assert.equal(commandsUnknown(commands), false);
  track('item/completed', { processId: 'terminal', exitCode: null });
  assert.deepEqual([commandsUnknown(commands), stoppable(commands)], [true, [{ item: 'cmd', process: 'terminal' }]]);
  confirmGone(commands, 'cmd', 'different-process');
  assert.ok(commandsUnknown(commands), 'a stale confirmation never clears a different writer');
  track('item/completed', { processId: 'terminal', exitCode: 0 });
  assert.deepEqual([commandsUnknown(commands), commands.items.size], [false, 0]);
  trackCommand(commands, { method: 'item/started', params: { item: { type: 'commandExecution' } } });
  assert.ok(commandsUnknown(commands), 'a command without an id can never be told');
});

test('late helpers remain writers of their own conversation only', () => {
  const helpers: Subagents = new Map();
  for (const [key, thread] of [[1, 'child'], [2, 'peer']] as const) {
    trackSubagent(helpers, key, 'earlier', { method: 'item/started', params: { item: { type: 'subAgentActivity', kind: 'started', agentThreadId: thread, id: thread } } });
  }
  assert.deepEqual(subagentWriters(helpers, 1), { active: ['helper:child'], unknown: true }, 'unknown until its turn is known');
  for (const threadId of ['child', 'peer']) childNews(helpers, { method: 'turn/started', params: { threadId, turn: { id: 'work' } } }, rules);
  assert.deepEqual(subagentsAtWork(helpers, 1), [{ thread: 'child', turn: 'work' }]);
  assert.deepEqual(subagentWriters(helpers, 1), { active: ['helper:child'], unknown: false });
  childNews(helpers, { method: 'turn/completed', params: { threadId: 'child', turn: { id: 'work', status: 'completed' } } }, rules);
  assert.deepEqual(subagentWriters(helpers, 1), { active: [], unknown: false });
  assert.deepEqual(subagentsAtWork(helpers, 2), [{ thread: 'peer', turn: 'work' }]);
});

test('a recorded work log keeps its raw shape for the screen to tidy', () => {
  const state = turnState(false);
  const lines = readFileSync(new URL('../../fixtures/codex/worklog.jsonl', import.meta.url), 'utf8').trim().split('\n');
  const events = lines.flatMap((line) => read(at(JSON.parse(line), 'msg'), state));
  const thinking = events.flatMap((event) => (event.type === 'thinking' ? [event.text] : [])).join('');
  assert.equal(thinking, '**Minimizing output verbosity****Assessing time budget and test approach****Preparing for final retry**');
  const tool = events.find((event) => event.type === 'tool');
  assert.equal(tool?.name, 'commandExecution');
  assert.ok(String(tool.input).includes("Set-Content -LiteralPath 'a.txt'"));
  assert.equal(words(events).join('').split('The window control did not connect.').length, 3, 'the engine keeps both');
});

test('usage is the total since the turn began, and says when it cannot tell', () => {
  const usage = (input: number, output: number, last = input) => ({
    method: 'thread/tokenUsage/updated',
    params: { tokenUsage: { total: { inputTokens: input, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: output }, last: { inputTokens: last, totalTokens: last + output }, modelContextWindow: 1000 } },
  });
  const end = { method: 'turn/completed', params: { turn: { id: 't', status: 'completed' } } };
  const done = (events: EngineEvent[]) => events.find((event) => event.type === 'done');
  const state = turnState(false, 'gpt-6-luna');
  read({ method: 'turn/started', params: {} }, state);
  assert.deepEqual(read(usage(1000, 10), state), [{ type: 'context', used: 1010, window: 1000 }]);
  const first = done(read(end, state));
  assert.deepEqual([first?.inputTokens, first?.outputTokens, first?.incomplete], [1000, 10, false]);
  assert.ok(Math.abs((first?.costTotalUsd ?? 0) - 0.000105) < 1e-9);
  read({ method: 'turn/started', params: {} }, state);
  read(usage(1500, 15, 500), state);
  assert.equal(done(read(end, state))?.inputTokens, 500, 'only this turn');
  read({ method: 'turn/started', params: {} }, state);
  read(usage(10, 1), state);
  assert.equal(done(read(end, state))?.incomplete, true, 'a total that shrank is another count');
  const resumed = turnState(true, 'gpt-6-luna');
  read({ method: 'turn/started', params: {} }, resumed);
  read(usage(9000, 90), resumed);
  assert.deepEqual([done(read(end, resumed))?.inputTokens, done(read(end, resumed))?.incomplete], [0, true], 'never the whole thread');
});

test('a server keeps its name on a tool receipt, the connected apps too', () => {
  for (const [server, expected] of [['faber-context7', 'mcp__faber-context7__lookup'], ['codex_apps', 'mcp__codex_apps__lookup']]) {
    const item = { type: 'mcpToolCall', id: 'a', server, tool: 'lookup', arguments: { query: 'docs' } };
    const step = read({ method: 'item/started', params: { item } }).find((event) => event.type === 'tool');
    assert.equal(step?.name, expected);
    assert.deepEqual(step?.input, item.arguments);
  }
});
