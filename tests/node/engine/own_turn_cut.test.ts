// A turn the CLI began by itself and Faber interrupts: its end is nobody else's. The real conversations, turns, sessions and
// Claude's driver, over agents that are only pipes. What joins the conversation is in own_turn.test.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EngineEvent } from '../../../src/contract/driver.ts';
import type { ModuleFactory } from '../../../src/contract/ports.ts';
import { type FakeServer, type FakeTree, greet, openAs, turnEnded, turnStarted } from '../drivers/codex-wire.ts';
import { Fail } from '../../../src/shared/failure.ts';
import { temporaryFolder } from '../temp.ts';
import { openDesk, settled } from './support/desk.ts';
import { until } from './support/local_desk.ts';
import { standIns } from './support/modules.ts';
import { both, held, type World } from './support/start_world.ts';

const SESSION = '0f0f0f0f-1111-4222-8333-444444444444';
const init = (w: World) => ({ type: 'system', subtype: 'init', session_id: SESSION, model: w.model, tools: [] });
const begins = { type: 'stream_event', parent_tool_use_id: null, session_id: SESSION, event: { type: 'message_start', message: { id: 'm', role: 'assistant', content: [] } } };
const says = (text: string) => ({ type: 'stream_event', parent_tool_use_id: null, session_id: SESSION, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } });
const result = (text: string, total: number, ok = true) => ({ type: 'result', subtype: ok ? 'success' : 'error_during_execution', is_error: !ok, session_id: SESSION, result: text, total_cost_usd: total, usage: { input_tokens: 1, output_tokens: 1 } });
const texts = (w: World): (string | undefined)[][] => (w.d.s.conversations.get(w.id)?.messages ?? []).map((m) => [m.role, m.wake?.why ?? m.status, m.text]);
const at = (w: World): boolean => w.d.s.turns.current(w.id) === undefined;
const interrupts = (w: World): number => w.agents[0]?.written.filter((line) => line.type === 'control_request' && line.request?.subtype === 'interrupt').length ?? 0;
/** A first answer that ended. */
const answered = async (w: World): Promise<void> => {
  await w.send('Build it');
  await until('the agent is asked', () => w.asked().flat().length === 1);
  w.agents[0]?.say(init(w), begins, says('It builds.'), result('It builds.', 0.01));
  await until('the reply ends', () => at(w));
};
const spending = (w: World): unknown[][] => {
  const spent: unknown[][] = [];
  Object.assign(w.d.s.routing, { spent: (one: { costUsd?: number; part: string }) => void spent.push([one.part, one.costUsd]) });
  return spent;
};

test('what the agent says when its command ended is a reply of its own, and what is typed meanwhile waits for it', both(async (w) => {
  await answered(w);
  const spent = spending(w);
  w.agents[0]?.say(begins, says('The build passed.'));
  await until('the turn is shown', () => !at(w));
  await w.send('And the tests?');
  assert.deepEqual([w.d.s.conversations.get(w.id)?.queued?.map((q) => q.text), w.asked().flat().length, interrupts(w)], [['And the tests?'], 1, 0]);
  w.agents[0]?.say(result('The build passed.', 0.03));
  await until('the message goes', () => w.asked().flat().length === 2);
  assert.deepEqual(texts(w).slice(2, 4), [
    ['user', 'wake.commandDone', 'A background command you started has ended. Read its result and go on with the task.'],
    ['assistant', 'done', 'The build passed.'],
  ]);
  w.agents[0]?.say(begins, says('They pass.'), result('They pass.', 0.04));
  await until('it ends', () => at(w));
  assert.deepEqual(texts(w).slice(4), [['user', undefined, 'And the tests?'], ['assistant', 'done', 'They pass.']]);
  assert.deepEqual(spent.map((one) => one.map((part) => (typeof part === 'number' ? Number(part.toFixed(6)) : part))), [['main', 0.02], ['main', 0.01]], 'each turn is paid once');
}, ['claude']));

test('after a Stop it is interrupted, and the next message waits until it ended: no answer is taken for another', both(async (w) => {
  await answered(w);
  await w.d.call('interrupt', { id: w.id });
  await settled();
  const before = interrupts(w);
  const spent = spending(w);
  w.agents[0]?.say(begins, says('SECRET WORK'));
  await until('it is interrupted', () => interrupts(w) === before + 1);
  await w.send('What is the weather?');
  await settled();
  assert.equal(w.asked().flat().length, 1, 'it waits');
  w.agents[0]?.say(result('', 0.015, false));
  await until('the message goes', () => w.asked().flat().length === 2);
  w.agents[0]?.say(begins, says('It rains.'), result('It rains.', 0.02));
  await until('it ends', () => at(w));
  assert.deepEqual(texts(w).slice(2), [['user', undefined, 'What is the weather?'], ['assistant', 'done', 'It rains.']]);
  assert.equal(spent.length, 2, 'what the interrupted one cost counts too');
}, ['claude']));

