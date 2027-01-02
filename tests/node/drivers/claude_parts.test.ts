import assert from 'node:assert/strict';
import { PassThrough, Writable } from 'node:stream';
import { test } from 'node:test';
import type { ProcessProgram, ProcessTree } from '../../../src/native/types.ts';
import { Apps } from '../../../src/drivers/claude/apps.ts';
import { Background } from '../../../src/drivers/claude/background.ts';
import { answer, initialize } from '../../../src/drivers/claude/test_runs.ts';
import { startClaude } from '../../../src/drivers/claude/session.ts';
import { Writers } from '../../../src/drivers/claude/writers.ts';
import { type AppAnswer, type AppRequest, oneshot } from '../../../src/drivers/contract.ts';
import { type Child, driverProcess } from '../../../src/drivers/native_process.ts';
import { type DriverProcess, WriteError } from '../../../src/drivers/process.ts';
import { launch, options } from './claude_support.ts';
import { FakeProcess, fixtureText, heldClock, type Loose, settle } from './replay.ts';

// ------------------------------------------------------------------------------------------- subagents left in the background

const started = (run: string, background: boolean, kind: string): Loose => ({
  type: 'system',
  subtype: 'task_started',
  run_id: run,
  is_backgrounded: background,
  task_type: kind,
  parent_tool_use_id: null,
});
const result = (run?: string): Loose => ({
  type: 'result',
  parent_tool_use_id: null,
  origin: run === undefined ? null : { kind: 'task-notification', runId: run },
});
const notice = (run: string): Loose => ({ type: 'system', subtype: 'task_notification', run_id: run, status: 'completed', parent_tool_use_id: null });
const requesting: Loose = { type: 'system', subtype: 'status', status: 'requesting', parent_tool_use_id: null };

test('only background agents of the main agent keep a reply open', () => {
  const b = new Background();
  b.endsReply(started('fg', false, 'local_agent'), false);
  b.endsReply(started('sh', true, 'local_bash'), false);
  b.endsReply({ ...started('deep', true, 'local_agent'), parent_tool_use_id: 'toolu_1' }, false);
  assert.ok(b.endsReply(result(), false));
});

test('the reply ends when every background agent had its turn, or at once when stopped', () => {
  const b = new Background();
  assert.ok(!b.owes);
  b.endsReply(started('a', true, 'local_agent'), false);
  b.endsReply(started('b', true, 'local_agent'), false);
  assert.ok(b.owes);
  assert.deepEqual([b.endsReply(result(), false), b.endsReply(result('a'), false), b.endsReply(result('b'), false)], [false, false, true]);
  assert.ok(!b.owes);
  b.endsReply(started('c', true, 'local_agent'), false);
  assert.ok(b.endsReply(result(), true), 'an interrupt does not wait for what is still out');
  assert.ok(b.endsReply(result(), false), 'and leaves nothing owed for the next reply');
});

test('a notice during the last request still waits for its own turn', () => {
  const b = new Background();
  for (const msg of [started('a', true, 'local_agent'), started('b', true, 'local_agent'), requesting, notice('a'), notice('b')]) b.endsReply(msg, false);
  assert.deepEqual([b.endsReply(result(), false), b.endsReply(result('a'), false)], [false, false]);
  b.endsReply(requesting, false);
  assert.ok(b.endsReply(result('b'), false));
});

test('a notice folded into the turn in progress owes nothing', () => {
  const b = new Background();
  b.endsReply(started('a', true, 'local_agent'), false);
  b.endsReply(notice('a'), false);
  assert.ok(b.owes, 'its notice may still get a turn of its own');
  b.endsReply(requesting, false);
  assert.ok(!b.owes, 'the next request carried its notice');
  assert.ok(b.endsReply(result(), false));
  b.endsReply(notice('gone'), false);
  b.endsReply(requesting, false);
  assert.ok(!b.owes);
});

// ---------------------------------------------------------------------------------------------------------- who still writes

const call = (id: string, name: string, background: boolean): Loose => ({
  type: 'assistant',
  message: { content: [{ type: 'tool_use', id, name, input: { run_in_background: background } }] },
});
const returned = (id: string): Loose => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id }] } });
const state = (writers: Writers): [readonly string[], boolean] => {
  const event = writers.snapshot();
  return event.type === 'writers' ? [event.active, event.unknown] : assert.fail();
};

