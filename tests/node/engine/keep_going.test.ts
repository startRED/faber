// Keep going, in its rules and in a conversation. Ported from the tests of `engine/src/engine/keep_going.rs` and of
// `engine/tests/keep_going.rs`.
//
// Left out, with whose they are: the ones on Codex goals and on a shared service that disconnects (sessions), on the estimate,
// economy mode and the plan (plans), on teams and sibling questions (siblings), on follow-ups and conclusions (lane turn and
// plans), and the ones that pick another AI inside a turn (routing: `anotherMove` and `switched` are what they use).
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { sessionFrom } from '../../../src/contract/driver.ts';
import { snap } from '../../../src/core/budget.ts';
import { CONTINUE, CONTINUE_ON_THIS_PC } from '../../../src/engine/keep_going.ts';
import { awayOf, backoff, failure, MAX_FAILED, MAX_TURNS, next, rest } from '../../../src/engine/waits/next.ts';
import { STOP, stopAt, stripStop } from '../../../src/engine/waits/stop_line.ts';
import { foundBy, home } from '../../../src/projects/project_settings.ts';
import { settingsTrust } from '../../../src/store/settings_trust.ts';
import type { Conversation, KeepGoing, Message } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { type Desk, type DeskOptions, keyOf, openDesk, settled, uncoveredSkills, until } from './support/desk.ts';

const root = temporaryFolder('keep-going');
let count = 0;
const desk = (more: Partial<DeskOptions> = {}): Promise<Desk> => openDesk({ folder: join(root, `${(count += 1)}`), ...more });
const going = (more: Partial<KeepGoing> = {}): KeepGoing => ({ turns: 0, work: 0, failed: 0, idle: 0, since: 0, switches: 0, answered: 0, ...more });
const ended = { asked: false, saidStop: false, idle: false, command: false };

// ---- The rules alone ----

test('it goes on until a question, the end, the cap or no AI', () => {
  const kg = going({ work: 3 });
  assert.equal(next(kg, ended, null), 'continue');
  assert.deepEqual(next(kg, { ...ended, asked: true, saidStop: true }, null), { halt: 'reason.keepGoing.asked' });
  assert.deepEqual(next(kg, { ...ended, saidStop: true }, null), { halt: 'reason.keepGoing.done' });
  assert.deepEqual(next(kg, ended, 'reason.keepGoing.billed'), { halt: 'reason.keepGoing.billed' });
  assert.equal(next(going({ work: MAX_TURNS - 1 }), ended, null), 'continue');
  assert.deepEqual(next(going({ work: MAX_TURNS }), ended, null), { halt: 'reason.keepGoing.cap' });
});

test('a failure waits one, five, then fifteen minutes, and the sixth in a row ends it', () => {
  assert.deepEqual([1, 2, 3, 4, 9].map(backoff), [60, 300, 900, 900, 900]);
  assert.deepEqual(failure(going(), 'error.turnFailed'), { wait: 60, why: 'retry' });
  assert.deepEqual(failure(going({ failed: MAX_FAILED - 1 }), 'error.turnFailed'), { halt: 'reason.keepGoing.failed' });
  assert.deepEqual(failure(going({ failed: 1, lastError: 'error.notConnected' }), 'error.notConnected'), { halt: 'reason.keepGoing.failed' });
  assert.deepEqual(failure(going({ failed: 1, lastError: 'error.turnFailed' }), 'error.notConnected'), { wait: 300, why: 'retry' });
});

test('a turn that only waited rests two to five minutes, or until its command ends', () => {
  assert.deepEqual([0, 1, 2, 3, 9].map((idle) => rest({ idle })), [120, 180, 240, 300, 300]);
  assert.deepEqual(next(going({ idle: 1 }), { ...ended, idle: true }, null), { wait: 180, why: 'rest' });
  assert.deepEqual(next(going({ idle: 1 }), { ...ended, idle: true, command: true }, null), { wait: 900, why: 'command' });
});

test('the person is away after half an hour, and the summary counts real work', () => {
  const now = 10_000_000_000;
  const kg = (minutes: number): KeepGoing => going({ since: now - minutes * 60_000, work: 7, switches: 2, answered: 1 });
  assert.equal(awayOf(kg(29), now), undefined);
  assert.deepEqual(awayOf(kg(185), now), { minutes: 185, turns: 7, switches: 2, answered: 1 });
  assert.equal(awayOf(going(), now), undefined, 'one from before the start was saved has none');
});

