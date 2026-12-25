import assert from 'node:assert/strict';
import { test } from 'node:test';
import { allow } from '../../../src/drivers/claude/input.ts';
import { parseClaudeMessage } from '../../../src/drivers/claude/reader.ts';
import type { EngineEvent } from '../../../src/drivers/contract.ts';
import { LineSplitter } from '../../../src/drivers/process.ts';
import { fixture, type Loose } from './replay.ts';

const one = <T extends EngineEvent['type']>(events: readonly EngineEvent[], type: T): Extract<EngineEvent, { type: T }> | undefined =>
  events.find((event) => event.type === type) as Extract<EngineEvent, { type: T }> | undefined;
const recorded = (name: string, pick: (msg: Loose) => boolean): Loose => {
  const found = fixture('claude', name).find((entry) => pick(entry.msg));
  assert.ok(found, name);
  return found.msg;
};
const resultWith = (usage: unknown, denials: unknown = []): Loose => ({
  ...{ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.01 },
  ...{ usage, permission_denials: denials },
});

test('the start keeps skills and safe built-ins in the advertised order', () => {
  const events = parseClaudeMessage(fixture('claude', 'slash-init')[1]?.msg);
  assert.equal(events[0]?.type === 'started' && events[0].sessionId, 'slash-session');
  const commands = one(events, 'commands')?.commands ?? [];
  assert.deepEqual(
    commands.map((c) => [c.name, c.skill]),
    [
      ['context', false],
      ['garden-plan', true],
      ['plugin:tidy', true],
      ['compact', false],
      ['security-review', false],
      ['recap', false],
      ['insights', false],
      ['init', false],
    ],
  );
  assert.ok(commands.every((c) => c.note === null));
});

test('a new command appears by itself and the denied ones do not', () => {
  const init = {
    ...fixture('claude', 'slash-init')[1]?.msg,
    slash_commands: ['goal', 'newplugin:ship', 'clear', 'model', 'doctor', '__internal', 'usage-credits'],
    terminal_slash_commands: ['doctor'],
    skills: [],
  };
  assert.deepEqual(
    one(parseClaudeMessage(init), 'commands')?.commands.map((c) => c.name),
    ['goal', 'newplugin:ship'],
  );
});

test('the capabilities come from the start, and an older CLI reads as none', () => {
  const init = recorded('chat', (m) => m.subtype === 'init');
  const names = one(parseClaudeMessage(init), 'capabilities')?.names ?? [];
  assert.ok(names.includes('interrupt_receipt_v1') && names.includes('msg_lifecycle_v1'), names.join());
  const { capabilities: _, ...older } = init;
  assert.equal(one(parseClaudeMessage(older), 'capabilities'), undefined);
});

test('every ending becomes a reason key just before the end, never the raw word', () => {
  const reason = (msg: Loose): string | undefined => {
    const events = parseClaudeMessage(msg);
    const key = one(events, 'reason')?.key;
    assert.ok(key === undefined || events.at(-1)?.type === 'done');
    return key;
  };
  const result = (subtype: string, terminal: string | null, error: boolean): Loose => ({
    ...{ type: 'result', subtype, is_error: error, terminal_reason: terminal, total_cost_usd: 0, usage: {} },
  });
  assert.equal(reason(result('success', 'completed', false)), undefined);
  const rows: [string, string | null, string][] = [
    ['error_max_turns', null, 'reason.turnLimit'],
    ['error_max_budget_usd', null, 'reason.budget'],
    ['error_during_execution', null, 'reason.failed'],
    ['error_during_execution', 'model_error', 'reason.failed'],
    ['error_during_execution', 'max_turns', 'reason.turnLimit'],
    ['error_during_execution', 'aborted_streaming', 'reason.interrupted'],
    ['error_during_execution', 'aborted_tools', 'reason.interrupted'],
    ['success', 'completed', 'reason.failed'],
    ['error_in_some_future_cli', null, 'reason.other'],
    ['error_in_some_future_cli', 'a_future_terminal_reason', 'reason.other'],
    ['error_during_execution', 'a_future_terminal_reason', 'reason.failed'],
    ['error_max_turns', 'a_future_terminal_reason', 'reason.turnLimit'],
    ['api_error', null, 'reason.failed'],
  ];
  for (const [subtype, terminal, key] of rows) {
    assert.equal(reason(result(subtype, terminal, subtype === 'success' || subtype.startsWith('error'))), key, `${subtype} ${terminal}`);
  }
  assert.equal(reason(recorded('interrupt', (m) => m.type === 'result')), 'reason.interrupted');
});

