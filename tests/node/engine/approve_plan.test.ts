// A plan the person approves, over the whole engine as the desktop starts it (`src/host/main.ts`) and the comparator's fake
// CLIs: which process does the work, with which rights, and what an old card can still do. Ported from
// `engine/tests/approve_plan_review.rs`; its orders of one moment are in `approvals.test.ts`.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { after, test, type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { calls, type Engine, talks as talking } from '../../../scripts/compare/engine.mjs';
import { fixture, type Loose } from '../drivers/replay.ts';
import { temporaryFolder } from '../temp.ts';
import { NO_GIT_ON_PATH, started as start } from './support/live.ts';

const ROOT = temporaryFolder('approve-plan');
after(() => rm(ROOT, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }));

type Vendor = 'claude' | 'codex';
const ASKED = 'Plan this change.';
const GO = 'Go ahead with the plan.';
const CHANGED = 'error.permission.planChanged';
const HEAD = `${GO.slice(0, -1)} below. The person edited your plan: this is their version, and it replaces yours wherever they differ.`;

const worldOf = (name: string): string => {
  const world = join(ROOT, name);
  for (const folder of ['home', 'tmp', 'data/conversations', 'fake', 'site']) mkdirSync(join(world, folder), { recursive: true });
  return world;
};
const started = (t: TestContext, world: string, clis: readonly Vendor[] = ['claude', 'codex'], more?: Readonly<Record<string, string>>): Promise<Engine> =>
  start(world, t.after.bind(t), clis, more);
/** What the next process of each AI plays, its recording changed on the way. */
const plays = (world: string, vendor: Vendor, name: string, change: (lines: { dir: string; msg: Loose }[]) => void = () => {}, any = false): void => {
  const lines = structuredClone(fixture(vendor, name)) as { dir: string; msg: Loose }[];
  change(lines);
  const file = join(world, `fake/${vendor}-${name}.jsonl`);
  writeFileSync(file, lines.map((line) => JSON.stringify(line)).join('\n'));
  writeFileSync(join(world, 'fake/use.json'), JSON.stringify({ [vendor]: { file, any } }));
};
const ok = async (engine: Engine, command: string, args: object = {}): Promise<Loose> => {
  const said = await engine.call(command, args);
  assert.equal(said.error, undefined, `${command}: ${engine.stderr}`);
  return said.ok;
};
const access = (engine: Engine, permissions: string): Promise<Loose> => ok(engine, 'save_settings', { patch: { permissions } });
const open = (engine: Engine, id: string): Promise<Loose> => ok(engine, 'open', { id });
const request = (vendor: Vendor, text: string, conversationId?: string) => ({ req: { ...(conversationId && { conversationId }), area: 'chat', text, images: [], files: [], choice: { vendor } } });
const send = (engine: Engine, vendor: Vendor, text: string, more: object = {}): Promise<string> => ok(engine, 'send', { req: { ...request(vendor, text).req, ...more } });
/** The conversation with its plan on a card. Codex's comes when its turn is over. */
const planned = async (engine: Engine, vendor: Vendor, more: object = {}) => {
  const id = await send(engine, vendor, ASKED, more);
  await engine.when(() => engine.said.some(({ event }) => event?.type === 'message' && event.conversationId === id && event.message.permissions?.length > 0 && (vendor === 'claude' || event.message.status === 'done')), 'the plan');
  await engine.idle();
  let before = await open(engine, id);
  // A captured point closes after the answer, and the card is compared with what stays.
  const pending = (m: Loose): boolean => m.rewind?.sealed === false && !m.rewind.coverage.unavailable;
  for (const until = Date.now() + 20_000; vendor === 'codex' && before.messages.some(pending) && Date.now() < until; before = await open(engine, id)) await sleep(20);
  const reply = before.messages.at(-1);
  const [card] = reply.permissions;
  return { id, before, reply, card, click: (mode: string | null, plan: string | null = null, on = engine) => on.call('approve_plan', { id, turnId: reply.id, requestId: card.requestId, mode, plan }) };
};
/** The conversations' own processes of an AI, without the small jobs. */
const talks = (world: string, vendor: Vendor) =>
  calls(world).filter((call) => call.vendor === vendor && (vendor === 'claude' ? talking(call) : call.sent.some(({ in: line }) => line.params?.threadId === 'plan-thread')));
const flag = (args: readonly string[], name: string): string | undefined => args[args.indexOf(name) + 1];
const sentBy = (call: ReturnType<typeof talks>[number] | undefined, method: string) => call?.sent.map(({ in: line }) => line).find((line) => line.method === method);