test('the prompt never lets the agent stop to wait, and a model on this PC ends with a line', () => {
  assert.ok(CONTINUE.includes('never a reason to stop') && CONTINUE.includes('end your turn without checking it again') && CONTINUE.includes('wrap-up'));
  assert.ok(CONTINUE_ON_THIS_PC.endsWith(STOP) && !CONTINUE_ON_THIS_PC.includes('wrap-up'));
});

test('the stop line is found at the end whatever the marks around it', () => {
  for (const text of ['All done.\n\n[keep going: stop]', 'All done.\n`[keep going: stop]`', 'All done.\n**[Keep going: STOP]**.\n']) assert.equal(text.slice(0, stopAt(text) as number), 'All done.');
  for (const text of ['[keep going: stop] was the line, then more work', 'Nothing to see', '']) assert.equal(stopAt(text), null);
  const code = 'Changed `a.rs`\n[keep going: stop]';
  assert.equal(code.slice(0, stopAt(code) as number), 'Changed `a.rs`');
  const quoted = 'He said "done" [keep going: stop]';
  assert.equal(quoted.slice(0, stopAt(quoted) as number), 'He said "done"');
});

test('every stop line leaves the reply, and the places in it move back with it', () => {
  assert.equal(stripStop('All done. [keep going: stop]')?.text, 'All done.');
  assert.equal(stripStop('[keep going: stop]')?.text, '');
  const text = 'Checked it.\n**[Keep going: STOP]**\nThe hook said ok.';
  const cut = stripStop(text);
  assert.equal(cut?.text, 'Checked it.\nThe hook said ok.');
  assert.deepEqual([3, text.indexOf('The hook'), text.length].map((at) => cut?.at(at)), [3, 12, 29]);
  const inside = stripStop('é\n[keep going: stop]\nfim');
  assert.deepEqual([inside?.text, inside?.at(5)], ['é\nfim', 2]);
  assert.equal(stripStop('The line [keep going: stop] is for Faber, then more'), null);
  assert.equal(stripStop('Nothing  \n'), null);
});

// ---- In a conversation ----

/** One that nobody used for a while went back to its file. */
const messages = (d: Desk, id: string): readonly Readonly<Message>[] => (d.s.conversations.get(id) ?? d.disk.get(id))?.messages ?? [];
const keep = (d: Desk, id: string): KeepGoing | undefined => d.s.conversations.get(id)?.keepGoing;
const wakes = (d: Desk, id: string): readonly (string | undefined)[] => messages(d, id).filter((m) => m.role === 'user').map((m) => m.wake?.why);
const halts = (d: Desk): readonly string[] => d.told.flatMap((e) => (e.type === 'halted' ? [e.why] : []));
/** A project conversation at work, with Keep going on. */
const started = async (d: Desk, more: Partial<Conversation> = {}): Promise<string> => {
  const { id } = await d.working('project', more);
  await d.call('keep_going', { id, on: true });
  return id;
};
/** The turn says this and ends, after long enough to count as work. */
const answers = async (d: Desk, id: string, text: string, { ok = true, secs = 90 } = {}): Promise<void> => {
  d.clock.tick(secs * 1000);
  if (text !== '') d.says(id, { type: 'text', text });
  d.done(id, ok);
  await settled();
};
const passes = async (d: Desk, secs: number): Promise<void> => {
  d.clock.tick(secs * 1000);
  await settled();
};

test('an agent that starts a conversation turns it on with the person’s own rules', async () => {
  const d = await desk();
  const { id } = await d.working('project');
  await d.waits.keepOn(id);
  await answers(d, id, 'The first part is done.');
  assert.deepEqual([keep(d, id)?.turns, wakes(d, id).at(-1)], [1, 'wake.keepGoing']);
  assert.equal(await keyOf(d.waits.keepOn((await d.working('chat')).id)), 'error.keepGoing');
});

