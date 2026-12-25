// Recorded Codex sessions with a message sent into the turn, Faber's own tools, skills and MCP servers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EngineEvent, Permissions, Session } from '../../../src/drivers/contract.ts';
import type { CodexDelivery, CodexThread } from '../../../src/drivers/codex/rules.ts';
import { NO_DELIVERY } from '../../../src/drivers/codex/rules.ts';
import type { CodexServerOptions } from '../../../src/drivers/codex/server.ts';
import { CodexServer } from '../../../src/drivers/codex/server.ts';
import { threadOf } from './codex-rules.ts';
import { bench, firstWords, flush, greet, Heard, openAs, optionsWith, play, recording, replay, TestClock } from './codex-wire.ts';
import type { Entry, Message } from './codex-wire.ts';

type React = (event: EngineEvent, session: Session) => boolean;
interface Run {
  readonly permissions?: Permissions;
  readonly thread?: Partial<CodexThread>;
  readonly options?: Partial<CodexServerOptions>;
  readonly first?: string;
}
const run = (entries: readonly Entry[], react: React, { permissions = 'ask', thread, options, first = firstWords(entries) }: Run = {}) =>
  play(entries, (server, sink) => server.open(threadOf(permissions, thread), sink), first, react, options);
const untilDone: React = (event) => event.type === 'done';
const isDone = ({ type }: EngineEvent): boolean => type === 'done';
const textIn = (events: readonly EngineEvent[]): string => events.flatMap((event) => (event.type === 'text' ? [event.text] : [])).join('');

// ------------------------------------------------------------------------------------------- a message into the running turn

const steered = (name: string, until: (event: EngineEvent) => boolean) => {
  let sent = false;
  return run(recording(name), (event, session) => {
    if (event.type === 'text' && !sent) {
      sent = true;
      session.steer({ text: 'stop at 10' }, 'faber-probe-1');
    }
    return until(event);
  });
};

test('a steered message reaches the turn, and Codex says when it took it in', async () => {
  const { heard, mismatches } = await steered('steer', isDone);
  assert.deepEqual(mismatches, []);
  assert.deepEqual(heard.of('injected').map(({ tag }) => tag), ['faber-probe-1']);
  const at = heard.events.findIndex(({ type }) => type === 'injected');
  const [before, after] = [textIn(heard.events.slice(0, at)), textIn(heard.events.slice(at))];
  assert.ok(before.startsWith('1 #'), before);
  assert.ok(after.includes('Counting starts') && after.trimEnd().endsWith('as you asked.'), after);
  assert.deepEqual([heard.of('steerFailed'), heard.of('error')], [[], []]);
});

for (const name of ['steer-rejected', 'steer-late']) {
  test(`a steer Codex refuses (${name}) is told as not delivered, and is no error`, async () => {
    const { heard, mismatches } = await steered(name, ({ type }) => type === 'steerFailed');
    assert.deepEqual(mismatches, []);
    assert.deepEqual(heard.of('steerFailed').map(({ tag }) => tag), ['faber-probe-1']);
    assert.deepEqual([heard.of('injected'), heard.of('error')], [[], []]);
  });
}

// -------------------------------------------------------------------------------------------------- the end without a start

const chat = (first: string): Entry[] => {
  assert.equal(firstWords(recording('chat')), first);
  return recording('chat');
};
const SKY = 'In one sentence: why is the sky blue?';
const startReply = ({ msg }: Entry): boolean => typeof msg['result']?.turn?.id === 'string';
const twoTurns = async (entries: Entry[]): Promise<void> => {
  let dones = 0;
  const { heard, mismatches } = await run(entries, (event, session) => {
    if (event.type === 'done' && ++dones === 1) session.send({ text: 'Reply with just the word: pong' });
    return dones === 2;
  });
  assert.deepEqual(mismatches, []);
  assert.ok(heard.of('done').every(({ ok, outputTokens }) => ok && outputTokens > 0));
  const spoken = entries.flatMap(({ msg }) => (msg['method'] === 'item/completed' && msg['params'].item.type === 'agentMessage' ? [msg['params'].item.text] : []));
  assert.equal(heard.text, spoken.join(''));
};

test('a turn that ends without its start notice is known by the reply to turn/start', () =>
  twoTurns(chat(SKY).filter(({ msg }) => msg['method'] !== 'turn/started')));

