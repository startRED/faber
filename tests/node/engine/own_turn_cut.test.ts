// A turn the CLI began by itself and Faber interrupts: its end is nobody else's. The real conversations, turns, sessions and
// Claude's driver, over agents that are only pipes. What joins the conversation is in own_turn.test.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EngineEvent } from '../../../src/contract/driver.ts';
import type { ModuleFactory } from '../../../src/contract/ports.ts';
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

test('one that was interrupted and whose process goes holds back nobody', both(async (w) => {
  await answered(w);
  await w.d.call('interrupt', { id: w.id });
  w.agents[0]?.say(begins);
  await settled();
  await w.send('What is the weather?');
  w.agents[0]?.exit();
  await until('another agent gets it', () => w.asked()[1]?.length === 1);
}, ['claude']));

test('one that begins while the chat moves to a project is interrupted: its process is about to go', both(async (w) => {
  await answered(w);
  const over = (w.d.s.turns as unknown as { moving(id: string): () => void }).moving(w.id);
  const before = texts(w).length;
  w.agents[0]?.say(begins, says('The build passed.'));
  await until('it is interrupted', () => interrupts(w) === 1);
  assert.deepEqual([texts(w).length, at(w)], [before, true], 'no reply that nobody would end');
  const sending = w.send('And the tests?');
  w.d.s.sessions.retire(w.id, true);
  over();
  await sending;
  await until('the message goes to a new agent', () => w.asked()[1]?.length === 1);
}, ['claude']));

test('the end of a reply that comes while one is being interrupted is told once that is over', both(async (w) => {
  await answered(w);
  const ends: [string, boolean][] = [];
  w.d.s.news.on('turnEnded', ({ reply, stopped }) => void ends.push([reply, stopped]));
  const start = held(w, 'settings');
  void w.send('And the tests?');
  await until('the start waits', start.reached);
  w.agents[0]?.say(begins, says('The build passed.'));
  await until('it is interrupted', () => interrupts(w) === 1);
  start.go();
  await settled();
  await w.d.call('interrupt', { id: w.id });
  await settled();
  assert.deepEqual([w.last().status, ends], ['stopped', []], 'the conversation is not free yet');
  w.agents[0]?.say(result('', 0.02, false));
  await until('its end is told', () => ends.length > 0);
  assert.deepEqual(ends, [[w.last().id, true]]);
}, ['claude']));

const OWN: EngineEvent = { type: 'ownTurn' };
const DONE: EngineEvent = { type: 'done', ok: true, reason: '', inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0, incomplete: false };
test('checks that end while one is being interrupted leave the end of their reply to be told after it', async () => {
  let holds = true;
  const checks: ModuleFactory<'checks'> = (s) => ({ port: { ...(standIns.checks as ModuleFactory<'checks'>)(s).port, holdsEnd: () => holds } });
  const d = await openDesk({ folder: temporaryFolder('own-turn'), replaced: { checks } });
  const { id } = await d.working();
  const ends: string[] = [];
  d.s.news.on('turnEnded', ({ reply }) => void ends.push(reply));
  const turn = d.s.turns.current(id);
  assert.ok(turn);
  d.says(id, DONE);
  holds = false;
  d.says(id, OWN);
  assert.equal(d.commands.filter(({ command }) => command.kind === 'interrupt').length, 1);
  d.s.turns.checked(turn);
  await settled();
  assert.deepEqual(ends, [], 'the conversation is not free yet');
  d.says(id, DONE);
  await settled();
  assert.deepEqual(ends, [turn.reply]);
});
test('nobody is there for one when its checks run, files go back, its goal has no money left or a compaction is due', async () => {
  const state = { checks: false, blocked: false };
  const checks: ModuleFactory<'checks'> = (s) => ({ port: { ...(standIns.checks as ModuleFactory<'checks'>)(s).port, running: () => state.checks } });
  const changes: ModuleFactory<'changes'> = (s) => ({ port: { ...(standIns.changes as ModuleFactory<'changes'>)(s).port, blocked: () => state.blocked } });
  const cases = {
    'nothing against it': [() => {}, 0],
    'checks run': [() => void (state.checks = true), 1],
    'files go back': [() => void (state.blocked = true), 1],
    'no money left': [(d, id) => {
      d.around.capped = true;
      d.s.conversations.edit(id, 'goals', (c) => void (c.goalFix = 'p'));
    }, 1],
    'a compaction is due': [(d) => Object.assign(d.s.sessions, { context: { planned: () => true, due: () => false, drop: () => {} } }), 1],
  } as Record<string, [(d: Awaited<ReturnType<typeof openDesk>>, id: string) => void, number]>;
  for (const [name, [make, stops]] of Object.entries(cases)) {
    Object.assign(state, { checks: false, blocked: false });
    const d = await openDesk({ folder: temporaryFolder('own-turn'), replaced: { checks, changes } });
    const { id } = await d.working();
    d.done(id);
    make(d, id);
    const count = d.s.conversations.get(id)?.messages.length ?? 0;
    d.says(id, OWN);
    assert.deepEqual([d.commands.filter(({ command }) => command.kind === 'interrupt').length, (d.s.conversations.get(id)?.messages.length ?? 0) - count], [stops, stops ? 0 : 2], name);
  }
});