test('it sends the next turn by itself until the agent says nothing is left', async () => {
  const d = await desk();
  const id = await started(d);
  await answers(d, id, 'One done.');
  assert.deepEqual(wakes(d, id), ['wake.asked', 'wake.keepGoing']);
  assert.equal(messages(d, id).at(-2)?.text, CONTINUE);
  await answers(d, id, 'Two done.\n[keep going: stop]');
  assert.equal(messages(d, id).at(-1)?.text, 'Two done.');
  assert.equal(messages(d, id).at(-1)?.halt, 'reason.keepGoing.done');
  assert.equal(keep(d, id), undefined);
  assert.deepEqual(halts(d), ['reason.keepGoing.done']);
  assert.deepEqual(d.around.reports, [id], 'the conversation that started it hears once, when its list ends');
  await passes(d, 3600);
  assert.equal(messages(d, id).length, 4);
});

test('it rests after a failed turn and stops only after six in a row', async () => {
  const d = await desk();
  const id = await started(d);
  const rests: (number | undefined)[] = [];
  for (let n = 1; n < MAX_FAILED; n += 1) {
    await answers(d, id, '', { ok: false });
    const waiting = keep(d, id)?.waiting;
    assert.equal(waiting?.why, 'retry');
    rests.push(waiting && Math.round(waiting.until - d.clock.now() / 1000));
    assert.equal(d.s.turns.current(id), undefined);
    await passes(d, (rests.at(-1) as number) - 1);
    assert.equal(d.s.turns.current(id), undefined, 'not a second sooner');
    await passes(d, 1);
    assert.ok(d.s.turns.current(id), `turn ${n + 1} went out`);
  }
  assert.deepEqual(rests, [60, 300, 900, 900, 900]);
  await answers(d, id, '', { ok: false });
  assert.deepEqual(halts(d), ['reason.keepGoing.failed']);
});

test('a turn that ends well after failures starts the count again', async () => {
  const d = await desk();
  const id = await started(d);
  await answers(d, id, '', { ok: false });
  await passes(d, 60);
  assert.equal(keep(d, id)?.failed, 1);
  await answers(d, id, 'Mended.');
  assert.deepEqual([keep(d, id)?.failed, keep(d, id)?.lastError, keep(d, id)?.work], [0, undefined, 1]);
});

test('a message on its way when the shared process went is not sent again by itself: it may have arrived', async () => {
  for (const stage of ['at work', 'already done']) {
    const d = await desk({ vendor: 'codex' });
    const id = await started(d);
    await d.s.turns.send({ conversationId: id, area: 'project', projectId: null, text: 'Then update the docs', images: [], files: [], choice: { vendor: 'codex' } } as never);
    await d.s.turns.sendByItself(id, 'The part is done.', { why: 'wake.childDone' });
    const queued = () => d.s.conversations.get(id)?.queued ?? [];
    for (const { id: turnId } of queued()) await d.call('send_queued', { id, turnId, cut: false });
    assert.deepEqual(queued().map((q) => q.sending), [true, true]);
    const { sid } = d.live.get(id) as { sid: number };
    if (stage === 'already done') d.s.conversations.message(id, d.lastOf(id).id, (m) => void (m.status = 'done'));
    d.live.delete(id);
    d.says(id, { type: 'error', message: 'reason.sharedServiceStopped', fatal: true }, sid);
    await settled();
    if (stage === 'at work') assert.equal(d.lastOf(id).halt, 'reason.keepGoing.deliveryUnknown', 'at once, not after a rest that says it will go on');
    await passes(d, 3600);
    const last = d.lastOf(id);
    assert.deepEqual([last.status, last.error, last.halt], ['error', 'reason.sharedServiceDeliveryUnknown', 'reason.keepGoing.deliveryUnknown'], stage);
    assert.deepEqual([keep(d, id), messages(d, id).length, queued().map((q) => q.sending)], [undefined, 2, [undefined, undefined]], stage);
  }
});

test('a process of its own that breaks says why, and gives back the message that was on its way', async () => {
  const d = await desk();
  const id = await started(d);
  await d.s.turns.send({ conversationId: id, area: 'project', projectId: null, text: 'Then update the docs', images: [], files: [], choice: { vendor: 'claude' } } as never);
  const queued = () => d.s.conversations.get(id)?.queued ?? [];
  await d.call('send_queued', { id, turnId: queued()[0]?.id as string, cut: false });
  assert.deepEqual(queued().map((q) => q.sending), [true]);
  const { sid } = d.live.get(id) as { sid: number };
  d.live.delete(id);
  d.says(id, { type: 'error', message: 'the pipe broke', fatal: true }, sid);
  await settled();
  assert.deepEqual([d.lastOf(id).error, queued().map((q) => q.sending)], ['the pipe broke', [undefined]]);
});