test("a completion before turn/start is answered waits for it, and a stale turn's is not taken for it", () => {
  let reply: Entry | undefined;
  const entries = chat(SKY).flatMap((entry): Entry[] => {
    if (entry.msg['method'] === 'turn/started') return [];
    if (startReply(entry)) {
      reply = entry;
      return [];
    }
    if (entry.msg['method'] !== 'turn/completed') return [entry];
    const stale = structuredClone(entry);
    stale.msg['params'].turn.id = 'stale';
    const late = reply;
    reply = undefined;
    return [stale, entry, ...(late ? [late] : [])];
  });
  return twoTurns(entries);
});

test('more completions than a turn can own close the conversation instead of guessing', async () => {
  const entries = chat(SKY).filter((entry) => entry.msg['method'] !== 'turn/started' && !startReply(entry));
  const at = entries.findIndex(({ msg }) => msg['method'] === 'turn/completed');
  const stale = ['stale-a', 'stale-b', 'stale-c'].map((id) => {
    const entry = structuredClone(entries[at] as Entry);
    entry.msg['params'].turn.id = id;
    return entry;
  });
  const { heard, mismatches } = await run([...entries.slice(0, at), ...stale], (event) => event.type === 'error' && event.fatal);
  assert.deepEqual(mismatches, []);
  assert.deepEqual([heard.of('done'), heard.fatal], [[], ['error.cli.stopUnconfirmed']]);
});

// ------------------------------------------------------------------------------------------------------- requests and cards

const askedAt = (entries: readonly Entry[]): number => entries.findIndex(({ msg }) => msg['method'] === 'item/tool/requestUserInput');
for (const [method, asked, tool, answer] of [
  [
    'item/permissions/requestApproval',
    { permissions: { network: { enabled: true }, fileSystem: null } },
    'permissions',
    { permissions: { network: { enabled: true } }, scope: 'turn' },
  ],
  [
    'mcpServer/elicitation/request',
    { serverName: 'db', mode: 'form', message: 'Run it?', requestedSchema: { type: 'object', properties: {} } },
    'mcp__db__elicitation',
    { action: 'accept', content: {}, _meta: null },
  ],
] as const) {
  test(`${method} is a card, answered in its own shape`, async () => {
    const entries = recording('question');
    const at = askedAt(entries);
    const { msg } = entries[at] as Entry;
    const { questions: _, ...params } = msg['params'] as Message;
    Object.assign(msg, { method, params: { ...params, ...asked } });
    const { id } = msg;
    (entries[at + 1] as Entry).msg['result'] = answer;
    const { heard, mismatches, wires } = await run(entries, (event, session) => {
      if (event.type === 'permission') session.answer(event.requestId, true);
      return event.type === 'done';
    });
    assert.deepEqual(mismatches, []);
    assert.deepEqual(heard.of('permission').map((event) => event.tool), [tool]);
    assert.deepEqual(wires[0]?.messages.find((message) => message['id'] === id && message['method'] === undefined)?.['result'], answer);
  });
}

for (const area of ['chat', 'project'] as const) {
  test(`an isolated ${area} thread declines what is still asked, without a card`, async () => {
    const entries = recording('tools');
    for (const { input, msg } of entries) if (input && msg['result']?.decision !== undefined) msg['result'].decision = 'decline';
    const { heard, mismatches } = await run(entries, untilDone, {
      permissions: 'isolated',
      options: { area },
      first: 'Create a.txt containing one. Then create b.txt containing two. Make each file in a separate step.',
    });
    assert.deepEqual([mismatches, heard.of('permission')], [[], []]);
  });
  test(`a full access ${area} thread hands what is still asked to the engine, and answers nothing alone`, async () => {
    const entries = recording('tools');
    for (const { input, msg } of entries) if (input && msg['result']?.decision !== undefined) msg['result'].decision = 'accept';
    const { heard, mismatches } = await run(
      entries,
      (event, session) => {
        if (event.type === 'permission') session.answer(event.requestId, true);
        return event.type === 'done';
      },
      { permissions: 'fullAccess', options: { area, permissions: 'fullAccess' }, first: 'Create a.txt containing one. Then create b.txt containing two. Make each file in a separate step.' },
    );
    assert.deepEqual(mismatches, []);
    assert.equal(heard.of('permission').length, 2);
  });
}

// --------------------------------------------------------------------------------------------------------- Faber's own tools

const FULL = { permissions: 'fullAccess', options: { area: 'project' } } as const satisfies Run;
/** The recorded helper call, made with another tool or other arguments. */
const callingWith = (args?: unknown, tool = 'helper'): Entry[] => {
  const entries = recording('helper-call');
  for (const { msg } of entries) {
    if (msg['method'] === 'item/tool/call') Object.assign(msg['params'], { tool, ...(args === undefined ? {} : { arguments: args }) });
    if (args !== undefined && tool === 'helper' && msg['params']?.item?.type === 'dynamicToolCall') msg['params'].item.arguments = args;
  }
  return entries;
};
const REPORT = 'config.toml sets timeout = 30 and retries = 3; nothing risky.';