test('commands count before they start and after the main reply ends', () => {
  for (const shell of ['Bash', 'PowerShell']) {
    const writers = new Writers();
    writers.observe(call('shell', shell, true));
    assert.ok(writers.busy, 'a writer is reserved before execution');
    writers.observe(returned('shell'));
    writers.observe(result());
    assert.ok(writers.busy, 'a late start notice leaves no idle gap');
    writers.observe({ ...started('command', true, 'local_bash'), tool_use_id: 'shell' });
    assert.deepEqual(state(writers), [['task:command'], false]);
    writers.observe({ type: 'system', subtype: 'task_notification', task_id: 'command', status: 'running' });
    assert.ok(writers.busy, 'progress never proves completion');
    writers.observe({ type: 'system', subtype: 'task_notification', task_id: 'command', status: 'completed' });
    assert.ok(!writers.busy);
    writers.observe(call('own', shell, false));
    assert.ok(writers.busy);
    writers.observe(returned('own'));
    assert.ok(!writers.busy);
  }
});

test('a command goes by the task id its row has, and ends by either id', () => {
  const run = '0mwckdxks-b42113e4';
  const start = (kind: string): Loose => ({ ...started(run, true, kind), task_id: 'b41x7wiwt', tool_use_id: 'call' });
  const agent = new Writers();
  agent.observe(start('local_agent'));
  assert.deepEqual(state(agent)[0], [`task:${run}`], 'an agent keeps its run id');
  const ended = { type: 'system', subtype: 'task_notification', status: 'completed' };
  for (const end of [{ ...ended, run_id: run }, { ...ended, task_id: 'b41x7wiwt' }, result(run)]) {
    const writers = new Writers();
    writers.observe(start('local_bash'));
    assert.deepEqual(state(writers)[0], ['task:b41x7wiwt']);
    writers.observe(end);
    assert.ok(!writers.busy, JSON.stringify(end));
  }
});

test('a stop is unknown until the writers end, and a crash never says they did', () => {
  const stopped = new Writers();
  stopped.observe(started('helper', true, 'local_agent'));
  stopped.interrupt();
  stopped.observe(result());
  assert.equal(state(stopped)[1], true);
  stopped.observe(result('helper'));
  assert.deepEqual(state(stopped), [[], false]);

  const crashed = new Writers();
  crashed.observe({ ...call('nested', 'Bash', false), parent_tool_use_id: 'helper' });
  assert.ok(crashed.busy, 'a nested writer counts');
  crashed.lost(false);
  crashed.observe(returned('nested'));
  assert.deepEqual(state(crashed), [[], true]);
  assert.ok(crashed.busy);

  const closed = new Writers();
  closed.observe(started('command', true, 'local_bash'));
  closed.shutdown(false, false);
  assert.deepEqual(state(closed), [['task:command'], true]);
  closed.shutdown(true, false);
  assert.deepEqual(state(closed), [[], false]);
});

test("the system's own list counts a hook nobody reported, and clears after its last process", () => {
  const writers = new Writers();
  writers.observeTree([{ pid: 99, created: 100n }]);
  assert.deepEqual(state(writers), [['process-tree:99'], true]);
  writers.observe(result());
  assert.ok(writers.busy, "the result says nothing about a hook's process");
  writers.observeTree(undefined);
  assert.ok(writers.busy, 'a list that failed is never "none"');
  writers.observeTree([]);
  assert.ok(!writers.busy);
});

// ------------------------------------------------------------------------------------------------------------------ MCP Apps

const used = (id: string, name: string): Loose => ({ type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'tool_use', id, name, input: {} }] } });
const done = (id: string): Loose => ({
  type: 'user',
  parent_tool_use_id: null,
  message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'one' }] },
  tool_use_result: { content: [{ type: 'text', text: 'one' }], structuredContent: { n: 1 } },
});
const answered = (id: string, response: unknown): Loose => ({ type: 'control_response', response: { subtype: 'success', request_id: id, response } });
const refused = (id: string): Loose => ({ type: 'control_response', response: { subtype: 'error', request_id: id, error: 'busy' } });
const listed = (...tools: readonly unknown[]): unknown => ({ mcpServers: [{ name: 'own-maps', tools }] });
const drawn = { name: 'show', _meta: { ui: { resourceUri: 'ui://maps/show' } } };

