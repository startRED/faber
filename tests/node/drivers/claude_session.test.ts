import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NO_TOOLS } from '../../../src/drivers/claude/launch.ts';
import { startClaude } from '../../../src/drivers/claude/session.ts';
import type { CallEvent, EngineEvent, Session } from '../../../src/drivers/contract.ts';
import { WriteError } from '../../../src/drivers/process.ts';
import { after, drive, launch, NEWER, openChecks, options, play, type Played, world } from './claude_support.ts';
import { type Entry, FakeProcess, fixture, Heard, heldClock, type Loose, settle, visible } from './replay.ts';
import { Fail } from '../../../src/shared/failure.ts';

const SKY = 'In one sentence: why is the sky blue?';
const WRITES = "Create a.txt containing 'one'. Then create b.txt containing 'two'. Use the Write tool for each, one at a time.";
const isDone = (event: EngineEvent): boolean => event.type === 'done';
const result = (more: Loose = {}): Loose => ({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0, usage: {}, ...more });
const system = (subtype: string, more: Loose = {}): Loose => ({ type: 'system', subtype, ...more });
const asks = (id: string, tool: string, input: unknown): Loose => (({
	type: 'control_request',
	request_id: id,
	request: {
		subtype: 'can_use_tool',
		tool_name: tool,
		input
	}
}));
const success = (id: unknown, response: unknown): Loose => ({ type: 'control_response', response: { subtype: 'success', request_id: id, response } });
/** The hook's registration, which every project session writes first. */
const registered = async ({ process }: Played): Promise<void> => assert.equal((await process.read()).request.subtype, 'initialize');
const tool = (name: string, input: unknown, id = 'call'): Loose => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });

// ------------------------------------------------------------------------------------------------------------- recordings

const checkChat = async (entries: readonly Entry[]): Promise<void> => {
  const { heard, process } = await drive(launch('chat'), entries, SKY, isDone);
  assert.deepEqual(process.mismatches, []);
  const seen = heard.all.filter(visible);
  assert.deepEqual(seen[0], { type: 'started', sessionId: 'c5b9834c-dfc7-4086-beed-2212be93b722', model: 'claude-haiku-5-5' });
  const words = entries.flatMap(({ msg }) => (msg.type === 'assistant' ? msg.message.content : [])).filter((c: Loose) => c.type === 'text');
  assert.equal(heard.text, words.map((c: Loose) => c.text).join(''));
  assert.ok(heard.of('quota').some((e) => e.window === 'five_hour' && e.used === 0.07));
  const done = seen.at(-1);
  assert.ok(done?.type === 'done' && done.ok && done.outputTokens === 73 && (done.costTotalUsd ?? 0) > 0, JSON.stringify(done));
};
test('a recorded chat streams its text, model, quota and cost', () => checkChat(fixture('claude', 'chat')));

/** The same recording with one field of one message renamed or changed. */
const changed = (pick: (msg: Loose) => boolean, change: (msg: Loose) => void): Entry[] => {
  let hits = 0;
  const entries = fixture('claude', 'chat').map((entry) => {
    const copy = structuredClone(entry);
    if (pick(copy.msg)) {
      change(copy.msg);
      hits++;
    }
    return copy;
  });
  assert.ok(hits > 0, 'the recording has the field');
  return entries;
};
const rename = (holder: Loose, from: string, to: string): void => {
  holder[to] = holder[from];
  delete holder[from];
};
test('changing one field of the recording turns the check red', async () => {
  const broken: [string, Entry[]][] = [
    ['session_id', changed((m) => m.subtype === 'init', (m) => rename(m, 'session_id', 'sessionId'))],
    ['model', changed((m) => m.subtype === 'init', (m) => rename(m, 'model', 'modelName'))],
    ['delta text', changed((m) => m.event?.delta?.type === 'text_delta', (m) => rename(m.event.delta, 'text', 'words'))],
    ['utilization', changed((m) => m.type === 'rate_limit_event', (m) => rename(m, 'rate_limit_info', 'rateLimitInfo'))],
    ['output_tokens', changed((m) => m.type === 'result', (m) => rename(m.usage, 'output_tokens', 'outputTokens'))],
    ['total_cost_usd', changed((m) => m.type === 'result', (m) => rename(m, 'total_cost_usd', 'cost'))],
    ['is_error', changed((m) => m.type === 'result', (m) => (m.is_error = true))],
    ['question', changed((m) => m.type === 'user', (m) => (m.message.content = 'Another question'))],
  ];
  for (const [field, entries] of broken) await assert.rejects(within(checkChat(entries)), () => true, field);
});
/** A recording the driver no longer matches never ends its turn: that is a failure too. */
const within = async (work: Promise<void>): Promise<void> => {
  const ended = await Promise.race([work.then(() => true), settle().then(settle).then(settle).then(() => false)]);
  if (!ended) throw new Error('the turn never ended');
};

test('the first write is allowed and the second denied', async () => {
  const asked: string[] = [];
  const { heard, process } = await drive(launch('chat'), fixture('claude', 'tools'), WRITES, (event, session) => {
    if (event.type === 'permission') {
      asked.push(event.tool);
      session.answer(event.requestId, asked.length === 1);
    }
    return isDone(event);
  });
  assert.deepEqual(process.mismatches, []);
  assert.deepEqual(asked, ['Write', 'Write']);
  assert.deepEqual(
    heard.of('toolResult').map((e) => [e.ok, e.declined]),
    [
      [true, false],
      [false, true],
    ],
    'a refused approval is declined, not a failure',
  );
  // The host answered, so the refusal the result lists is the person's own No: nothing is kept for them.
  assert.deepEqual(heard.of('parked'), []);
});

test('a denial is never parked while the host answers, in Full access too', async () => {
  let asked = 0;
  const start = launch('chat', { permissions: 'dontAsk', flags: NEWER });
  const { heard } = await drive(start, fixture('claude', 'tools'), WRITES, (event, session) => {
    if (event.type === 'permission') session.answer(event.requestId, ++asked === 1);
    return isDone(event);
  });
  assert.deepEqual([asked, heard.of('parked').length], [2, 0]);
});

test('an interrupt stops the turn and the same session takes the next one', async () => {
  let deltas = 0;
  let dones = 0;
  const { heard, process } = await drive(launch('chat'), fixture('claude', 'interrupt'), 'Write a 600-word essay about the history of bread.', (event, session) => {
    if (event.type === 'text' && ++deltas === 5) session.interrupt();
    if (event.type === 'done' && ++dones === 1) session.send({ text: 'Reply with just the word: pong' });
    return dones === 2;
  });
  assert.deepEqual(process.mismatches, []);
  assert.deepEqual(
    heard.of('done').map((e) => e.ok),
    [false, true],
  );
  const from = heard.all.findIndex(isDone);
  const second = heard.all.slice(from).map((e) => (e.type === 'text' ? e.text : ''));
  assert.match(second.join(''), /pong/);
});

test('a new process continues the same session', async () => {
  const question = 'What single word did you reply with last time? Answer with only that word.';
  const { heard, process } = await drive(launch('chat'), fixture('claude', 'resume'), question, isDone);
  assert.deepEqual(process.mismatches, []);
  assert.equal(heard.of('started')[0]?.sessionId, '3ee0bd99-72d2-4c5b-8420-a9f85ee53981');
  assert.equal(heard.text.trim(), 'pong');
});

test('a line written while an answer streams waits for the result and is a turn of its own', async () => {
  let dones = 0;
  const first = 'Count from 1 to 30, one number per line, each followed by a five-word comment.';
  const { heard, process } = await drive(launch('chat'), fixture('claude', 'queued'), first, (event, session) => {
    if (event.type === 'done' && ++dones === 1) session.send({ text: 'stop at 10' });
    return dones === 2;
  });
  assert.deepEqual(process.mismatches, []);
  assert.deepEqual(
    heard.of('done').map((e) => e.ok),
    [true, true],
  );
  assert.ok(heard.text.includes('The journey begins with one.'));
});