test("a helper call waits for the helper's report and gets it as the tool's result", async () => {
  const { heard, mismatches, wires } = await run(
    recording('helper-call'),
    (event, session) => {
      if (event.type === 'helperCall') session.helperReply(event.id, true, REPORT);
      return event.type === 'done';
    },
    { ...FULL, thread: { helper: 'offers' } },
  );
  assert.deepEqual(mismatches, []);
  const [call] = heard.of('helperCall');
  assert.equal((call?.input as Message)['title'], 'Check config');
  const [step] = heard.of('tool');
  assert.deepEqual([step?.id, step?.name], [call?.id, 'Helper'], 'the call is one step, named by its tool call id');
  assert.ok(heard.text.includes('timeout = 30'));
  assert.ok(wires[0]?.bytes.includes(REPORT));
});

test("a lead's words to a helper reach the engine as they were said", async () => {
  for (const input of [{ to: 'Parser', answer: 'Use bar.' }, { to: 'Parser', tell: 'Keep the field.' }, { to: 'Parser', wait: true }]) {
    const { heard, mismatches } = await run(
      callingWith(input),
      (event, session) => {
        if (event.type === 'helperCall') session.helperReply(event.id, true, REPORT);
        return event.type === 'done';
      },
      { ...FULL, thread: { helper: 'offers' } },
    );
    assert.deepEqual(mismatches, []);
    assert.deepEqual(heard.of('helperCall').map((call) => call.input), [input]);
  }
});

const ASK = { do: 'ask', text: 'Which field?' };
test('a helper asks its team over the same transport, and cannot delegate', async () => {
  const { heard, mismatches } = await run(
    callingWith(ASK, 'team'),
    (event, session) => {
      if (event.type === 'teamCall') session.helperReply(event.id, true, 'Use bar.');
      return event.type === 'done';
    },
    { ...FULL, thread: { helper: 'is' } },
  );
  assert.deepEqual(mismatches, []);
  assert.deepEqual([heard.of('teamCall').map(({ input }) => input), heard.of('helperCall')], [[ASK], []]);
});

test("a reviewer's call to the team is refused, and the channel was never offered", async () => {
  const { heard, mismatches, wires } = await run(callingWith(ASK, 'team'), untilDone, { ...FULL, thread: { helper: 'reviewer' } });
  assert.deepEqual([mismatches, heard.of('teamCall')], [[], []]);
  assert.ok(wires[0]?.bytes.includes('Nobody can answer: decide yourself.'));
  const start = wires[0]?.messages.find(({ method }) => method === 'thread/start')?.['params'];
  assert.equal(start.ephemeral, true);
  assert.ok(!(start.dynamicTools ?? []).some(({ name }: Message) => name === 'team' || name === 'helper'));
});

// ------------------------------------------------------------------------------------------------------- skills and servers

test('skills are asked for once with the thread folder, and become commands', async () => {
  const { spawn, mismatches, wires } = replay(recording('slash-skills'));
  const heard = new Heard();
  const server = CodexServer.start(optionsWith(spawn, new TestClock()));
  const session = server.open(threadOf(), heard.sink);
  await flush();
  assert.deepEqual(heard.of('commands').map(({ commands }) => commands), [
    [
      { name: 'garden-plan', skill: true, note: 'Plan a garden' },
      { name: 'tidy', skill: true, note: 'Tidy the folder.' },
    ],
  ]);
  const asked = wires[0]?.messages.filter(({ method }) => method === 'skills/list') ?? [];
  assert.deepEqual(asked.map(({ params }) => params), [{ cwds: ['project'] }]);
  assert.deepEqual(mismatches, []);
  session.close();
});

test('a failed or odd skills answer is silent', async () => {
  for (const answer of [{ error: { message: 'unavailable' } }, { result: { data: null } }, { result: { data: [{ cwd: 'other', skills: [] }] } }]) {
    const b = bench();
    await greet(b.wire);
    const { heard } = b.open(threadOf());
    await openAs(b.wire, 't');
    b.wire.emit({ id: (await b.wire.expect('skills/list'))['id'], ...answer });
    await flush();
    assert.deepEqual([heard.of('commands'), heard.of('error')], [[], []]);
  }
});

