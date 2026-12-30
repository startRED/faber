// What goes on after a turn that stopped short: work a closing box left, a reply cut by closing Faber, and the short hold of
// routine reports. Ported from the tests of `carry_on.rs`, `closed.rs` and `report_hold.rs`, and of `engine/tests/carry_on.rs`
// and `resume_cut.rs`.
//
// Left out: how several reports become one message and what a restart does with those owed (siblings, which wires the hold),
// and the loading of a cut reply as `closed` (conversations).
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { carryOnText, leftUndone, MAX_CARRY_ON } from '../../../src/engine/carry_on.ts';
import { CONTINUE_CLOSED, CONTINUES, CONTINUES_MS, LEADER_WAIT, vanished } from '../../../src/engine/closed.ts';
import { MOST, type Report, reportHolds, SETTLE } from '../../../src/engine/report_hold.ts';
import type { LiveConversation } from '../../../src/contract/state.ts';
import type { Conversation, Message, RunStateName, ToolUse, WrapUp } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { type Desk, type DeskOptions, keyOf, openDesk, settled, uncoveredSkills, until } from './support/desk.ts';

const root = temporaryFolder('carry-on');
let desks = 0;
const desk = (more: Partial<DeskOptions> = {}): Promise<Desk> => openDesk({ folder: join(root, `${(desks += 1)}`), ...more });
const box = (outcome: WrapUp['outcome'], notDone: string, more: Partial<WrapUp> = {}): WrapUp => ({ recap: 'Part of it.', done: outcome === 'done', ...(outcome ? { outcome } : {}), summary: { did: 'd', result: 'r', notDone }, ...more }) as WrapUp;
const wrote = { id: 'w', name: 'Write', input: { file_path: 'a.html' }, ok: true } as ToolUse;

// ---- Work a closing box left ----

const person = (text = 'go'): Message => ({ id: 'p', role: 'user', text, at: 1 }) as Message;
const sentOn = (): Message => ({ id: 's', role: 'user', text: 'on', at: 1, wake: { why: 'wake.carryOn' } }) as Message;
const reply = (outcome: WrapUp['outcome'], left: string, changed = true): Message => ({ id: 'r', role: 'assistant', text: 'Stopped here.', at: 2, status: 'done', wrapUp: box(outcome, left), ...(changed ? { tools: [wrote] } : {}) }) as Message;
const project = (messages: Message[], more: Partial<Conversation> = {}): Conversation => ({ id: 'c', title: 'Film', area: 'project', createdAt: 0, updatedAt: 0, messages, ...more }) as Conversation;
const LEFT = 'the final render';

test('work left is sent on a few times at most, and never after a turn that changed nothing', () => {
  assert.equal(leftUndone(project([person(), reply('needsYou', LEFT)])), LEFT);
  assert.equal(leftUndone(project([person(), reply('done', LEFT, false)])), LEFT, 'done while work is left');
  assert.equal(leftUndone(project([person(), reply('blocked', LEFT)])), LEFT, 'blocked over its own work');
  assert.equal(leftUndone(project([person(), reply('blocked', LEFT), sentOn(), reply('blocked', LEFT, false)])), null, 'really blocked');
  assert.equal(leftUndone(project([person(), reply('needsYou', ' ')])), null, 'a pure decision');
  assert.equal(leftUndone(project([person(), reply('needsYou', LEFT), sentOn(), reply('needsYou', LEFT, false)])), null, 'it meant it');
  const many = [person(), reply('needsYou', LEFT), ...Array.from({ length: MAX_CARRY_ON }, () => [sentOn(), reply('needsYou', LEFT)]).flat()];
  assert.equal(leftUndone(project(many)), null);
  assert.equal(leftUndone(project([...many, person('keep at it'), reply('needsYou', LEFT)])), LEFT, 'the next message starts the count again');
});