test('the shared process went with nothing on its way: it says so, and Keep going tries again', async () => {
  const d = await desk({ vendor: 'codex' });
  const id = await started(d);
  const { sid } = d.live.get(id) as { sid: number };
  d.live.delete(id);
  d.says(id, { type: 'error', message: 'reason.sharedServiceStopped', fatal: true }, sid);
  await settled();
  assert.deepEqual([d.lastOf(id).error, keep(d, id)?.waiting?.why], ['reason.sharedServiceStopped', 'retry']);
});

test("the person's Stop ends it without a notice, and drops what Faber had queued", async () => {
  const d = await desk();
  const id = await started(d);
  await d.s.turns.sendByItself(id, 'Go on.', { why: 'wake.keepGoing' });
  assert.equal(d.s.conversations.get(id)?.queued?.length, 1);
  await d.call('interrupt', { id });
  d.done(id, false);
  await settled();
  assert.equal(keep(d, id), undefined);
  assert.equal(messages(d, id).at(-1)?.halt, undefined);
  assert.deepEqual(d.s.conversations.get(id)?.queued ?? [], []);
  await passes(d, 3600);
  assert.equal(messages(d, id).length, 2);
  assert.deepEqual(halts(d), []);
});

test('Stop while it rests leaves its timer with nothing to do', async () => {
  const d = await desk();
  const id = await started(d);
  await answers(d, id, '', { ok: false });
  assert.ok(keep(d, id)?.waiting);
  await d.call('interrupt', { id });
  await passes(d, 3600);
  assert.equal(messages(d, id).length, 2);
});

test('it is for project conversations', async () => {
  const d = await desk();
  const { id } = await d.working('chat');
  assert.equal(await keyOf(d.call('keep_going', { id, on: true })), 'error.keepGoing');
  assert.equal(await keyOf(d.call('keep_going', { id: 'nobody', on: true })), 'error.conversationGone');
});

test('it stops when the agent asked the person something, and turning it on does not go past the question', async () => {
  const d = await desk();
  const id = await started(d);
  d.says(id, { type: 'tool', id: 'q', name: 'AskUserQuestion', input: { questions: [] } });
  await answers(d, id, 'Which one?');
  assert.deepEqual(halts(d), ['reason.keepGoing.asked']);
  await d.call('keep_going', { id, on: true });
  await passes(d, 3600);
  assert.equal(messages(d, id).length, 2);
  assert.deepEqual(halts(d), ['reason.keepGoing.asked', 'reason.keepGoing.asked']);
});

test('a permission card is never answered by it, however long the person is away', async () => {
  const d = await desk({ settings: { permissions: 'ask' } });
  const id = await started(d);
  await d.asks(id, 'write', 'Write', { file_path: 'notes.txt', content: 'x' });
  assert.deepEqual(d.waiting(id), ['write']);
  await passes(d, 7200);
  assert.deepEqual(d.answers(), []);
  assert.deepEqual(d.waiting(id), ['write']);
});

test('a message the person queued goes first, and the stop line of the turn before still counts', async () => {
  const d = await desk();
  const id = await started(d);
  await d.s.turns.send({ conversationId: id, area: 'project', projectId: null, text: 'Then update the docs', images: [], files: [], choice: { vendor: 'auto', model: 'other' } } as never);
  await answers(d, id, 'All done. [keep going: stop]');
  assert.deepEqual(halts(d), ['reason.keepGoing.done']);
  assert.equal(messages(d, id).at(-2)?.text, 'Then update the docs');
  await answers(d, id, 'Docs updated.');
  assert.equal(messages(d, id).length, 4, 'and nothing of its own follows');
});

test('after a failed turn, the message the person left is the next one', async () => {
  const d = await desk();
  const id = await started(d);
  await d.s.turns.send({ conversationId: id, area: 'project', projectId: null, text: 'Then update the docs', images: [], files: [], choice: { vendor: 'auto', model: 'other' } } as never);
  await answers(d, id, '', { ok: false });
  assert.equal(messages(d, id).length, 2, 'it rests first');
  await passes(d, 60);
  assert.equal(messages(d, id).at(-2)?.text, 'Then update the docs');
  await answers(d, id, 'Docs updated.');
  assert.deepEqual(wakes(d, id), ['wake.asked', undefined, 'wake.keepGoing']);
});