test('a reply waits for the subagents it left running in the background', async () => {
  const recorded = fixture('claude', 'background');
  const results = recorded.map((e) => e.msg).filter((m) => m.type === 'result');
  assert.equal(results.length, 3, 'the turn, then one result per subagent');
  const [question, ...rest] = recorded as [Entry, ...Entry[]];
  // As recorded, with no echo; and with one in other words than the line, as a command of the CLI's has.
  for (const entries of [recorded, [question, { dir: 'out', msg: echo('<command-name>') } as Entry, ...rest]]) {
    const { heard, process } = await drive(launch('chat'), entries, question.msg.message.content, isDone);
    assert.deepEqual(process.mismatches, []);
    assert.ok(heard.text.includes('`route.rs` is the'), heard.text);
    const [done] = heard.of('done');
    assert.ok(done?.ok);
    assert.equal(done.costTotalUsd, results[2].total_cost_usd);
    assert.equal(done.outputTokens, results.reduce((sum, r) => sum + r.usage.output_tokens, 0));
  }
});

test('a turn without a quota notice says nothing of the billing', async () => {
  const entries = fixture('claude', 'chat').filter((e) => e.msg.type !== 'rate_limit_event');
  const { heard, process } = await drive(launch('chat'), entries, SKY, isDone);
  assert.deepEqual(process.mismatches, []);
  assert.ok(heard.of('signals').every((e) => e.signals.billing === undefined));
});

test("a recorded denial of a sign-in file asks nobody and never shows the file's text", async () => {
  const entries = fixture('claude', 'deny-wins');
  const question: string = entries[0]?.msg.message.content;
  assert.match(question, /id_synthetic/);
  const start = launch('project', { permissions: 'dontAsk', flags: NEWER });
  const { heard, process } = await drive(start, entries, question, isDone);
  assert.deepEqual(process.mismatches, []);
  assert.deepEqual([heard.of('permission').length, heard.of('parked').length], [0, 0]);
  const denied = heard.of('toolResult').filter((e) => !e.ok);
  assert.equal(denied.length, 1);
  assert.match(denied[0]?.text ?? '', /denied by your permission settings/);
  assert.ok(!JSON.stringify(heard.all).includes('SYNTHETIC-CREDENTIAL'));
});

test('the first start report reaches the engine once, with what was passed', async () => {
  const { heard } = await drive(launch('chat', { faber: true }), fixture('claude', 'chat'), SKY, isDone);
  const reports = heard.of('startReport').map((e) => e.seen);
  assert.equal(reports.length, 1);
  assert.equal(reports[0]?.version, '2.1.296');
  assert.equal(reports[0]?.tools, null, "Faber's server was passed and is not listed");
  assert.ok(!('guide' in (reports[0] as object)), 'the guide was not passed');
});

// ----------------------------------------------------------------------------------------------------------- the helper's tools

const HELPER = 'Call the helper tool once with title "Check" and brief "What is the answer?". Then tell me in one line what it said.';
/** The recorded helper call with other words in it. */
const helperCall = (change: (text: string) => string, args?: unknown): Entry[] =>
  fixture('claude', 'helper-call').map((entry) => {
    const msg = JSON.parse(change(JSON.stringify(entry.msg)));
    if (args !== undefined && msg.request?.message?.method === 'tools/call') msg.request.message.params.arguments = args;
    return { dir: entry.dir, msg };
  });
const asTeam = (text: string): string => text.replaceAll('"helper"', '"team"').replaceAll('mcp__faber__helper', 'mcp__faber__team');

test("a call of the helper tool waits for its report and gets it as the tool's result", async () => {
  const calls: CallEvent[] = [];
  const { heard, process } = await drive(launch('project', { helper: 'offers' }), helperCall((t) => t), HELPER, (event, session) => {
    if (event.type === 'helperCall') {
      calls.push(event);
      session.helperReply(event.id, true, 'Nothing risky.');
    }
    return isDone(event);
  });
  assert.deepEqual(process.mismatches, []);
  const [call] = calls;
  assert.equal((call?.input as Loose)?.title, 'Check config');
  assert.equal(heard.of('tool').find((e) => e.name === 'Helper')?.id, call?.id, 'the tool call and the MCP call are one step');
  const answered = process.written.find((m) => m.response?.response?.mcp_response?.result?.content)?.response.response.mcp_response.result;
  assert.deepEqual(answered, { content: [{ type: 'text', text: 'Nothing risky.' }], isError: false });
});

test('the forms that steer a helper survive the recorded frames', async () => {
  for (const input of [{ to: 'Parser', answer: 'Use bar.' }, { to: 'Parser', tell: 'Keep the field.' }, { to: 'Parser', wait: true }]) {
    let got: unknown;
    await drive(launch('project', { helper: 'offers' }), helperCall((t) => t, input), HELPER, (event, session) => {
      if (event.type === 'helperCall') {
        got = event.input;
        session.helperReply(event.id, true, 'Nothing risky.');
      }
      return isDone(event);
    });
    assert.deepEqual(got, input);
  }
});

test('a helper asks its team over the session it already has', async () => {
  const input = { do: 'ask', text: 'Which field?' };
  let asked: unknown;
  const { heard, process } = await drive(launch('project', { helper: 'is' }), helperCall(asTeam, input), HELPER, (event, session) => {
    if (event.type === 'teamCall') {
      asked = event.input;
      session.helperReply(event.id, true, 'Use bar.');
    }
    return isDone(event);
  });
  assert.deepEqual(asked, input);
  assert.deepEqual(process.mismatches, []);
  assert.deepEqual(heard.of('helperCall'), [], 'helpers cannot delegate');
});

test("a reviewer's call of the team is refused without offering the channel", async () => {
  const start = launch('project', { helper: 'reviewer' });
  const { heard, process, args } = await drive(start, helperCall(asTeam, { do: 'ask', text: 'Which field?' }), HELPER, isDone);
  assert.deepEqual(heard.of('teamCall'), []);
  assert.deepEqual(process.mismatches, []);
  assert.equal(after(args(), '--mcp-config'), undefined);
  assert.ok(args().includes('--no-session-persistence'));
  assert.ok(JSON.stringify(process.written).includes('Nobody can answer: decide yourself.'));
});

// ------------------------------------------------------------------------------------------------------- permissions and answers

const toFirstPermission = async (played: Played, text = WRITES): Promise<string> => {
  played.session.send({ text });
  return (await played.heard.until('permission')).requestId;
};
const answers = (process: FakeProcess): Loose[] => process.written.filter((m) => m.type === 'control_response');

test('waiting for a person is not silence of the CLI', async () => {
  const played = play(launch('chat'), fixture('claude', 'tools'));
  const request = await toFirstPermission(played);
  await played.clock.advance(130_000);
  assert.ok(!played.process.written.some((m) => m.request?.subtype === 'interrupt'));
  assert.equal(await played.session.answer(request, true).value, 'delivered');
  const second = await played.heard.until('permission');
  assert.equal(await played.session.answer(second.requestId, false).value, 'delivered');
  await played.heard.until('done');
  played.session.close();
  assert.deepEqual(played.process.mismatches, []);
});

test('an answer that fails to write keeps the request, and the retry is written once', async () => {
  const { session, process, heard, ...played } = play(launch('chat'), fixture('claude', 'tools'));
  const request = await toFirstPermission({ session, process, heard, ...played });
  process.failures.push('refuse');
  assert.equal(await session.answer(request, true).value, 'writeFailed');
  assert.equal(answers(process).length, 0);
  assert.equal(await session.answer(request, true).value, 'delivered');
  assert.equal(answers(process).length, 1);
  assert.equal(await session.answer('never-asked', true).value, 'unknown');
  assert.equal(await session.answer(request, true).value, 'unknown');
  assert.equal(answers(process).length, 1);
  session.close();
  assert.deepEqual(process.mismatches, []);
});

test('an answer that may be half written is never written again', async () => {
  const played = play(launch('chat'), fixture('claude', 'tools'));
  const request = await toFirstPermission(played);
  played.process.failures.push('tear');
  assert.equal(await played.session.answer(request, true).value, 'writeFailed');
  const { bytes } = played.process;
  assert.ok(played.process.killed);
  assert.notEqual(await played.session.answer(request, true).value, 'delivered');
  assert.equal(played.process.bytes, bytes);
  assert.ok((await played.heard.until('error')).fatal);
});

test('approving a plan answers without changing the old mode, and a stop reports its usage', async () => {
  const played = play(launch('chat', { permissions: 'plan' }), fixture('claude', 'approve-plan'));
  const request = await toFirstPermission(played, 'Plan this change.');
  assert.equal(await played.session.answer(request, true).value, 'delivered');
  played.session.interrupt();
  const done = await played.heard.until('done');
  assert.deepEqual([done.inputTokens, done.outputTokens], [100, 20]);
  assert.ok(Math.abs((done.costTotalUsd ?? 0) - 0.03) < 1e-9);
  const response = answers(played.process).find((m) => m.response.request_id === request)?.response.response;
  assert.equal(response.behavior, 'allow');
  assert.ok(!('updatedPermissions' in response));
  assert.deepEqual(played.process.mismatches, []);
});