const NATIVE = { ask: 'default', acceptEdits: 'acceptEdits', auto: 'acceptEdits', dontAsk: 'bypassPermissions' } as const;
for (const vendor of ['claude', 'codex'] as const) {
  test(`an approved plan is a quiet turn of a new process, in each mode the person picks (${vendor})`, async (t) => {
    const world = worldOf(`modes-${vendor}`);
    const engine = await started(t, world, [vendor], NO_GIT_ON_PATH);
    for (const [n, mode] of (['ask', 'acceptEdits', 'auto', 'dontAsk'] as const).entries()) {
      // In one mode the person rewrites the plan first, which refuses the one of the AI.
      const edited = mode === 'acceptEdits' ? '1. Only inspect.' : null;
      const words = edited === null ? GO : `${HEAD}\n\n${edited}`;
      await access(engine, 'ask');
      await access(engine, 'plan');
      plays(world, vendor, 'approve-plan', (lines) => {
        const answer = lines.find(({ dir, msg }) => dir === 'in' && msg.response?.request_id === 'plan-exit');
        if (edited !== null && answer) answer.msg.response.response = { behavior: 'deny', message: 'rewritten' };
      });
      const { id, reply, card, click } = await planned(engine, vendor);
      assert.equal(card.input.mode, 'ask', 'the mode before Plan is the one offered');
      if (vendor === 'claude') assert.deepEqual([reply.text, card.input.plan], ['', '1. Inspect the parser.\n2. Add the check.']);
      plays(world, vendor, 'approve-plan-run', (lines) => {
        const turn = lines.find(({ dir, msg }) => dir === 'in' && (msg.type === 'user' || msg.method === 'turn/start'));
        if (turn?.msg.type === 'user') turn.msg.message.content = words;
        else if (turn) turn.msg.params.input[0].text = words;
      });
      assert.deepEqual(await click(mode, edited), { ok: null });
      assert.equal((await click(mode)).error, 'error.permission.stale', 'once');
      await engine.idle();
      const done = await open(engine, id);
      assert.deepEqual(done.messages.map((m: Loose) => [m.role, m.status ?? 'done']), [['user', 'done'], ['assistant', 'done'], ['user', 'done'], ['assistant', 'done']], `${mode} ${engine.stderr}`);
      assert.deepEqual([done.messages[2].text, done.messages[2].wake.why, done.queued ?? [], done.access.level], [words, 'wake.approvedPlan', [], mode]);
      assert.ok(done.messages.every((m: Loose) => !m.permissions?.length));
      assert.equal((await ok(engine, 'state')).settings.permissions, 'plan', 'the default does not move');

      const all = talks(world, vendor);
      assert.equal(all.length, 2 * n + 2, 'planning and work are two processes');
      const [planning, work] = all.slice(-2);
      assert.deepEqual([planning?.mismatches, work?.mismatches], [[], []]);
      if (vendor === 'claude') {
        assert.deepEqual([planning, work].map((call) => call?.args.includes('--restricted')), [true, mode !== 'dontAsk']);
        assert.deepEqual([flag(work?.args ?? [], '--permission-mode'), flag(work?.args ?? [], '--resume')], [NATIVE[mode], 'plan-session']);
        const answer = planning?.sent.map(({ in: line }) => line.response).find((line) => line?.request_id === 'plan-exit')?.response;
        assert.equal(answer.behavior, edited === null ? 'allow' : 'deny');
        assert.equal(answer.updatedPermissions, undefined, 'the old process never changes its mode');
        if (edited !== null) assert.match(answer.message, /rewrote your plan/);
        assert.deepEqual([1, 3].map((at) => [done.messages[at].inputTokens, done.messages[at].outputTokens, done.messages[at].costUsd.toFixed(4)]), [[100, 20, '0.0300'], [200, 30, '0.0200']], 'each turn keeps its own use');
      } else {
        const { params } = sentBy(work, 'thread/resume');
        assert.equal(params.threadId, 'plan-thread');
        if (mode === 'dontAsk') assert.equal(params.sandbox, 'danger-full-access');
        else {
          assert.equal(params.sandbox, undefined);
          assert.equal(params.config[`permissions.${params.config.default_permissions}`].filesystem[':workspace_roots']['.'], 'write');
        }
      }
    }
  });
}