test('a turn that only waited rests, and does not count toward the cap', async () => {
  const d = await desk();
  const id = await started(d);
  await answers(d, id, 'Still compiling.', { secs: 5 });
  assert.deepEqual([keep(d, id)?.work, keep(d, id)?.waiting?.why, keep(d, id)?.idle], [0, 'rest', 1]);
  await passes(d, 180);
  assert.equal(wakes(d, id).at(-1), 'wake.keepGoing');
  // A quick look with a tool is work the first time after a real turn, a wait the second time in a row.
  await answers(d, id, 'Edited it all.');
  assert.deepEqual([keep(d, id)?.work, keep(d, id)?.idle], [1, 0]);
});

const running = (command: string, started = 0) => ({ commands: 1, agents: 0, label: command, since: started, running: [{ command, started }] });

test('a turn that left its command running waits for it, and goes on soon after it ends', async () => {
  const d = await desk({ vendor: 'codex' });
  const id = await started(d);
  d.around.work.set(id, running('cargo build'));
  await answers(d, id, 'Building.', { secs: 5 });
  assert.equal(keep(d, id)?.waiting?.why, 'command');
  await passes(d, 100);
  d.around.work.delete(id);
  d.waits.commandsMoved(id, false);
  assert.equal(messages(d, id).length, 2);
  await passes(d, 2);
  assert.equal(wakes(d, id).at(-1), 'wake.keepGoing');
});

/** Keep going rests for a render that `turn` left running, started in the session of that turn. */
const rendering = async (vendor: 'claude' | 'codex'): Promise<{ d: Desk; id: string; sid: number; until: () => number | undefined; over: (sid: number) => void }> => {
  const d = await desk({ vendor });
  const id = await started(d);
  const sid = d.live.get(id)?.sid as number;
  d.background.heard(id, sid, vendor, sessionFrom(() => {}), { kind: 'start', id: 'render', command: 'hyperframes render .', stoppable: true, turnEnded: false });
  await answers(d, id, 'Rendering.', { secs: 5 });
  assert.equal(keep(d, id)?.waiting?.why, 'command');
  /** As `sessions` lets go of one. */
  const over = (which: number): void => {
    if (d.live.get(id)?.sid === which) d.live.delete(id);
    d.s.news.say('sessionEnded', { conversation: id, sid: which, vendor });
    d.s.news.say('work', { conversation: id });
  };
  return { d, id, sid, until: () => keep(d, id)?.waiting?.until, over };
};

test('the last command going with its process cuts the rest short, once its session is over', async () => {
  // Its failure is told first, and another session still runs a command.
  const first = await rendering('claude');
  const { d, id, sid } = first;
  d.background.heard(id, 90, 'claude', sessionFrom(() => {}), { kind: 'start', id: 'other', command: 'render audio', stoppable: false, turnEnded: true });
  const whole = first.until() as number;
  first.over(sid);
  assert.equal(first.until(), whole, 'the failure alone does not prove that the command ended');
  d.background.exited(id, sid);
  assert.equal(first.until(), whole, 'the command of another session still runs');
  d.background.exited(id, 90);
  const short = first.until() as number;
  assert.ok(short < whole && short <= d.clock.now() / 1000 + 2);
  await passes(d, 1);
  d.background.exited(id, 90);
  assert.equal(first.until(), short, 'said twice, it does not begin again');
  // Its exit is told first.
  const codex = await rendering('codex');
  const before = codex.until() as number;
  codex.d.background.exited(codex.id, codex.sid);
  codex.d.s.news.say('work', { conversation: codex.id });
  assert.equal(codex.until(), before, 'the next turn would still go to that session');
  codex.over(codex.sid);
  const after = codex.until() as number;
  assert.ok(after < before && after <= codex.d.clock.now() / 1000 + 2);
  await passes(codex.d, 1);
  codex.d.background.exited(codex.id, codex.sid);
  assert.equal(codex.until(), after);
  await passes(codex.d, 1);
  assert.equal(wakes(codex.d, codex.id).at(-1), 'wake.keepGoing');
});