test('nothing that is somebody else’s is sent on', () => {
  const one = [person(), reply('needsYou', LEFT)];
  const cases: Partial<LiveConversation>[] = [
    { area: 'chat' }, { keepGoing: { turns: 0, work: 0, failed: 0, idle: 0, since: 0, switches: 0, answered: 0 } }, { waitingOn: { note: 'x' } },
    { stopped: true }, { archivedAt: 1 }, { compacting: true }, { queued: [{ id: 'q', text: 'x', choice: { vendor: 'auto' }, at: 1 }] },
  ];
  for (const more of cases) assert.equal(leftUndone(project(one, more as Partial<Conversation>)), null, JSON.stringify(more));
  const changed: Partial<Message>[] = [
    { status: 'stopped' }, { error: 'error.turnFailed' }, { closed: true }, { halt: 'reason.keepGoing.done' }, { checks: { state: 'failed', passed: 0, failed: [] } },
    { permissions: [{ requestId: 'x', tool: 'Bash', input: {} }] }, { wrapUp: box('needsYou', LEFT, { answered: 'yes' }) },
  ];
  for (const more of changed) assert.equal(leftUndone(project([person(), { ...reply('needsYou', LEFT), ...more }])), null, JSON.stringify(more));
  assert.ok(carryOnText("$& the review $'").includes("($& the review $')"), 'what the agent wrote is said as it is');
});

/** A turn that wrote a file and closed with this box. */
const closes = async (d: Desk, id: string, wrapUp: WrapUp, changed = true): Promise<void> => {
  const { reply: at } = d.s.turns.current(id) as { reply: string };
  d.s.conversations.message(id, at, (m) => {
    m.wrapUp = wrapUp;
    if (changed) m.tools = [wrote];
  });
  d.says(id, { type: 'text', text: 'The audio is done.' });
  d.done(id);
  await settled();
};
const sent = (d: Desk, id: string): readonly (string | undefined)[] => (d.s.conversations.get(id)?.messages ?? []).filter((m) => m.role === 'user').map((m) => m.wake?.why);

test('a turn that stops to ask leave to go on is sent on until the job is done, and the same question again is the person’s', async () => {
  const d = await desk();
  d.around.automatic.add('carryOn');
  const [film, question] = [await d.working('project'), await d.working('project')];
  await closes(d, film.id, box('needsYou', 'The final render of video.mp4.', { ask: 'Should I continue?' }));
  assert.deepEqual(sent(d, film.id), ['wake.asked', 'wake.carryOn']);
  assert.ok(d.s.conversations.get(film.id)?.messages.at(-2)?.text.includes('final render of video.mp4'));
  // The turn that ended is told as over until `sendByItself` begins at once (asked of lane turn): only what follows counts here.
  d.around.reports.length = 0;
  await closes(d, film.id, box('done', ''));
  assert.equal(sent(d, film.id).length, 2);
  assert.deepEqual(d.around.reports, [film.id]);

  await closes(d, question.id, box('needsYou', 'The review', { ask: 'Which one?' }));
  await closes(d, question.id, box('needsYou', 'The review', { ask: 'Which one?' }), false);
  assert.equal(sent(d, question.id).length, 2, 'one look again, never a loop');
});

test('turned off, or with no money for it, the next step is the person’s', async () => {
  const off = await desk();
  const a = await off.working('project');
  await closes(off, a.id, box('needsYou', LEFT));
  assert.equal(sent(off, a.id).length, 1);
  const billed = await desk();
  billed.around.automatic.add('carryOn');
  const b = await billed.working('project');
  billed.around.snaps.claude = { ...billed.s.routing.snap('claude'), billing: 'usageBilled' };
  await closes(billed, b.id, box('needsYou', LEFT));
  assert.equal(sent(billed, b.id).length, 1);
  billed.around.snaps = {};
  const c = await billed.working('project');
  await billed.s.store.projects.change((all) => all.map((p) => ({ ...p, paused: true })));
  await closes(billed, c.id, box('needsYou', LEFT));
  assert.equal(sent(billed, c.id).length, 1, 'a paused project starts nothing');
});