test('the work of an approved plan has the project tools that Plan does not have', async (t) => {
  const world = worldOf('project');
  const projectId = 'bakery';
  writeFileSync(join(world, 'data/projects.json'), JSON.stringify([{ id: projectId, name: 'Bakery', path: join(world, 'site') }]));
  const engine = await started(t, world);
  await access(engine, 'plan');
  const lists = (request: string) => (lines: { dir: string; msg: Loose }[]): void => {
    const question = { type: 'control_request', request_id: request, request: { subtype: 'mcp_message', server_name: 'faber', message: { jsonrpc: '2.0', id: 1, method: 'tools/list' } } };
    lines.splice(2, 0, { dir: 'out', msg: question }, { dir: 'in', msg: { type: 'control_response', response: { subtype: 'success', request_id: request, response: { mcp_response: {} } } } });
  };
  plays(world, 'claude', 'approve-plan', lists('list'));
  const claude = await planned(engine, 'claude', { area: 'project', projectId });
  plays(world, 'claude', 'approve-plan-run', lists('list'));
  assert.deepEqual(await claude.click('dontAsk'), { ok: null });
  await engine.idle();
  // Faber's browser is offered only with a window, and this engine has none.
  const gated = ['verify', 'map'];
  const offered = talks(world, 'claude').map(({ sent }) => {
    const tools: Loose[] = sent.map(({ in: line }) => line.response).find((line) => line?.request_id === 'list')?.response.mcp_response.result.tools ?? [];
    assert.ok(!tools.some((tool) => tool.name === 'browse'));
    return gated.filter((name) => tools.some((tool) => tool.name === name));
  });
  assert.deepEqual(offered, [[], gated]);

  // Codex cannot be given tools when a thread goes on, so its Plan thread has them, and each call is refused.
  const asks = (turn: string, tools: readonly string[]) => (lines: { dir: string; msg: Loose }[]): void => {
    const at = lines.findIndex(({ msg }) => msg.method === 'item/completed');
    const both = tools.flatMap((tool, n) => [
      { dir: 'out', msg: { id: 100 + n, method: 'item/tool/call', params: { threadId: 'plan-thread', turnId: turn, callId: `${turn}-${tool}`, tool, arguments: tool === 'browse' ? { url: 'https://example.org/' } : {} } } },
      { dir: 'in', msg: { id: 100 + n, result: {} } },
    ]);
    lines.splice(at, 0, ...both);
  };
  plays(world, 'codex', 'approve-plan', asks('plan-turn', gated));
  const codex = await planned(engine, 'codex', { area: 'project', projectId });
  plays(world, 'codex', 'approve-plan-run', asks('work-turn', ['map']));
  assert.deepEqual(await codex.click('dontAsk'), { ok: null });
  await engine.idle();
  const [planning, work] = talks(world, 'codex');
  const given = sentBy(planning, 'thread/start').params.dynamicTools.map((tool: Loose) => tool.name);
  assert.deepEqual(gated.filter((name) => given.includes(name)), gated);
  assert.equal(sentBy(work, 'thread/resume').params.dynamicTools, undefined);
  const answers = (call: typeof work): Loose[] => call?.sent.map(({ in: line }) => line).filter((line) => line.id >= 100 && line.result) ?? [];
  assert.deepEqual(answers(planning).map(({ result }) => [result.success, /full access/.test(result.contentItems[0].text)]), gated.map(() => [false, true]));
  assert.deepEqual(answers(work).map(({ result }) => result.success), [true]);
});

test('a later choice of the default ends what an old plan card can approve, also changed back and after a restart', async (t) => {
  for (const back of [false, true]) {
    const world = worldOf(`later-${back}`);
    const engine = await started(t, world, ['codex']);
    await access(engine, 'dontAsk');
    await access(engine, 'plan');
    plays(world, 'codex', 'approve-plan');
    const { id, before, card, click } = await planned(engine, 'codex');
    assert.equal(card.input.mode, 'dontAsk');
    // The conversation follows the default, which the person picks again.
    await access(engine, 'ask');
    if (back) await access(engine, 'plan');
    await engine.stop();

    const again = await started(t, world, ['codex']);
    for (let i = 0; i < 2; i += 1) {
      assert.equal((await click('dontAsk', null, again)).error, CHANGED);
      const now = await open(again, id);
      assert.deepEqual([now.messages, now.queued ?? [], now.access], [before.messages, [], undefined]);
    }
    assert.deepEqual(await click(null, null, again), { ok: null }, 'planning can go on');
    assert.equal((await open(again, id)).messages.at(-1).permissions?.length ?? 0, 0);
    assert.equal((await ok(again, 'state')).settings.permissions, back ? 'plan' : 'ask');
    assert.equal(talks(world, 'codex').length, 1, 'no work began');
  }
});