const measure = {
  name: 'measure',
  command: 'C:/node/node.exe',
  args: ['C:/data/tools/servers/measure/run.js', '--headless'],
  env: { NO_STATS: '1' },
};
const store = (more: Partial<CodexDelivery> = {}): CodexDelivery => ({ ...NO_DELIVERY, launches: [measure], ...more });

test("the catalog's skill root is set once before the first thread opens, and taken away when the store asks", async () => {
  const root = 'C:/data/tools/plugin/skills';
  const setRoots = (extraRoots: string[]): Entry[] => [
    { input: true, msg: { id: 'faber-skills', method: 'skills/extraRoots/set', params: { extraRoots } } },
    { input: false, msg: { id: 'faber-skills', result: {} } },
  ];
  const { spawn, mismatches, wires } = replay([
    { input: true, msg: { id: 1, method: 'initialize' } },
    { input: false, msg: { id: 1, result: {} } },
    { input: true, msg: { method: 'initialized' } },
    ...setRoots([root]),
    { input: true, msg: { id: 2, method: 'thread/start' } },
    { input: false, msg: { id: 2, result: { thread: { id: 'thread', model: 'model' } } } },
    ...setRoots([]),
  ]);
  const more = { area: 'project', windows: true, permissions: 'fullAccess', tools: store({ skills: root }) } as const;
  const server = CodexServer.start(optionsWith(spawn, new TestClock(), more));
  const heard = new Heard();
  server.open(threadOf('fullAccess'), heard.sink);
  await flush();
  assert.equal(heard.of('started').length, 1);
  const messages = (): readonly Message[] => wires[0]?.messages ?? [];
  const methods = messages().map(({ method }) => method as string);
  assert.deepEqual(methods.filter((method) => method !== 'skills/list'), ['initialize', 'initialized', 'skills/extraRoots/set', 'thread/start']);
  const config = messages().find(({ method }) => method === 'thread/start')?.['params'].config;
  const { name: _, ...launch } = measure;
  assert.deepEqual(config['mcp_servers.measure'], { ...launch, env_vars: [], enabled: true });
  assert.equal('mcp_servers' in config, false, "the person's own servers are left as they are");
  for (const tools of [store({ skills: root }), store(), store()]) server.tools(tools);
  await flush();
  const sets = messages().filter(({ method }) => method === 'skills/extraRoots/set');
  assert.deepEqual(sets.map(({ params }) => params.extraRoots), [[root], []], 'the same root is never sent twice');
  assert.deepEqual(mismatches, []);
});

test('tool servers are listed only on request, page by page, and each launch keeps its own choices', async () => {
  const { spawn, mismatches, wires } = replay(recording('mcp-servers'));
  const clock = new TestClock();
  const server = CodexServer.start(optionsWith(spawn, clock, { area: 'project', windows: true, permissions: 'fullAccess', tools: store() }));
  const [onHeard, offHeard] = [new Heard(), new Heard()];
  const on = server.openWithTools(threadOf('fullAccess'), onHeard.sink, store());
  const off = server.openWithTools(threadOf('fullAccess'), offHeard.sink, store({ disabledServers: ['measure'] }));
  await clock.advance(600_000);
  assert.deepEqual([onHeard.of('started').length, offHeard.of('started').length], [1, 1]);
  const messages = (): readonly Message[] => wires[0]?.messages ?? [];
  const asked = (method: string): Message[] => messages().filter((message) => message['method'] === method);
  assert.deepEqual([asked('mcpServerStatus/list'), asked('config/read')], [[], []], 'a closed catalog asks nothing');
  const configs = asked('thread/start').map(({ params }) => params.config);
  assert.deepEqual(configs.map((config) => config['mcp_servers.measure'].enabled), [true, false]);
  assert.equal(configs[1]?.['mcp_servers.measure'].command, 'C:/node/node.exe');
  assert.ok(configs.every((config) => !('mcp_servers' in config)), 'own servers stay configured');

  assert.deepEqual(await on.mcpStatus().value, [
    { name: 'measure', status: 'failed' },
    { name: 'own', status: 'connected' },
    { name: 'project', status: 'disabled' },
  ]);
  const before = offHeard.events.length;
  assert.equal(await off.mcpStatus().value, null);
  assert.equal(offHeard.events.length, before, 'an unsupported question is never an error of the conversation');
  const page = { detail: 'toolsAndAuthOnly', limit: 100 };
  assert.deepEqual(asked('mcpServerStatus/list').map(({ params }) => params), [
    { threadId: 'thread-on', ...page },
    { threadId: 'thread-on', ...page, cursor: 'second-page' },
    { threadId: 'thread-off', ...page },
  ]);
  assert.deepEqual(mismatches, []);
});