test('a process that goes never cuts short the rest of the session that took its place', async () => {
  const { d, id, sid, until, over } = await rendering('codex');
  const whole = until();
  d.live.set(id, { ...(d.live.get(id) as NonNullable<ReturnType<typeof d.live.get>>), sid: 91 });
  d.background.exited(id, sid);
  over(sid);
  assert.equal(until(), whole);
  // The replacement's own command does, when it ends.
  d.background.heard(id, 91, 'codex', sessionFrom(() => {}), { kind: 'start', id: 'next', command: 'cargo test', stoppable: true, turnEnded: true });
  d.background.heard(id, 91, 'codex', sessionFrom(() => {}), { kind: 'end', id: 'next', state: 'done' });
  assert.ok((until() as number) < (whole as number));
});

test('a CLI that tells its agent itself gets two minutes before Faber sends its own turn', async () => {
  const d = await desk();
  const id = await started(d);
  d.around.work.set(id, running('cargo build'));
  await answers(d, id, 'Building.', { secs: 5 });
  d.around.work.delete(id);
  d.s.news.say('work', { conversation: id });
  await passes(d, 119);
  assert.equal(messages(d, id).length, 2);
  await passes(d, 1);
  assert.equal(messages(d, id).length, 4);
});

test('a late command takes the fallback off, and never extends the wait of the first one', async () => {
  const d = await desk();
  const id = await started(d);
  d.around.work.set(id, running('cargo build'));
  await answers(d, id, 'Building.', { secs: 5 });
  const until = keep(d, id)?.waiting?.until as number;
  await passes(d, 800);
  d.around.work.delete(id);
  d.waits.commandsMoved(id, true);
  await passes(d, 60);
  d.around.work.set(id, running('cargo test'));
  d.waits.commandsMoved(id, true);
  assert.equal(keep(d, id)?.waiting?.until, until, 'the first wait again, with its own end');
  await passes(d, 39);
  assert.equal(messages(d, id).length, 2);
  await passes(d, 1);
  assert.equal(messages(d, id).length, 4);
});

test('Stop leaves both of its command timers with nothing to do', async () => {
  const d = await desk();
  const id = await started(d);
  d.around.work.set(id, running('cargo build'));
  await answers(d, id, 'Building.', { secs: 5 });
  d.around.work.delete(id);
  d.waits.commandsMoved(id, true);
  await d.call('interrupt', { id });
  await passes(d, 7200);
  assert.equal(messages(d, id).length, 2);
});

const out = (d: Desk, resetsIn: number, used = 0.995) => snap({ billing: 'subscription', windows: [['seven_day', { used, resetsAt: d.clock.now() / 1000 + resetsIn, readAt: d.clock.now() / 1000, length: 604_800 }]] });

test('every AI out of quota waits for the reset on screen, and then goes on', async () => {
  const d = await desk();
  const id = await started(d);
  d.around.snaps.claude = out(d, 7290);
  await answers(d, id, 'One done.');
  const at = keep(d, id)?.waitUntil as number;
  assert.equal(at, d.clock.now() / 1000 + 7200);
  const row = d.s.turns.running().items.find((item) => item.conversationId === id);
  assert.deepEqual([row?.waitUntil, row?.keepGoing], [at, true]);
  await passes(d, 7204);
  assert.equal(messages(d, id).length, 2);
  await passes(d, 1);
  assert.equal(wakes(d, id).at(-1), 'wake.keepGoing');
  assert.deepEqual(halts(d), []);
});

test('a reading that shows room again sends the next turn at once, and only one', async () => {
  const d = await desk();
  const id = await started(d);
  d.around.snaps.claude = out(d, 86_400);
  await answers(d, id, 'One done.');
  d.s.news.say('quota', { vendor: 'claude' });
  await settled();
  assert.equal(messages(d, id).length, 2, 'still out');
  d.around.snaps = {};
  d.s.news.say('quota', { vendor: 'claude' });
  d.s.news.say('quota', { vendor: 'claude' });
  await settled();
  assert.equal(messages(d, id).length, 4);
  assert.equal(d.s.conversations.get(id)?.queued?.length ?? 0, 0);
  assert.equal(keep(d, id)?.waitUntil, undefined);
});

