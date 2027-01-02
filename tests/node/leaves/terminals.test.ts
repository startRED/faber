import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { type Backend, clampSize, EVENT_MAX, eventPieces, REPLAY_BYTES, resolveShell, Ring, shellEnv, type Sink, stripQueries, terminalRegistry, WRITE_MAX } from '../../../src/engine/terminals.ts';
import { isSafe, ownSessionEnv, shellWord, windowsLine } from '../../../src/host/terminal.ts';
import { testClock } from '../../../src/lib/clock.ts';
import type { AppEvent } from '../../../src/shared/screen.ts';
import { temporaryFolder } from '../temp.ts';

const fake = () => {
  const state = { written: [] as string[], sizes: [] as [number, number][], ended: 0, gone: true, busy: () => false, sinks: [] as Sink[] };
  const backend: Backend = async (spec, sink) => {
    state.sizes.push([spec.cols, spec.rows]);
    state.sinks.push(sink);
    return {
      write: (data) => void state.written.push(data),
      resize: (cols, rows) => void state.sizes.push([cols, rows]),
      end: () => void (state.ended += 1),
      finish: async () => state.gone,
      busy: () => state.busy(),
    };
  };
  const clock = testClock();
  const told: AppEvent[] = [];
  const registry = terminalRegistry({ clock, tell: (event) => void told.push(event) }, backend);
  return { state, clock, told, registry };
};
const spec = { program: 'sh', args: [], cwd: '/p', cols: 9000, rows: 0 };
const bytes = (text: string): Uint8Array => Buffer.from(text);
const throws = (work: () => unknown, key: string): void => assert.throws(work, { key });

test('one terminal a conversation: sizes clamped, output framed, replayed on return', async () => {
  const { state, clock, told, registry } = fake();
  assert.deepEqual(await registry.open('a', spec, 'sh'), { shell: 'sh', cwd: '/p', replay: '', fresh: true });
  assert.deepEqual(state.sizes, [[500, 1]]);
  const sink = state.sinks[0]!;
  const accent = Buffer.from('é');
  sink.data(bytes('one '));
  sink.data(accent.subarray(0, 1));
  clock.tick(16);
  sink.data(accent.subarray(1));
  clock.tick(16);
  assert.deepEqual(told.map((e) => e.type === 'terminal' && e.data), ['one ', 'é']);
  registry.detach('a');
  sink.data(bytes('two'));
  clock.tick(16);
  assert.equal(told.length, 2, 'a screen that stopped listening hears nothing');
  assert.deepEqual(await registry.open('a', { ...spec, cols: 80, rows: 24 }, 'other'), { shell: 'sh', cwd: '/p', replay: 'one étwo', fresh: false });
  sink.exit(3);
  assert.deepEqual(told.at(-1), { type: 'terminalExit', conversationId: 'a', code: 3 });
  assert.equal(registry.isOpen('a'), false);
});

test('the console asks where the cursor is as it starts and is answered once', async () => {
  const { state, clock, told, registry } = fake();
  await registry.open('a', spec, 'sh');
  state.sinks[0]!.data(bytes('\x1b[6nhi'));
  state.sinks[0]!.data(bytes('\x1b[6n'));
  clock.tick(16);
  assert.deepEqual(state.written, ['\x1b[1;1R']);
  assert.equal(told[0]!.type === 'terminal' && told[0]!.data, 'hi\x1b[6n');
});

test('writes are bounded and need a terminal; close keeps what is not confirmed gone', async () => {
  const { state, registry } = fake();
  throws(() => registry.write('a', 'x'), 'error.terminal.none');
  await registry.open('a', spec, 'sh');
  throws(() => registry.write('a', 'x'.repeat(WRITE_MAX + 1)), 'error.host.badArgs');
  state.gone = false;
  await assert.rejects(registry.close('a'), { key: 'error.terminal.close' });
  assert.equal(registry.isOpen('a'), true);
  assert.equal(await registry.closeAll(10), false);
  state.gone = true;
  await registry.open('b', spec, 'sh');
  await registry.close('b');
  await registry.close('b');
  assert.equal(registry.isOpen('b'), false);
});

test('a terminal is at work while a program runs in it, not while it only stands open', async () => {
  const { state, registry } = fake();
  assert.equal(registry.working(), false);
  const opening = registry.open('a', spec, 'sh');
  await Promise.resolve();
  assert.equal(registry.working(), true, 'one that is starting');
  await opening;
  assert.equal(registry.working(), false, 'an idle one never holds an update');
  state.busy = () => true;
  assert.equal(registry.working(), true);
  state.busy = () => assert.fail('the system does not say');
  assert.equal(registry.working(), true, 'unknown is never idle');
  state.sinks[0]!.exit(0);
  assert.equal(registry.working(), false);
});

test('a shell that cannot start says so', async () => {
  const registry = terminalRegistry({ clock: testClock(), tell: () => {} }, async () => Promise.reject(new Error('no')));
  await assert.rejects(registry.open('a', spec, 'sh'), { key: 'error.terminal.open' });
});