test('a result of a tool with an app comes back whole even when the list is late', () => {
  const apps = new Apps(true);
  assert.deepEqual(apps.observe(used('1', 'mcp__own-maps__show')), []);
  assert.ok(apps.wantsList);
  assert.equal((apps.listRequest('a') as Loose).request.subtype, 'mcp_status');
  assert.ok(!apps.wantsList, 'one list at a time');
  assert.deepEqual(apps.observe(done('1')), [], 'nothing is known yet');
  const app = { type: 'app', id: '1', server: 'own-maps', tool: 'show', uri: 'ui://maps/show' };
  assert.deepEqual(apps.answer(answered('a', listed(drawn, { name: 'plain' }))), [
    { ...app, result: { content: [{ type: 'text', text: 'one' }], structuredContent: { n: 1 } } },
  ]);
  apps.observe(used('2', 'mcp__own-maps__plain'));
  assert.deepEqual(apps.observe(done('2')), []);
  assert.ok(apps.wantsList, 'a tool the list never named is asked about once');
  apps.listRequest('c');
  apps.answer(answered('c', { mcpServers: [] }));
  apps.observe(used('3', 'mcp__own-maps__plain'));
  assert.ok(!apps.wantsList);
});

test('a refused list is asked again a few times and never reads as no app', () => {
  const apps = new Apps(true);
  apps.observe(used('1', 'mcp__own-maps__show'));
  apps.observe(done('1'));
  const refuse = (id: string): void => {
    assert.ok(apps.wantsList, id);
    apps.listRequest(id);
    assert.deepEqual(apps.answer(refused(id)), []);
  };
  ['a', 'b'].forEach(refuse);
  apps.listRequest('c');
  assert.equal(apps.answer(answered('c', listed(drawn)))?.length, 1);
  apps.observe(used('2', 'mcp__own-maps__other'));
  ['d', 'e', 'f'].forEach(refuse);
  assert.ok(!apps.wantsList, 'the tries are limited');
  apps.observe(used('3', 'mcp__own-maps__other'));
  assert.ok(apps.wantsList, 'another call tries again');
});

test("the host's requests use the CLI's own names, and an unchecked tool never runs", async () => {
  const ask = (apps: Apps, id: string, request: AppRequest): [Loose, Promise<AppAnswer | undefined>] => {
    const [reply, { value }] = oneshot<AppAnswer>();
    return [apps.request(id, request, reply), value];
  };
  const add: AppRequest = { kind: 'call', server: 'My Server', tool: 'add', arguments: { a: 1 } };
  const [none, off] = ask(new Apps(false), 'a', { kind: 'tools', server: 'own-maps' });
  assert.equal(none, undefined);
  assert.ok('error' in ((await off) ?? {}), 'nothing was sent, and it says so');

  const apps = new Apps(true);
  apps.learn({ type: 'system', subtype: 'init', capabilities: ['mcp_read_resource_v1'] });
  const [unsent, unchecked] = ask(apps, 'w', add);
  assert.equal(unsent, undefined);
  assert.match(((await unchecked) as { error: string }).error, /^The tool did not run/);
  apps.learn({ type: 'system', subtype: 'init', capabilities: ['mcp_call_check_permissions_v1'] });
  const [line, value] = ask(apps, 'x', add);
  assert.deepEqual([line.request.tool, line.request.server, line.request.check_permissions], ['mcp__My_Server__add', 'My Server', true]);
  assert.equal(apps.answer(answered('y', {})), undefined);
  apps.answer(answered('x', { content: [] }));
  assert.deepEqual(await value, { ok: { content: [] } });
});

// -------------------------------------------------------------------------------------------------- the hook on test commands