test('an AI billed per use is never spent on by itself, and an account not read yet only rests', async () => {
  const d = await desk();
  const id = await started(d);
  d.around.snaps.claude = snap({ billing: 'unknown' });
  await answers(d, id, 'One done.');
  assert.deepEqual([keep(d, id)?.waiting?.why, keep(d, id)?.lastError], ['retry', 'error.billingUnknown']);
  d.around.snaps.claude = snap({ billing: 'usageBilled' });
  await passes(d, 60);
  assert.deepEqual(halts(d), ['reason.keepGoing.billed']);
  assert.equal(messages(d, id).length, 2);
});

test('with the picked AI out, room on another one is room', async () => {
  const d = await desk();
  const id = await started(d);
  d.around.vendors = ['claude', 'codex'];
  d.around.snaps.claude = out(d, 86_400);
  await answers(d, id, 'One done.');
  await until(() => messages(d, id).length === 4);
});

test('room on Antigravity is no room for a conversation whose level it lacks', async () => {
  const d = await desk({ settings: { permissions: 'acceptEdits' } });
  const id = await started(d);
  d.around.vendors = ['claude', 'gemini'];
  d.around.snaps.claude = out(d, 86_400);
  await answers(d, id, 'One done.');
  assert.notEqual(keep(d, id)?.waitUntil, undefined);
});

test('room on an AI that would run what nobody trusted in the folder is no room, until the person trusts it', async () => {
  const d = await desk();
  const id = await started(d);
  mkdirSync(join(d.project, '.agents'));
  writeFileSync(join(d.project, '.agents/mcp_config.json'), '{"mcpServers":{"own":{"command":"x"}}}');
  d.around.vendors = ['claude', 'gemini'];
  d.around.snaps.claude = out(d, 86_400);
  await answers(d, id, 'One done.');
  await until(() => keep(d, id)?.waitUntil ?? keep(d, id)?.waiting);
  assert.deepEqual([keep(d, id)?.waitUntil, keep(d, id)?.failed, messages(d, id).length], [d.clock.now() / 1000 + 86_310, 0, 2]);

  await settingsTrust(d.dataDir).trustSettings('p', await foundBy('gemini', d.project, home()) as never);
  d.s.news.say('quota', { vendor: 'claude' });
  await until(() => messages(d, id).length === 4);
  assert.equal(keep(d, id)?.waitUntil, undefined);
});

test('Codex has no room in a project whose skills Faber cannot cover, nor does its reset end the wait', async () => {
  const d = await desk();
  const [id, other] = [await started(d), await started(d)];
  uncoveredSkills(d.project);
  d.around.vendors = ['claude', 'codex'];
  d.around.snaps.claude = out(d, 86_400);
  await answers(d, id, 'One done.');
  await until(() => keep(d, id)?.waitUntil ?? keep(d, id)?.waiting);
  const reset = d.clock.now() / 1000 + 86_310;
  assert.deepEqual([keep(d, id)?.waitUntil, keep(d, id)?.failed, messages(d, id).length], [reset, 0, 2]);

  d.around.snaps.codex = out(d, 7290);
  await answers(d, other, 'One done.');
  await until(() => keep(d, other)?.waitUntil ?? keep(d, other)?.waiting);
  assert.equal(keep(d, other)?.waitUntil, reset);
});

test('somebody else at work on the account makes it wait, whoever has room besides', async () => {
  const d = await desk();
  const id = await started(d);
  d.around.vendors = ['claude', 'codex'];
  d.around.snaps.claude = snap({ billing: 'subscription', jumped: true });
  await answers(d, id, 'One done.');
  assert.equal(keep(d, id)?.waiting?.why, 'account');
});

test('two silent turns in a row stop it on the last reply that said something', async () => {
  const d = await desk();
  const id = await started(d);
  await answers(d, id, 'One done.');
  const spoke = messages(d, id)[1]?.id;
  await answers(d, id, '');
  await answers(d, id, '');
  assert.deepEqual(halts(d), ['reason.keepGoing.silent']);
  assert.equal(messages(d, id).find((m) => m.id === spoke)?.halt, 'reason.keepGoing.silent');
});

test('a project that was paused, or a goal with no money left, sends nothing more', async () => {
  const d = await desk();
  const id = await started(d, { goalFix: 'p' });
  d.around.capped = true;
  await answers(d, id, 'One done.');
  assert.deepEqual(halts(d), ['reason.goal.cap']);
  assert.equal(messages(d, id).length, 2);
});

