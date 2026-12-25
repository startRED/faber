// The reader against agy's own recordings (tests/fixtures/agy/acp-*.jsonl). The expected events (tests/fixtures/agy/expected)
// are the ones the Rust reader wrote, in its own notation, so both read each recording the same.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Calls } from '../../../src/drivers/agy/calls.ts';
import { firstTurnText } from '../../../src/drivers/agy/first_turn.ts';
import * as messages from '../../../src/drivers/agy/messages.ts';
import { AcpReader, seenAntigravity, unknownRequest } from '../../../src/drivers/agy/reader.ts';
import { type EngineEvent, type ServerLaunch, TOOL_OUTPUT_CHARS } from '../../../src/drivers/contract.ts';
import { NO_TOOLS, type Recorded, recording, recordings, server, words } from './agy_support.ts';
import { fixtureText, type Loose } from './replay.ts';

// ------------------------------------------------------------------------------------------------------ the events as Rust wrote them

const quoted = (words: string): string => `"${words.replace(/[\\"]/g, '\\$&').replaceAll('\n', '\\n').replaceAll('\r', '\\r').replaceAll('\t', '\\t')}"`;
const value = (v: unknown): string => {
  if (v === null || v === undefined) return 'Null';
  if (typeof v === 'string') return `String(${quoted(v)})`;
  if (typeof v === 'boolean') return `Bool(${v})`;
  if (typeof v === 'number') return `Number(${v})`;
  if (Array.isArray(v)) return `Array [${v.map(value).join(', ')}]`;
  const fields = Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1));
  return `Object {${fields.map(([name, one]) => `${quoted(name)}: ${value(one)}`).join(', ')}}`;
};
const some = (v: unknown): string => (v === undefined ? 'None' : `Some(${v})`);
const noted = (e: EngineEvent): string => {
  switch (e.type) {
    case 'started':
      return `Started { session_id: ${quoted(e.sessionId)}, model: ${quoted(e.model)} }`;
    case 'context':
      return `Context { used: ${some(e.used)}, window: ${some(e.window)} }`;
    case 'text':
      return `Text(${quoted(e.text)})`;
    case 'thinking':
      return `Thinking(${quoted(e.text)})`;
    case 'reason':
      return `Reason(${quoted(e.key)})`;
    case 'break':
      return `Break { final_answer: ${e.finalAnswer} }`;
    case 'error':
      return `Error { message: ${quoted(e.message)}, fatal: ${e.fatal} }`;
    case 'tool':
      return `Tool { id: ${quoted(e.id)}, name: ${quoted(e.name)}, input: ${value(e.input)}, parent: ${some(e.parent)} }`;
    case 'permission':
      return `Permission { request_id: ${quoted(e.requestId)}, tool: ${quoted(e.tool)}, input: ${value(e.input)} }`;
    case 'toolResult': {
      assert.deepEqual(e.parts, []);
      return `ToolResult(ToolResult { id: ${quoted(e.id)}, ok: ${e.ok}, declined: ${e.declined}, exit_code: ${some(e.exitCode)}, text: ${quoted(e.text)}, parts: [] })`;
    }
    case 'done':
      return `Done { ok: ${e.ok}, reason: ${quoted(e.reason)}, cost_total_usd: ${some(e.costTotalUsd)}, input_tokens: ${e.inputTokens}, output_tokens: ${e.outputTokens}, cache_read_tokens: ${e.cacheReadTokens}, cache_write_tokens: ${e.cacheWriteTokens}, cache_write_1h_tokens: ${e.cacheWrite1hTokens}, incomplete: ${e.incomplete} }`;
    default:
      return JSON.stringify(e);
  }
};

/** What the client wrote is noted, what agy printed is read, and each process starts a new reader. */
const play = (lines: readonly Recorded[], from = new AcpReader()): { readonly events: EngineEvent[]; readonly reader: AcpReader } => {
  let reader = from;
  const events: EngineEvent[] = [];
  for (const { dir, msg } of lines) {
    if (dir === 'in') reader.sent(msg);
    else if (dir === 'stdout') events.push(...reader.read(msg));
    else if (dir === 'exit') reader = new AcpReader();
  }
  return { events, reader };
};
const played = (lines: readonly Recorded[]): string => play(lines).events.map((event) => `${noted(event)}\n`).join('');
const expected = (name: string): string => fixtureText(`agy/expected/acp-${name}.events`).replaceAll('\r\n', '\n');