test('the replay keeps the last bytes from a whole line and drops what would answer or copy', () => {
  const ring = new Ring();
  ring.push(bytes(`cut\n${'x'.repeat(REPLAY_BYTES - 7)}\nend\n`));
  ring.push(bytes('!'));
  assert.equal(ring.length, REPLAY_BYTES);
  assert.equal(ring.replay(), `${'x'.repeat(REPLAY_BYTES - 7)}\nend\n!`);
  const clean = (text: string): string => Buffer.from(stripQueries(bytes(text))).toString();
  assert.equal(clean('a\x1b[6n\x1b[c\x1b[>q\x1b[?u\x1b[18t\x1b[?1$pb'), 'ab');
  assert.equal(clean('\x1b]52;c;aGk=\x07\x1b]11;?\x07\x1bPzz\x1b\\\x1bZ'), '');
  assert.equal(clean('\x1b[31mred\x1b]0;title\x07\x1b]8;;http://x\x1b\\'), '\x1b[31mred\x1b]0;title\x07\x1b]8;;http://x\x1b\\');
  assert.equal(clean('a\u009b6nb'), 'a6nb');
  for (const c of '\u009b\u009d\u0090\u0085\u009f') assert.equal(clean(`a${c}6nb${c}c`), 'a6nbc');
  assert.equal(clean('ä Ā \u00a0'), 'ä Ā \u00a0');
  assert.equal(clean('a\x1b]0;never closed'), 'a');
});

test('events are cut inside no character, and sizes are clamped', () => {
  const pieces = eventPieces(`${'a'.repeat(EVENT_MAX - 1)}é!`);
  assert.deepEqual([pieces.length, pieces[1]], [2, 'é!']);
  assert.deepEqual(clampSize(1, 900), [2, 200]);
});

test('PowerShell accepts a quoted PATH containing a semicolon', async () => {
  const root = temporaryFolder('quoted-shell');
  const project = join(root, 'project');
  const tools = join(root, 'Power;Shell');
  const program = join(tools, 'pwsh.exe');
  const shell = await resolveShell('pwsh', true, false, (name) => (name === 'PATH' ? `"${project}";"${tools}"` : undefined), async (path) => path === program, project);
  assert.equal(shell?.program, program);
});

test('the shell is chosen by the setting and never one found inside the project', async () => {
  const project = join('C:\\', 'work');
  const tools = join('C:\\', 'tools');
  const env = (name: string): string | undefined => ({ SystemRoot: 'C:\\Windows', PATH: [project, tools].join(';') })[name];
  if (process.platform !== 'win32') return;
  const there = async (): Promise<boolean> => true;
  const seven = await resolveShell('auto', true, false, env, there, project);
  assert.equal(seven?.program, join(tools, 'pwsh.exe'));
  assert.equal((await resolveShell('cmd', true, false, env, there, project))?.name, 'cmd');
  const noSeven = async (path: string): Promise<boolean> => !path.endsWith('pwsh.exe');
  assert.equal((await resolveShell('auto', true, false, env, noSeven, project))?.name, 'Windows PowerShell');
  assert.equal(await resolveShell('pwsh', true, false, env, noSeven, project), undefined);
});

test('the shell inherits neither a session nor Faber switches, and a terminal line refuses shell characters', () => {
  assert.deepEqual(shellEnv(['FABER_DATA_DIR', 'ClaudeCode', 'PATH']), { FABER_DATA_DIR: null, ClaudeCode: null, TERM: 'xterm-256color', COLORTERM: 'truecolor' });
  assert.deepEqual(ownSessionEnv(['CLAUDECODE', 'PATH', 'FABER_AGENT_TOKEN', 'Faber_Agent_Auth', 'FABER_CONVERSATION', 'FABER_AGENT_DEPTH']), {
    CLAUDECODE: null, FABER_AGENT_TOKEN: null, Faber_Agent_Auth: null, FABER_CONVERSATION: null,
  }, 'nor what the conversation Faber was opened from speaks with; that an AI started it stays known');
  assert.equal(windowsLine({ command: 'C:\\Users\\ana(1)\\codex.exe', args: ['login', 'C:\\a b\\'], cwd: 'C:\\' }), '/c start "Faber" "C:\\Users\\ana(1)\\codex.exe" "login" "C:\\a b\\\\"');
  assert.throws(() => windowsLine({ command: 'C:\\a&b\\claude.exe', args: [], cwd: 'C:\\' }));
  assert.equal(isSafe({ command: 'C:\\a (x)\\claude.exe', args: ['--resume', 'ab-1'], cwd: 'C:\\João' }), true);
  for (const bad of ['a&b', 'a|b', 'a%b%', 'a"b', 'a\nb', 'a$b']) assert.equal(isSafe({ command: 'c', args: [bad], cwd: '/' }), false, bad);
  assert.equal(shellWord("a'b\\"), "'a'\\''b\\'");
});
