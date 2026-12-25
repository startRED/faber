// The compaction of a conversation's context: the one an agent asks for, the one "Keep going" makes, "Compact now", a fresh
// start, and the person's words that go back afterwards. Ported from `engine/src/engine/compact.rs`, `engine/tests/compact.rs`,
// the recall tests of `by_itself.rs` and the texts of `engine-drivers/src/sibling.rs`.
//
// Left out: what the CLIs say on the wire while they compact and the parts of the meter (the drivers' tests), the meter itself
// (sessions), and the kit checks a start may wait for (tools).
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import type { DoneEvent } from '../../../src/contract/driver.ts';
import { boundaryDue, type Compaction, compaction } from '../../../src/engine/compact.ts';
import { clearedText, contextSize, pinnedText, recallText } from '../../../src/engine/compact/words.ts';
import type { Conversation, Message, QueuedTurn, Vendor, WrapUp } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { type Desk, type DeskOptions, keyOf, openDesk, settled } from './support/desk.ts';

const root = temporaryFolder('compact');
let desks = 0;
interface Bench {
  readonly d: Desk;
  readonly c: Compaction;
  readonly ended: string[];
  readonly asked: string[];
  steps: boolean;
}
/** The desk with the piece wired as `turns` and `sessions` do it. */
const bench = async (more: Partial<DeskOptions> = {}): Promise<Bench> => {
  const d = await openDesk({ folder: join(root, `${(desks += 1)}`), ...more });
  const b = { d, ended: [] as string[], asked: [] as string[], steps: false } as unknown as { -readonly [K in keyof Bench]: Bench[K] };
  b.c = compaction(d.s, {
    betweenSteps: () => b.steps,
    queue: (id, text, wake) =>
      void d.s.conversations.edit(id, 'turns', (c) => {
        const item: QueuedTurn = { id: d.s.newId(), text, wake, at: d.clock.now(), choice: c.choice ?? { vendor: 'auto' } };
        c.queued = [...(c.queued ?? []), item];
      }),
    drain: (id) => d.s.turns.drain(id),
    sendAsked: (id) => void b.asked.push(id),
    ended: (id) => void b.ended.push(id),
  });
  Object.assign(d.s.sessions, { compactAtBoundary: b.c.atBoundary });
  return b;
};
const compacts = ({ d }: Bench): number => d.commands.filter(({ command }) => command.kind === 'compact').length;
const interrupts = ({ d }: Bench): number => d.commands.filter(({ command }) => command.kind === 'interrupt').length;
const sent = ({ d }: Bench): string[] => d.commands.flatMap(({ command }) => (command.kind === 'send' ? [command.turn.text] : []));
const waiting = ({ d }: Bench, id: string): (string | undefined)[] => (d.s.conversations.get(id)?.queued ?? []).map((q) => q.wake?.why ?? q.text);
const over = (ok: boolean): DoneEvent => ({ type: 'done', ok, reason: '', inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0, incomplete: false });
const says = ({ d, c }: Bench, id: string, event: Parameters<Compaction['heard']>[2]): boolean => c.heard(id, d.live.get(id)?.vendor ?? 'claude', event);
const compacting = ({ d }: Bench, id: string): boolean => d.s.conversations.get(id)?.compacting ?? false;
/** The turn ended well with a compaction asked for, and it runs. */
const running = async (b: Bench, next?: string): Promise<string> => {
  const { id } = await b.d.working('project');
  assert.ok(b.c.plan(id, next).ok);
  assert.equal(b.c.due(id), false, 'never inside the turn');
  b.d.done(id);
  assert.equal(b.c.due(id), true);
  assert.equal(b.c.due(id), true, 'nothing else goes out meanwhile');
  assert.equal(compacts(b), 1);
  return id;
};
const wait = (b: Bench, id: string, text: string): Promise<unknown> => b.d.s.turns.send({ conversationId: id, area: 'project', projectId: 'p', text, images: [], files: [], choice: { vendor: 'claude' } } as never);

// ---- What the agent asks for ----

