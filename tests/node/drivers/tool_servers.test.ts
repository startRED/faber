// The person's own tool servers run for as long as the CLI does. They are told from what its commands left behind, and any
// process that could be either counts as work.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { driverProcess } from '../../../src/drivers/native_process.ts';
import type { ProcessIdentity } from '../../../src/drivers/process.ts';
import { type Known, type Since, toolServers } from '../../../src/drivers/tool_servers.ts';
import { launch, play } from './claude_support.ts';
import { bench, conversation, FakeTree, flush, greet, turnEnded, work } from './codex-wire.ts';
import { type Loose, settle } from './replay.ts';
import { threadOf } from './codex-rules.ts';

const NOW = 1_800_000_000_000;
/** The clock of Windows, at so many seconds after `NOW`. */
const at = (seconds: number): bigint => BigInt(Math.round(NOW + seconds * 1_000)) * 10_000n + 116_444_736_000_000_000n;
const root: ProcessIdentity = { pid: 1, created: at(0) };
type Row = readonly [pid: number, parent: number, image: string, seconds: number];
const left = (rows: readonly Row[], since?: Since): number[] => {
  const known = new Map<number, Known>(rows.filter(([, , image]) => image).map(([pid, parent, image]) => [pid, { parent, image }]));
  const all = rows.map(([pid, , , seconds]) => ({ pid, created: at(seconds) }));
  const serves = toolServers(root, all, ({ pid }) => known.get(pid), since);
  return all.filter((one) => !serves(one)).map(({ pid }) => pid);
};
const since = (spoke?: number, called?: number, now = 700): Since => ({
  now: NOW + now * 1_000,
  spoke: spoke === undefined ? undefined : NOW + spoke * 1_000,
  called: called === undefined ? undefined : NOW + called * 1_000,
});

test('servers a CLI opened before its agent spoke are no work, with all they started until one is used', () => {
  const servers: Row[] = [[2, 1, 'python.exe', 1], [3, 2, 'python.exe', 1], [4, 1, 'cmd.exe', 1], [5, 4, 'node.exe', 1], [6, 5, 'cmd.exe', 16], [7, 6, 'node.exe', 16]];
  assert.deepEqual(left(servers, since()), []);
  assert.deepEqual(left(servers, since(5)), [], 'a server that was slow to start');
  assert.deepEqual(left(servers, since(5, 10)), [6, 7], 'after a call it may be the job a server was given');
  assert.deepEqual(left(servers, since(5, undefined, 600)), servers.map(([pid]) => pid), 'until then any may be a hook the CLI started without a shell');
  assert.deepEqual(left([...servers, [8, 3, 'node.exe', 62]], since(65)), [8], 'a hook may have given a server that job');
  assert.deepEqual(left([[2, 1, 'python.exe', 1], [3, 1, 'node.exe', 6], [4, 3, 'node.exe', 7]], since(5)), [3, 4], 'what began after the first word');
});

test('for the files alone a server is told at once, used or not, and its jobs and any command still count', () => {
  const files = (spoke: number): Since => ({ ...since(spoke, 10, 30), forFiles: true });
  assert.deepEqual(left([[2, 1, 'python.exe', 1], [3, 2, 'python.exe', 1], [4, 1, 'cmd.exe', 1], [5, 4, 'node.exe', 9]], files(5)), []);
  assert.deepEqual(left([[2, 1, 'python.exe', 1], [3, 2, 'powershell.exe', 20]], files(5)), [3], 'a job it was given');
  assert.deepEqual(left([[2, 1, 'python.exe', 1], [3, 2, 'node.exe', 90]], { ...files(5), called: undefined }), [3], 'a job a hook gave it');
  assert.deepEqual(left([[2, 1, 'bash.exe', 1], [3, 2, 'node.exe', 1], [4, 1, 'node.exe', 6], [5, 99, 'node.exe', 1]], files(5)), [2, 3, 4, 5]);
});

test('a shell, a program that could not be read and one whose parent ended stay work', () => {
  for (const shell of ['bash.exe', 'powershell.exe', 'pwsh.exe', 'claude.exe']) assert.deepEqual(left([[2, 1, shell, 1], [3, 2, 'node.exe', 1]], since(5)), [2, 3], shell);
  assert.deepEqual(left([[2, 1, '', 1], [3, 2, 'node.exe', 1], [4, 99, 'node.exe', 1]], since(5)), [2, 3, 4]);
  assert.deepEqual(left([[2, 1, 'node.exe', 4], [3, 2, 'node.exe', 1]], since(5)), [3], 'the number of its parent went to another');
  assert.deepEqual(left([[2, 3, 'node.exe', 1], [3, 2, 'node.exe', 1]], since(5)), [2, 3], 'no way up to the CLI');
});