test('work left waits for the person when the only AI with room cannot run in the project', async () => {
  for (const covered of [false, true]) {
    const d = await desk();
    d.around.automatic.add('carryOn');
    const { id } = await d.working('project');
    if (!covered) uncoveredSkills(d.project);
    d.around.vendors = ['claude', 'codex'];
    d.around.snaps.claude = { ...d.s.routing.snap('claude'), billing: 'usageBilled' };
    d.around.reports.length = 0;
    await closes(d, id, box('needsYou', LEFT));
    await until(() => (covered ? sent(d, id).length === 2 : d.around.reports.length === 2));
    assert.equal(sent(d, id).length, covered ? 2 : 1);
  }
});

// ---- A reply cut by closing Faber ----

test('the turn that continues names the commands the close ended', () => {
  const tool = (id: string, command: string, more: object = {}): ToolUse => ({ id, name: 'Bash', input: { command, run_in_background: true }, ok: true, ...more }) as ToolUse;
  const said = vanished({ tools: [tool('a', 'npm  run\ndev'), tool('b', 'cargo build', { input: { command: 'cargo build' } }), tool('c', 'npm run watch', { declined: true }), tool('d', 'npm run cut', { interrupted: true }), tool('e', 'npm run failed', { ok: false }), tool('f', 'npm run child', { parent: 'x' })] } as unknown as Message);
  assert.equal(said, ' These background commands ended with Faber: npm run dev. Start again only the ones you still need.');
  assert.equal(vanished({} as Message), '');
});

/** A conversation whose reply was running when Faber closed. */
const cut = async (more: Partial<Conversation> = {}): Promise<{ d: Desk; id: string; last: string }> => {
  const before = await desk();
  const { id, turn } = await before.working('project', more);
  await before.s.conversations.saved(id);
  const d = await desk({ disk: before.disk, start: before.clock.now() });
  await d.s.conversations.open(id);
  return { d, id, last: turn.reply };
};
test('waiting for a reply of a conversation that is gone is refused as an old request', async () => {
  const d = await desk();
  assert.equal(await keyOf(d.call('wait_turn', { id: 'gone', turnId: 'x' })), 'error.permission.stale');
});

test('Continue sends one turn of Faber’s own, and at most three in five minutes', async () => {
  const { d, id, last } = await cut();
  const go = (turn: string): Promise<string> => keyOf(d.call('continue_closed', { id, turnId: turn }));
  assert.equal(d.lastOf(id).closed, true);
  assert.equal(await go('older'), 'error.closed.stale');
  d.s.conversations.edit(id, 'turns', (c) => void (c.stopped = true));
  assert.equal(await go(last), 'error.closed.stale', 'behind a Stop it would only wait');
  d.s.conversations.edit(id, 'turns', (c) => delete c.stopped);
  assert.deepEqual(await Promise.all([go(last), go(last)]).then((all) => all.toSorted()), ['error.closed.stale', 'ok'], 'two clicks are one turn');
  assert.deepEqual([d.s.conversations.get(id)?.messages.at(-2)?.wake?.why, d.s.conversations.get(id)?.messages.at(-2)?.text], ['wake.closed', CONTINUE_CLOSED]);
  const again = async (): Promise<string> => {
    d.done(id);
    await settled();
    d.s.conversations.message(id, d.lastOf(id).id, (m) => Object.assign(m, { status: 'stopped', closed: true }));
    return go(d.lastOf(id).id);
  };
  for (let n = 1; n < CONTINUES; n += 1) assert.equal(await again(), 'ok');
  assert.equal(await again(), 'error.closed.tooMany');
  d.clock.tick(CONTINUES_MS);
  assert.equal(await go(d.lastOf(id).id), 'ok');
});

test('a leader the close cut goes on by itself once nothing else will wake it', async () => {
  const wake = async (d: Desk, id: string, members: string[] = []): Promise<readonly (string | undefined)[]> => {
    d.waits.resumeLeaders(new Map([[id, members]]));
    d.clock.tick(LEADER_WAIT * 1000);
    await settled();
    await settled();
    return sent(d, id).slice(1);
  };
  const plain = await cut();
  assert.deepEqual(await wake(plain.d, plain.id), ['wake.closed']);

  const off = await cut();
  await off.d.s.store.settings.change((now) => ({ ...now, resumeInterrupted: false }));
  assert.deepEqual(await wake(off.d, off.id), []);

  const working = await cut();
  const member = await working.d.working('project');
  assert.deepEqual(await wake(working.d, working.id, [member.id]), [], 'its member will report');

  const again = await cut();
  again.d.s.conversations.message(again.id, again.d.s.conversations.get(again.id)?.messages.at(-2)?.id ?? '', (m) => void (m.wake = { why: 'wake.closed' }));
  assert.deepEqual(await wake(again.d, again.id), [], 'a Faber that keeps crashing sends none');
});