test('the cache buckets of a result say how long the cache stays warm', () => {
  const warm = (usage: unknown): number | undefined => one(parseClaudeMessage(resultWith(usage)), 'cacheWarm')?.secs;
  const buckets = (hour: number, minutes: number): unknown => ({
    input_tokens: 2,
    cache_creation_input_tokens: hour + minutes,
    cache_creation: { ephemeral_1h_input_tokens: hour, ephemeral_5m_input_tokens: minutes },
  });
  assert.equal(warm(buckets(2583, 0)), 3600);
  assert.equal(warm(buckets(0, 900)), 300);
  assert.equal(warm(buckets(100, 900)), 3600, 'the main conversation wrote the long bucket');
  assert.equal(warm(buckets(0, 0)), undefined);
  assert.equal(warm({ input_tokens: 2, cache_creation_input_tokens: 500 }), undefined, 'an older CLI names no bucket');
  const events = parseClaudeMessage(recorded('chat', (m) => m.type === 'result'));
  assert.deepEqual(
    events.map((e) => e.type),
    ['context', 'cacheWarm', 'done'],
  );
  const context = one(events, 'context');
  assert.ok(context?.window !== undefined && context.used === undefined);
  assert.equal(one(events, 'cacheWarm')?.secs, 3600);
});

test('a denial in the result is one parked request before the end, never an allow', () => {
  const denials = [
    { tool_name: 'Write', tool_use_id: 'toolu_1', tool_input: { file_path: '/w/note.txt', content: 'hi' } },
    { tool_name: 'Bash', tool_use_id: 'toolu_2', tool_input: { command: 'git push' } },
  ];
  const events = parseClaudeMessage(resultWith({ input_tokens: 1 }, denials));
  assert.deepEqual(events.slice(0, 2), [
    { type: 'parked', toolUseId: 'toolu_1', tool: 'Write', input: denials[0]?.tool_input },
    { type: 'parked', toolUseId: 'toolu_2', tool: 'Bash', input: denials[1]?.tool_input },
  ]);
  assert.equal(events.length, 3);
  const done = one(events, 'done');
  assert.ok(done?.ok);
  assert.equal(one(parseClaudeMessage(resultWith({ input_tokens: 1 })), 'parked'), undefined);
});

test("a line written during a tool turn is folded into it, and the turn has one result", () => {
  const events = fixture('claude', 'queued-midturn')
    .filter((entry) => entry.dir === 'out')
    .flatMap((entry) => parseClaudeMessage(entry.msg));
  assert.equal(events.filter((e) => e.type === 'done').length, 1);
  const text = events.map((e) => (e.type === 'text' ? e.text : '')).join('');
  assert.ok(text.trimEnd().endsWith('pong'), text);
});

test("a call to redraw a plugin's own screen is no step, and a kind without a name still is", () => {
  const said = (subtype: string): readonly EngineEvent[] => parseClaudeMessage({ type: 'system', subtype, event: 'ui.render' });
  assert.deepEqual([...said('ui_invalidate'), ...said('vcs_state_changed')], []);
  assert.deepEqual(
    said('something_new').map((e) => e.type),
    ['native'],
  );
});

test("the main thread's end settles the reply before the result comes", () => {
  const delta = (parent: string | null, reason: string): readonly EngineEvent[] =>
    parseClaudeMessage({ type: 'stream_event', parent_tool_use_id: parent, event: { type: 'message_delta', delta: { stop_reason: reason } } });
  assert.deepEqual(delta(null, 'end_turn'), [{ type: 'settled' }]);
  assert.deepEqual(delta(null, 'tool_use'), [], 'a message that calls a tool is not the last one');
  assert.deepEqual(delta('agent1', 'end_turn'), []);
});