test('the shared Codex server starts servers at any time, and its commands through a shell', () => {
  const servers: Row[] = [[2, 1, 'node.exe', 1], [3, 2, 'studiomcp.exe', 2], [4, 1, 'uvx.exe', 900], [5, 4, 'uv.exe', 900], [6, 1, 'codex-code-mode-host.exe', 9], [7, 6, 'conhost.exe', 9]];
  assert.deepEqual(left(servers), []);
  const rest: Row[] = [[8, 1, 'powershell.exe', 5], [9, 8, 'node.exe', 5], [10, 77, 'node.exe', 5], [11, 1, 'codex.exe', 5], [12, 1, 'codex-command-runner.exe', 5], [13, 1, 'cmd.exe', 5]];
  assert.deepEqual(left([...servers, ...rest]), [8, 9, 10, 11, 12, 13]);
});

test('for the files of a Codex conversation its servers are at rest, and the job it gave one is not', () => {
  const files = (called?: number): Since => ({ ...since(undefined, called), forFiles: true, shared: true });
  const servers: Row[] = [[2, 1, 'uvx.exe', 1], [3, 2, 'python.exe', 3], [4, 1, 'codex-code-mode-host.exe', 90]];
  assert.deepEqual(left(servers, files()), []);
  assert.deepEqual(left([...servers, [5, 3, 'node.exe', 20]], files(10)), [5], 'the job it was given');
  assert.deepEqual(left([...servers, [5, 3, 'node.exe', 70]], files()), [5], 'nobody knows why it began so late');
  assert.deepEqual(left([...servers, [5, 1, 'uvx.exe', 30], [6, 5, 'python.exe', 32]], files(10)), [], 'the servers of a later conversation');
  assert.deepEqual(left([[2, 1, 'uvx.exe', 9.7], [3, 2, 'node.exe', 9.8]], files(10)), [3], 'Faber may hear of the call late');
  assert.deepEqual(left([...servers, [5, 1, 'pwsh.exe', 5], [6, 5, 'node.exe', 5]], files()), [5, 6], 'a command');
});

test('a process counts as work until it is known, and only for who asks without the servers', { skip: process.platform !== 'win32' }, async () => {
  const one = { pid: 2, created: at(1) };
  const cli = driverProcess(
    { tree: { root, descendants: () => [one] }, stdin: { on() {} }, stderr: { on() {}, setEncoding() {} }, exited: Promise.resolve(0) } as never,
    async () => ({ parent: 1, path: 'C:\\tools\\node.exe', searchServer: false, matches: false }),
  );
  assert.deepEqual(cli.working?.(since()), [one]);
  await settle();
  assert.deepEqual(cli.working?.(since()), []);
  assert.deepEqual(cli.descendants?.(), [one]);
});

const uses = (name: string): Loose => ({ type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'tool_use', id: name, name, input: {} }] } });
const result = { type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0, usage: {} };
test('a Claude conversation is free with its servers open, but keeps one it used for ten minutes', async () => {
  for (const [name, held] of [['Read', false], ['mcp__faber__map', false], ['mcp__blender__run', true]] as const) {
    const { process, session, heard, clock } = play(launch('project', { userHooks: true }));
    const server = { pid: 7, created: 1n };
    const asked: (Since | undefined)[] = [];
    let command = false;
    process.descendants = () => [server];
    process.working = (when) => {
      if (when?.forFiles) return command ? [server] : [];
      asked.push(when);
      return command ? [server] : [];
    };
    await process.read();
    session.send({ text: 'go' });
    await process.read();
    process.say(uses(name));
    process.say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: name, content: 'ok' }] } });
    process.say(result);
    await heard.until('done');
    await settle();
    const last = () => heard.of('writers').at(-1);
    assert.deepEqual([last()?.active, last()?.unknown], held ? [['process-tree:7'], true] : [[], false], name);
    assert.equal(last()?.onlyServers, held || undefined, `${name} holds no files`);
    if (held) {
      command = true;
      await clock.advance(1_000);
      assert.equal(last()?.onlyServers, undefined, 'what a command left may still write');
      command = false;
    }
    await clock.advance(10 * 60_000);
    await clock.advance(1_000);
    assert.deepEqual([last()?.active, last()?.unknown], [[], false], name);
    const { spoke, called } = asked.at(-1) ?? {};
    assert.ok(spoke !== undefined && (called !== undefined) === held, name);
  }
});