test('it compacts when the turn ended, and its own next goes behind what already waited', async () => {
  const b = await bench();
  const next = 'Finish the docs page: the lexer section is left.';
  const id = await running(b, next);
  assert.equal(b.d.s.turns.busy(id), true, 'it is work: no idle timer takes its process');
  await wait(b, id, 'Also the footer');
  assert.equal(sent(b).length, 1, 'nothing goes out before its end');
  assert.equal(says(b, id, { type: 'text', text: 'Summary.' }), true, 'its words belong to no reply');
  assert.equal(says(b, id, { type: 'context', used: 9 }), false, 'news of the meter is the same as ever');
  assert.equal(says(b, id, { type: 'ownTurn' }), false, 'a turn the agent begins by itself is for the turns to take or stop');
  assert.equal(says(b, id, over(true)), true);
  await settled();
  assert.equal(compacting(b, id), false);
  assert.ok(sent(b)[1]?.startsWith('Also the footer'));
  assert.deepEqual(waiting(b, id), ['wake.compacted']);
  b.d.done(id);
  await settled();
  assert.ok(sent(b)[2]?.startsWith(`The conversation was compacted. Continue: ${next}`));
});

test('with no next the conversation waits for the person, and whoever started it hears', async () => {
  const b = await bench();
  const id = await running(b);
  says(b, id, over(true));
  await settled();
  assert.equal(sent(b).length, 1);
  assert.deepEqual(b.ended, [id]);
});

test('a turn that fails or is stopped takes its request with it', async () => {
  for (const drop of [true, false]) {
    const b = await bench();
    const { id } = await b.d.working('project');
    b.c.plan(id, 'x');
    b.d.done(id, false);
    // `turns` says it at once; the next look finds it out too.
    if (drop) b.c.drop(id);
    assert.equal(b.c.due(id), false);
    await wait(b, id, 'again');
    b.d.done(id);
    await settled();
    assert.equal(b.c.due(id), false);
    assert.equal(compacts(b), 0);
  }
});

test('one that failed goes on from the context before, after what waited', async () => {
  const b = await bench();
  const id = await running(b, 'Finish the docs.');
  await wait(b, id, 'Also the footer');
  says(b, id, { type: 'error', message: 'x', fatal: false });
  says(b, id, over(false));
  await settled();
  assert.ok(sent(b)[1]?.startsWith('Also the footer'));
  assert.deepEqual(waiting(b, id), ['wake.compactFailed'], 'once, however often its end is said');
});

test('a process that dies while it compacts loses nothing: the note goes out on a new one', async () => {
  const b = await bench();
  const id = await running(b, 'Finish the docs.');
  assert.equal(says(b, id, { type: 'error', message: 'error.driverStopped', fatal: true }), false);
  const { sid } = b.d.live.get(id) as { sid: number };
  b.d.live.delete(id);
  b.d.s.news.say('sessionEnded', { conversation: id, sid, vendor: 'claude' });
  await settled();
  assert.equal(compacting(b, id), false);
  assert.ok(sent(b)[1]?.includes('could not confirm that the conversation was compacted. Continue: Finish the docs.'));
});

test('a session taken away for another reason ends it with nothing to follow', async () => {
  const b = await bench();
  const id = await running(b, 'Finish the docs.');
  const { sid } = b.d.live.get(id) as { sid: number };
  b.d.s.news.say('sessionEnded', { conversation: id, sid: sid - 1, vendor: 'claude' });
  assert.equal(compacting(b, id), true, 'an older one says nothing about it');
  b.d.s.news.say('sessionEnded', { conversation: id, sid, vendor: 'claude' });
  await settled();
  assert.equal(compacting(b, id), false);
  assert.equal(sent(b).length, 1);
});

test('after Stop nothing goes out by itself but what the person sent since', async () => {
  const b = await bench();
  const id = await running(b, 'Go on with the footer.');
  await wait(b, id, 'Also the sidebar');
  b.d.s.turns.interrupt(id, true);
  b.c.drop(id);
  assert.equal(interrupts(b), 1);
  says(b, id, over(false));
  await settled();
  assert.equal(compacting(b, id), false);
  assert.equal(sent(b).length, 1);
  assert.deepEqual(waiting(b, id), ['Also the sidebar']);
  assert.deepEqual(b.asked, [id]);
});

