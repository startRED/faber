// "Keep going" that brings nothing: the agent is asked once, and then the run stops. Ported from the tests of
// `engine/src/engine/dry_run.rs`: the gate alone over saved replies, and inside a conversation with the real turns and waits.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { type DryGate, dryRuns } from '../../../src/engine/dry_run.ts';
import type { Conversation, Message, ToolUse } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { type Desk, openDesk, settled } from './support/desk.ts';

const root = temporaryFolder('dry-run');
const HOUR = 3_600_000;
let desks = 0;
const desk = (): Promise<Desk> => openDesk({ folder: join(root, `${(desks += 1)}`) });

let replies = 0;
const reply = (at: number, more: Partial<Message> = {}): Message => ({ id: `r${(replies += 1)}`, role: 'assistant', text: 'Still waiting', at, status: 'done', ...more }) as Message;
const dry = (count: number, at: number): Message[] => Array.from({ length: count }, () => reply(at));
const add = (d: Desk, id: string, ...more: Message[]): void => void (d.s.conversations.get(id) as Conversation).messages.push(...more);
const stuck = (d: Desk, id: string): Conversation['stuck'] => (d.s.conversations.get(id) as Conversation | undefined)?.stuck;
const asked = (gate: DryGate): string => {
  assert.ok(typeof gate === 'object', `expected the ask, got ${JSON.stringify(gate)}`);
  return gate.ask;
};
/** A conversation whose last `count` replies, all begun now, delivered nothing. */
const waiting = async (count = 12): Promise<{ d: Desk; id: string; gate: () => DryGate }> => {
  const d = await desk();
  const { id } = d.s.conversations.create({ area: 'chat', messages: dry(count, d.clock.now()) });
  const runs = dryRuns(d.s);
  return { d, id, gate: () => runs.gate(id) };
};

test('a dozen turns and an hour ask once, three more stop it, and a person who goes on starts again', async () => {
  const { d, id, gate } = await waiting(11);
  const began = d.clock.now();
  d.clock.tick(HOUR - 1);
  assert.equal(gate(), 'go');
  add(d, id, reply(began));
  assert.equal(gate(), 'go', 'a millisecond short of the hour');
  d.clock.tick(1);
  const text = asked(gate());
  for (const part of ['The last 12 turns over 1.0 hours', 'US$0.00', 'Your last line: "Still waiting"', 'faber-wrap-up block with outcome blocked']) assert.ok(text.includes(part), part);
  assert.deepEqual(stuck(d, id), { noticedAt: d.clock.now(), since: began, turns: 12, wallMs: HOUR, usd: 0, askedAt: d.clock.now(), askTurns: 12 });
  assert.equal(gate(), 'go', 'it is asked once');
  add(d, id, ...dry(2, d.clock.now()));
  assert.equal(gate(), 'go', 'two replies after the ask are still its chance');
  add(d, id, reply(d.clock.now()));
  assert.equal(gate(), 'halt');
  assert.equal(stuck(d, id), undefined);
  asked(gate());
});

test('an hour with fewer than a dozen turns goes on', async () => {
  const { d, gate } = await waiting(11);
  d.clock.tick(5 * HOUR);
  assert.equal(gate(), 'go');
});

test('a commit, an edit or an answer to the person takes the mark away', async () => {
  const edit = { id: 'edit', name: 'Edit', input: { file_path: 'a.rs' }, ok: true } as ToolUse;
  const question = { id: 'q', role: 'user', text: 'Question?', at: 0 } as Message;
  for (const more of [[reply(0, { commits: ['done'] })], [reply(0, { tools: [edit] })], [question, reply(0)]]) {
    const { d, id, gate } = await waiting();
    d.clock.tick(HOUR);
    asked(gate());
    // Stamped before the run began, as after a clock that went back: it still ends it.
    add(d, id, ...more);
    dryRuns(d.s).clear(id);
    assert.equal(stuck(d, id), undefined);
    assert.equal(gate(), 'go');
  }
});