test('a Codex conversation that ran a command rests with tool servers open, and leaves although a peer has its own', async () => {
  for (const leftover of [true, false]) {
    const tree = new FakeTree();
    const b = bench({ area: 'project' }, tree);
    let behind = leftover;
    Object.assign(b.wire, { working: () => (behind ? [{ pid: 2, created: 1n }] : []) });
    await greet(b.wire, 'faber/0.166.0');
    const a = await conversation(b, 'a', threadOf());
    await conversation(b, 'peer', threadOf());
    await work(b.wire, a, 'a');
    tree.workers = 2;
    b.wire.emit({ method: 'item/completed', params: { threadId: 'a', turnId: 'a', item: { id: 'shell', type: 'commandExecution', status: 'completed', exitCode: 0 } } });
    b.wire.emit(turnEnded('a', 'a'));
    await flush();
    a.session.releaseIdle('a', (ready) => ready);
    await flush();
    if (leftover) {
      await b.wire.quiet('what a command left behind keeps it');
      continue;
    }
    b.wire.reply(await b.wire.expect('thread/goal/get'), { goal: null });
    b.wire.reply(await b.wire.expect('thread/unsubscribe'), { status: 'unsubscribed' });
    await flush();
    assert.deepEqual(a.heard.exits, [], 'its runtime is not known to be gone');
    behind = true;
    b.wire.emit({ method: 'thread/closed', params: { threadId: 'a' } });
    await flush();
    assert.deepEqual(a.heard.exits, [], 'something may still write');
    behind = false;
    await b.clock.advance(2_000);
    assert.deepEqual(a.heard.exits, [true]);
  }
});

test('a Codex conversation says when only tool servers are left, and takes it back when more is', async () => {
  const tree = new FakeTree();
  const b = bench({ area: 'project' }, tree);
  let command = true;
  Object.assign(b.wire, { working: () => (command ? [{ pid: 2, created: 1n }] : []) });
  await greet(b.wire, 'faber/0.166.0');
  const a = await conversation(b, 'a', threadOf());
  await work(b.wire, a, 'a');
  tree.workers = 2;
  b.wire.emit({ method: 'item/completed', params: { threadId: 'a', turnId: 'a', item: { id: 'shell', type: 'commandExecution', status: 'completed', exitCode: 0 } } });
  b.wire.emit(turnEnded('a', 'a'));
  await flush();
  const last = () => a.heard.of('writers').at(-1);
  await b.clock.advance(2_000);
  assert.deepEqual([last()?.active, last()?.unknown, last()?.onlyServers], [['process-tree'], true, undefined]);
  command = false;
  await b.clock.advance(2_000);
  assert.deepEqual([last()?.active, last()?.unknown, last()?.onlyServers], [['process-tree'], true, true], 'the runtime itself still has servers');
  const said = a.heard.of('writers').length;
  await b.clock.advance(5_000);
  assert.equal(a.heard.of('writers').length, said, 'nothing new, nothing said');
  command = true;
  await b.clock.advance(2_000);
  assert.equal(last()?.onlyServers, undefined);
});

test('a closed Codex conversation holds its folder while a job it gave a tool server runs, not for the servers of its peers', async () => {
  const tree = new FakeTree();
  const b = bench({ area: 'project' }, tree);
  let job = true;
  Object.assign(b.wire, { working: (when?: Since) => (job && when?.called !== undefined ? [{ pid: 2, created: 1n }] : []) });
  await greet(b.wire, 'faber/0.166.0');
  const a = await conversation(b, 'a', threadOf());
  await conversation(b, 'peer', threadOf());
  await work(b.wire, a, 'a');
  tree.workers = 2;
  b.wire.emit({ method: 'item/completed', params: { threadId: 'a', turnId: 'a', item: { id: 'call', type: 'mcpToolCall', server: 'blender', tool: 'run', status: 'completed' } } });
  b.wire.emit(turnEnded('a', 'a'));
  await flush();
  a.session.close();
  b.wire.reply(await b.wire.expect('thread/unsubscribe'), { status: 'unsubscribed' });
  b.wire.emit({ method: 'thread/closed', params: { threadId: 'a' } });
  await b.clock.advance(2_000);
  assert.deepEqual(a.heard.exits, []);
  job = false;
  await b.clock.advance(2_000);
  assert.deepEqual(a.heard.exits, [true]);
});