test('a leader whose last reply ended is not even opened', async () => {
  const d = await desk();
  const c = await d.working('project');
  d.done(c.id);
  await settled();
  const opened: string[] = [];
  const { open } = d.s.conversations;
  Object.assign(d.s.conversations, { open: (id: string) => (opened.push(id), open(id)) });
  d.waits.resumeLeaders(new Map([[c.id, []]]));
  d.clock.tick(LEADER_WAIT * 1000);
  await settled();
  assert.deepEqual(opened, []);
});

// ---- Reports held for a moment ----

const team = async (count: number) => {
  const d = await desk();
  const lead = await d.working('project');
  d.done(lead.id);
  await settled();
  const kids: string[] = [];
  const states = new Map<string, RunStateName>();
  for (let n = 0; n < count; n += 1) {
    const { id } = await d.working('project', { startedBy: lead.id });
    kids.push(id);
    states.set(id, 'working');
  }
  const out: string[][] = [];
  let now: string[] = [];
  const owed: string[] = [];
  const holds = reportHolds(d.s, {
    send: (r) => void now.push(r.text),
    sent: () => {
      out.push(now);
      now = [];
    },
    owe: (child) => void owed.push(child),
    stateOf: (child) => states.get(child) ?? 'concluded',
  });
  const end = (n: number, state: RunStateName = 'concluded', text = `kid ${n}`): boolean => {
    const child = kids[n] as string;
    states.set(child, state);
    const report: Report = { child, lead: lead.id, state, text, id: `report-${child}-${text}` };
    const held = holds.hold(report);
    // What `siblings` does with one that is not held.
    if (!held) out.push([text]);
    return held;
  };
  return { d, lead: lead.id, kids, out, owed, holds, end, states };
};

test('reports seconds apart wake an idle lead once, five seconds after the last', async () => {
  const t = await team(3);
  assert.ok(t.end(0));
  assert.deepEqual(t.owed, [t.kids[0]], 'saved as owed, so a restart sends it');
  t.d.clock.tick(2000);
  assert.ok(t.end(1));
  t.end(1);
  t.d.clock.tick(SETTLE - 1);
  assert.equal(t.out.length, 0);
  t.d.clock.tick(1);
  assert.deepEqual(t.out, [['kid 0', 'kid 1']], 'one lead turn, and the same report is said once');
});

test('trouble and the last of a team go at once, and take the held ones as they were written', async () => {
  const t = await team(3);
  t.end(0);
  t.end(1, 'failed' as RunStateName);
  assert.deepEqual(t.out, [['kid 0', 'kid 1']]);
  assert.ok(!t.end(2), 'nothing else works, so nothing would join it');
  assert.deepEqual(t.out, [['kid 0', 'kid 1'], ['kid 2']]);
  t.d.clock.tick(MOST);
  assert.equal(t.out.length, 2);
});

test('the hold never passes thirty seconds after the first', async () => {
  const t = await team(10);
  for (let n = 0; n < 8; n += 1) {
    t.end(n);
    if (n < 7) t.d.clock.tick(4000);
  }
  t.d.clock.tick(MOST - 28_000 - 1);
  assert.equal(t.out.length, 0);
  t.d.clock.tick(1);
  assert.deepEqual(t.out.map((one) => one.length), [8]);
});

test('a lead at work is not held for, and a lead that left memory keeps no timer', async () => {
  const t = await team(3);
  await t.d.s.turns.sendByItself(t.lead, 'x', { why: 'wake.asked' });
  assert.ok(!t.end(0));
  const u = await team(3);
  u.end(0);
  u.holds.forget(u.lead);
  u.d.clock.tick(MOST);
  assert.equal(u.out.length, 0);
});