test('Codex says the result apart, and one nobody confirmed is not used again', async () => {
  for (const outcome of ['applied', 'failed', 'unconfirmed'] as const) {
    const b = await bench({ vendor: 'codex' });
    const id = await running(b, 'Write the lexer section.');
    assert.equal(says(b, id, over(true)), true);
    assert.equal(says(b, id, { type: 'error', message: 'x', fatal: false }), true);
    assert.equal(compacting(b, id), true, 'the end of a reply is not the end of it');
    says(b, id, { type: 'compactFinished', outcome });
    await settled();
    assert.equal(compacting(b, id), false);
    if (outcome === 'unconfirmed') {
      assert.deepEqual([sent(b).length, waiting(b, id)], [1, ['wake.compactFailed']], 'the queue is kept and nothing goes out');
      assert.equal(b.d.lastOf(id).error, 'error.rewind.stopUnconfirmed');
      assert.ok(b.d.retired.includes(id));
    } else assert.equal(b.d.s.conversations.get(id)?.messages.at(-2)?.wake?.why, outcome === 'applied' ? 'wake.compacted' : 'wake.compactFailed');
  }
});

test('an agent with no process, or one that compacts, plans nothing', async () => {
  const b = await bench();
  const { id } = b.d.s.conversations.create({ area: 'project', projectId: 'p' });
  assert.equal(b.c.plan(id).ok, false);
  assert.equal(b.c.planClear(id, 'x').ok, false);
  const busy = await running(b);
  assert.equal(b.c.plan(busy, 'x').ok, false);
  assert.equal(b.c.planClear(busy, 'x').ok, false);
});

// ---- How long it takes ----

const minutes = (b: Bench, id: string): number | undefined => (b.d.lastOf(id).stall?.kind === 'compacting' ? b.d.lastOf(id).stall?.minutes : undefined);
const walk = (b: Bench, secs: number): void => {
  for (let at = 0; at < secs; at += 30) b.d.clock.tick(30_000);
};

test('one that takes long says so, is stopped at its limit, and everything goes on', async () => {
  const b = await bench();
  const id = await running(b, 'Go on with the footer.');
  await wait(b, id, 'Also the sidebar');
  walk(b, 270);
  assert.equal(minutes(b, id), undefined, 'a few minutes are normal');
  walk(b, 60);
  assert.equal(minutes(b, id), 5);
  walk(b, 540);
  assert.equal(interrupts(b), 0);
  walk(b, 30);
  assert.equal(interrupts(b), 1);
  walk(b, 60);
  assert.equal(interrupts(b), 1, 'asked once');
  says(b, id, over(false));
  await settled();
  assert.ok(sent(b)[1]?.startsWith('Also the sidebar'));
  assert.deepEqual(waiting(b, id), ['wake.compactFailed']);
  assert.ok(b.d.s.conversations.get(id)?.messages.every((m) => m.stall === undefined), 'the notice went');
});

test('a model on this PC has longer, and the time the PC slept is nobody’s', async () => {
  const local = await bench({ vendor: 'local' });
  await running(local);
  walk(local, 7000);
  assert.equal(interrupts(local), 0);
  walk(local, 210);
  assert.equal(interrupts(local), 1);
  const slept = await bench();
  const id = await running(slept);
  slept.d.clock.tick(30_000);
  // One look, much later than it was due.
  const { now } = slept.d.clock;
  slept.d.clock.now = () => now() + 3_600_000;
  slept.d.clock.tick(30_000);
  assert.deepEqual([interrupts(slept), minutes(slept, id)], [0, undefined]);
});

test('a conversation that leaves, or Faber closing, leaves no timer', async () => {
  const b = await bench();
  const id = await running(b);
  b.d.s.news.say('gone', { conversation: id, removed: true });
  walk(b, 1000);
  assert.equal(interrupts(b), 0);
  const closing = await bench();
  await running(closing);
  closing.c.stop();
  walk(closing, 1000);
  assert.equal(interrupts(closing), 0);
});

// ---- Compact now ----