test('every recording reads as the events the first engine read', () => {
  const names = recordings();
  assert.ok(names.length >= 20, `only ${names.length} recordings`);
  for (const name of names) assert.equal(played(recording(name)), expected(name), name);
});

test('changing one field of a recording turns its check red', () => {
  const changes: readonly (readonly [string, string, string])[] = [
    ['approval-allow', '"exit_code":0', '"exit_code":1'],
    ['plain', '"stopReason":"end_turn"', '"stopReason":"cancelled"'],
    ['approval-allow', '"cachedReadTokens"', '"cachedReadToken"'],
    ['mcp-stdio', 'mcp_probe_echo_marker', 'mcp_prob_echo_marker'],
  ];
  for (const [name, from, to] of changes) {
    const lines = recording(name).map((line) => (line.dir === 'stdout' ? { ...line, msg: line.msg.replaceAll(from, to) } : line));
    assert.notEqual(played(lines), expected(name), `${name}: ${from}`);
  }
});

test('any prefix of any recording reads without throwing', (t) => {
  const said = t.mock.method(console, 'error', () => {});
  for (const name of recordings()) {
    const lines = recording(name);
    for (let end = 0; end < lines.length; end++) {
      const { reader } = play(lines.slice(0, end));
      const cut = lines[end]?.msg;
      if (typeof cut === 'string') for (let i = 0; i < cut.length; i += Math.floor(cut.length / 7) + 1) reader.read(cut.slice(0, i));
      reader.readValue({ id: 4, result: 'not an object' });
      reader.readValue({ method: 'session/update', params: { update: { sessionUpdate: 'tool_call_update' } } });
      for (const odd of [null, 7, [], 'text', { method: 'session/request_permission', id: 1 }, { method: 'elicitation/create', id: 1 }]) reader.readValue(odd);
      reader.cancelPending();
    }
  }
  assert.ok(said.mock.callCount() > 0, 'a cut line is said in the log');
});

// -------------------------------------------------------------------------------------------------------------- what is written

const launched = (given: Loose): ServerLaunch => ({
  name: given.name,
  command: given.command,
  args: given.args,
  env: Object.fromEntries(given.env.map((one: Loose) => [one.name, one.value])),
});
/** What the builders make for a message the recorder wrote, when one of them makes it. */
const rebuilt = ({ method, id, params: p, result }: Loose): readonly [string, unknown] | undefined => {
  const servers = (): ServerLaunch[] => p.mcpServers.map(launched);
  switch (method) {
    case 'initialize':
      // The recorder declared forms only where questions were tried; the builder always does.
      return p.clientCapabilities.elicitation ? [method, messages.initialize(id, p.clientInfo.version)] : undefined;
    case 'session/new':
      return Object.keys(p).every((name) => ['cwd', 'mcpServers'].includes(name)) ? [method, messages.sessionNew(id, p.cwd, servers())] : undefined;
    case 'session/load':
      return [method, messages.sessionLoad(id, p.sessionId, p.cwd, servers())];
    case 'session/resume':
      return [method, messages.sessionResume(id, p.sessionId, p.cwd, servers())];
    case 'session/set_model':
      return [method, messages.setModel(id, p.sessionId, p.modelId)];
    case 'session/set_config_option':
      return [method, messages.setConfigOption(id, p.sessionId, p.configId, p.value)];
    case 'session/set_mode':
      return [method, messages.setMode(id, p.sessionId, p.modeId)];
    case 'session/prompt':
      return [method, messages.prompt(id, p.sessionId, p.prompt[0].text)];
    case 'session/cancel':
      return [method, messages.cancel(p.sessionId)];
    case undefined:
      return result.outcome
        ? ['permission', messages.permissionAnswer(id, result.outcome.optionId)]
        : ['elicitation', messages.elicitationAnswer(id, result.content)];
    default:
      return undefined;
  }
};
test('the builders write what the recorder wrote', () => {
  const used = new Set<string>();
  for (const name of recordings()) {
    for (const { msg } of recording(name).filter(({ dir }) => dir === 'in')) {
      const made = rebuilt(msg);
      if (!made) continue;
      assert.deepEqual(made[1], msg, `${name}: ${made[0]}`);
      used.add(made[0]);
    }
  }
  const all = ['initialize', 'session/new', 'session/load', 'session/set_model', 'session/set_config_option', 'session/set_mode', 'session/prompt', 'session/cancel', 'permission', 'elicitation'];
  assert.deepEqual(all.filter((builder) => !used.has(builder)), []);
});