test('one that begins while a message is on its way is interrupted, and the message goes once it ended', both(async (w) => {
  await answered(w);
  let go = (): void => {};
  let reached = false;
  w.during.settings = () => ((reached = true), new Promise<void>((resolve) => void (go = resolve)));
  const sending = w.send('And the tests?');
  await until('the start waits', () => reached);
  w.agents[0]?.say(begins, says('The build passed.'));
  await until('it is interrupted', () => interrupts(w) === 1);
  w.during.settings = async () => {};
  go();
  await settled();
  assert.equal(w.asked().flat().length, 1, 'it waits');
  w.agents[0]?.say(result('', 0.02, false));
  await sending;
  await until('the message goes', () => w.asked().flat().length === 2);
  assert.equal(w.last().status, 'streaming');
  w.agents[0]?.say(begins, says('They pass.'), result('They pass.', 0.03));
  await until('it ends', () => at(w));
  assert.deepEqual([w.last().status, w.last().text], ['done', 'They pass.']);
}, ['claude']));

test('a message sent after a Stop whose agent never comes back goes to another agent, once', both(async (w) => {
  const echo = (content: string) => ({ type: 'user', isReplay: true, message: { content } });
  await w.send('Build it');
  await until('the agent is asked', () => w.asked().flat().length === 1);
  w.agents[0]?.say(init(w), echo(JSON.parse(w.asked()[0]![0]!)), begins, says('It builds.'), result('It builds.', 0.01));
  await until('the reply ends', () => at(w));
  await w.send('And the tests?');
  await until('it goes', () => w.asked().flat().length === 2);
  w.agents[0]?.say(begins, says('The build passed.'));
  await settled();
  await w.d.call('interrupt', { id: w.id });
  await until('it is interrupted', () => interrupts(w) === 1);
  w.fasterAgents(100);
  w.agents[0]?.say({ ...result('', 0.02, false), origin: { kind: 'task-notification' } });
  await until('the reply is stopped', () => at(w));
  await w.send('What is the weather?');
  await until('another agent gets it', () => w.asked()[1]?.length === 1);
  assert.match(w.asked()[1]![0]!, /What is the weather\?/);
  assert.ok(!w.asked()[0]!.some((words) => words.includes('weather')) && w.agents[0]?.killed);
  w.agents[1]?.say(init(w), begins, says('It rains.'), result('It rains.', 0.01));
  await until('it ends', () => at(w));
  assert.deepEqual([w.last().status, w.last().text, w.last().error, w.last().note], ['done', 'It rains.', undefined, undefined]);
}, ['claude']));

test('one that was interrupted and whose process goes holds back nobody', both(async (w) => {
  await answered(w);
  await w.d.call('interrupt', { id: w.id });
  w.agents[0]?.say(begins);
  await settled();
  await w.send('What is the weather?');
  w.agents[0]?.exit();
  await until('another agent gets it', () => w.asked()[1]?.length === 1);
}, ['claude']));

test('a reply that is stopped while it waits for one says that it ended, once that one is over', both(async (w) => {
  await answered(w);
  const told: unknown[] = [];
  w.d.s.news.on('turnEnded', ({ reply, ok, stopped }) => void told.push([reply, ok, stopped]));
  const start = held(w, 'settings');
  void w.send('And the tests?');
  await until('the start waits', start.reached);
  w.agents[0]?.say(begins, says('The build passed.'));
  await until('it is interrupted', () => interrupts(w) === 1);
  start.go();
  await settled();
  await w.d.call('interrupt', { id: w.id });
  await settled();
  assert.deepEqual([w.last().status, told], ['stopped', []], 'the conversation is not free yet');
  w.agents[0]?.say(result('', 0.02, false));
  await until('it is told', () => told.length > 0);
  assert.deepEqual([told, w.asked().flat().length], [[[w.last().id, false, true]], 1]);
}, ['claude']));