test('Full access hands every request to the engine and writes no answer by itself', async () => {
  for (const area of ['chat', 'project'] as const) {
    const played = play(launch(area, { permissions: 'dontAsk' }), fixture('claude', 'project-policy'));
    assert.equal(await toFirstPermission(played, 'check policy'), 'write');
    await settle();
    assert.equal(answers(played.process).length, 0, area);
  }
});

test('the isolated mode answers with the working-folder policy and shows no card', async () => {
  const seen: string[] = [];
  const checks = {
    ...openChecks,
    checkedInput: (_cwd: string, name: string, input: unknown): unknown => {
      seen.push(name);
      return name === 'AskUserQuestion' || /\.\.\/|\.git\//.test(JSON.stringify(input)) ? undefined : input;
    },
  };
  for (const area of ['chat', 'project'] as const) {
    const start = launch(area, { permissions: 'isolated' });
    const { heard, process } = await drive(start, fixture('claude', 'project-policy'), 'check policy', isDone, { checks });
    assert.deepEqual(heard.of('permission'), []);
    assert.deepEqual(
      answers(process).map((m) => [m.response.request_id, m.response.response.behavior]),
      [
        ['write', 'allow'],
        ['outside', 'deny'],
        ['git', 'deny'],
        ['delete', 'allow'],
        ['question', 'deny'],
      ],
    );
    assert.deepEqual(process.mismatches, []);
  }
  assert.equal(seen.length, 10, 'every request is checked');
});

test('the isolated mode runs the command the sandbox gave back, and a check that throws refuses', async () => {
  const wrapped = { command: 'sandbox cargo test' };
  const start = launch('project', { permissions: 'isolated' });
  const ok = await drive(start, fixture('claude', 'project-build'), 'run project tests', isDone, { checks: { ...openChecks, checkedInput: () => wrapped } });
  assert.deepEqual(answers(ok.process)[0]?.response.response, { behavior: 'allow', updatedInput: wrapped });
  for (const broken of ['checkedInput', 'namesProtected', 'deniesDataWrite'] as const) {
    const fail = (): never => {
      throw new Error('the check failed');
    };
    const played = play(start, undefined, { checks: { ...openChecks, [broken]: fail } });
    await registered(played);
    played.process.say(asks('p', 'Write', { file_path: 'a' }));
    assert.equal((await played.process.read()).response.response.behavior, 'deny', broken);
  }
});

test('an automatic answer that cannot be written ends the turn instead of waiting for a card', async () => {
  const played = play(launch('project', { permissions: 'isolated' }));
  await registered(played);
  played.session.send({ text: 'first' });
  await played.process.read();
  played.process.failures.push('refuse');
  played.process.say(asks('p', 'Write', { file_path: 'a.txt' }));
  assert.deepEqual(await played.heard.until('error'), { type: 'error', message: 'error.permission.undelivered', fatal: true });
});

test('a guarded command the person approved runs as its sandbox rewrote it, and never without one', async () => {
  for (const [wrapped, behavior] of [
    [{ command: 'wrapped' }, 'allow'],
    [undefined, 'deny'],
  ] as const) {
    const played = play(launch('project'), undefined, { checks: { ...openChecks, guardedInput: () => wrapped } });
    await registered(played);
    played.process.say(asks('p', 'PowerShell', { command: 'Get-Date' }));
    await played.heard.until('permission');
    assert.equal(await played.session.answer('p', true).value, 'delivered');
    const { response } = (await played.process.read()).response;
    assert.equal(response.behavior, behavior);
    if (wrapped) assert.deepEqual(response.updatedInput, wrapped);
  }
});

test('an unknown request is refused in its own shape, and a withdrawn one takes its card', async () => {
  const { process, session, heard } = play(launch('chat'));
  session.send({ text: 'hello' });
  await process.read();
  process.say({ type: 'control_request', request_id: 'new-1', request: { subtype: 'something_new' } });
  const refused = await process.read();
  assert.deepEqual([refused.type, refused.response.subtype, refused.response.request_id], ['control_response', 'error', 'new-1']);
  assert.match(refused.response.error, /something_new/);
  process.say(asks('card-1', 'Write', {}), { type: 'control_cancel_request', request_id: 'card-1' });
  assert.equal((await heard.until('permission')).requestId, 'card-1');
  assert.equal((await heard.until('permissionWithdrawn')).requestId, 'card-1');
  assert.equal(await session.answer('card-1', true).value, 'unknown');
});

test("an app's tool call is checked, and its question is answered like any call's", async () => {
  const kept = 'C:\\work\\kept';
  const start = launch('project', { permissions: 'dontAsk', tuning: { apps: true, protected: [kept] } });
  const played = play(start);
  const { process, session, heard } = played;
  await registered(played);
  process.say(system('init', { session_id: 's', model: 'm', capabilities: ['mcp_call_check_permissions_v1'] }));
  await heard.until('capabilities');
  const answer = session.apps({ kind: 'call', server: 'own-maps', tool: 'add', arguments: {} });
  const call = await process.read();
  assert.equal(call.request.check_permissions, true);
  process.say(asks('p1', 'mcp__own-maps__add', { path: `${kept}\\notes.txt` }));
  assert.equal((await process.read()).response.response.behavior, 'deny', "the person's kept rule still holds");
  process.say(asks('p2', 'mcp__own-maps__add', { a: 1 }));
  assert.equal((await heard.until('permission')).requestId, 'p2', 'the refused one never became a card');
  session.answer('p2', false);
  const denied = (await process.read()).response;
  assert.deepEqual([denied.request_id, denied.response.behavior], ['p2', 'deny']);
  const error = 'The tool did not run: the person declined it.';
  process.say({ type: 'control_response', response: { subtype: 'error', request_id: call.request_id, error } });
  assert.match(((await answer.value) as { error: string }).error, /^The tool did not run/);
});

// ------------------------------------------------------------------------------------------------------------- time and stops

test('a turn may be silent for a long tool, and an interrupt after the end keeps the session', async () => {
  for (const area of ['chat', 'project'] as const) {
    const played = play(launch(area));
    if (area === 'project') await registered(played);
    const { process, session, heard, clock } = played;
    session.send({ text: 'long tool' });
    assert.equal((await process.read()).type, 'user');
    await clock.advance(600_000);
    assert.deepEqual(heard.rest().filter(visible), []);
    process.say(result());
    await heard.until('done');
    session.interrupt();
    await clock.advance(6_000);
    assert.deepEqual(heard.rest().filter(visible), [], 'an idle interrupt is nothing');
    session.send({ text: 'second' });
    assert.equal((await process.read()).message.content, 'second');
  }
});

test('a turn sent before the interrupt is acknowledged waits for the result', async () => {
  const { process, session } = play(launch('chat'));
  session.send({ text: 'first' });
  await process.read();
  session.interrupt();
  assert.equal((await process.read()).request.subtype, 'interrupt');
  session.send({ text: 'second' });
  await settle();
  assert.equal(process.unread, 0, 'nothing goes to a turn that is being stopped');
  process.say(result({ subtype: 'interrupted', is_error: true }));
  assert.equal((await process.read()).message.content, 'second');
});