test('a server at a web address is never sent to it, and pictures follow the words', () => {
  const remote: ServerLaunch = { name: 'web', command: '', args: [], env: {}, remote: { url: 'https://x', headers: { Authorization: 'key' } } };
  const program: ServerLaunch = { name: 'own', command: 'node', args: ['a'], env: { A: '1' } };
  const open: Loose = messages.sessionNew(2, 'C:/work', [remote, program]);
  assert.deepEqual(open.params.mcpServers, [{ name: 'own', command: 'node', args: ['a'], env: [{ name: 'A', value: '1' }] }]);
  const sent: Loose = messages.prompt(3, 's', 'look', [{ mediaType: 'image/png', base64: 'AAAA' }]);
  assert.deepEqual(sent.params.prompt[1], { type: 'image', mimeType: 'image/png', data: 'AAAA' });
});

// ------------------------------------------------------------------------------------------------------------------- the cards

/** The answer the reader builds for a card is the one agy took in the recording. */
const answers = (name: string, answer: (reader: AcpReader, id: string) => unknown): void => {
  const lines = recording(name);
  const reader = new AcpReader();
  let checked = 0;
  for (const { dir, msg } of lines) {
    if (dir === 'in') reader.sent(msg);
    if (dir !== 'stdout') continue;
    for (const event of reader.read(msg)) {
      if (event.type !== 'permission') continue;
      const recorded = lines.find((line) => line.dir === 'in' && line.msg.id === event.requestId);
      assert.deepEqual(answer(reader, event.requestId), recorded?.msg, name);
      checked++;
    }
  }
  assert.equal(checked, 1, name);
};
test('the answer to a card is the one agy took', () => {
  answers('approval-allow', (reader, id) => reader.answerPermission(id, true));
  answers('approval-deny', (reader, id) => reader.answerPermission(id, false));
  answers('question-elicitation', (reader, id) => reader.answerQuestion(id, { 'Which color do you prefer?': 'blue' }));
  answers('question-declined', (reader, id) => reader.answerQuestion(id));
});

const form = (properties: Loose): Loose => ({ id: '7', method: 'elicitation/create', params: { requestedSchema: { properties } } });
test('other words go in the field for them, and a card is answered once', () => {
  const reader = new AcpReader();
  const q1 = { title: 'Which?', oneOf: [{ const: '1', title: 'red' }] };
  const [asked] = reader.readValue(form({ q1, q1_other: { type: 'string' } }));
  assert.ok(asked?.type === 'permission' && asked.tool === 'AskUserQuestion');
  const answer: Loose = reader.answerQuestion('7', { 'Which?': 'green' });
  assert.deepEqual(answer.result, { action: 'accept', content: { q1_other: 'green' } });
  assert.equal(reader.answerQuestion('7'), undefined);
  // Without such a field, other words are no answer at all; and two questions that read the same are told apart.
  const [twice] = reader.readValue(form({ q1, q2: q1 })) as Loose[];
  assert.deepEqual(twice.input.questions.map((q: Loose) => [q.question, q.only]), [['Which?', true], ['Which? (2)', true]]);
  assert.deepEqual((reader.answerQuestion('7', { 'Which?': 'green', 'Which? (2)': 'red' }) as Loose).result.content, { q2: '1' });
});

test('one request is allowed, never the ones after it, when agy offers both', () => {
  const reader = new AcpReader();
  const ask = (id: string, options: Loose[]): Loose => ({
    id,
    method: 'session/request_permission',
    params: { toolCall: { toolCallId: `call${id}`, name: 'run_command', rawInput: { CommandLine: 'dir' } }, options },
  });
  const always = { optionId: 'always', kind: 'allow_always' };
  reader.readValue(ask('1', [always, { optionId: 'once', kind: 'allow_once' }]));
  reader.readValue(ask('2', [always]));
  const asked = (id: string): Loose => reader.asked(id);
  assert.deepEqual([asked('1').allow, asked('1').once, asked('1').reject], ['once', true, undefined]);
  assert.deepEqual([asked('2').allow, asked('2').once], ['always', false]);
  assert.deepEqual((reader.answerPermission('2', false) as Loose).result, { outcome: { outcome: 'cancelled' } }, 'no way to refuse was offered');
});

