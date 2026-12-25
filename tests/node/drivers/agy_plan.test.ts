// The plan Antigravity's agent writes through Faber's own tool server.
import assert from 'node:assert/strict';
import { connect, type Socket } from 'node:net';
import { test, type TestContext } from 'node:test';
import { type AgyOptions, startAntigravity } from '../../../src/drivers/agy.ts';
import type { ServerLaunch, Session } from '../../../src/drivers/contract.ts';
import type { EnvChanges } from '../../../src/native/types.ts';
import { folder, NO_TOOLS, type Recorded, recording, server, words } from './agy_support.ts';
import { FakeProcess, Heard, heldClock, type HeldClock, type Loose, settle } from './replay.ts';

const answerOf = (lines: readonly Recorded[], id: number): Loose =>
  lines.filter(({ dir }) => dir === 'stdout').map(({ msg }) => JSON.parse(msg)).find((msg) => msg.id === id && msg.method === undefined);
const plain = recording('plain');
const next = async (process: FakeProcess, method: string): Promise<Loose> => {
  const msg = await process.read();
  assert.equal(msg.method, method);
  return msg;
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
test("Antigravity's plan call, in Ask and in Full access, is allowed and becomes one Plan step for the project's plan", async (t) => {
  for (const permissions of ['ask', 'dontAsk'] as const) {
    const { process, heard, session } = play(t, { permissions, leads: true, builtin: { command: 'fake-faber', args: ['serve'], tools: { ...NO_TOOLS, progress: true } } });
    await next(process, 'initialize');
    process.say(answerOf(plain, 1));
    const open = await process.read();
    const [launch] = open.params.mcpServers;
    const faber = await toolServer(launch);
    faber.say({ id: 1, method: 'tools/list' });
    await faber.read();
    process.say({ id: open.id, result: { sessionId: 'new' } });
    process.say({ id: (await next(process, 'session/set_mode')).id, result: {} });
    session.send({ text: 'Make a plan' });
    await next(process, 'session/prompt');
    process.say(requesting('approval', `mcp_${launch.name}_plan`, 'other', { toolSummary: 'Planning the project' }));
    assert.equal(await chosen(process), 'allow', permissions);
    const args = { steps: [{ id: 'inspect', text: 'Inspect the project', state: 'in_progress' }] };
    faber.say({ id: 2, method: 'tools/call', params: { name: 'plan', arguments: args } });
    const step = await heard.until('tool');
    const call: Loose = await heard.until('progressCall');
    assert.deepEqual([step.name, step.id, call.tool, call.input], ['Plan', call.id, 'Plan', args]);
    assert.equal(await session.helperReplyDelivered(call.id, true, 'Plan saved.').value, 'delivered');
    assert.equal((await faber.read()).result.isError, false);
    assert.equal(heard.of('tool').length, 1);
    assert.equal(heard.of('permission').length, 0);
  }
});