test('an approval waits for the planning turn as work the person can stop', async (t) => {
  const world = worldOf('stopped');
  const engine = await started(t, world, ['claude'], NO_GIT_ON_PATH);
  await access(engine, 'plan');
  plays(world, 'claude', 'approve-plan', (lines) => lines.splice(lines.findIndex(({ msg }) => msg.type === 'result'), 0, { dir: 'out', msg: { faber_hold: true } }));
  const id = await send(engine, 'claude', ASKED);
  const { event } = await engine.when(() => engine.said.find((said) => said.event?.type === 'message' && said.event.message.permissions?.length > 0), 'the plan');
  const args = { id, turnId: event?.message.id, requestId: event?.message.permissions[0].requestId, mode: 'dontAsk', plan: null };
  await ok(engine, 'approve_plan', args);
  const queued = await open(engine, id);
  assert.deepEqual([queued.messages.length, queued.queued.map((q: Loose) => q.wake.why)], [2, ['wake.approvedPlan']]);
  const listed = async () => (await ok(engine, 'state')).running.items.filter((item: Loose) => item.conversationId === id).map((item: Loose) => [item.state, item.settled ?? false]);
  assert.deepEqual(await listed(), [['working', false]], 'the box keeps offering Stop');
  assert.equal((await engine.call('approve_plan', args)).error, 'error.permission.stale');
  await ok(engine, 'interrupt', { id });
  assert.deepEqual((await open(engine, id)).queued ?? [], []);
  assert.deepEqual(await listed(), []);
  writeFileSync(join(world, 'fake/release'), '');
  await engine.when(() => engine.said.some((said) => said.event?.type === 'message' && said.event.message.inputTokens === 100), 'the end of planning');
  await engine.idle();
  assert.equal((await open(engine, id)).messages.length, 2);
  assert.equal(talks(world, 'claude').length, 1);
});

test('a plan whose AI is not connected any more stays on its card', async (t) => {
  const world = worldOf('gone');
  const engine = await started(t, world, ['codex']);
  await access(engine, 'plan');
  plays(world, 'codex', 'approve-plan');
  const { id, before, click } = await planned(engine, 'codex');
  await engine.stop();
  const again = await started(t, world, []);
  assert.equal((await click('dontAsk', null, again)).error, 'error.noSubscription');
  const now = await open(again, id);
  assert.deepEqual([now.messages, now.access], [before.messages, undefined], 'the person can click again');
});

test('the levels an older Faber kept in a conversation are not read, and each start follows the default of now', async (t) => {
  const world = worldOf('older');
  const engine = await started(t, world, ['claude'], NO_GIT_ON_PATH);
  await access(engine, 'ask');
  plays(world, 'claude', 'chat', undefined, true);
  const seed = await send(engine, 'claude', ASKED);
  await engine.idle();
  await engine.stop();
  const file = (id: string): string => join(world, 'data/conversations', `${id}.json`);
  const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
  const { sessions: _, ...saved } = JSON.parse(readFileSync(file(seed), 'utf8'));
  for (const [n, id] of ids.entries()) writeFileSync(file(id), JSON.stringify({ ...saved, id, permissions: ['dontAsk', 'plan'][n], permissionsEpoch: 'old', beforePlan: 'ask' }));
  rmSync(join(world, 'fake/calls'), { recursive: true });

  const again = await started(t, world, ['claude'], NO_GIT_ON_PATH);
  const warmed = async (): Promise<(string | undefined)[]> => {
    const before = talks(world, 'claude').length;
    for (const id of ids) await ok(again, 'warm', { req: { conversationId: id, area: 'chat', choice: { vendor: 'claude' } } });
    await again.when(() => talks(world, 'claude').length === before + 2, 'the two processes');
    return talks(world, 'claude').slice(before).map(({ args }) => flag(args, '--permission-mode'));
  };
  for (const id of ids) {
    const opened = await open(again, id);
    assert.deepEqual(['permissions', 'permissionsEpoch', 'beforePlan'].filter((name) => name in opened), []);
  }
  assert.deepEqual(await warmed(), ['default', 'default']);
  await access(again, 'dontAsk');
  assert.deepEqual(await warmed(), ['bypassPermissions', 'bypassPermissions']);
});

test('a process made ready for a new chat never answers at a default the person left', async (t) => {
  const world = worldOf('warm');
  const engine = await started(t, world, ['claude'], NO_GIT_ON_PATH);
  await access(engine, 'plan');
  plays(world, 'claude', 'chat', undefined, true);
  await ok(engine, 'warm', { req: { area: 'chat', choice: { vendor: 'claude' } } });
  await access(engine, 'ask');
  const id = await send(engine, 'claude', ASKED);
  await engine.idle();
  assert.equal((await open(engine, id)).messages.at(-1).status, 'done');
  const answered = talks(world, 'claude').filter(({ sent }) => sent.some(({ in: line }) => line.type === 'user'));
  assert.deepEqual(answered.map(({ args }) => flag(args, '--permission-mode')), ['default']);
});