const OWN_END = { origin: { kind: 'task-notification', producer: 'session-task', runId: 'r' } };
const begins = { type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_start', message: {} } };
const word = (text: string): Loose => ({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', delta: { type: 'text_delta', text } } });
const ends = { type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_delta', delta: { stop_reason: 'end_turn' } } };
const echo = (content: string): Loose => ({ type: 'user', isReplay: true, message: { content } });

/** A session whose first message was answered. `echoes`: the CLI said when it took it in. */
const answered = async (echoes = true) => {
  const at = play(launch('chat'));
  at.session.send({ text: 'Build it' });
  await at.process.read();
  at.process.say(...(echoes ? [echo('Build it')] : []), begins, ends, result());
  await settle();
  assert.equal(at.heard.of('done').length, 1);
  at.heard.all.length = 0;
  return at;
};

test('a model on this PC that cannot read pictures never gets one', async () => {
  const images = [{ mediaType: 'image/png', base64: 'AA==' }];
  for (const pictures of [false, true]) {
    const tuning = { local: { server: 1, port: 1, context: 1, name: 'own', ...(pictures && { pictures }) } };
    const { process, session } = play(launch('project', { tuning: tuning as never }));
    session.send({ text: 'What is this?', images });
    await settle();
    const line = JSON.stringify(process.written);
    assert.deepEqual([line.includes('AA=='), line.includes('left out'), line.includes('What is this?')], [pictures, !pictures, true]);
  }
});

test('lines written while it worked come back as one, and each is known to be read only then', async () => {
  const image = { mediaType: 'image/png', base64: 'AA==' };
  const block = (text: string): Loose => ({ type: 'text', text });
  const picture = { type: 'image', source: {} };
  const cases: [string, readonly { text: string; images?: (typeof image)[] }[], unknown, readonly string[]][] = [
    ['two together, the third not yet', [{ text: 'First note.' }, { text: 'Second\nnote.' }, { text: 'A third.' }], 'First note.\nSecond\nnote.', ['0', '1']],
    ['one that says what the two before it say together', [{ text: 'A' }, { text: 'B' }, { text: 'A\nB' }], 'A\nB', ['0', '1']],
    ['one that begins like the one before it', [{ text: 'A' }, { text: 'AB' }, { text: 'C' }], 'AB\nC', ['1', '2']],
    ['words of another', [{ text: 'A' }], 'A\nand more', []],
    ['pictures, as Claude Code 2.1.357 gives them back', [{ text: 'First\nnote.' }, { text: 'Second.', images: [image] }, { text: '', images: [image] }, { text: 'Fourth.' }], [block('First\nnote.'), picture, block('Second.'), picture, block('\n'), block('Fourth.')], ['0', '1', '2', '3']],
    ['a picture alone that was not read yet', [{ text: 'A' }, { text: '', images: [image] }], 'A', ['0']],
    ['a picture alone, read with the words before it', [{ text: 'A' }, { text: '', images: [image] }, { text: '', images: [image] }], [block('A'), picture, block('')], ['0', '1']],
  ];
  for (const [what, lines, content, read] of cases) {
    const { process, session, heard } = await answered();
    session.send({ text: 'What is the weather?' });
    await process.read();
    process.say(echo('What is the weather?'), begins);
    for (const [i, { text, images }] of lines.entries()) {
      session.steer({ text, ...(images ? { images } : {}) }, String(i));
      await process.read();
    }
    process.say(ends, result(), { type: 'user', isReplay: true, message: { content } }, begins);
    await settle();
    assert.deepEqual(heard.of('injected').map(({ tag }) => tag), read, what);
  }
});

test('a reply always ends with a CLI that never says which lines it took in', async () => {
  const { process, session, heard } = await answered(false);
  for (const kinds of [[OWN_END], [{}], [OWN_END, {}]]) {
    heard.all.length = 0;
    session.send({ text: 'And the tests?' });
    await process.read();
    process.say(begins, word('Fine.'), ends, ...kinds.map((kind) => result(kind)));
    await settle();
    assert.deepEqual(heard.of('done').slice(0, 1).map((e) => e.ok), [true], JSON.stringify(kinds));
  }
});

test('an answer to an ended command that crosses with a message is not the end of the reply to that message', async () => {
  const { process, session, heard } = await answered();
  session.send({ text: 'And the tests?' });
  await process.read();
  process.say(begins, word('The build passed.'), ends, result({ ...OWN_END, total_cost_usd: 1, usage: { output_tokens: 2 } }));
  await settle();
  assert.deepEqual([heard.of('done'), heard.of('settled'), heard.of('ownTurn')], [[], [], []]);
  process.say(echo('And the tests?'), begins, word('They pass.'), ends, result({ total_cost_usd: 3, usage: { output_tokens: 5 } }));
  await settle();
  const [done, ...more] = heard.of('done');
  assert.deepEqual([heard.text, done?.costTotalUsd, done?.outputTokens, more], ['The build passed.They pass.', 3, 7, []]);
  assert.equal(heard.of('settled').length, 1);
  // One that took the message in answers it.
  session.send({ text: 'And the docs?' });
  await process.read();
  process.say(begins, echo('And the docs?'), word('Both are fine.'), result(OWN_END));
  await settle();
  assert.equal(heard.of('done').length, 2);
});

/** What Claude Code 2.1.357 says first when it takes up a conversation whose background command died with the process before:
 * the notice is read with the person's line, so nobody was asked anything yet. */
const LEFTOVER = [
  { type: 'system', subtype: 'task_notification', task_id: 'b1', status: 'stopped' },
  { type: 'system', subtype: 'init', session_id: 's' },
  result({ origin: { kind: 'task-notification' }, num_turns: 0, result: '', total_cost_usd: 0, usage: {} }),
];

test('the notice of a command that died with the process before is not the end of the first reply of a new one', async () => {
  const { process, session, heard } = play(launch('chat'));
  session.send({ text: 'Go on' });
  await process.read();
  process.say(...LEFTOVER);
  await settle();
  assert.deepEqual(heard.of('done'), [], 'the line was not answered yet');
  process.say(echo('Go on'), begins, word('Here it is.'), ends, result({ num_turns: 1, usage: { output_tokens: 5 } }));
  await settle();
  assert.deepEqual([heard.text, heard.of('done').map((e) => [e.ok, e.outputTokens]), heard.of('ownTurn')], ['Here it is.', [[true, 5]], []]);
});

test('a stop right before that notice also stops the line behind it', async () => {
  const { process, session, heard } = play(launch('chat'));
  session.send({ text: 'Go on' });
  await process.read();
  session.interrupt();
  assert.equal((await process.read()).request.subtype, 'interrupt');
  process.say(...LEFTOVER);
  await settle();
  assert.equal(heard.of('done').length, 1, 'the reply is stopped');
  process.say(echo('Go on'), begins);
  await settle();
  assert.equal(process.unread, 1);
  assert.equal((await process.read()).request.subtype, 'interrupt', 'the CLI begins with the line all the same');
});

test('a stop during such an answer also stops the message that waits behind it, and the next one goes after both', async () => {
  const { process, session, heard, clock } = await answered();
  session.send({ text: 'And the tests?' });
  await process.read();
  process.say(begins, word('The build passed.'));
  await settle();
  session.interrupt();
  assert.equal((await process.read()).request.subtype, 'interrupt');
  process.say(result({ ...OWN_END, subtype: 'interrupted', is_error: true }));
  await settle();
  assert.deepEqual(heard.of('done').map((e) => e.ok), [false], 'the reply is stopped');
  session.send({ text: 'What is the weather?' });
  await settle();
  assert.equal(process.unread, 0, 'it waits: the agent goes on with the message before');
  process.say(echo('And the tests?'), begins, word('They'), asks('late', 'Bash', { command: 'npm test' }), { type: 'control_request', request_id: 'tool', request: { subtype: 'mcp_message', server_name: 'faber', message: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'helper', arguments: {} } } } });
  assert.equal((await process.read()).request.subtype, 'interrupt');
  assert.equal((await process.read()).response.response.behavior, 'deny');
  assert.equal((await process.read()).response.response.mcp_response.error.message, 'No such server', 'nor does it use a tool of Faber');
  process.say(result({ subtype: 'interrupted', is_error: true, usage: { output_tokens: 5 } }));
  assert.equal((await process.read()).message.content, 'What is the weather?');
  process.say(echo('What is the weather?'), begins, word(' It rains.'), result({ usage: { output_tokens: 7 } }));
  await settle();
  assert.deepEqual([heard.text, heard.of('done').map((e) => e.ok), heard.of('permission')], ['The build passed. It rains.', [false, true], []]);
  assert.equal(heard.of('done')[1]?.outputTokens, 12, 'what the stopped one used is not lost');
  await clock.advance(6_000);
  assert.ok(!process.killed);
});

/** A message whose reply was stopped while the CLI still answered an ended command: it begins with it all the same. */
const crossedAndStopped = async () => {
  const at = await answered();
  at.session.send({ text: 'And the tests?' });
  await at.process.read();
  at.process.say(begins, word('The build passed.'));
  await settle();
  at.session.interrupt();
  await at.process.read();
  at.process.say(result({ ...OWN_END, subtype: 'interrupted', is_error: true }));
  await settle();
  at.heard.all.length = 0;
  return at;
};
const stopped = result({ subtype: 'interrupted', is_error: true });

test('a stopped message the CLI is slow to begin with has its five seconds from then, and the next one goes after it', async () => {
  const { process, session, heard, clock } = await crossedAndStopped();
  session.interrupt();
  await settle();
  assert.equal(process.unread, 0, 'a second Stop would come before there is anything to stop');
  session.send({ text: 'What is the weather?' });
  await clock.advance(14_000);
  assert.deepEqual([process.killed, process.unread], [false, 0]);
  process.say(echo('And the tests?'), begins);
  assert.equal((await process.read()).request.subtype, 'interrupt');
  await clock.advance(4_000);
  assert.ok(!process.killed);
  process.say(stopped);
  assert.equal((await process.read()).message.content, 'What is the weather?');
  await clock.advance(60_000);
  assert.deepEqual([process.killed, heard.of('error')], [false, []]);
});

test('one it never says to begin with is stopped after a while, and a process that ignores that too gives the next one back', async () => {
  for (const begun of ['late', 'never', 'ended'] as const) {
    const { process, session, heard, clock } = await crossedAndStopped();
    session.send({ text: 'What is the weather?' });
    await clock.advance(15_000);
    assert.equal((await process.read()).request.subtype, 'interrupt');
    await clock.advance(4_000);
    if (begun === 'ended') {
      process.say(stopped);
      assert.equal((await process.read()).message.content, 'What is the weather?');
      continue;
    }
    if (begun === 'late') {
      // That stop came before there was anything to stop.
      process.say(begins);
      assert.equal((await process.read()).request.subtype, 'interrupt');
      await clock.advance(4_000);
      assert.ok(!process.killed);
      process.say(begins);
    }
    await clock.advance(1_000);
    assert.ok(process.killed);
    assert.deepEqual(heard.all.filter((e) => e.type === 'unsent' || e.type === 'error'), [{ type: 'unsent', again: true }, { type: 'error', message: 'error.cli.interruptTimeout', fatal: true }]);
  }
});

test('a retired session stays for the stopped message it is still to begin with, and stops it', async () => {
  const { process, session, heard, clock } = await crossedAndStopped();
  session.retire();
  await clock.advance(1_000);
  assert.ok(!process.killed, 'the CLI would answer it with nobody there');
  process.say(echo('And the tests?'), begins);
  assert.equal((await process.read()).request.subtype, 'interrupt');
  process.say(stopped);
  await heard.until('writerExit');
  assert.ok(process.killed);
});

test('while a stopped message is still to begin, another ended command is not taken for its end', async () => {
  const { process, session } = await crossedAndStopped();
  session.send({ text: 'What is the weather?' });
  process.say(begins, result(OWN_END));
  assert.equal((await process.read()).request.subtype, 'interrupt');
  await settle();
  assert.equal(process.unread, 0, 'the CLI has the message before it to begin with');
  process.say(echo('And the tests?'), begins, stopped);
  assert.equal((await process.read()).request.subtype, 'interrupt');
  assert.equal((await process.read()).message.content, 'What is the weather?');
});

test('while a stopped message is still to begin, a stop of the next one keeps it here, and a compaction waits', async () => {
  const { process, session, heard } = await crossedAndStopped();
  session.send({ text: 'What is the weather?' });
  session.steer({ text: 'In Lisbon' }, 'joins');
  session.interrupt();
  await settle();
  assert.deepEqual(heard.all.map((e) => e.type).filter((type) => ['steerFailed', 'unsent', 'done'].includes(type)), ['steerFailed', 'unsent', 'done']);
  assert.deepEqual([heard.of('done')[0]?.ok, 'again' in (heard.of('unsent')[0] ?? {}), process.unread], [false, false, 0]);
  session.compact();
  await settle();
  assert.equal(process.unread, 0);
  process.say(echo('And the tests?'), begins, stopped);
  assert.equal((await process.read()).request.subtype, 'interrupt');
  assert.match((await process.read()).message.content, /^\/compact /);
  await settle();
  assert.equal(process.unread, 0, 'what was stopped never goes');
});

test('a queued exit beats an overdue Stop', async () => {
  let now = 1000;
  const { process, session, heard } = play(launch('chat'), undefined, { timers: { ...heldClock(), now: () => now } });
  session.send({ text: 'work' });
  await settle();
  session.interrupt();
  process.ending = { code: '7', stderr: 'already exited' };
  process.exit();
  now += 5001;
  await settle();
  assert.match(heard.of('error')[0]?.message ?? '', /exit 7.*already exited/);
});

test('an overdue Stop runs before the next queued line', async () => {
  let now = 1000;
  const { process, session, heard } = play(launch('chat'), undefined, { timers: { ...heldClock(), now: () => now } });
  session.send({ text: 'work' });
  await settle();
  session.interrupt();
  process.say(result());
  now += 5001;
  await settle();
  assert.equal(heard.of('error')[0]?.message, 'error.cli.interruptTimeout');
});

test('an answer queued during exit is dropped immediately', async () => {
  const { process, session } = play(launch('chat'));
  await settle();
  process.exit();
  const answer = session.answer('late', true);
  await settle();
  assert.equal(await Promise.race([answer.value, Promise.resolve('pending')]), undefined);
});

test('queued command output beats its deadline within the first 500 inputs', async () => {
  for (const ahead of [499, 500]) {
    let now = 0;
    const played = play(launch('project'), undefined, { timers: { ...heldClock(), now: () => now } });
    const { process, session, heard } = played;
    await registered(played);
    session.send({ text: 'work' });
    await process.read();
    process.say(tool('Bash', { command: 'echo ready', run_in_background: true }));
    process.say(system('task_started', { task_type: 'local_bash', task_id: 'task', tool_use_id: 'call', is_backgrounded: true }));
    const first = await process.read();
    await settle();
    for (let i = 0; i < ahead; i++) process.say({ type: 'keep_alive' });
    process.say(success(first.request_id, { output: 'ready' }));
    now = 5_000;
    await settle();
    const outputs = heard.of('background').flatMap(({ update }) => (update.kind === 'output' ? [update.text] : []));
    assert.deepEqual(outputs, ahead === 500 ? [] : ['ready']);
  }
});

test('the driver releases unread lines on exit and never holds late lines', async () => {
  const { process } = play(launch('chat'));
  const events: string[] = [];
  Object.assign(process, {
    holdLine(line: string) {
      events.push(line);
      return () => events.push('released');
    },
  });
  await settle();
  process.exit();
  process.say('queued');
  await settle();
  process.say('late');
  assert.deepEqual(events, ['queued', 'released']);
});

test('an ignored interrupt ends the process after five seconds, and says so when that is not confirmed', async () => {
  for (const [confirmed, message] of [
    [true, 'error.cli.interruptTimeout'],
    [false, 'error.cli.stopUnconfirmed'],
  ] as const) {
    const { process, session, heard, clock } = play(launch('chat'));
    process.confirms = () => confirmed;
    session.send({ text: 'work' });
    await process.read();
    process.say(system('init', { session_id: 'ignored', model: 'test' }));
    await heard.until('started');
    session.interrupt();
    await process.read();
    await clock.advance(4_999);
    assert.deepEqual(heard.of('error'), []);
    await clock.advance(1);
    assert.deepEqual(await heard.until('error'), { type: 'error', message, fatal: true });
    assert.ok(process.killed);
    assert.equal((await heard.until('writerExit')).confirmed, confirmed);
  }
});

test('a close keeps background commands until their exit, after the main result', async () => {
  const writers = (played: Played, active: readonly string[], unknown: boolean): Promise<unknown> =>
    played.heard.until('writers', (e) => JSON.stringify(e.active) === JSON.stringify(active) && e.unknown === unknown);
  for (const [before, onStop] of [
    [true, true],
    [true, false],
    [false, true],
  ]) {
    const played = play(launch('project'));
    const { process, session, heard } = played;
    await registered(played);
    session.send({ text: 'background command' });
    await process.read();
    process.say(system('task_started', { task_type: 'local_bash', task_id: 'command' }));
    await writers(played, ['task:command'], false);
    if (before) {
      process.say(result());
      await heard.until('done');
    }
    session.close();
    assert.equal((await process.read()).request.subtype, 'interrupt', 'close reaches background work after the reply too');
    await writers(played, ['task:command'], true);
    if (onStop) {
      process.say(result({ subtype: 'interrupted', is_error: true }));
      await heard.until('done');
    }
    await settle();
    assert.ok(!heard.rest().some((e) => e.type === 'writers' && e.active.length === 0 && !e.unknown), 'the result does not confirm it ended');
    process.say(system('task_notification', { task_id: 'command', status: 'stopped' }));
    await writers(played, [], false);
    await heard.until('writerExit');
    assert.deepEqual(heard.of('error'), []);
  }
});

test('neither the end of the output nor a deadline confirms a background command ended', async () => {
  for (const [eof, main] of [
    [true, false],
    [false, false],
    [false, true],
  ]) {
    const played = play(launch('project'));
    const { process, session, heard, clock } = played;
    process.confirms = () => false;
    await registered(played);
    if (main) {
      session.send({ text: 'background command' });
      await process.read();
    }
    process.say(system('task_started', { task_type: 'local_bash', task_id: 'command' }));
    await heard.until('writers', (e) => e.active.includes('task:command'));
    session.close();
    assert.equal((await process.read()).request.subtype, 'interrupt');
    heard.rest();
    if (main) process.say(result({ subtype: 'interrupted', is_error: true }));
    if (eof) process.exit();
    await clock.advance(10_000);
    const rest = heard.rest();
    assert.ok(rest.some((e) => e.type === 'writers' && e.unknown));
    assert.ok(!rest.some((e) => e.type === 'writers' && e.active.length === 0 && !e.unknown));
    assert.deepEqual(rest.at(-1), { type: 'writerExit', confirmed: false }, 'a close has a fixed deadline');
  }
});

test('checking the writers after a turn waits for the name and counts only the real program', async () => {
  for (const [name, writes] of [['conhost.exe', false], ['node.exe', true]] as const) {
    const played = play(launch('project'));
    const { process, session, heard } = played;
    const naming = Promise.withResolvers<void>();
    let known = false;
    // It began during the turn, so nobody had looked at it before its end.
    let started = false;
    process.descendants = () => (started && !(known && name === 'conhost.exe') ? [{ pid: 7, created: 1n }] : []);
    process.named = () => naming.promise;
    await registered(played);
    session.send({ text: 'search' });
    await process.read();
    started = true;
    process.say(result({}));
    await settle();
    assert.equal(heard.of('done').length, 1);
    const recheck = heard.of('writers').at(-1)?.recheck;
    assert.ok(recheck);
    let ready = false;
    const checked = recheck().then(() => { ready = true; });
    await settle();
    assert.equal(ready, false, 'authorship waits for the name');
    known = true;
    naming.resolve();
    await checked;
    const last = heard.of('writers').at(-1);
    assert.deepEqual([last?.active, last?.unknown], writes ? [['process-tree:7'], true] : [[], false], name);
  }
});

test('a quiet Claude session can report a hook that began after the reply', async () => {
  const played = play(launch('project'));
  const { process, session, heard } = played;
  let busy = false;
  process.descendants = () => busy ? [{ pid: 7, created: 1n }] : [];
  process.named = async () => {};
  await registered(played);
  session.send({ text: 'read' });
  await process.read();
  process.say(result({}));
  await settle();
  const recheck = heard.of('writers').at(-1)?.recheck;
  assert.ok(recheck);
  busy = true;
  await recheck();
  assert.deepEqual(heard.of('writers').at(-1)?.active, ['process-tree:7']);
});

test('a recheck waits for the busy runner to publish writers', async () => {
  const played = play(launch('project'));
  const { process, session, heard } = played;
  let known = false;
  process.descendants = () => known ? [] : [{ pid: 7, created: 1n }];
  process.named = async () => { known = true; };
  await registered(played);
  process.say(system('init'));
  const { recheck } = await heard.until('writers', (e) => !!e.recheck);
  assert.ok(recheck);
  const write = Promise.withResolvers<void>();
  process.stdin.write = () => write.promise;
  session.contextUsage();
  await settle();
  let ready = false;
  const checked = recheck().then(() => { ready = true; });
  await settle();
  assert.equal(known, true);
  assert.equal(ready, false);
  write.resolve();
  await checked;
  assert.deepEqual(heard.of('writers').at(-1), { type: 'writers', active: [], unknown: false });
});

test('an unconfirmed exit drops queued rechecks and offers no more', async () => {
  const played = play(launch('project'));
  const { process, session, heard } = played;
  let calls = 0;
  process.descendants = () => [{ pid: 7, created: 1n }];
  process.named = async () => { calls++; };
  process.confirms = () => false;
  await registered(played);
  process.say(system('init'));
  const { recheck } = await heard.until('writers', (e) => !!e.recheck);
  assert.ok(recheck);
  const ending = Promise.withResolvers<typeof process.ending>();
  process.ended = () => ending.promise;
  process.exit();
  await settle();
  const checked = recheck();
  await settle();
  ending.resolve(process.ending);
  assert.equal((await heard.until('writerExit')).confirmed, false);
  await checked;
  const last = () => heard.of('writers').at(-1);
  assert.deepEqual(last(), { type: 'writers', active: ['process-tree:7'], unknown: true });
  await recheck();
  assert.equal(calls, 1);
  session.interrupt();
  assert.equal((await heard.until('writerExit')).confirmed, false);
  assert.equal(last()?.recheck, undefined);
});

test('a late recheck restarts the tree timer', async () => {
  const played = play(launch('project'));
  const { process, session, heard, clock } = played;
  const naming = Promise.withResolvers<void>();
  let pid = 7;
  process.descendants = () => pid ? [{ pid, created: 1n }] : [];
  process.named = () => naming.promise;
  await registered(played);
  session.send({ text: 'search' });
  await process.read();
  process.say(result({}));
  await settle();
  const recheck = heard.of('writers').at(-1)?.recheck;
  assert.ok(recheck);
  const checked = recheck();
  pid = 0;
  await clock.advance(1_000);
  assert.deepEqual(heard.of('writers').at(-1)?.active, []);
  pid = 8;
  naming.resolve();
  await checked;
  await settle();
  assert.deepEqual(heard.of('writers').at(-1)?.active, ['process-tree:8']);
  pid = 0;
  await clock.advance(1_000);
  assert.deepEqual(heard.of('writers').at(-1)?.active, []);
});

test('a name that never comes still counts as a writer after a second', async () => {
  const played = play(launch('project'));
  const { process, session, heard, clock } = played;
  process.descendants = () => [{ pid: 7, created: 1n }];
  process.named = () => new Promise(() => {});
  await registered(played);
  session.send({ text: 'search' });
  await process.read();
  process.say(result({}));
  await settle();
  assert.equal(heard.of('done').length, 1);
  const recheck = heard.of('writers').at(-1)?.recheck;
  assert.ok(recheck);
  void recheck();
  await clock.advance(1_000);
  assert.ok(heard.of('writers').at(-1)?.active.includes('process-tree:7'), 'what nobody could name still counts');
});

test('Stop passes background results and a stalled writer check without advancing the clock', async () => {
  const played = play(launch('project'));
  const { process, session, heard } = played;
  process.descendants = () => [{ pid: 7, created: 1n }];
  process.named = () => new Promise(() => {});
  await registered(played);
  session.send({ text: 'search' });
  await process.read();
  process.say(system('task_started', { task_type: 'local_agent', is_backgrounded: true, run_id: 'r', parent_tool_use_id: null }));
  process.say(result({ parent_tool_use_id: null }), result({ parent_tool_use_id: null }));
  await settle();
  assert.equal(heard.of('done').length, 0);
  const recheck = heard.of('writers').at(-1)?.recheck;
  assert.ok(recheck);
  void recheck();
  session.interrupt();
  await settle();
  assert.equal(process.written.at(-1)?.request?.subtype, 'interrupt');
});

test('a failed look at the processes is kept until a stop retries the same ones', async () => {
  const played = play(launch('project'), undefined, {
    spawn: async () => played.process,
  });
  let state: 'busy' | 'unavailable' | 'empty' = 'busy';
  const { process, session, heard } = played;
  process.descendants = () => {
    if (state === 'unavailable') throw new Error('query unavailable');
    return state === 'empty' ? [] : [{ pid: 99, created: 2n }];
  };
  process.confirms = () => state === 'empty';
  await registered(played);
  session.send({ text: 'command' });
  await process.read();
  process.say(system('task_started', { task_type: 'local_bash', task_id: 'command' }));
  await heard.until('writers', (e) => e.unknown && e.active.includes('process-tree:99'));
  session.close();
  assert.equal((await process.read()).request.subtype, 'interrupt');
  state = 'unavailable';
  process.exit();
  assert.equal((await heard.until('writerExit')).confirmed, false);
  state = 'empty';
  session.interrupt();
  assert.equal((await heard.until('writerExit')).confirmed, true);
});

test('a retired session waits for its helper agent and then leaves', async () => {
  const played = play(launch('project'));
  const { process, session, heard, clock } = played;
  await registered(played);
  process.say(system('task_started', { task_type: 'local_agent', task_id: 'agent', run_id: 'agent-run' }));
  await heard.until('writers', (e) => e.active.includes('task:agent-run'));
  session.retire();
  await clock.advance(60_000);
  assert.ok(!process.killed, 'the agent runs: the process stays');
  process.say(system('task_notification', { task_id: 'agent', run_id: 'agent-run', status: 'completed' }));
  await heard.until('writerExit');
  assert.ok(process.killed);
});

test('a retired session that waits for one command never works on when another ends', async () => {
  const played = play(launch('project'));
  const { process, session, heard } = played;
  await registered(played);
  const command = (id: string) => system('task_started', { task_type: 'local_bash', task_id: id });
  process.say(command('short'), command('long'));
  await heard.until('writers', (e) => e.active.length === 2);
  session.retire();
  // The CLI tells its agent by itself, and the agent begins to answer.
  process.say(system('task_notification', { task_id: 'short', status: 'completed' }), begins);
  assert.equal((await process.read()).request.subtype, 'interrupt', 'the conversation has another process by now');
  process.say(result({ ...OWN_END, subtype: 'error_during_execution' }));
  await settle();
  assert.deepEqual([process.killed, heard.of('ownTurn')], [false, []], 'the other command goes on');
  process.say(system('task_notification', { task_id: 'long', status: 'completed' }));
  await heard.until('writerExit');
});

test('a retired session reads the last output of its command, within a deadline', async () => {
  for (const [deliver, missFirst, force] of [
    [true, false, false],
    [false, false, false],
    [true, true, false],
    [false, false, true],
  ]) {
    const played = play(launch('project'));
    const { process, session, heard, clock } = played;
    await registered(played);
    session.send({ text: 'run a command' });
    await process.read();
    process.say(tool('Bash', { command: 'echo ready', run_in_background: true }));
    process.say(system('task_started', { task_type: 'local_bash', task_id: 'task', tool_use_id: 'call', is_backgrounded: true }), result());
    const first = await process.read();
    assert.equal(first.request.subtype, 'get_task_output');
    const starting = success(first.request_id, { output: 'starting' });
    if (!missFirst) {
      process.say(starting);
      await heard.until('background', (e) => e.update.kind === 'output');
    }
    session.retire();
    process.say(system('task_notification', { task_id: 'task', status: 'completed' }));
    if (missFirst) await clock.advance(5_000);
    const last = await process.read();
    assert.equal(last.request.subtype, 'get_task_output');
    assert.notEqual(last.request_id, first.request_id);
    if (missFirst) process.say(starting);
    heard.rest();
    if (force) session.close();
    else if (deliver) process.say(system('task_progress', { task_id: 'task' }), success(last.request_id, { output: 'final output' }));
    else {
      await clock.advance(4_999);
      assert.ok(!process.killed);
      await clock.advance(1);
    }
    await heard.until('writerExit');
    const outputs = heard.of('background').flatMap(({ update }) => (update.kind === 'output' && update.capture === 'terminal' ? [update.text] : []));
    assert.deepEqual(outputs, deliver ? ['final output'] : []);
  }
});

test('output the CLI cut is said to be cut, and only the last read counts as the end', async () => {
  const played = play(launch('project'));
  const { process, session, heard } = played;
  await registered(played);
  session.send({ text: 'read sample' });
  await process.read();
  process.say(tool('PowerShell', { command: 'Get-Content -Raw fixture.txt', run_in_background: true }));
  process.say(system('task_started', { task_type: 'local_bash', task_id: 'task', tool_use_id: 'call' }));
  const first = await process.read();
  process.say(system('task_notification', { task_id: 'task', status: 'completed' }));
  process.say(success(first.request_id, { output: '', total_bytes: 0, truncated: false }));
  const last = await process.read();
  assert.notEqual(last.request_id, first.request_id);
  const tail = 'q'.repeat(8192);
  process.say(success(last.request_id, { output: tail, total_bytes: 9046, truncated: true }));
  const { update } = await heard.until('background', (e) => e.update.kind === 'output' && e.update.text === tail);
  assert.ok(update.kind === 'output' && update.sourceTruncated && update.capture === 'terminal');
  const others = heard.of('background').flatMap((e) => (e.update.kind === 'output' && e.update !== update ? [e.update.capture] : []));
  assert.ok(others.every((capture) => capture !== 'terminal'));
});

test('a quiet search is interrupted only alone, and confirmed only by a matching answer', async () => {
  const played = play(launch('project'));
  const { process, session, heard, clock } = played;
  const root = { pid: 42, created: 1n };
  let tree: 'unavailable' | 'worker' | 'none' = 'unavailable';
  process.descendants = () => {
    if (tree === 'unavailable') throw new Error('unavailable');
    return tree === 'worker' ? [root] : [];
  };
  let confirmed = false;
  const request = (current: boolean): void =>
    session.interruptQuietSearch({
      tool: 'search',
      check: (step) => {
        confirmed ||= step === 'confirmed';
        return current;
      },
    });
  await registered(played);
  for (const mode of ['confirmed', 'resumed', 'queued', 'no receipt', 'finished normally', 'stopped manually']) {
    confirmed = false;
    session.send({ text: 'find docs' });
    await process.read();
    process.say({ type: 'user', isReplay: true, message: { content: 'find docs' } }, tool('WebSearch', {}, 'search'));
    await heard.until('tool', (e) => e.name === 'WebSearch');
    if (mode === 'confirmed') {
      for (const [phase, current] of [
        ['unavailable', true],
        ['worker', true],
        ['none', false],
      ] as const) {
        tree = phase;
        request(current);
        session.contextUsage();
        assert.equal((await process.read()).request.subtype, 'get_context_usage', phase);
      }
    }
    request(true);
    const line = await process.read();
    assert.equal(line.request.subtype, 'interrupt');
    if (mode === 'confirmed') {
      await clock.advance(6_000);
      assert.ok(!process.killed, 'a search that does not answer does not end the session');
    }
    assert.ok(!confirmed);
    if (mode !== 'no receipt') process.say(success(line.request_id, { still_queued: mode === 'queued' ? ['sent while busy'] : [] }));
    if (mode === 'resumed') {
      process.say({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'working again' } } });
    }
    if (mode === 'stopped manually') {
      session.interrupt();
      const manual = await process.read();
      assert.equal(manual.request.subtype, 'interrupt');
      assert.notEqual(manual.request_id, line.request_id);
    }
    if (mode === 'finished normally') process.say(result());
    else {
      process.say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'search', is_error: true, content: 'interrupted' }] } });
      process.say(result({ subtype: 'error_during_execution', terminal_reason: 'aborted_tools', is_error: true }));
    }
    await heard.until('done');
    assert.equal(confirmed, mode === 'confirmed', mode);
  }
});