const NOTICE = 'Shell cwd was reset';
const ran = (stdout: string, more: Loose = {}): Loose => ({ stdout, stderr: NOTICE, interrupted: false, isImage: false, ...more });
const callback = (tool: string, command: string, response: unknown, more: Loose = {}, event = 'PostToolUse'): Loose => ({
  subtype: 'hook_callback',
  callback_id: 'faber-test-runs',
  input: { hook_event_name: event, tool_name: tool, tool_input: { command }, tool_response: response, cwd: 'C:\\elsewhere' },
  ...more,
});

test('a passing run is replaced by its short form, and the rest of the result keeps its shape', async () => {
  assert.deepEqual((initialize() as Loose).request.hooks, {
    PreToolUse: [{ matcher: 'Bash|PowerShell', hookCallbackIds: ['faber-room'] }],
    PostToolUse: [{ matcher: 'Bash|PowerShell', hookCallbackIds: ['faber-test-runs'] }],
  });
  const output = fixtureText('check-output/cargo-run-pass.txt');
  for (const tool of ['Bash', 'PowerShell']) {
    const replaced = (await answer(callback(tool, 'cargo test', ran(output)), async () => 'short')) as Loose;
    assert.deepEqual(replaced, { hookSpecificOutput: { hookEventName: 'PostToolUse', updatedToolOutput: ran('short') } });
  }
});

test('anything else keeps its output, unread', async () => {
  const pass = 'test result: ok. 1 passed';
  const cases: [string, Loose][] = [
    ['another tool', callback('Read', 'cargo test', ran(pass))],
    ['no output field', callback('Bash', 'cargo test', { interrupted: false })],
    ['interrupted', callback('Bash', 'cargo test', ran(pass, { interrupted: true }))],
    ['an image', callback('Bash', 'cargo test', ran(pass, { isImage: true }))],
    ['in the background', callback('Bash', 'cargo test', ran(pass, { backgroundTaskId: 'b1' }))],
    ['a code read as no error', callback('Bash', 'cargo test', ran(pass, { returnCodeInterpretation: 'No matches found' }))],
    ['another callback', callback('Bash', 'cargo test', ran(pass), { callback_id: 'someone-else' })],
    ['a failure event', callback('Bash', 'cargo test', ran(pass), {}, 'PostToolUseFailure')],
  ];
  const unread = async (): Promise<string> => assert.fail('the output must not be read');
  for (const [name, request] of cases) assert.deepEqual(await answer(request, unread), {}, name);
  const plain = callback('Bash', 'cargo test', ran(pass));
  assert.deepEqual(await answer(plain, async () => undefined), {}, 'nothing to shorten');
  const fail = async (): Promise<string> => {
    throw new Error('the disk is full');
  };
  assert.deepEqual(await answer(plain, fail), {}, 'a log that could not be written changes nothing');
});

test('a command waits for room, and the answer decides nothing', async () => {
  const asked: string[] = [];
  let go = (): void => {};
  const room = (command: string): Promise<void> => new Promise((done) => (asked.push(command), (go = done)));
  const unread = async (): Promise<string> => assert.fail('nothing ran yet');
  const before = callback('Bash', 'cargo test', undefined, { callback_id: 'faber-room' }, 'PreToolUse');
  let over = false;
  const answered = answer(before, unread, room).finally(() => (over = true));
  await new Promise(setImmediate);
  assert.deepEqual([asked, over], [['cargo test'], false]);
  go();
  assert.deepEqual(await answered, {});
  assert.deepEqual(await answer(before, unread, async () => Promise.reject(new Error('no memory reading'))), {}, 'a broken look holds nothing');
  assert.deepEqual(await answer(before, unread), {});
});

// ------------------------------------------------------------------------------------------------------- a real child's streams

const child = (stdin: Writable, finished: () => boolean): Child & { readonly stdout: PassThrough; readonly stderr: PassThrough; readonly told: string[] } => {
  const told: string[] = [];
  const say = (word: string) => (): void => void told.push(word);
  const finish = async (): Promise<boolean> => {
    told.push('finish');
    return finished();
  };
  return {
    told,
    stdin,
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    exited: Promise.resolve(3),
    tree: { descendants: () => [{ pid: 9, created: 1n }], terminate: say('terminate'), finish } as Partial<ProcessTree> as ProcessTree,
    kill: say('kill'),
    close: say('close'),
  };
};