test('Compact now runs at once with nothing after it, and is refused while anything else is under way', async () => {
  const b = await bench();
  const { id } = await b.d.working('project');
  assert.equal(await keyOf(b.c.now(id)), 'error.compact.busy');
  b.d.done(id);
  assert.equal(await keyOf(b.c.now(id)), 'ok');
  assert.equal(await keyOf(b.c.now(id)), 'ok');
  assert.equal(compacts(b), 1, 'a second click asks nothing');
  says(b, id, over(true));
  await settled();
  assert.equal(sent(b).length, 1);
  b.d.s.conversations.edit(id, 'turns', (c) => void (c.queued = [{ id: 'q', text: 'x', choice: { vendor: 'claude' }, at: 1 }]));
  assert.equal(await keyOf(b.c.now(id)), 'error.compact.busy');
  b.d.s.conversations.edit(id, 'turns', (c) => void delete c.queued);
  await b.d.s.projects.edit('p', (p) => ({ ...p, paused: true }));
  assert.equal(await keyOf(b.c.now(id)), 'reason.project.paused');
  assert.equal(await keyOf(b.c.now('nobody')), 'error.conversationGone');
});

test('a closed process is opened again on the AI of the last reply, and a start that fails says why and holds nothing', async () => {
  const b = await bench();
  const { id } = await b.d.working('project');
  b.d.done(id);
  b.d.live.delete(id);
  assert.equal(await keyOf(b.c.now(id)), 'ok');
  assert.equal(compacts(b), 1);
  says(b, id, over(true));

  const { sessions } = b.d.s;
  const { start } = sessions;
  let vendor: Vendor | undefined;
  Object.assign(sessions, { start: async (_: string, pick: { vendor: Vendor }) => { vendor = pick.vendor; throw new Error('gone'); } });
  b.d.live.delete(id);
  assert.notEqual(await keyOf(b.c.now(id)), 'ok');
  assert.equal(vendor, 'claude');
  assert.equal(compacting(b, id), false);
  // One the agent asked for keeps its note.
  Object.assign(sessions, { start });
  await wait(b, id, 'more');
  b.c.plan(id, 'Go on.');
  b.d.done(id);
  b.d.live.delete(id);
  Object.assign(sessions, { start: async (one: string, pick: never, mode: string) => { if (mode === 'compact') throw new Error('gone'); return start(one, pick, mode as never); } });
  assert.equal(b.c.due(id), true);
  await settled();
  assert.equal(compacting(b, id), false);
  assert.ok(sent(b).at(-1)?.includes('Continue: Go on.'));
});

test('Stop while the process opens compacts nothing', async () => {
  const b = await bench();
  const { id } = await b.d.working('project');
  b.d.done(id);
  b.d.live.delete(id);
  const now = keyOf(b.c.now(id));
  await Promise.resolve();
  b.c.drop(id);
  await now;
  await settled();
  assert.equal(compacts(b), 0);
  assert.equal(compacting(b, id), false);
});

// ---- Keep going ----

test('a context is compacted after a task from a quarter of its window, and otherwise from three fifths', () => {
  const at = (used: number, window: number, closed: boolean): boolean => boundaryDue({ used, window }, closed);
  assert.deepEqual([at(99_999, 400_000, true), at(100_000, 400_000, true)], [false, true]);
  assert.deepEqual([at(239_999, 400_000, false), at(240_000, 400_000, false)], [false, true]);
  // A small context is mostly the model's own base: never worth a summary.
  assert.deepEqual([at(79_999, 150_000, true), at(80_000, 150_000, true)], [false, true]);
});

const holdsTokens = ({ d }: Bench, id: string, used: number): void => void d.s.conversations.edit(id, 'sessions', (c) => void (c.context = { used, window: 1_000_000 }));
const closesTask = ({ d }: Bench, id: string): void => void d.s.conversations.message(id, d.lastOf(id).id, (m) => void (m.wrapUp = { recap: 'One task.', done: false } as WrapUp));