test('the cache lifetime starts when the request is sent, and is dropped when that is unknown', async () => {
  const { process, session, heard, clock } = play(launch('chat'));
  session.send({ text: 'hello' });
  await process.read();
  const sent = clock.unix();
  await clock.advance(150);
  process.say(system('status', { status: 'requesting' }));
  await clock.advance(150);
  const usage = { cache_creation: { ephemeral_5m_input_tokens: 10 } };
  process.say({ type: 'stream_event', event: { type: 'message_start' }, parent_tool_use_id: null }, result({ usage }));
  assert.equal((await heard.until('cacheWarm')).startedMs, sent);
  await heard.until('done');
  // The same turn with no start of a message seen: no expiry can be trusted.
  session.send({ text: 'again' });
  await process.read();
  process.say(result({ usage }));
  await heard.until('done');
  assert.equal(heard.of('cacheWarm').length, 1);
});

// --------------------------------------------------------------------------------------------------------- lines and endings

test('a line that is no JSON is told and the turn goes on; a huge one is read whole', async () => {
  const { process, session, heard } = play(launch('chat'));
  session.send({ text: 'go' });
  await process.read();
  process.say('  ', `not json ${'x'.repeat(500)}`);
  const error = await heard.until('error');
  assert.equal(error.fatal, false);
  assert.ok(error.message.startsWith('Unexpected output from Claude Code: not json') && error.message.length < 260);
  const big = 'y'.repeat(6 * 1024 * 1024);
  process.say({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', delta: { type: 'text_delta', text: big } } });
  assert.equal((await heard.until('text')).text.length, big.length);
  process.say(result());
  assert.ok((await heard.until('done')).ok);
});

test('a process that dies mid-reply says its code and last words, once, and nothing after', async () => {
  const { process, session, heard } = play(launch('chat'));
  session.send({ text: 'go' });
  await process.read();
  process.ending = { code: '3', stderr: 'out of memory' };
  process.exit();
  assert.deepEqual(await heard.until('error'), { type: 'error', message: 'Claude Code stopped (exit 3). out of memory', fatal: true });
  assert.ok((await heard.until('writerExit')).confirmed);
  await settle();
  process.say(result());
  const late = session.answer('x', true);
  session.send({ text: 'anyone there?' });
  await settle();
  assert.deepEqual(heard.rest(), [], 'a late line or command finds nobody');
  assert.equal(await late.value, undefined);
});

test('a CLI that cannot start is a fatal error, and what waited for it is dropped', async () => {
  const [clock, heard] = [heldClock(), new Heard()];
  const refuse = async (): Promise<never> => {
    throw new Error('no such file');
  };
  const session = startClaude(options(new FakeProcess(), clock, launch('chat'), { spawn: refuse }), heard.sink);
  const early = session.answer('x', true);
  assert.deepEqual(await heard.until('error'), { type: 'error', message: 'Claude Code could not start: no such file', fatal: true });
  assert.ok((await heard.until('writerExit')).confirmed);
  assert.equal(await early.value, undefined);
  assert.equal(await session.answer('y', true).value, undefined);
});

test('a start refused with a key says only the key, which the screen has words for', async () => {
  const heard = new Heard();
  const refuse = async (): Promise<never> => {
    throw new Fail('error.notConnected');
  };
  startClaude(options(new FakeProcess(), heldClock(), launch('chat'), { spawn: refuse }), heard.sink);
  assert.deepEqual(await heard.until('error'), { type: 'error', message: 'error.notConnected', fatal: true });
});

test('what is sent while the process starts goes in order once it runs', async () => {
  const [process, clock, heard] = [new FakeProcess(), heldClock(), new Heard()];
  let started: (process: FakeProcess) => void = () => {};
  const spawn = (): Promise<FakeProcess> => new Promise((resolve) => (started = resolve));
  const session = startClaude(options(process, clock, launch('chat'), { spawn }), heard.sink);
  session.send({ text: 'first' });
  session.contextUsage();
  await settle();
  started(process);
  assert.equal((await process.read()).message.content, 'first');
  assert.equal((await process.read()).request.subtype, 'get_context_usage');
});

test('a write that never ends is given up after thirty seconds and ends the process', async () => {
  const { process, session, heard, clock } = play(launch('chat'));
  process.stdin.write = () => (process.killed ? Promise.reject(new WriteError(false)) : new Promise(() => {}));
  session.send({ text: 'go' });
  await clock.advance(29_999);
  assert.ok(!process.killed);
  await clock.advance(1);
  assert.ok(process.killed);
  assert.ok((await heard.until('error')).fatal);
  assert.ok(new WriteError(true).torn);
});

// ----------------------------------------------------------------------------------------------------------- Faber's own hook

const HOOK = { subtype: 'initialize', hooks: { PreToolUse: [{ matcher: 'Bash|PowerShell', hookCallbackIds: ['faber-room'] }], PostToolUse: [{ matcher: 'Bash|PowerShell', hookCallbackIds: ['faber-test-runs'] }] } };
test("only a project's own sessions register Faber's hook, before the turn and once", async () => {
  for (const permissions of ['ask', 'acceptEdits', 'plan', 'auto', 'isolated', 'dontAsk'] as const) {
    const starts = [
      [launch('chat', { permissions }), false],
      [launch('project', { permissions }), true],
      [launch('project', { permissions, helper: 'is' }), true],
      [launch('project', { permissions, instructions: 'Route.' }), false],
      [launch('project', { permissions, helper: 'aside' }), false],
    ] as const;
    for (const [start, hooked] of starts) {
      const { process, session, args } = play(start);
      session.send({ text: 'hi' });
      const first = await process.read();
      if (hooked) assert.deepEqual(first.request, HOOK);
      assert.equal((hooked ? await process.read() : first).type, 'user', `${permissions} ${start.helper}`);
      const settings = JSON.parse(after(args(), '--settings') ?? '{}');
      assert.ok(!('hooks' in settings), 'no hook travels in the settings');
      if (permissions !== 'dontAsk') assert.equal(settings.disableAllHooks, true);
    }
  }
});

test('a long passing test run reaches the agent short; one that cannot be answered ends the session', async () => {
  const entries = fixture('claude', 'test-run-hook');
  const hook = entries.find((e) => e.msg.request?.subtype === 'hook_callback')?.msg;
  const start = launch('project', { permissions: 'dontAsk' });
  const asked: unknown[] = [];
  const shorten = async (command: string, output: string, folder: string): Promise<string> => {
    asked.push([command, output, folder]);
    return 'cargo test passed: 62 passed, 0 failed, 1 ignored';
  };
  const { process } = await drive(start, entries, 'Run the tests.', isDone, { shorten });
  assert.deepEqual(process.mismatches, []);
  const { input } = hook.request;
  assert.deepEqual(asked, [[input.tool_input.command, input.tool_response.stdout, 'C:/work']], "the conversation's folder, not the one it names");
  const replaced = answers(process).find((m) => m.response.request_id === 'hook-1')?.response.response;
  assert.deepEqual(Object.keys(replaced), ['hookSpecificOutput'], 'it decides nothing');
  assert.equal(replaced.hookSpecificOutput.updatedToolOutput.stdout, 'cargo test passed: 62 passed, 0 failed, 1 ignored');

  const stuck = play(start, entries, { shorten });
  stuck.process.refuseWords = 'hookSpecificOutput';
  stuck.session.send({ text: 'Run the tests.' });
  assert.ok((await stuck.heard.until('error')).fatal);
  assert.deepEqual(stuck.heard.of('done'), []);
});

test('a command that waits for room holds neither a stop nor the end of the session', async () => {
  const asked: string[] = [];
  let go = (): void => {};
  const room = (command: string): Promise<void> => new Promise((done) => (asked.push(command), (go = done)));
  const played = play(launch('project', { permissions: 'dontAsk' }), undefined, { room });
  const { process, session, heard } = played;
  session.send({ text: 'Run the tests.' });
  await registered(played);
  await process.read();
  const input = { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'cargo test' } };
  process.say({ type: 'control_request', request_id: 'room-1', request: { subtype: 'hook_callback', callback_id: 'faber-room', input } });
  await settle();
  assert.deepEqual([asked, process.unread], [['cargo test'], 0], 'asked, and not answered yet');
  session.interrupt();
  assert.equal((await process.read()).request.subtype, 'interrupt', 'the stop goes out while the command waits');
  process.say(result({ subtype: 'interrupted', is_error: true }));
  await heard.until('done');
  process.exit();
  go();
  await settle();
  assert.equal(process.unread, 0, 'nothing is written to a session that ended');
});

// ------------------------------------------------------------------------------------------------------------------- the start

test("a reviewer's process gets the lean variables on itself, never in the settings", async () => {
  let env: Readonly<Record<string, string>> = {};
  const process = new FakeProcess();
  const spawn = async (_bin: string, _args: readonly string[], _cwd: string, given: Readonly<Record<string, string>>): Promise<FakeProcess> => {
    env = given;
    return process;
  };
  const own = { ...world, env: (name: string) => (name === 'SLASH_COMMAND_TOOL_CHAR_BUDGET' ? '9' : undefined) };
  const session: Session = startClaude(
    options(process, heldClock(), launch('project', { helper: 'reviewer', permissions: 'plan', tools: NO_TOOLS }), { spawn, world: own }),
    () => {},
  );
  await process.read();
  session.close();
  assert.deepEqual(env, { CLAUDE_CODE_DISABLE_WORKFLOWS: '1', CLAUDE_CODE_PROMPT_CACHE_TTL: '5m' });
});