test('the session pauses and resumes a full output queue', async () => {
  const native = child(new PassThrough(), () => true);
  const spawn = async () => driverProcess(native);
  const session = startClaude(options(new FakeProcess(), heldClock(), launch('chat'), { spawn }), () => {});
  await settle();
  native.stdout.write(`{}\n${' '.repeat(524_288)}\n`);
  assert.ok(native.stdout.isPaused());
  await settle();
  assert.ok(!native.stdout.isPaused());
  session.close();
  await settle();
});

test("a child's chunks become lines, and its end comes once after the last of them", async () => {
  const input = new PassThrough();
  const native = child(input, () => true);
  const process = driverProcess(native);
  const heard: string[] = [];
  process.onLine((line) => heard.push(line));
  process.onExit(() => heard.push('END'));
  await process.stdin.write('hello\n');
  assert.equal(String(input.read()), 'hello\n');
  native.stdout.write('{"a":');
  await settle();
  assert.deepEqual(heard, [], 'half a line is no line');
  native.stdout.write('1}\nlast');
  native.stderr.write(`${'e'.repeat(3_000)}why`);
  native.stdout.end();
  await settle();
  assert.deepEqual(heard, ['{"a":1}', 'last', 'END']);
  const { code, stderr } = await process.ended();
  assert.deepEqual([code, stderr.length, stderr.endsWith('why')], ['3', 2_000, true]);
});

const systemConsole = `${process.env['SystemRoot']}\\System32\\conhost.exe`;
const consoleChild = (descendants: ProcessTree['descendants']): ReturnType<typeof child> => {
  const plain = child(new PassThrough(), () => true);
  return { ...plain, tree: { ...plain.tree, root: { pid: 1, created: 1n }, descendants } };
};
const host = { pid: 2, created: 1n };
const listedHost = { parent: 1, path: systemConsole, searchServer: false, matches: true };
const windowsOnly = { skip: process.platform !== 'win32' };

test('what a CLI starts gives way once, soon after it spoke or was told something, and a silent one is not looked at', async () => {
  const clock = heldClock();
  let there = [{ pid: 9, created: 1n }];
  let looks = 0;
  const native = consoleChild(() => (looks++, there));
  const lowered: number[] = [];
  const cli = driverProcess(native, undefined, clock, undefined, ({ pid }) => void lowered.push(pid));
  cli.onExit(() => {});
  await clock.advance(60_000);
  assert.equal(looks, 0);
  await cli.stdin.write('go\n');
  await clock.advance(1_000);
  assert.deepEqual([lowered, looks], [[9], 1]);
  there = [...there, { pid: 10, created: 2n }];
  await clock.advance(4_000);
  assert.deepEqual([lowered, looks], [[9, 10], 2], 'a command a question held back');
  await clock.advance(60_000);
  assert.equal(looks, 2);
  // Windows gives the number of one that ended to another program.
  there = [{ pid: 9, created: 3n }];
  native.stdout.write('{}\n{}\n');
  await settle();
  await clock.advance(1_000);
  assert.deepEqual([lowered, looks], [[9, 10, 9], 4], 'the first words also look for its console');
  native.stdout.end('{}\n');
  await settle();
  await clock.advance(60_000);
  assert.equal(looks, 4, 'nothing is looked for after its end');
});

test('the console Windows gives the CLI is no work of its own; another program under its name is', async () => {
  const [job, fake] = [{ pid: 3, created: 1n }, { pid: 4, created: 1n }];
  const cli = driverProcess(consoleChild(() => [host, job, fake]), async ({ pid }) => {
    if (pid === job.pid) return { ...listedHost, path: 'C:\\tools\\node.exe', matches: false };
    return { ...listedHost, parent: pid === fake.pid ? job.pid : 1 };
  });
  assert.deepEqual(cli.descendants?.(), [host, job, fake], 'until its name is known it counts');
  await settle();
  assert.deepEqual(cli.descendants?.(), process.platform === 'win32' ? [job, fake] : [host, job, fake]);
});