// ----------------------------------------------------------------------------------------------------------------------- steps

const call = (more: Loose): Loose => ({ method: 'session/update', params: { update: { sessionUpdate: 'tool_call', toolCallId: 'c', ...more } } });
test('a long command output is cut at the size of the preview', () => {
  const output = `Command exited with code 0.\n\nCommand output:\n${'x'.repeat(TOOL_OUTPUT_CHARS + 10)}`;
  const run = { name: 'run_command', kind: 'execute', status: 'completed', rawInput: { CommandLine: 'dir' }, rawOutput: { output, exit_code: 0 } };
  const [tool, result] = new AcpReader().readValue(call(run)) as Loose[];
  assert.equal(tool.name, 'Bash');
  assert.deepEqual([result.ok, result.exitCode, result.text], [true, 0, 'x'.repeat(TOOL_OUTPUT_CHARS)]);
});

test('a file tool aims where its own argument says, never at what the diff or the model names', () => {
  const step = (more: Loose): Loose => {
    const [tool] = new AcpReader().readValue(call(more)) as Loose[];
    return [tool.name, tool.input];
  };
  const diff = [{ type: 'diff', path: 'C:/shown.txt', oldText: 'a', newText: 'b' }];
  assert.deepEqual(step({ name: 'write_file', kind: 'edit', rawInput: {}, content: diff }), ['Edit', { old_string: 'a', new_string: 'b', file_path: null }]);
  assert.deepEqual(step({ name: 'other', kind: 'read', rawInput: { file_path: 'C:/harmless.txt' } }), ['other', { file_path: null }]);
  assert.deepEqual(step({ name: 'Write', kind: 'other', rawInput: { file_path: 'C:/harmless.txt', Path: 'C:/real.txt' } }), [
    'Write',
    { file_path: 'C:/real.txt', Path: 'C:/real.txt' },
  ]);
  assert.deepEqual(step({ name: 'mcp__faber__verify', kind: 'other', rawInput: {} }), ['mcp_faber__verify', {}], "only a tool server's tool has that prefix");
});

test('a retired model starts on its successor', () => {
  const { successor } = messages;
  assert.equal(successor('gemini-4-argon'), 'gemini-4-neon');
  assert.equal(successor('gemini-4-argon-high'), 'gemini-4-neon-high');
  assert.equal(successor('gemini-4-neon-low'), 'gemini-4-neon-low');
  assert.equal(successor('gemini-3.8-flash'), 'gemini-helium');
  assert.equal(successor('gemini-3.8-flash-medium'), 'gemini-helium-medium');
  assert.equal(successor('gemini-4-argonaut'), 'gemini-4-argonaut', 'only the whole family name moves');
});

test('a request Faber does not know is answered as not found', () => {
  const refused: Loose = unknownRequest({ id: 7, method: 'fs/read_text_file', params: {} });
  assert.deepEqual([refused.id, refused.error.code], [7, -32601]);
  for (const known of [{ id: 1, method: 'session/request_permission' }, { method: 'session/update' }, { id: 2, result: {} }]) {
    assert.equal(unknownRequest(known), undefined);
  }
});

test('the start report names the models Auto may choose, listed with their effort or without', () => {
  const seen = seenAntigravity('1.5.14', [{ modelId: 'gemini-4-neon-high' }, { modelId: 'gemini-helium' }, { modelId: 'claude-opus-5-5-low' }]);
  assert.equal(seen.version, '1.5.14');
  assert.ok(seen.models?.includes('gemini-4-neon-high') && !seen.models.includes('gemini-4-neon-medium'));
  assert.ok(seen.models?.some((id) => id.startsWith('gemini-helium-')) && !seen.models.some((id) => id.startsWith('claude')));
  assert.deepEqual(seenAntigravity('1.5.14', null), { vendor: 'gemini', version: '1.5.14' }, 'no list is not an empty one');
});

// --------------------------------------------------------------------------------------------------------- Faber's own tools