test('it survives a restart: a rest goes on for what is left of it, and a command that went with Faber does not', async () => {
  const disk = new Map<string, Conversation>();
  const first = await desk({ disk });
  const resting = await started(first);
  await answers(first, resting, '', { ok: false });
  await passes(first, 60);
  await answers(first, resting, '', { ok: false });
  const waiting = await started(first);
  first.around.work.set(waiting, running('cargo build'));
  await answers(first, waiting, 'Building.', { secs: 5 });
  assert.equal(keep(first, waiting)?.waiting?.why, 'command');
  await first.s.conversations.saved(resting);
  await first.s.conversations.saved(waiting);
  await first.engine.stop();

  const d = await desk({ disk, start: first.clock.now() + 95_000 });
  assert.equal(keep(d, resting)?.waiting?.why, 'retry');
  assert.equal(keep(d, waiting)?.waiting?.why, 'start');
  await passes(d, 19);
  assert.equal(messages(d, waiting).length, 2);
  await passes(d, 1);
  assert.equal(messages(d, waiting).length, 4);
  assert.equal(messages(d, resting).length, 4);
  await passes(d, 179);
  assert.equal(messages(d, resting).length, 4);
  await passes(d, 2);
  assert.equal(messages(d, resting).length, 6);
});

test('turned off, nothing more goes, and turning it on again starts a count of its own', async () => {
  const d = await desk();
  const id = await started(d);
  await d.call('keep_going', { id, on: false });
  await answers(d, id, 'One done.');
  assert.equal(messages(d, id).length, 2);
  await d.call('keep_going', { id, on: true });
  await settled();
  assert.equal(messages(d, id).length, 4);
  assert.deepEqual([keep(d, id)?.turns, keep(d, id)?.work], [1, 0]);
});

test('turning it on lets the goal that a Stop held go on again, before the next turn starts; turning it off does not', async () => {
  const d = await desk();
  const rearmed: (readonly [string, boolean])[] = [];
  Object.assign(d.s.sessions, { rearmGoal: (id: string) => void rearmed.push([id, d.s.turns.busy(id)]) });
  const { id } = await d.working('project');
  await answers(d, id, 'One done.');
  await d.call('keep_going', { id, on: true });
  await settled();
  assert.equal(d.s.turns.busy(id), true);
  await d.call('keep_going', { id, on: true });
  await d.call('keep_going', { id, on: false });
  assert.deepEqual(rearmed, [[id, false]]);
});

test('Keep going sends the full check repair and command names', async () => {
  const d = await desk();
  const id = await started(d);
  const report = `Faber did not accept done: ${'x'.repeat(2100)} final failure`;
  d.s.conversations.message(id, d.lastOf(id).id, (m) => {
    m.conclusionError = report;
    m.checks = { state: 'failed', passed: 0, failed: [{ command: 'npm test', lines: ['final failure'] }] };
  });
  await answers(d, id, 'Checking.');
  const sent = messages(d, id).at(-2);
  assert.equal(sent?.text, report);
  assert.deepEqual(sent?.wake, { why: 'wake.checksFixing', checks: ['npm test'] });
});

test('a refused conclusion is sent back with the reason instead of the next task', async () => {
  const d = await desk();
  const id = await started(d);
  const { reply } = d.s.turns.current(id) as { reply: string };
  d.s.conversations.message(id, reply, (m) => {
    m.conclusionError = 'Faber did not accept done: no check ran.';
    m.wrapUp = { done: true, recap: 'Done.' } as never;
  });
  await answers(d, id, 'All done.');
  assert.equal(wakes(d, id).at(-1), 'wake.conclusion');
  assert.ok(messages(d, id).at(-2)?.text.endsWith('Faber did not accept done: no check ran.'));
});

test('a turn that never started is retried after a rest, and a paused project is no loop', async () => {
  const d = await desk();
  const id = await started(d);
  await d.s.store.projects.change((all) => all.map((p) => ({ ...p, paused: true })));
  await answers(d, id, 'One done.');
  assert.deepEqual([keep(d, id)?.waiting?.why, keep(d, id)?.lastError], ['retry', 'reason.project.paused']);
  assert.equal(messages(d, id).length, 2);
});