test('the console has its name before anybody asks, and a process missing from the list is asked for again', async () => {
  const late = { pid: 3, created: 1n };
  let calls = 0;
  const native = consoleChild(() => (calls > 0 ? [host, late] : [host]));
  const cli = driverProcess(native, async () => (++calls === 1 || calls > 3 ? listedHost : null));
  cli.onLine(() => {});
  cli.onExit(() => {});
  native.stdout.write('hello\n');
  await settle();
  if (process.platform !== 'win32') return assert.equal(calls, 0, 'only Windows gives one');
  assert.equal(calls, 1, 'asked for as the CLI first speaks');
  assert.deepEqual(cli.descendants?.(), [late]);
  await cli.named?.();
  assert.deepEqual(cli.descendants?.(), [late], 'the list did not have it');
  await cli.named?.();
  assert.deepEqual(cli.descendants?.(), []);
});

test('a direct child called conhost counts unless its own path identifies the Windows console', windowsOnly, async () => {
  for (const path of [null, '', 'C:\\tools\\conhost.exe', 'C:\\tools\\System32\\conhost.exe']) {
    const cli = driverProcess(consoleChild(() => [host]), async ({ pid }) => {
      if (pid !== host.pid) return listedHost;
      return path === null ? null : { ...listedHost, path, matches: false };
    });
    await cli.named?.();
    assert.deepEqual(cli.descendants?.(), [host], JSON.stringify(path));
  }
});

test('only the owned console identity is queried', windowsOnly, async () => {
  const asked: ProcessTree['root'][] = [];
  const cli = driverProcess(consoleChild(() => [host]), async (one) => {
    asked.push(one);
    return one.pid === host.pid && one.created === host.created ? listedHost : null;
  });
  await cli.named?.();
  assert.deepEqual(asked, [host]);
  assert.deepEqual(cli.descendants?.(), []);
});

test('an unverified console is checked again', windowsOnly, async () => {
  let readable = false;
  const cli = driverProcess(consoleChild(() => [host]), async () => (readable ? listedHost : null));
  await cli.named?.();
  assert.deepEqual(cli.descendants?.(), [host]);
  await settle();
  readable = true;
  await cli.named?.();
  assert.deepEqual(cli.descendants?.(), []);
});

test('child churn shares the pending console lookup', windowsOnly, async () => {
  const path = Promise.withResolvers<ProcessProgram>();
  let extra = true;
  let calls = 0;
  const cli = driverProcess(consoleChild(() => extra ? [host, { pid: 3, created: 1n }] : [host]), () => {
    calls++;
    return path.promise;
  });
  cli.descendants?.();
  await settle();
  extra = false;
  const naming = cli.named?.();
  path.resolve(listedHost);
  await naming;
  assert.equal(calls, 1);
  assert.deepEqual(cli.descendants?.(), []);
});

test('a stalled lookup expires or is dropped immediately when the PID is reused', windowsOnly, async () => {
  for (const replaced of [true, false]) {
    const clock = heldClock();
    const stalled = Promise.withResolvers<ProcessProgram | null>();
    let live = host;
    let calls = 0;
    const cli = driverProcess(consoleChild(() => [live]), async () => (++calls === 1 ? stalled.promise : listedHost), clock);
    cli.descendants?.();
    if (replaced) live = { pid: host.pid, created: 2n };
    else await clock.advance(1_000);
    let ready = false;
    void cli.named?.().then(() => { ready = true; });
    await settle();
    assert.ok(ready);
    if (replaced) {
      assert.deepEqual(cli.descendants?.(), []);
      stalled.resolve({ ...listedHost, path: 'C:\\tools\\node.exe', matches: false });
    } else {
      assert.deepEqual(cli.descendants?.(), [host]);
      assert.equal(calls, 1, 'the timeout releases callers without duplicating the lookup');
      stalled.resolve(null);
    }
    await settle();
    assert.equal(calls, 2);
    assert.deepEqual(cli.descendants?.(), []);
  }
});

