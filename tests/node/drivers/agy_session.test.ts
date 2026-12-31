// A session with a played `agy acp`: the start, the turns of the recordings, what a request may do, the stop and Faber's own
// tools over the relay. The process is played; the folders and the relay are real.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { basename, dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { type AgyOptions, BRIDGE_CLOSED, startAntigravity } from '../../../src/drivers/agy.ts';
import { environment } from '../../../src/drivers/agy/session.ts';
import { stepOf } from '../../../src/drivers/agy/steps.ts';
import type { ServerLaunch, Session } from '../../../src/drivers/contract.ts';
import type { EnvChanges, ProcessTree } from '../../../src/native/types.ts';
import { folder, NO_TOOLS, type Recorded, recording, server, words } from './agy_support.ts';
import { FakeProcess, Heard, heldClock, type HeldClock, type Loose, settle } from './replay.ts';

/** The files of a session go behind its last event. */
const removed = async (path: string): Promise<void> => {
  for (let tries = 0; existsSync(path); tries++) {
    assert.ok(tries < 200, `${path} is still there`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

interface Played {
  readonly process: FakeProcess;
  readonly heard: Heard;
  readonly clock: HeldClock;
  readonly session: Session;
  readonly data: string;
  readonly project: string;
  /** Each start: its arguments, folder and environment. */
  readonly starts: { readonly args: readonly string[]; readonly cwd: string; readonly env: EnvChanges }[];
}
const play = (t: TestContext, more: Partial<AgyOptions> = {}, servers: readonly ServerLaunch[] = []): Played => {
  const [process, heard, clock] = [new FakeProcess(), new Heard(), heldClock()];
  // Before the folders go: what a session still holds goes first.
  t.after(async () => {
    session.close();
    await settle();
  });
  const [data, project] = [folder(t), folder(t)];
  const starts: Played['starts'] = [];
  const opts: AgyOptions = {
    bin: 'fake-agy',
    cwd: project,
    data,
    effort: 'medium',
    permissions: 'ask',
    leads: false,
    skillsOff: [],
    ownConfig: false,
    bringsOwnConfig: async () => false,
    words,
    server,
    spawn: async (_bin, args, cwd, env) => {
      starts.push({ args, cwd, env });
      return process;
    },
    timers: clock,
    ...more,
  };
  const session = startAntigravity(opts, servers, heard.sink);
  return { process, heard, clock, session, data, project, starts };
};

/** The recorded answer to a request. */
const answerOf = (lines: readonly Recorded[], id: number): Loose =>
  lines.filter(({ dir }) => dir === 'stdout').map(({ msg }) => JSON.parse(msg)).find((msg) => msg.id === id && msg.method === undefined);
const plain = recording('plain');

const next = async (process: FakeProcess, method: string): Promise<Loose> => {
  const msg = await process.read();
  assert.equal(msg.method, method);
  return msg;
};
/** Answers the start up to the prompt; `opened` is the answer that names the session. */
const handshake = async ({ process }: Played, lines = plain, opened = answerOf(lines, 2)): Promise<Loose> => {
  const hello = await next(process, 'initialize');
  assert.ok(hello.params.clientCapabilities.elicitation.form);
  process.say(answerOf(lines, 1));
  const open = await process.read();
  process.say({ ...opened, id: open.id });
  return open;
};
const ready = async (played: Played, lines = plain, opened = answerOf(lines, 2)): Promise<Loose> => {
  const open = await handshake(played, lines, opened);
  const mode = await next(played.process, 'session/set_mode');
  assert.equal(mode.params.modeId, 'default');
  played.process.say({ id: mode.id, result: {} });
  return open;
};
const promptOf = (lines: readonly Recorded[]): string => lines.find(({ msg }) => msg?.method === 'session/prompt')?.msg.params.prompt[0].text;
/** Plays the turn of a recording: what the driver writes must be what was recorded. */
const turn = async ({ process }: Played, lines: readonly Recorded[]): Promise<void> => {
  let prompt: unknown;
  for (const { dir, msg } of lines) {
    if (dir === 'in' && msg.method === 'session/prompt') {
      const live = await next(process, 'session/prompt');
      assert.ok(live.params.prompt[0].text.endsWith(msg.params.prompt[0].text));
      assert.equal(live.params.sessionId, msg.params.sessionId);
      prompt = live.id;
    } else if (prompt === undefined) continue;
    else if (dir === 'in') assert.deepEqual(await process.read(), msg);
    else if (dir === 'stdout') {
      const said = JSON.parse(msg);
      process.say(said.id !== undefined && said.method === undefined ? { ...said, id: prompt } : said);
    }
  }
};
const recorded = async (t: TestContext, name: string, permissions: AgyOptions['permissions'], react?: (played: Played, card: Loose) => Promise<void>): Promise<Played> => {
  const played = play(t, { permissions });
  const lines = recording(name);
  played.session.send({ text: promptOf(lines) });
  await ready(played, lines);
  const playing = turn(played, lines);
  if (react) await react(played, await played.heard.until('permission'));
  await playing;
  await played.heard.until('done');
  return played;
};
const requesting = (id: string, name: string, kind: string, rawInput: Loose, options?: Loose[]): Loose => ({
  id,
  method: 'session/request_permission',
  params: {
    toolCall: { toolCallId: `call_${id}`, name, kind, rawInput, status: 'pending' },
    options: options ?? [
      { optionId: 'always', kind: 'allow_always' },
      { optionId: 'allow', kind: 'allow_once' },
      { optionId: 'deny', kind: 'reject_once' },
    ],
  },
});
const chosen = async (process: FakeProcess): Promise<string> => (await process.read()).result.outcome.optionId;

// ---------------------------------------------------------------------------------------------------------- recorded conversations

test('a recorded turn runs in a profile and a temp folder of its own, both without a key of the person', async (t) => {
  const played = await recorded(t, 'plain', 'ask');
  assert.equal(played.heard.text.trim(), 'pong');
  const [start] = played.starts;
  const root = join(played.data, 'antigravity');
  assert.deepEqual(start?.args, ['acp', '--gemini-dir', join(root, 'profile')]);
  assert.equal(start?.env.GEMINI_API_KEY, null);
  const temp = String(start?.env.TEMP);
  assert.ok(existsSync(temp) && dirname(temp) === join(root, 'tmp'), 'a temp folder of this process alone');
  played.session.close();
  assert.equal((await played.heard.until('writerExit')).confirmed, true);
  await removed(temp);
  assert.equal(played.heard.of('error').length, 0, 'a close is no failure');
});

test('tools run in Full access as they were recorded', async (t) => {
  // The engine decides each request with the mode of that moment: here it says yes.
  const { heard } = await recorded(t, 'tools', 'dontAsk', async ({ session }, card) => void session.answer(card.requestId, true));
  const ok = new Set(heard.of('toolResult').filter((result) => result.ok).map((result) => result.id));
  const names = heard.of('tool').filter((tool) => ok.has(tool.id)).map((tool) => tool.name);
  for (const name of ['Read', 'Write', 'Bash']) assert.ok(names.includes(name), name);
});

test('a card is answered as the person said, a refusal shows as one, and it is answered once', async (t) => {
  for (const [name, allow] of [['approval-allow', true], ['approval-deny', false]] as const) {
    const { heard, session } = await recorded(t, name, 'ask', async ({ session: live }, card) => {
      assert.equal(await live.answer(card.requestId, allow).value, 'delivered');
      assert.equal(await live.answer(card.requestId, allow).value, 'unknown');
    });
    const [result] = heard.of('toolResult');
    assert.deepEqual([result?.ok, result?.declined], [allow, !allow]);
    session.close();
  }
});

test('a question is asked in both modes and its answer goes back', async (t) => {
  for (const permissions of ['ask', 'dontAsk'] as const) {
    const { heard } = await recorded(t, 'question-elicitation', permissions, async ({ session }, card) => {
      assert.equal(card.tool, 'AskUserQuestion');
      assert.equal(await session.answer(card.requestId, true, { 'Which color do you prefer?': 'blue' }).value, 'delivered');
    });
    assert.equal(heard.text.trim(), 'blue');
  }
});

test('a saved conversation resumes, and another one in its place is refused before any prompt', async (t) => {
  const lines = recording('resume');
  const later = lines.slice(lines.findIndex(({ dir }) => dir === 'exit'));
  const native = answerOf(lines, 2).result.sessionId;
  const played = play(t, { resume: native, persona: 'PERSONA' });
  played.session.send({ text: promptOf(later) });
  const open = await ready(played, lines, answerOf(later, 3));
  assert.deepEqual([open.method, open.params.sessionId], ['session/resume', native]);
  await turn(played, later);
  await played.heard.until('done');
  assert.equal(played.heard.text.trim(), 'kiwi');

  const unknown = recording('resume-unknown');
  for (const opened of [answerOf(unknown, 4), { result: { sessionId: 'another' } }]) {
    const lost = play(t, { resume: native });
    lost.session.send({ text: 'try the saved conversation' });
    await handshake(lost, unknown, opened);
    assert.equal((await lost.heard.until('error')).message, 'error.sessionLost');
    assert.ok((await lost.heard.until('writerExit')).confirmed && lost.process.killed);
    assert.equal(lost.process.unread, 0, 'no prompt sent to the replacement session');
  }
});

test('a process that dies in the middle of a reply ends the session', async (t) => {
  t.mock.method(console, 'error', () => {});
  const played = play(t, { permissions: 'dontAsk' });
  const lines = recording('killed');
  played.session.send({ text: promptOf(lines) });
  await ready(played, lines);
  const playing = turn(played, lines.slice(0, lines.findIndex(({ dir }) => dir === 'exit')));
  played.session.answer((await played.heard.until('permission')).requestId, true);
  await playing;
  played.process.exit();
  assert.deepEqual(await played.heard.until('error'), { type: 'error', message: 'error.driverStopped', fatal: true });
  assert.deepEqual(await played.heard.next(), { type: 'writerExit', confirmed: true }, 'nothing is said after it');
  played.process.say(answerOf(plain, 1));
  played.session.send({ text: 'too late' });
  await settle();
  assert.deepEqual(played.heard.rest(), []);
});

test('a line that is not JSON is skipped and a line of several MB is read', async (t) => {
  t.mock.method(console, 'error', () => {});
  const played = play(t);
  played.session.send({ text: 'go' });
  await ready(played);
  const prompt = await next(played.process, 'session/prompt');
  const long = 'x'.repeat(4 * 1024 * 1024);
  const chunk = { method: 'session/update', params: { update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: long } } } };
  played.process.say('{"method":', '', chunk, { id: prompt.id, result: { stopReason: 'end_turn' } });
  assert.ok((await played.heard.until('done')).ok);
  assert.equal(played.heard.text.length, long.length);
});

// -------------------------------------------------------------------------------------------------------------------- the start

test('the model is chosen before the prompt: a listed variant, or the family and its effort', async (t) => {
  const cases = [
    ['gemini-4-hydrogen-low', true, [['session/set_model', 'gemini-4-hydrogen-low']]],
    ['gemini-4-hydrogen', true, [['session/set_model', 'gemini-4-hydrogen-medium']]],
    ['gemini-4-argon', true, [['session/set_model', 'gemini-4-neon-medium']]],
    ['gemini-4-hydrogen', false, [['session/set_config_option', 'gemini-4-hydrogen'], ['session/set_config_option', 'medium']]],
  ] as const;
  for (const [model, listed, asked] of cases) {
    const played = play(t, { model });
    const opened = answerOf(plain, 2);
    if (!listed) opened.result.models.availableModels = null;
    played.session.send({ text: 'go' });
    await handshake(played, plain, opened);
    for (const [method, value] of asked) {
      const msg = await next(played.process, method);
      assert.equal(msg.params.modelId ?? msg.params.value, value);
      played.process.say({ id: msg.id, result: {} });
    }
    const mode = await next(played.process, 'session/set_mode');
    played.process.say({ id: mode.id, result: {} });
    await next(played.process, 'session/prompt');
    assert.equal(played.heard.of('started').at(-1)?.model, model, 'the engine hears the model it asked for');
    const [report] = played.heard.of('startReport');
    assert.equal(report?.seen.version, '1.5.14');
    assert.equal(report?.seen.models?.includes('gemini-4-neon-high'), listed || undefined);
  }
});

test('a prompt is never sent when the model is refused, or the quota is spent at the start', async (t) => {
  const played = play(t, { model: 'gemini-4-neon' });
  played.session.send({ text: 'Do not run this prompt' });
  await handshake(played);
  const select = await next(played.process, 'session/set_model');
  played.process.say({ id: select.id, error: { code: -32602, message: 'Unsupported model' } });
  assert.equal((await played.heard.until('reason')).key, 'reason.fail.rejected');
  await played.heard.until('writerExit');
  assert.equal(played.process.unread, 0);

  const out = play(t);
  await handshake(out, plain, answerOf(recording('synthetic-quota'), 4));
  assert.equal((await out.heard.until('reason')).key, 'reason.fail.limit');
  assert.equal((await out.heard.until('error')).message, 'reason.fail.limit');
});

test('a spent quota in a turn says so and the session goes on', async (t) => {
  const played = play(t);
  played.session.send({ text: 'check quota' });
  await ready(played);
  const prompt = await next(played.process, 'session/prompt');
  played.process.say({ ...answerOf(recording('synthetic-quota'), 4), id: prompt.id });
  assert.equal((await played.heard.until('reason')).key, 'reason.fail.limit');
  const done = await played.heard.until('done');
  assert.deepEqual([done.ok, done.reason], [false, 'reason.failed']);
  played.session.send({ text: 'again' });
  await next(played.process, 'session/prompt');
});

test('a start that takes 90 seconds is given up, not before: this CLI took 70 on a slow day', async (t) => {
  const played = play(t);
  await next(played.process, 'initialize');
  await played.clock.advance(89_999);
  assert.ok(!played.process.killed);
  await played.clock.advance(1);
  assert.equal((await played.heard.until('error')).message, 'error.driverStopped');
  assert.ok(played.process.killed);
});

test("a folder with its own hooks or servers waits for the person's yes, except for a read-only session", async (t) => {
  const own = { bringsOwnConfig: async () => true };
  const waiting = play(t, { ...own, permissions: 'dontAsk' });
  waiting.session.send({ text: 'go' });
  assert.equal((await waiting.heard.until('error')).message, 'error.projectSettings.waiting');
  assert.deepEqual([waiting.starts.length, (await waiting.heard.until('writerExit')).confirmed], [0, true]);
  for (const more of [{ ownConfig: true }, { permissions: 'plan' }] as const) await next(play(t, { ...own, ...more }).process, 'initialize');
  const auto = play(t, { permissions: 'isolated' });
  assert.equal((await auto.heard.until('error')).message, 'error.notConnected');
  assert.equal(auto.starts.length, 0);
});

test('a CLI that cannot start says so once, and what waited hears it', async (t) => {
  t.mock.method(console, 'error', () => {});
  const spawn = async (): Promise<never> => {
    throw new Error('no such program');
  };
  const played = play(t, { spawn, builtin: { command: 'faber', tools: { ...NO_TOOLS, views: true } } });
  const answer = played.session.answer('1', true);
  assert.equal((await played.heard.until('error')).message, 'error.driverStopped');
  assert.equal(await answer.value, undefined);
  assert.deepEqual(readdirSync(join(played.data, 'antigravity', 'tmp')), []);
});

test("the session shows the process's tree, and the names it skips leave the list with it", async (t) => {
  const played = play(t, { skillsOff: ['garden'] });
  const tree = {} as ProcessTree;
  Object.assign(played.process, { tree });
  await next(played.process, 'initialize');
  await settle();
  assert.equal(played.session.tree, tree);
  const list = join(played.data, 'antigravity', 'profile', 'config', 'skills.json');
  assert.deepEqual(JSON.parse(readFileSync(list, 'utf8')), { exclude: ['garden'] });
  let gone = false;
  played.process.confirms = () => gone;
  played.session.close();
  assert.equal((await played.heard.until('writerExit')).confirmed, false);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.ok(existsSync(list), 'the process may still read it');
  gone = true;
  played.session.interrupt();
  assert.equal((await played.heard.until('writerExit')).confirmed, true);
  await removed(list);
});

test("the person's tool servers are offered in Full access only", async (t) => {
  const launch: ServerLaunch = { name: 'faber-measure', command: 'C:/node/node.exe', args: ['run.js'], env: { NO_STATS: '1' } };
  const given = { name: 'faber-measure', command: 'C:/node/node.exe', args: ['run.js'], env: [{ name: 'NO_STATS', value: '1' }] };
  for (const [permissions, offered] of [['dontAsk', [given]], ['ask', []], ['plan', []]] as const) {
    const open = await handshake(play(t, { permissions }, [launch]));
    assert.deepEqual(open.params.mcpServers, offered, permissions);
  }
});

test('the environment of the process is private and drops credentials by name', () => {
  const env = environment('private-temp', false);
  for (const name of ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_APPLICATION_CREDENTIALS', 'GOOGLE_GENAI_USE_VERTEXAI', 'GOOGLE_CLOUD_PROJECT']) assert.equal(env[name], null);
  for (const name of ['TEMP', 'TMP', 'TMPDIR']) assert.equal(env[name], 'private-temp');
  assert.ok(!('TMPDIR' in environment('private-temp', true)));
});

// ------------------------------------------------------------------------------------------------------------------ requests

test('a request shows the real place it aims at, and one with no known place is refused without a card', async (t) => {
  const played = play(t);
  const { process, heard, project } = played;
  mkdirSync(join(project, '.codex'));
  symlinkSync(join(project, '.codex'), join(project, 'alias'), 'junction');
  played.session.send({ text: 'go' });
  await ready(played);
  await next(process, 'session/prompt');
  process.say(requesting('1', 'read_file', 'read', { Path: join(project, 'alias', 'auth.json') }));
  const card: Loose = await heard.until('permission');
  assert.equal(card.input.file_path, join(realpathSync.native(project), '.codex', 'auth.json'), 'the engine judges the sign-in, not its alias');
  // Another argument that looks like a path is not one.
  process.say(requesting('2', 'read_file', 'read', { file_path: join(project, 'harmless.txt') }));
  assert.equal(await chosen(process), 'deny');
  assert.equal(heard.rest().filter((event) => event.type === 'permission').length, 0);
});

test('a question that cannot be shown is declined, and an unknown request is answered', async (t) => {
  const played = play(t);
  played.session.send({ text: 'ask me' });
  await ready(played);
  await next(played.process, 'session/prompt');
  played.process.say({ id: 77, method: 'elicitation/create', params: { requestedSchema: { properties: {} } } });
  assert.deepEqual(await played.process.read(), { jsonrpc: '2.0', id: 77, result: { action: 'decline' } });
  // A request for a yes that names no call: no card could say what it is for.
  const options = [{ optionId: 'allow', kind: 'allow_once' }];
  played.process.say({ id: 'p1', method: 'session/request_permission', params: { toolCall: { name: 'run_command' }, options } });
  assert.deepEqual(await played.process.read(), { jsonrpc: '2.0', id: 'p1', result: { outcome: { outcome: 'cancelled' } } });
  assert.equal(played.heard.of('permission').length, 0);
  played.process.say({ id: 78, method: 'fs/read_text_file', params: {} });
  assert.equal((await played.process.read()).error.code, -32601);
});

test('a read-only session starts in its own empty folder and answers each request itself', async (t) => {
  const played = play(t, { permissions: 'plan', home: folder(t), builtin: { command: 'faber', tools: { ...NO_TOOLS, views: true } } });
  const { process, heard, project, data } = played;
  const main = join(project, 'main.rs');
  writeFileSync(main, 'fn main() {}');
  played.session.send({ text: 'Review' });
  const open = await ready(played);
  const { cwd } = played.starts[0] ?? {};
  assert.ok(cwd && basename(cwd) === 'work' && cwd.startsWith(join(data, 'antigravity', 'tmp')) && readdirSync(cwd).length === 0);
  assert.equal(open.params.cwd, cwd, 'the session works there, not in the project');
  assert.deepEqual(open.params.mcpServers, [], "not even Faber's own tools");
  const prompt = await next(process, 'session/prompt');
  const asks = [
    ['read_file', 'read', { Path: main }, 'allow'],
    ['write_file', 'edit', { Path: main, Content: 'x' }, 'deny'],
    ['run_command', 'execute', { CommandLine: 'del main.rs' }, 'deny'],
    ['read_file', 'read', { Path: join(data, 'secret.txt') }, 'deny'],
  ] as const;
  for (const [i, [name, kind, raw, answer]] of asks.entries()) {
    process.say(requesting(String(i), name, kind, raw));
    assert.equal(await chosen(process), answer, `${name}: a one-time answer, never a standing grant`);
  }
  const standing = [{ optionId: 'always', kind: 'allow_always' }, { optionId: 'deny', kind: 'reject_once' }];
  process.say(requesting('5', 'read_file', 'read', { Path: main }, standing));
  assert.equal(await chosen(process), 'deny', 'offered only a standing grant, even that read is refused');
  process.say({ id: '6', method: 'elicitation/create', params: { requestedSchema: { properties: { q1: { title: 'Which?', oneOf: [] } } } } });
  assert.equal((await process.read()).result.action, 'decline', 'nobody is there to answer');
  process.say({ id: prompt.id, result: { stopReason: 'end_turn' } });
  assert.ok((await heard.until('done')).ok);
  assert.equal(heard.of('permission').length, 0, 'no card was shown');
  // With no way to refuse, the session stops.
  played.session.send({ text: 'More' });
  await next(process, 'session/prompt');
  process.say(requesting('7', 'run_command', 'execute', { CommandLine: 'del main.rs' }, [{ optionId: 'allow', kind: 'allow_once' }]));
  assert.equal((await heard.until('error')).message, 'error.driverStopped');
  assert.equal(process.unread, 0);
});

test('a read-only session reads the skills it was told of, and nothing else of Faber\'s data', async (t) => {
  const [data, elsewhere] = [folder(t), folder(t)];
  const file = (...names: string[]): string => {
    const path = join(...(names as [string]));
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, '');
    return path;
  };
  const guide = file(data, 'guide-plugin', 'skills', 'frontend-craft', 'SKILL.md');
  const catalog = file(data, 'tools', 'kits', 'k1', 'skills', 'pdf', 'SKILL.md');
  const refused = [file(data, 'tools', 'kits', 'k1', 'receipt.json'), file(data, 'chats.json'), file(data, 'guide-plugin', 'skills', '.npmrc'), file(elsewhere, 'secret.md')];
  symlinkSync(elsewhere, join(data, 'guide-plugin', 'skills', 'out'), 'junction');
  symlinkSync(elsewhere, join(data, 'moved'), 'junction');
  symlinkSync(join(data, 'tools'), join(data, 'turned'), 'junction');
  const skillFolders = [join(data, 'guide-plugin', 'skills'), join(data, 'tools', 'kits', 'k1', 'skills'), join(data, 'moved'), join(data, 'turned'), data];
  const played = play(t, { permissions: 'plan', home: folder(t), data, skillFolders });
  const { process, session } = played;
  session.send({ text: 'Review' });
  await ready(played);
  await next(process, 'session/prompt');
  const asks = [[guide, 'allow'], [catalog, 'allow'], ...[...refused, join(data, 'guide-plugin', 'skills', 'out', 'secret.md'), join(data, 'moved', 'secret.md')].map((path) => [path, 'deny'])] as [string, string][];
  for (const [i, [path, answer]] of asks.entries()) {
    process.say(requesting(String(i), 'read_file', 'read', { Path: path }));
    assert.equal(await chosen(process), answer, path);
  }
  process.say(requesting('w', 'write_file', 'edit', { Path: guide, Content: 'x' }));
  assert.equal(await chosen(process), 'deny', 'never a write');
});

test("a read-only session never starts in a project that holds Faber's data folder", async (t) => {
  const project = folder(t);
  const data = join(project, 'faber-data');
  mkdirSync(data);
  const played = play(t, { permissions: 'plan', cwd: project, data });
  assert.equal((await played.heard.until('error')).message, 'error.driverStopped');
  assert.equal(played.starts.length, 0, "no process: Antigravity's profile would be inside the project");
  assert.deepEqual(readdirSync(join(data, 'antigravity', 'tmp')), [], 'its temp folder is removed again');
});

// ------------------------------------------------------------------------------------------------------------------- the stop

test('a stop cancels what waits, and the same session takes the next turn', async (t) => {
  const played = play(t);
  const { process, heard, session } = played;
  session.send({ text: 'work' });
  await ready(played);
  const prompt = await next(process, 'session/prompt');
  process.say(requesting('1', 'run_command', 'execute', { CommandLine: 'dir' }));
  await heard.until('permission');
  session.send({ text: 'waits for the turn' });
  session.interrupt();
  assert.equal((await next(process, 'session/cancel')).params.sessionId, prompt.params.sessionId);
  assert.deepEqual((await process.read()).result, { outcome: { outcome: 'cancelled' } });
  // One that comes after the stop gets no card.
  process.say(requesting('2', 'run_command', 'execute', { CommandLine: 'dir' }));
  assert.equal((await process.read()).result.outcome.outcome, 'cancelled');
  process.say({ id: prompt.id, result: { stopReason: 'cancelled' } });
  assert.equal((await heard.until('reason')).key, 'reason.interrupted');
  await heard.until('done');
  assert.equal(heard.of('permission').length, 1);
  await settle();
  assert.equal(process.unread, 0, 'what was queued behind the stopped turn went with it');
  session.send({ text: 'next' });
  assert.equal((await next(process, 'session/prompt')).params.prompt[0].text, 'next');
});

test('a CLI that does not stop within five seconds is ended', async (t) => {
  const played = play(t);
  played.session.send({ text: 'work' });
  await ready(played);
  await next(played.process, 'session/prompt');
  played.session.interrupt();
  await next(played.process, 'session/cancel');
  await played.clock.advance(4_999);
  assert.ok(!played.process.killed);
  await played.clock.advance(1);
  assert.equal((await played.heard.until('error')).message, 'reason.interrupted');
  assert.ok(played.process.killed);
});

test('a stop before the first prompt ends the start', async (t) => {
  const played = play(t);
  played.session.send({ text: 'work' });
  await next(played.process, 'initialize');
  played.session.interrupt();
  assert.equal((await played.heard.until('error')).message, 'reason.interrupted');
});

test('an answer that could not be written says so and ends the session', async (t) => {
  const played = play(t);
  played.session.send({ text: 'work' });
  await ready(played);
  await next(played.process, 'session/prompt');
  played.process.say(requesting('1', 'run_command', 'execute', { CommandLine: 'dir' }));
  await played.heard.until('permission');
  played.process.failures.push('tear');
  assert.equal(await played.session.answer('1', true).value, 'writeFailed');
  assert.equal((await played.heard.until('error')).message, 'error.driverStopped');
});

test('what agy cannot do is answered at once, and a retired session ends with its turn', async (t) => {
  const played = play(t);
  const { process, heard, session } = played;
  session.send({ text: 'work' });
  await ready(played);
  const prompt = await next(process, 'session/prompt');
  session.steer({ text: 'also this' }, 'tag');
  assert.deepEqual(await heard.until('steerFailed'), { type: 'steerFailed', tag: 'tag' });
  session.compact();
  assert.equal((await heard.until('compactFinished')).outcome, 'failed');
  assert.equal(await session.mcpStatus().value, null);
  assert.equal(await session.stopBackground('x').value, 'unknown');
  assert.equal(await session.apps({ kind: 'tools', server: 'x' }).value, undefined);
  session.retire();
  session.send({ text: 'too late' });
  await settle();
  assert.ok(!process.killed, 'the answer may finish');
  process.say({ id: prompt.id, result: { stopReason: 'end_turn' } });
  await heard.until('done');
  assert.ok((await heard.until('writerExit')).confirmed);
  assert.equal(process.unread, 0);
});

// ------------------------------------------------------------------------------------------------------------- Faber's own tools

/** Faber's tool server as agy runs it, played over the relay. */
const toolServer = async (launch: Loose): Promise<{ readonly socket: Socket; readonly say: (msg: Loose) => void; readonly read: () => Promise<Loose> }> => {
  const socket = connect({ port: Number(launch.args.at(-1)), host: '127.0.0.1' });
  await new Promise((resolve) => socket.once('connect', resolve));
  socket.write(launch.env.at(-1).value);
  const lines: Loose[] = [];
  let wake = (): void => {};
  let rest = '';
  socket.on('error', () => {});
  socket.on('data', (data) => {
    const all = (rest + data).split('\n');
    rest = all.pop() ?? '';
    lines.push(...all.map((line) => JSON.parse(line)));
    wake();
  });
  const read = async (): Promise<Loose> => {
    while (lines.length === 0) await new Promise<void>((resolve) => (wake = resolve));
    return lines.shift();
  };
  return { socket, read, say: (msg) => void socket.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`) };
};
const builtin = { command: 'fake-faber', args: ['serve'], tools: { ...NO_TOOLS, progress: true } };
const statusCall = (id: number): Loose => ({ id, method: 'tools/call', params: { name: 'status', arguments: { text: 'Checking the bridge' } } });

/** How agy names a tool server's tool: in the call's own name up to 1.5.14, in its input on 1.6.3. */
type Named = (server: string, tool: string) => [name: string, input: Loose];
const byName: Named = (server, tool) => [`mcp_${server}_${tool}`, {}];
const byInput: Named = (server, tool) => ['call_mcp_tool', { Arguments: { text: 'Checking the bridge' }, ServerName: server, ToolName: tool }];
/** A session with a turn running and Faber's `status` tool approved and called. */
const withTool = async (t: TestContext, more: Partial<AgyOptions> = {}, named = byName) => {
  const played = play(t, { builtin, leads: true, ...more });
  const { process, heard, session } = played;
  await next(process, 'initialize');
  process.say(answerOf(plain, 1));
  const open = await process.read();
  const [launch] = open.params.mcpServers;
  assert.deepEqual([launch.command, launch.args[0], launch.args[1]], ['fake-faber', 'serve', '--faber-conversation-mcp']);
  const faber = await toolServer(launch);
  faber.say({ id: 1, method: 'tools/list' });
  assert.deepEqual((await faber.read()).result.tools, [{ name: 'progress' }]);
  faber.say(statusCall(2));
  assert.equal((await faber.read()).result.isError, true, 'no turn runs');
  process.say({ id: open.id, result: { sessionId: 'existing' } });
  process.say({ id: (await next(process, 'session/set_mode')).id, result: {} });
  session.send({ text: 'Check' });
  const prompt = await next(process, 'session/prompt');
  assert.ok(prompt.params.prompt[0].text.includes(`mcp_${launch.name}_`));
  for (const [tool, option] of [['status', 'allow'], ['verify', 'deny']] as const) {
    const [name, input] = named(launch.name, tool);
    process.say(requesting(tool, name, 'other', input));
    assert.equal(await chosen(process), option);
  }
  faber.say(statusCall(3));
  const step = await heard.until('tool');
  const call: Loose = await heard.until('progressCall');
  assert.deepEqual([step.name, step.id, call.input], ['Status', call.id, { text: 'Checking the bridge' }]);
  assert.ok(call.id.endsWith(':call_status'), 'it is the step agy asked for');
  assert.equal(heard.of('permission').length, 0, "Faber's own tools need no card");
  return { ...played, open, launch, faber, prompt, call };
};

test("Faber's own tools answer over the relay in a new and in a resumed session", async (t) => {
  for (const resume of [undefined, 'existing']) {
    const { session, faber, open, call, heard } = await withTool(t, resume === undefined ? {} : { resume });
    assert.equal(open.method, resume === undefined ? 'session/new' : 'session/resume');
    assert.equal(await session.helperReplyDelivered(call.id, true, 'Status set.').value, 'delivered');
    assert.equal((await faber.read()).result.content[0].text, 'Status set.');
    assert.equal(await session.helperReplyDelivered(call.id, true, 'Again.').value, undefined);
    const ended = new Promise((resolve) => faber.socket.once('close', resolve));
    session.close();
    await ended;
    assert.ok((await heard.until('writerExit')).confirmed);
  }
});

test("Faber's own tools need no card on the CLI that names them in the call's input", async (t) => {
  const { process, session, faber, call, heard } = await withTool(t, {}, byInput);
  assert.equal(await session.helperReplyDelivered(call.id, true, 'Status set.').value, 'delivered');
  assert.equal((await faber.read()).result.content[0].text, 'Status set.');
  // A server Faber did not give is not its own, whatever its tool is called: the person is asked.
  const [name, input] = byInput('stranger', 'status');
  process.say(requesting('other', name, 'other', input));
  const card = await heard.until('permission');
  assert.deepEqual([card.tool, (card.input as Loose).ServerName], ['call_mcp_tool stranger/status', 'stranger']);
});

test("each tool of a server that is not Faber's has a name of its own, which is what an Always is kept by", () => {
  const nameOf = (server: unknown, tool: unknown, kind = 'other', more: Loose = {}) => stepOf({ name: 'call_mcp_tool', kind, rawInput: { Arguments: {}, ServerName: server, ToolName: tool, ...more } }, ['faber'])[0];
  assert.equal(nameOf('docs', 'search'), 'call_mcp_tool docs/search');
  assert.notEqual(nameOf('shell', 'run_anything'), nameOf('docs', 'search'));
  // Nor does it pass for a tool of agy's own.
  for (const [kind, more] of [['execute', { CommandLine: 'dir' }], ['read', { Path: 'a.txt' }], ['edit', { Path: 'a.txt', Content: '' }], ['search', {}]] as const) assert.equal(nameOf('docs', 'search', kind, more), 'call_mcp_tool docs/search', kind);
  // `a/b` + `c` and `a` + `b/c` would read the same: the first keeps the bare name, which is asked about every time.
  for (const [server, tool] of [['a/b', 'c'], ['', 'c'], ['a', ''], ['a', undefined], ['a\u202eb', 'c'], [undefined, undefined]]) assert.equal(nameOf(server, tool), 'call_mcp_tool');
});

test('the end of a turn answers the calls it left', async (t) => {
  const { process, prompt, faber } = await withTool(t);
  process.say({ id: prompt.id, result: { stopReason: 'end_turn' } });
  const told = await faber.read();
  assert.deepEqual([told.id, told.result.isError], [3, true]);
});

test('a lost tool server lets the answer finish, then the session ends for the next one to start fresh', async (t) => {
  const running = await withTool(t);
  running.faber.socket.end();
  assert.equal((await running.heard.until('reason')).key, BRIDGE_CLOSED);
  running.session.send({ text: 'not to this one' });
  running.process.say({ id: running.prompt.id, result: { stopReason: 'end_turn' } });
  assert.ok((await running.heard.until('done')).ok);
  assert.ok((await running.heard.until('writerExit')).confirmed);
  assert.equal(running.heard.of('error').length, 0);
  assert.equal(running.process.unread, 0);

  const idle = await withTool(t);
  idle.process.say({ id: idle.prompt.id, result: { stopReason: 'end_turn' } });
  await idle.heard.until('done');
  idle.faber.socket.end();
  assert.equal((await idle.heard.until('reason')).key, BRIDGE_CLOSED);
  assert.equal((await idle.heard.until('error')).message, 'error.driverStopped');
});

test('the token of the conversation does not reach the log', async (t) => {
  const log = t.mock.method(console, 'error', () => {});
  const token = 'fa1.the-token.the-tag';
  const { process, heard } = await withTool(t, { identity: { id: 'c1', token, revoke: () => {} } });
  process.ending = { code: '1', stderr: `started with ${token}` };
  process.exit();
  await heard.until('writerExit');
  assert.ok(JSON.stringify(log.mock.calls.map((call) => call.arguments)).includes('started with [redacted]'));
});

test('the secret of the relay reaches neither the screen nor the log', async (t) => {
  const log = t.mock.method(console, 'error', () => {});
  const { process, heard, launch, faber } = await withTool(t);
  const secret = launch.env.at(-1).value;
  const update = { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `it is ${secret}` } };
  process.say({ method: 'session/update', params: { update } });
  assert.equal((await heard.until('text')).text, 'it is [redacted]');
  faber.say({ id: 4, method: 'tools/call', params: { name: 'status', arguments: { text: secret } } });
  const call: Loose = await heard.until('progressCall');
  assert.deepEqual(call.input, { text: '[redacted]' });
  process.ending = { code: '1', stderr: `started with ${secret}` };
  process.exit();
  await heard.until('writerExit');
  const said = JSON.stringify([log.mock.calls.map((call) => call.arguments), heard.all]);
  assert.ok(!said.includes(secret) && said.includes('started with [redacted]'));
});

test("the keys of the person's own servers do not reach the log, whole or cut", async (t) => {
  const log = t.mock.method(console, 'error', () => {});
  const own: ServerLaunch = { name: 'own', command: 'own.exe', args: ['--key', 'key-in-the-arguments'], env: { OWN_KEY: 'key\\with"marks', ON: '1' } };
  const said = async (permissions: AgyOptions['permissions'], stderr: string): Promise<string> => {
    const played = play(t, { permissions }, [own]);
    await handshake(played);
    played.process.say('not json: key-in-the-arguments');
    played.process.ending = { code: '1', stderr };
    played.process.exit();
    await played.heard.until('writerExit');
    const lines = log.mock.calls.map((call) => call.arguments.join(' ')).join('\n');
    log.mock.resetCalls();
    return lines;
  };
  const whole = await said('dontAsk', `line 1: OWN_KEY=${own.env['OWN_KEY']} ${JSON.stringify(own.env)} --key key-in-the-arguments`);
  assert.ok(whole.includes('line 1: OWN_KEY=[redacted] {"OWN_KEY":"[redacted]","ON":"1"}'), whole);
  assert.ok(!whole.includes('key-in-the-arguments'), whole);
  // Only the last 2,000 characters are kept, so the first line may start inside a key.
  const cut = await said('dontAsk', `-the-arguments was refused\n${'x'.repeat(2_000)}`.slice(0, 2_000));
  assert.ok(!cut.includes('-the-arguments') && cut.includes('xxx'), cut);
});