test('a new run after a delivery is not the one that was marked', async () => {
  const { d, id, gate } = await waiting();
  d.clock.tick(HOUR);
  asked(gate());
  add(d, id, reply(d.clock.now(), { commits: ['done'] }), reply(d.clock.now()));
  dryRuns(d.s).clear(id);
  assert.equal(stuck(d, id), undefined);
});

test('what a conversation it started delivers ends the ask, and the run counts from there', async () => {
  const { d, id, gate } = await waiting();
  d.clock.tick(HOUR);
  asked(gate());
  d.clock.tick(50_000);
  // A closed one: only its row in the list says what it delivered.
  d.disk.set('child', { id: 'child', title: 'Child', area: 'chat', createdAt: 0, updatedAt: 0, startedBy: id, sessions: {}, messages: [reply(d.clock.now(), { commits: ['commit'] })] } as unknown as Conversation);
  assert.equal(gate(), 'go');
  assert.equal(stuck(d, id), undefined);
  d.clock.tick(HOUR - 1);
  assert.equal(gate(), 'go');
  d.clock.tick(1);
  asked(gate());
});

test('the last line skips empty words', async () => {
  const { d, id, gate } = await waiting();
  const messages = (d.s.conversations.get(id) as Conversation).messages;
  for (const m of messages) m.text = '';
  (messages[10] as Message).text = 'Checking the queue.\n   \n';
  d.clock.tick(HOUR);
  assert.ok(asked(gate()).includes('Your last line: "Checking the queue."'));
});

// ---- Under Keep going ----

const wakes = (d: Desk, id: string): readonly (string | undefined)[] => (d.s.conversations.get(id)?.messages ?? []).filter((m) => m.role === 'user').map((m) => m.wake?.why);
const answers = async (d: Desk, id: string, more: Partial<Message> = {}): Promise<void> => {
  d.clock.tick(90_000);
  const { reply: now } = d.s.turns.current(id) as { reply: string };
  d.says(id, { type: 'text', text: 'Still waiting for the build.' });
  d.s.conversations.message(id, now, (m) => void Object.assign(m, more));
  d.done(id);
  await settled();
};
/** Eleven turns that brought nothing in the last hour, and a twelfth under way. */
const going = async (): Promise<{ d: Desk; id: string }> => {
  const d = await desk();
  d.clock.tick(2 * HOUR);
  const { id } = await d.working('project', { messages: dry(11, d.clock.now() - HOUR) });
  await d.call('keep_going', { id, on: true });
  return { d, id };
};

test('Keep going asks its agent, gives it three turns and stops', async () => {
  const { d, id } = await going();
  await answers(d, id);
  assert.deepEqual(wakes(d, id), ['wake.asked', 'wake.stuck']);
  assert.ok(d.s.conversations.get(id)?.messages.at(-2)?.text.startsWith('The last 12 turns over 1.0 hours delivered nothing'));
  await answers(d, id);
  await answers(d, id);
  assert.deepEqual(wakes(d, id).slice(2), ['wake.keepGoing', 'wake.keepGoing']);
  await answers(d, id);
  assert.equal(d.lastOf(id).halt, 'reason.keepGoing.stuck');
  assert.deepEqual([d.s.conversations.get(id)?.keepGoing, stuck(d, id), d.s.turns.current(id)], [undefined, undefined, undefined]);
});

test('a turn that delivers takes the mark away as it ends, also with Keep going off', async () => {
  const { d, id } = await going();
  await answers(d, id);
  assert.ok(stuck(d, id));
  await d.call('keep_going', { id, on: false });
  await answers(d, id, { commits: ['done'] });
  assert.equal(stuck(d, id), undefined);
});

test('an ask that never went out has not been made', async () => {
  const { d, id } = await going();
  d.failing.saves = true;
  await answers(d, id);
  assert.deepEqual(wakes(d, id), ['wake.asked']);
  assert.deepEqual([stuck(d, id)?.askedAt, stuck(d, id)?.askTurns], [undefined, 0]);
});