test('two CLI trees share one program lookup slot', windowsOnly, async () => {
  const name = Promise.withResolvers<ProcessProgram>();
  let calls = 0;
  const lookup = () => ++calls === 1 ? name.promise : Promise.resolve(listedHost);
  const first = driverProcess(consoleChild(() => [host]), lookup);
  const second = driverProcess(consoleChild(() => [{ pid: 3, created: 2n }]), lookup);
  const checked = [first.named?.(), second.named?.()];
  await settle();
  assert.equal(calls, 1);
  name.resolve(listedHost);
  await Promise.all(checked);
  assert.equal(calls, 2);
  assert.deepEqual(second.descendants?.(), []);
});

test('a stalled child cannot strand a queued console or lend it an expired deadline', windowsOnly, async () => {
  for (const stays of [true, false]) {
    const clock = heldClock();
    const slow = { pid: 3, created: 1n };
    const stalled = Promise.withResolvers<ProcessProgram>();
    const consoleName = Promise.withResolvers<ProcessProgram>();
    const asked: number[] = [];
    let members = [slow, host];
    const cli = driverProcess(consoleChild(() => members), ({ pid }) => {
      asked.push(pid);
      return pid === slow.pid ? stalled.promise : consoleName.promise;
    }, clock);
    cli.descendants?.();
    await clock.advance(999);
    assert.deepEqual(asked, [slow.pid]);
    if (stays) await clock.advance(1);
    else members = [host];
    let ready = false;
    const checked = cli.named?.().then(() => { ready = true; });
    await settle();
    assert.deepEqual(asked, [slow.pid, host.pid]);
    assert.equal(ready, false);
    consoleName.resolve(listedHost);
    await checked;
    assert.deepEqual(cli.descendants?.(), stays ? [slow] : []);
    stalled.resolve({ ...listedHost, matches: false });
    await settle();
    assert.deepEqual(asked, [slow.pid, host.pid]);
  }
});

test('timeouts share the running lookup until Windows answers', windowsOnly, async () => {
  const clock = heldClock();
  const pending = Promise.withResolvers<ProcessProgram>();
  let calls = 0;
  const cli = driverProcess(consoleChild(() => [host]), () => {
    calls++;
    return pending.promise;
  }, clock);
  for (let i = 0; i < 3; i++) {
    const checked = cli.named?.();
    await clock.advance(1_000);
    await checked;
    assert.deepEqual(cli.descendants?.(), [host]);
    assert.equal(calls, 1);
  }
  pending.resolve(listedHost);
  await settle();
  assert.deepEqual(cli.descendants?.(), []);
});

test('a pending list that missed the console is retried before naming finishes', windowsOnly, async () => {
  const first = Promise.withResolvers<null>();
  let calls = 0;
  const cli = driverProcess(consoleChild(() => [host]), async () => (++calls === 1 ? first.promise : { ...listedHost, path: systemConsole.toUpperCase() }));
  cli.descendants?.();
  const naming = cli.named?.();
  first.resolve(null);
  await naming;
  assert.equal(calls, 2);
  assert.deepEqual(cli.descendants?.(), []);
});

test('an unreadable image gets one retry before naming returns', windowsOnly, async () => {
  let calls = 0;
  const cli = driverProcess(consoleChild(() => [host]), async () => {
    if (++calls === 1) throw new Error('unavailable');
    return listedHost;
  });
  await cli.named?.();
  assert.equal(calls, 2);
  assert.deepEqual(cli.descendants?.(), []);
});

test('a matching name cannot prove a search server, and descendants still count', async () => {
  const below = { pid: 3, created: 1n };
  const counted = async (name: string): Promise<readonly number[] | undefined> => {
    const path = 'C:\\tools\\' + name;
    const cli = driverProcess(consoleChild(() => [host, below]), async ({ pid }, compare) => ({
      parent: pid === below.pid ? host.pid : 1, path, searchServer: false, matches: compare === path,
    }));
    cli.descendants?.();
    await settle();
    return cli.descendants?.()?.map(({ pid }) => pid);
  };
  assert.deepEqual(await counted('claude.exe'), [2, 3]);
  assert.deepEqual(await counted('codex.exe'), [2, 3]);
});