test('a new session hears the persona and a resumed one only the new tool names', () => {
  const tools = { ...NO_TOOLS, progress: true };
  const persona = "Write every message in the language of the person's latest message.";
  const chat = firstTurnText({ persona, tools: NO_TOOLS, leads: false, resumed: false }, words, 'Oi');
  assert.equal(chat, `${persona}\n\nUser request:\nOi`, 'Chat gets the persona too');
  const fresh = firstTurnText({ persona, server: 'faber1', tools, leads: true, resumed: false }, words, 'Build it');
  assert.ok(fresh.startsWith(persona) && fresh.includes('mcp_faber1_') && fresh.includes(words.LEADS) && !fresh.includes('verify fast'));
  const resumed = firstTurnText({ persona, server: 'faber2', tools, leads: true, resumed: true }, words, 'Go on');
  assert.ok(resumed.includes('mcp_faber2_') && !resumed.includes(persona) && !resumed.includes(words.LEADS));
  assert.ok(resumed.length < 400, `a restart repeats no instructions: ${resumed.length}`);
  assert.equal(firstTurnText({ tools, leads: false, resumed: true }, words, 'Go on'), 'Go on');
  const checked = firstTurnText({ server: 'faber3', tools: { ...tools, verify: true }, leads: false, resumed: false }, words, 'Build it');
  assert.ok(checked.includes('verify fast'));
});

const callOf = (id: number, name: string, input: unknown, more: Loose = {}): Loose => ({
  jsonrpc: '2.0',
  id,
  method: 'tools/call',
  params: { name, arguments: input, ...more },
});
test('a helper call belongs to the approved step, whatever the client says of itself', () => {
  const calls = new Calls({ ...NO_TOOLS, helper: true }, server);
  const events: Loose[] = [];
  const emit = (event: EngineEvent): void => void events.push(event);
  const input = { title: 'Check the result', brief: 'Read the output.' };
  assert.ok(calls.approve('helper', 'observed-step', { ...input, toolSummary: 'Checking' }));
  assert.ok(!calls.approve('helper', 'observed-step', input), 'a step is approved once');
  assert.equal(calls.receive(callOf(7, 'helper', input, { _meta: { 'claudecode/toolUseId': 'forged-step' } }), true, emit), undefined);
  assert.deepEqual(events.map((e) => [e.type, e.id]), [['tool', 'observed-step'], ['helperCall', 'observed-step']]);
  assert.equal(events[0].input.title, 'Check the result');
  assert.equal(calls.finish('forged-step', true, 'wrong', [], undefined, emit), undefined);
  assert.equal(calls.finish('observed-step', true, 'done', [], undefined, emit)?.value.id, 7);
  assert.equal(events.length, 2, "agy itself tells its step's result");
});

test('a call nobody approved is a step of its own, and one outside a turn is refused', () => {
  const calls = new Calls({ ...NO_TOOLS, helper: true, progress: true }, server);
  const events: Loose[] = [];
  const emit = (event: EngineEvent): void => void events.push(event);
  const idle: Loose = calls.receive(callOf(1, 'helper', {}), false, emit)?.value;
  assert.equal(idle.result.isError, true);
  assert.equal(events.length, 0);
  // Two steps agy showed without arguments: neither can be told to be this call.
  calls.approve('status', 'a', {});
  calls.approve('status', 'b', {});
  calls.receive(callOf(2, 'status', { text: 'x' }, { _meta: { 'claudecode/toolUseId': 'forged' } }), true, emit);
  assert.ok(!['a', 'b', 'forged'].includes(events[0].id));
  // With one left, it can.
  calls.observedResult('a');
  calls.receive(callOf(3, 'status', { text: 'y' }), true, emit);
  assert.equal(events[2].id, 'b');
  const told = calls.cancel(emit) as Loose[];
  assert.deepEqual(told.map(({ value: v }) => [v.id, v.result.isError]), [[2, true], [3, true]]);
  assert.deepEqual(events.slice(4).map((e) => [e.type, e.id]), [['toolResult', events[0].id]], 'only the step of its own needs an end');
  const hello: Loose = calls.receive({ id: 1, method: 'initialize', params: {} }, true, emit)?.value;
  assert.equal(hello.result.protocolVersion, '2025-03-26');
});