test('Keep going compacts a large context between two tasks, then sends its turn, and never asks again in a loop', async () => {
  const b = await bench();
  const { id } = await b.d.working('project');
  await b.d.call('keep_going', { id, on: true });
  const turn = async (used: number, closed: boolean): Promise<void> => {
    holdsTokens(b, id, used);
    if (closed) closesTask(b, id);
    b.d.done(id);
    await settled();
    // One that did nothing rests first.
    b.d.clock.tick(400_000);
    await settled();
  };
  await turn(200_000, true);
  assert.deepEqual([compacts(b), sent(b).length], [0, 2], 'small: on at once');
  await turn(400_000, false);
  assert.deepEqual([compacts(b), sent(b).length], [0, 3], 'it closed nothing');
  await turn(300_000, true);
  assert.deepEqual([compacts(b), sent(b).length], [1, 3]);
  says(b, id, over(true));
  await settled();
  assert.equal(sent(b).length, 4);
  await turn(700_000, false);
  assert.deepEqual([compacts(b), sent(b).length], [2, 4]);
  says(b, id, over(false));
  await settled();
  assert.deepEqual([compacts(b), sent(b).length], [2, 5], 'one that failed goes on with the turn');
});

test('it compacts by itself only on an AI with room, and with money for a goal', async () => {
  for (const stops of ['room', 'money', 'nothing'] as const) {
    const b = await bench();
    const { id } = await b.d.working('project', { keepGoing: { turns: 1, work: 1, failed: 0, idle: 0, since: 0, switches: 0, answered: 0 }, ...(stops === 'money' ? { goalFix: 'g' } : {}) } as Partial<Conversation>);
    b.d.around.capped = stops === 'money';
    holdsTokens(b, id, 900_000);
    b.d.s.conversations.message(id, b.d.lastOf(id).id, (m) => void (m.status = 'done'));
    const reply = b.d.lastOf(id).id;
    if (stops === 'room') b.d.around.snaps.claude = { billing: 'api', windows: [] } as never;
    // The turn is over for `turns` too.
    Object.assign(b.d.s.turns, { current: () => undefined });
    assert.equal(b.c.atBoundary(id, reply), stops === 'nothing', stops);
  }
});

// ---- A fresh start ----

test('a fresh context forgets the sessions, tells the requests and the note, and lets what waited go first', async () => {
  const b = await bench();
  const { id } = await b.d.working('project');
  b.d.s.conversations.append(id, []);
  const forgotten: string[] = [];
  Object.assign(b.d.s.sessions, { forgetAll: (one: string) => void forgotten.push(one) });
  holdsTokens(b, id, 150_000);
  await wait(b, id, 'Also the footer');
  assert.ok(b.c.planClear(id, 'The login page is fixed. Next: item 2.').ok);
  const reply = b.d.lastOf(id).id;
  // The turn is over, and the queue was not looked at yet.
  b.d.s.conversations.message(id, reply, (m) => void (m.status = 'done'));
  Object.assign(b.d.s.turns, { current: () => undefined });
  assert.equal(b.c.due(id), false, 'nothing runs: the queue goes on');
  const c = b.d.s.conversations.get(id);
  assert.equal(c?.freshAfter, reply);
  assert.equal(c?.context, undefined);
  assert.deepEqual([forgotten, b.d.retired], [[id], [id]]);
  assert.deepEqual(waiting(b, id), ['Also the footer', 'wake.cleared']);
  assert.ok(c?.queued?.at(-1)?.text.endsWith('Your handoff note: The login page is fixed. Next: item 2.'));
  assert.equal(compacts(b), 0);
  assert.ok(b.d.told.some((e) => e.type === 'context' && e.context === null), 'the meter empties');
});

test('a fresh start is only for the reply that asked', async () => {
  const b = await bench();
  const { id } = await b.d.working('project');
  b.c.planClear(id, 'note');
  b.d.s.conversations.append(id, [{ id: 'later', role: 'assistant', text: '', at: 2, status: 'done' } as Message]);
  Object.assign(b.d.s.turns, { current: () => undefined });
  assert.equal(b.c.due(id), false);
  assert.equal(b.d.s.conversations.get(id)?.freshAfter, undefined);
  assert.deepEqual(waiting(b, id), []);
});

// ---- The person's words ----