test('only a direct search server running the CLI image is idle', windowsOnly, async () => {
  const path = 'C:\\Tools\\Claude.exe';
  const below = { pid: 3, created: 1n };
  for (const cliPath of [path.toLowerCase(), 'C:\\other\\claude.exe', null]) {
    const cli = driverProcess(consoleChild(() => [host, below]), async ({ pid, created }, compare) => {
      if (pid === 1) return cliPath && created === 1n ? { parent: 9, path: cliPath, searchServer: false, matches: compare?.toLowerCase() === cliPath } : null;
      return { parent: pid === below.pid ? host.pid : 1, path, searchServer: true, matches: false };
    });
    await cli.named?.();
    assert.deepEqual(cli.descendants?.(), cliPath === path.toLowerCase() ? [below] : [host, below]);
  }
});

test('an interpreter needs the exact launch script to qualify a search', windowsOnly, async () => {
  const own = 'C:\\CLI folder\\cli.js';
  for (const image of ['node.exe', 'bun.exe', 'other.exe']) {
    for (const script of [undefined, own, 'C:\\other\\cli.js']) {
      const path = 'C:\\tools\\' + image;
      const cli = driverProcess(consoleChild(() => [host]), async (_one, compare, expected) => ({
        parent: 1, path, searchServer: expected === undefined || expected === own, matches: compare === path,
      }), heldClock(), script);
      await cli.named?.();
      assert.deepEqual(cli.descendants?.(), script === own && image !== 'other.exe' ? [] : [host]);
    }
  }
});

test('closing drops queued names before a late search answer can ask about the root', windowsOnly, async () => {
  const name = Promise.withResolvers<ProcessProgram>();
  const asked: number[] = [];
  const cli = driverProcess(consoleChild(() => [host, { pid: 3, created: 1n }]), ({ pid }) => {
    asked.push(pid);
    return name.promise;
  });
  const checked = cli.named?.();
  await settle();
  assert.ok(await cli.kill());
  name.resolve({ parent: 1, path: 'C:\\tools\\claude.exe', matches: false, searchServer: true });
  await checked;
  await settle();
  assert.deepEqual(asked, [host.pid]);
});

test('output that is no text ends the reading', async () => {
  const native = child(new PassThrough(), () => true);
  const process = driverProcess(native);
  const heard: string[] = [];
  process.onLine((line) => heard.push(line));
  process.onExit(() => heard.push('END'));
  native.stdout.write(Buffer.from([0xff, 0x0a]));
  native.stdout.write('late\n');
  await settle();
  assert.deepEqual(heard, ['END']);
});

test('a failed write says whether some of it went, and an end that was not confirmed can be tried again', async () => {
  const broken = new Writable({ write: (_chunk, _encoding, callback) => callback(new Error('EPIPE')) });
  let gone = false;
  const native = child(broken, () => gone);
  const process = driverProcess(native);
  const torn = (expected: boolean) => (error: unknown): boolean => error instanceof WriteError && error.torn === expected;
  await assert.rejects(process.stdin.write('a\n'), torn(true));
  await assert.rejects(process.stdin.write('b\n'), torn(false));
  assert.equal(await process.kill(), false);
  assert.equal(process.descendants?.().length, 1);
  assert.ok(!native.told.includes('close'), 'its job stays held while something may run');
  gone = true;
  assert.equal(await process.kill(), true);
  assert.deepEqual(process.descendants?.(), []);
  assert.deepEqual(native.told, ['terminate', 'kill', 'finish', 'terminate', 'kill', 'finish', 'close']);
  assert.equal(await process.kill(), true);
  assert.equal(native.told.length, 7);
});

test('a session shows the tree of its process, for the memory limits, from the moment it runs', async () => {
  const native = child(new PassThrough(), () => true);
  let run: (process: DriverProcess) => void = () => {};
  const spawn = (): Promise<DriverProcess> => new Promise((resolve) => (run = resolve));
  const session = startClaude(options(new FakeProcess(), heldClock(), launch('chat'), { spawn }), () => {});
  await settle();
  assert.equal(session.tree, undefined, 'nothing runs yet');
  run(driverProcess(native));
  await settle();
  assert.equal(session.tree, native.tree, 'the very tree the process runs in, not a copy');
  session.close();
});