test('a start that fails while one is being interrupted says that its reply ended, once that one is over', both(async (w) => {
  await answered(w);
  const told: unknown[] = [];
  w.d.s.news.on('turnEnded', ({ reply, ok }) => void told.push([reply, ok]));
  const start = Promise.withResolvers<void>();
  let reached = false;
  w.during.settings = () => ((reached = true), start.promise);
  const sent = w.send('And the tests?');
  await until('the start waits', () => reached);
  w.agents[0]?.say(begins);
  await until('it is interrupted', () => interrupts(w) === 1);
  start.reject(new Fail('error.workingFolder'));
  assert.equal(await sent, 'error.workingFolder');
  assert.deepEqual(told, [], 'the conversation is not free yet');
  w.agents[0]?.say(result('', 0.02, false));
  await until('it is told', () => told.length > 0);
  assert.deepEqual(told, [[w.last().id, false]]);
}, ['claude']));

test('a Codex turn that ignores its interrupt holds back the next message no longer than its server, though nobody confirms the end of that', both(async (w) => {
  void w.send('Fix the login page');
  await until('a server starts', () => w.wires.length === 1);
  const server = w.wires[0] as FakeServer;
  server.killConfirms = false;
  await greet(server);
  await openAs(server, 'thread');
  server.reply(await server.expect('turn/start'), { turn: { id: 'turn' } });
  server.emit(turnStarted('thread', 'turn'));
  server.emit(turnEnded('thread', 'turn'));
  await until('the reply ends', () => at(w));
  w.d.s.conversations.edit(w.id, 'turns', (c) => void (c.stopped = true));
  w.servers.faster(50);
  server.emit(turnStarted('thread', 'own'));
  await server.expect('turn/interrupt');
  void w.send('and now?');
  await until('another server starts', () => w.wires.length === 2);
  w.servers.faster(1);
  const next = w.wires[1] as FakeServer;
  await greet(next);
  await openAs(next, 'thread', 'thread/resume');
  assert.match(JSON.stringify((await next.expect('turn/start'))['params'].input), /and now\?/);
  // The rest of it ends at last, so that Faber can close.
  (server.tree as FakeTree).stopped = true;
}, ['codex']));

const OWN: EngineEvent = { type: 'ownTurn' };
const DONE: EngineEvent = { type: 'done', ok: true, reason: '', inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0, incomplete: false };
test('checks that end while one is being interrupted leave the end of their reply, and what goes on from it, to after that', async () => {
  let holds = true;
  const checks: ModuleFactory<'checks'> = (s) => ({ port: { ...(standIns.checks as ModuleFactory<'checks'>)(s).port, holdsEnd: () => holds } });
  const d = await openDesk({ folder: temporaryFolder('own-turn'), replaced: { checks } });
  const { id } = await d.working();
  const told: string[] = [];
  d.s.news.on('turnEnded', ({ reply }) => void told.push(reply));
  const { carryOn } = d.s.waits;
  Object.assign(d.s.waits, { carryOn: (of: string) => (told.push('carry on'), carryOn(of)) });
  const turn = d.s.turns.current(id);
  assert.ok(turn);
  d.says(id, DONE);
  holds = false;
  d.says(id, OWN);
  assert.equal(d.commands.filter(({ command }) => command.kind === 'interrupt').length, 1);
  d.s.turns.checked(turn);
  await settled();
  assert.deepEqual(told, [], 'the conversation is not free yet');
  d.says(id, DONE);
  await settled();
  assert.deepEqual(told, ['carry on', turn.reply]);
});
test('nobody is there for one when its checks run, its goal has no money left or a compaction is due', async () => {
  const state = { checks: false };
  const checks: ModuleFactory<'checks'> = (s) => ({ port: { ...(standIns.checks as ModuleFactory<'checks'>)(s).port, running: () => state.checks } });
  const cases = {
    'nothing against it': [() => {}, 0],
    'checks run': [() => void (state.checks = true), 1],
    'no money left': [(d, id) => {
      d.around.capped = true;
      d.s.conversations.edit(id, 'goals', (c) => void (c.goalFix = 'p'));
    }, 1],
    'a compaction is due': [(d) => Object.assign(d.s.sessions, { context: { planned: () => true, due: () => false, drop: () => {} } }), 1],
  } as Record<string, [(d: Awaited<ReturnType<typeof openDesk>>, id: string) => void, number]>;
  for (const [name, [make, stops]] of Object.entries(cases)) {
    state.checks = false;
    const d = await openDesk({ folder: temporaryFolder('own-turn'), replaced: { checks } });
    const { id } = await d.working();
    d.done(id);
    make(d, id);
    const count = d.s.conversations.get(id)?.messages.length ?? 0;
    d.says(id, OWN);
    assert.deepEqual([d.commands.filter(({ command }) => command.kind === 'interrupt').length, (d.s.conversations.get(id)?.messages.length ?? 0) - count], [stops, stops ? 0 : 2], name);
  }
});