test("a subagent's calls name the agent call, and its words never join the answer", () => {
  const call = (parent: string | null): string | undefined => {
    const content = [{ type: 'tool_use', id: 't2', name: 'Grep', input: { pattern: 'x' } }];
    const events = parseClaudeMessage({ type: 'assistant', parent_tool_use_id: parent, message: { content } });
    assert.equal(events.length, 1);
    return one(events, 'tool')?.parent;
  };
  assert.deepEqual([call('agent1'), call(null)], ['agent1', undefined]);
  const words = (parent: string | null): readonly EngineEvent[] => {
    const event = { type: 'content_block_delta', delta: { type: 'text_delta', text: 'inner' } };
    return parseClaudeMessage({ type: 'stream_event', parent_tool_use_id: parent, event });
  };
  assert.deepEqual(words('agent1'), []);
  assert.deepEqual(words(null), [{ type: 'text', text: 'inner' }]);
  const ended = { type: 'system', subtype: 'task_notification', tool_use_id: 'agent1', status: 'failed', summary: 'Gave up' };
  assert.deepEqual(parseClaudeMessage(ended), [{ type: 'helperDone', id: 'agent1', ok: false, text: 'Gave up' }]);
});

test('an answered question goes back with its answers, and nothing else carries any', () => {
  const input = { questions: [{ question: 'Which stack?', header: 'Stack', multiSelect: false, options: [] }] };
  const answers = { 'Which stack?': 'Rust' };
  assert.deepEqual(allow('AskUserQuestion', input, answers), { behavior: 'allow', updatedInput: { ...input, answers } });
  for (const tool of ['Bash', 'Write', 'Edit', 'WebFetch']) assert.deepEqual(allow(tool, input, answers), { behavior: 'allow', updatedInput: input });
  // Leaving the plan answers the tool and never changes the session's mode.
  assert.deepEqual(allow('ExitPlanMode', { plan: 'do it' }), { behavior: 'allow', updatedInput: { plan: 'do it' } });
});

test('nothing a line may hold makes the reader throw', () => {
  const odd = [null, 1, 'x', [], {}, { type: 'assistant' }, { type: 'assistant', message: { content: 'text' } }, { type: 'result', usage: 3 }];
  const nested = [{ type: 'stream_event', event: null }, { type: 'user', message: { content: [null, 1, { type: 'tool_result' }] } }];
  for (const msg of [...odd, ...nested, { type: 'control_request' }, { type: 'rate_limit_event', rate_limit_info: [] }]) {
    assert.doesNotThrow(() => parseClaudeMessage(msg), JSON.stringify(msg));
  }
});

test('a chunk is not a line: pieces join, several lines split, and what is no text ends the reading', () => {
  const lines = (chunks: readonly Uint8Array[]): string[] => {
    const splitter = new LineSplitter();
    const all = chunks.flatMap((chunk) => splitter.feed(chunk));
    const last = splitter.end();
    return last === undefined ? all : [...all, last];
  };
  const bytes = Buffer.from('{"a":"é😀"}\r\n\n{"b":2}\nleft');
  const expected = ['{"a":"é😀"}', '', '{"b":2}', 'left'];
  assert.deepEqual(lines([bytes]), expected);
  assert.deepEqual(lines([...bytes].map((byte) => Uint8Array.of(byte))), expected, 'a character may come in four pieces');
  const huge = Buffer.from(`${'x'.repeat(5 * 1024 * 1024)}\nnext\n`);
  const pieces = Array.from({ length: Math.ceil(huge.length / 65_536) }, (_, i) => huge.subarray(i * 65_536, (i + 1) * 65_536));
  assert.deepEqual(lines(pieces).map((line) => line.length), [5 * 1024 * 1024, 4]);
  assert.throws(() => new LineSplitter().feed(Uint8Array.of(0xff, 0x0a)));
});