const said = (id: string, text: string, more: Partial<Message> = {}): Message => ({ id, role: 'user', text, at: 1, ...more }) as Message;
const answered = (id: string): Message => ({ id, role: 'assistant', text: 'ok', at: 1, status: 'done' }) as Message;
const talk = (b: Bench, messages: Message[]): string => b.d.s.conversations.create({ area: 'project', projectId: 'p', messages } as never).id;

test('the first message after a compaction carries the earlier requests, once it was really sent', async () => {
  const b = await bench();
  const id = talk(b, [said('1', 'Portuguese only.'), answered('2'), said('3', 'on', { wake: { why: 'wake.keepGoing' } }), answered('4'), said('5', 'And now?'), answered('6')]);
  assert.equal(b.c.pinned(id, 'And now?'), 'And now?', 'nothing was lost yet');
  b.c.compacted(id);
  assert.equal(b.c.pinned(id, '/cost'), '/cost', 'a command goes alone');
  b.c.handed(id, '/cost');
  const pinned = b.c.pinned(id, 'And now?');
  assert.ok(pinned.startsWith('Your context was just compacted.') && pinned.includes('> Portuguese only.') && pinned.endsWith('---\n\nAnd now?'));
  assert.ok(!pinned.includes('> on') && !pinned.includes('> And now?'));
  assert.equal(b.c.pinned(id, 'And now?'), pinned, 'a send that was refused keeps it');
  b.c.handed(id, 'And now?');
  assert.equal(b.c.pinned(id, 'And now?'), 'And now?');
});

test('one inside a turn gives the request back at once between two steps, and otherwise with the next message', async () => {
  for (const steps of [true, false]) {
    const b = await bench();
    const { id } = await b.d.working('project', { messages: [said('0', 'Build the page.'), answered('1')] });
    b.steps = steps;
    b.c.compacted(id);
    b.c.compacted(id);
    await settled();
    const notes = (b.d.s.conversations.get(id)?.queued ?? []).filter((q) => q.wake?.why === 'wake.recalled');
    assert.equal(notes.length, steps ? 1 : 0, 'one waits at a time');
    if (steps) assert.ok(notes[0]?.text.includes('compacted while you worked') && notes[0].text.includes('> Build the page.'));
    assert.ok(b.c.pinned(id, 'next').startsWith('Your context was just compacted.'), 'one nobody took in is said with the next message');
  }
});

test('a note the running turn took in is not said again', async () => {
  const b = await bench();
  const { id } = await b.d.working('project', { messages: [said('0', 'Build the page.'), answered('1')] });
  b.steps = true;
  b.c.compacted(id);
  await settled();
  const note = b.d.s.conversations.get(id)?.queued?.[0] as QueuedTurn;
  b.d.s.conversations.append(id, [said(note.id, note.text, { wake: { why: 'wake.recalled' } }), answered('9')]);
  assert.equal(b.c.pinned(id, 'next'), 'next');
});

test('the texts keep the newest words within their room, and cut on whole characters', () => {
  assert.equal(pinnedText(['', '  ']), undefined);
  const many = pinnedText(['the goal', ...Array.from({ length: 40 }, (_, i) => `request ${i} ${'x'.repeat(90)}`)]) ?? '';
  assert.ok(many.includes('> the goal') && many.includes('request 39') && !many.includes('request 0 '));
  assert.ok(many.length < 2200);
  assert.ok(pinnedText([`${'😀'.repeat(900)}`])?.includes(`${'😀'.repeat(696)}…`));
  assert.equal(recallText('  '), undefined);
  const cut = recallText(`start${'y'.repeat(4000)}end`) ?? '';
  assert.ok(cut.includes('> start') && cut.includes('yend\n') && cut.includes('…'));
  const fresh = clearedText(['old '.repeat(2000), 'newest'], 'note');
  assert.ok(fresh.includes('newest') && !fresh.includes('old '));
  assert.ok(clearedText(['z'.repeat(7000)], 'n').includes(`${'z'.repeat(6000)}…`));
  assert.ok(!clearedText([], 'n').includes('requests in this conversation'));
  assert.equal(contextSize({ used: 50, window: 200 }), 'Your context holds 50 of 200 tokens (25%).');
  assert.match(contextSize(undefined), /not known yet/);
});
