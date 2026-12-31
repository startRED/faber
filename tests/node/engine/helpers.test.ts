// A helper from its start to its end: what it may be, how it can end, who stops it, and that its lead always hears of it once.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { reasonKey, type WorkerKind } from '../../../src/core/project_guard.ts';
import type { BackgroundUpdate, EngineEvent } from '../../../src/contract/driver.ts';
import type { LiveSession } from '../../../src/contract/ports.ts';
import { PROFILES } from '../../../src/core/route.ts';
import { toldNote } from '../../../src/drivers/helper.ts';
import { projectLimits } from '../../../src/engine/project_guard.ts';
import { newMessage, ownAccess } from '../../../src/core/model.ts';
import { snap } from '../../../src/core/budget.ts';
import type { Settings, Vendor } from '../../../src/shared/model.ts';
import { transcriptStore } from '../../../src/store/transcript.ts';
import { keyOf, settled, until } from './support/desk.ts';
import { type CrewDesk, crewDesk, type CrewOptions, type Helper, realRouting } from './support/helpers.ts';

const LEADS: readonly (readonly [lead: Vendor, helper: Vendor])[] = [['claude', 'codex'], ['codex', 'claude']];
const forBoth = (name: string, count: number, story: (d: CrewDesk, id: string, ...team: Helper[]) => Promise<void>, options: CrewOptions = {}): void => {
  for (const [vendor, on] of LEADS)
    test(`${name} (${on} helps)`, async (t: TestContext) => {
      const d = await crewDesk(t, { vendor, on, ...options });
      const { id, team } = await d.crew(count);
      await story(d, id, ...team);
      assert.deepEqual(d.logged, []);
    });
};
const SECOND = 1000;
const died: EngineEvent = { type: 'writerExit', confirmed: true };
/** Its CLI ended the turn and says no price. */
const unpriced = (helper: Helper | undefined, ok = true): void => helper?.done(undefined, ok);
const replyOf = (d: CrewDesk, id: string) => d.lastOf(id);
const refused = async (d: CrewDesk, id: string, call = 'h0', input: unknown = d.piece(0)): Promise<string> => {
  const before = d.replies().length;
  d.asks(id, call, input);
  await until(() => d.replies().length > before || d.opened.length > 0);
  assert.equal(d.opened.length, 0, 'nothing may open');
  return d.replies()[before]?.[2] ?? '';
};

// ---- How it ends ----

for (const partial of [false, true])
  forBoth(`a helper whose process dies answers its lead at once${partial ? ', with the words it had' : ''}`, 1, async (d, id, h0) => {
    if (partial) h0?.says({ type: 'text', text: 'Keep these partial words.' });
    h0?.says(died);
    assert.deepEqual([d.atWork(id), h0?.closed], [[], true]);
    const [[call, ok, text] = ['', true, '']] = d.replies();
    assert.deepEqual([call, ok], ['h0', false]);
    assert.match(text, /the helper process ended before reporting its result; the stop cause is unknown/);
    assert.match(text, /action workspace/, 'how to recover goes with the cause');
    assert.equal(text.includes('Keep these partial words.'), partial);
    assert.equal(replyOf(d, id).incomplete, true, 'a cost nobody knows must not look exact');
    const tool = d.tool(id, 'h0');
    assert.equal(tool?.ok, false, 'the outcome is kept without a word of the CLI');
    assert.match(tool?.output ?? '', /ended before reporting/);
    h0?.says(died);
    await settled();
    assert.equal(d.replies().length, 1);
    assert.deepEqual(d.cameBack(id), [], 'a delivered report does not run the lead twice');
  });

forBoth('an exit nobody could confirm says so', 1, async (d, _id, h0) => {
  h0?.says({ type: 'writerExit', confirmed: false });
  assert.match(d.replies()[0]?.[2] ?? '', /writer exit is unconfirmed/);
});

forBoth('a stopped helper reports why, even when its CLI says it went well', 1, async (d, id, h0) => {
  h0?.says({ type: 'text', text: 'Keep these partial words.' });
  d.s.helpers.stop(id, 'the silence watchdog interrupted the calling conversation');
  assert.ok(h0?.commands.some((c) => c.kind === 'interrupt'));
  assert.deepEqual(d.atWork(id), ['Piece 0'], 'it may still report what it had');
  unpriced(h0);
  const [, ok, text] = d.replies()[0] ?? [];
  assert.equal(ok, false);
  assert.match(text ?? '', /the silence watchdog interrupted the calling conversation/);
  assert.match(text ?? '', /Keep these partial words\./);
});

forBoth('one that does not react to a stop is ended after ten seconds', 1, async (d, id, h0) => {
  d.s.helpers.stop(id, 'an explicit stop request');
  await d.pass(10 * SECOND - 1);
  assert.equal(h0?.closed, false);
  await d.pass(1);
  assert.equal(h0?.closed, true);
  assert.match(d.replies()[0]?.[2] ?? '', /did not finish within ten seconds/);
});

forBoth('a helper has half an hour', 1, async (d, id, h0) => {
  await d.pass(30 * 60 * SECOND - 1);
  assert.deepEqual(d.atWork(id), ['Piece 0']);
  await d.pass(1);
  assert.equal(h0?.closed, true);
  assert.match(d.tool(id, 'h0')?.output ?? '', /it reached the 30 minutes a helper may work/);
});

forBoth('a helper outlives the reply that asked, and its report comes back as a turn', 1, async (d, id, h0) => {
  d.done(id);
  await settled();
  assert.deepEqual(d.atWork(id), ['Piece 0']);
  h0?.report();
  await until(() => d.cameBack(id).length > 0);
  assert.match(d.cameBack(id)[0] ?? '', /check passed/);
  assert.equal(d.cameBack(id).length, 1);
  assert.equal(d.tool(id, 'h0')?.ok, true);
});

forBoth('a lead with another process hears it as a turn too', 1, async (d, id, h0) => {
  const live = d.live.get(id);
  assert.ok(live);
  d.live.set(id, { ...live, sid: live.sid + 100 });
  h0?.says(died);
  await until(() => d.cameBack(id).length > 0);
  assert.deepEqual(d.replies(), [], 'the call died with the process that asked');
});

forBoth('a lead whose turn failed takes its helpers along, and is told why', 1, async (d, id, h0) => {
  d.done(id, false);
  assert.deepEqual([d.atWork(id), h0?.closed], [[], true]);
  await until(() => d.cameBack(id).length > 0);
  assert.match(d.cameBack(id)[0] ?? '', /the calling session is closing or its turn ended/);
});

test('a report the CLI never confirms comes back once, and the call that hangs is cut', async (t) => {
  const d = await crewDesk(t);
  const { id, team: [h0] } = await d.crew(1);
  d.script.report = undefined;
  h0?.says(died);
  await d.pass(35 * SECOND - 1);
  assert.deepEqual([d.cameBack(id), d.interrupts()], [[], 0]);
  await d.pass(1);
  assert.deepEqual([d.cameBack(id).length, d.interrupts()], [1, 1]);
  const ack = d.commands.flatMap(({ command }) => (command.kind === 'helperReply' && command.ack ? [command.ack] : []))[0];
  assert.equal(ack?.closed, true);
  ack?.send('delivered');
  await settled();
  assert.equal(d.cameBack(id).length, 1);
});

test('a late confirmation never cuts a newer turn', async (t) => {
  const d = await crewDesk(t);
  const { id, team: [h0] } = await d.crew(1);
  d.script.report = undefined;
  h0?.says(died);
  d.done(id);
  await d.s.turns.sendByItself(id, 'New work.', { why: 'wake.asked' });
  await settled();
  assert.ok(d.s.turns.current(id));
  await d.pass(36 * SECOND);
  assert.deepEqual([d.cameBack(id).length, d.interrupts()], [1, 0]);
});

test('a report the CLI refused comes back at once', async (t) => {
  const d = await crewDesk(t);
  const { id, team: [h0] } = await d.crew(1);
  d.script.report = undefined;
  h0?.says(died);
  for (const { command } of d.commands) if (command.kind === 'helperReply') command.ack?.drop();
  await settled();
  assert.equal(d.cameBack(id).length, 1);
});

for (const stopped of [false, true])
  test(`a report that comes back ${stopped ? 'after a Stop takes the others along' : 'leaves the other helpers at work'}`, async (t) => {
    const d = await crewDesk(t, { vendor: 'codex', on: 'claude' });
    const { id, team: [h0, h1] } = await d.crew(2);
    d.script.report = undefined;
    h0?.report();
    await d.pass(35 * SECOND);
    assert.equal(d.cameBack(id).length, 1);
    if (stopped) d.s.conversations.edit(id, 'turns', (c) => void (c.stopped = true));
    d.done(id, false);
    await settled();
    assert.equal(h1?.closed, stopped);
    assert.deepEqual(d.atWork(id), stopped ? [] : ['Piece 1']);
  });

forBoth("the person's words reach the helper, and the lead reads them with a long report", 1, async (d, id, h0) => {
  await d.call('tell_helper', { id, callId: 'h0', text: ' Keep the retries bounded. ' });
  const [tag, words] = h0?.notes[0] ?? ['', ''];
  assert.match(words, /Keep the retries bounded\./);
  assert.equal(d.tool(id, 'h0')?.told?.[0]?.taken, undefined);
  h0?.says({ type: 'injected', tag });
  assert.equal(d.tool(id, 'h0')?.told?.[0]?.taken, true);
  h0?.report('Long report. '.repeat(250));
  await until(() => d.replies().length > 0);
  const [, ok, text] = d.replies()[0] ?? [];
  assert.equal(ok, true);
  assert.match(text ?? '', /Full report: \.faber\/verify\/helper-/);
  assert.ok(text?.endsWith(toldNote(['Keep the retries bounded.'])));
  assert.ok((text?.length ?? 0) < 3000);
});

test('a message still on its way when the helper ended is shown as not read', async (t) => {
  const d = await crewDesk(t);
  const { id, team: [h0] } = await d.crew(1);
  await d.call('tell_helper', { id, callId: 'h0', text: 'One more thing.' });
  h0?.report();
  assert.deepEqual(d.atWork(id), ['Piece 0'], 'its end waits for what the message brings');
  h0?.says({ type: 'steerFailed', tag: h0.notes[0]?.[0] as string });
  assert.deepEqual(d.atWork(id), []);
  assert.equal(d.tool(id, 'h0')?.told?.[0]?.taken, false);
  assert.equal(d.replies()[0]?.[1], true);
});

test('nobody sees its cards: a request is refused and the lead reads which', async (t) => {
  const d = await crewDesk(t);
  const { id, team: [h0] } = await d.crew(1);
  h0?.says({ type: 'permission', requestId: 'r1', tool: 'Bash', input: {} });
  const answer = h0?.commands.find((c) => c.kind === 'answer');
  assert.equal(answer?.kind === 'answer' && answer.allow, false);
  h0?.report();
  assert.match(d.replies()[0]?.[2] ?? '', /Bash/);
  assert.equal(d.lastOf(id).permissions, undefined);
});

test("what it does is shown under its call, and what it cost counts in the lead's reply", async (t) => {
  const d = await crewDesk(t);
  const said: string[] = [];
  Object.assign(d.s.routing, { paying: () => (said.push('asked'), () => said.push('over')), spent: ({ part }: { part: string }) => said.push(part) });
  const { id, team: [h0] } = await d.crew(1);
  assert.deepEqual(said, ['asked'], 'from here it may cost');
  h0?.says({ type: 'tool', id: 'step', name: 'Bash', input: { command: 'cargo test' } });
  assert.equal(d.tool(id, 'step')?.parent, 'h0');
  h0?.done(0.25);
  assert.deepEqual(said, ['asked', 'helper', 'over']);
  assert.equal(d.lastOf(id).costUsd, 0.25);
  assert.equal(d.s.conversations.get(id)?.spentUsd, 0.25);
  assert.equal(d.lastOf(id).acts?.[0]?.what, 'act.helper.started');
});

test('what a helper says and does is on the disk, in the pages of its call, in order and once', async (t) => {
  const d = await crewDesk(t);
  const transcripts = transcriptStore(join(d.dataDir, 'transcripts'));
  Object.assign(d.s.store, { archive: { transcripts } });
  const kept = async (id: string, count: number) => {
    await until(() => d.tool(id, 'h0')?.transcript?.pages === count);
    await settled();
    assert.deepEqual(d.tool(id, 'h0')?.transcript, { pages: count, failed: false });
    return (await Promise.all(Array.from({ length: count }, (_, page) => transcripts.readPage(id, 'h0', page)))).flatMap((page) => (page ?? []).map((entry) => [entry.kind, entry.text]));
  };
  const { id, team: [h0] } = await d.crew(1);
  h0?.says({ type: 'text', text: 'I read ' });
  h0?.says({ type: 'text', text: 'the parser.' });
  h0?.says({ type: 'tool', id: 'step', name: 'Bash', input: { command: 'cargo test' } });
  h0?.says({ type: 'toolResult', id: 'step', ok: true, declined: false, text: 'all pass', parts: [] });
  h0?.says({ type: 'break', finalAnswer: true });
  h0?.says({ type: 'text', text: 'It is fixed.' });
  h0?.done();
  assert.deepEqual(await kept(id, 5), [['text', 'I read the parser.'], ['tool', ''], ['result', 'all pass'], ['text', 'It is fixed.'], ['result', 'It is fixed.']], 'and what its call answered');
  const { id: other, team: [long] } = await d.crew(1);
  long?.says({ type: 'text', text: 'x'.repeat(9000) });
  await until(() => (d.tool(other, 'h0')?.transcript?.pages ?? 0) > 0);
  const held = d.tool(other, 'h0')?.transcript?.pages ?? 0;
  assert.equal((await kept(other, held)).map(([, text]) => text).join(''), 'x'.repeat(9000), 'a long answer is not held whole');
  long?.says(died);
  await until(() => (d.tool(other, 'h0')?.transcript?.pages ?? 0) > held);
  const all = (await Promise.all(Array.from({ length: d.tool(other, 'h0')?.transcript?.pages ?? 0 }, (_, page) => transcripts.readPage(other, 'h0', page)))).flatMap((page) => page ?? []);
  assert.equal(all.filter((entry) => entry.kind === 'text').length, held, 'nor kept twice');
});

test("the result a CLI gives for a call of a helper is not the helper's own word", async (t) => {
  const d = await crewDesk(t);
  const { id, team: [h0] } = await d.crew(1);
  const { released } = d.s.helpers;
  d.says(id, { type: 'tool', id: 'plain', name: 'Bash', input: {} });
  assert.deepEqual([released(id, 'h0'), released('other', 'h0'), released(id, 'plain')], [true, false, false]);
  h0?.report();
  assert.equal(released(id, 'h0'), true, 'a late one neither');
});

// ---- Its own background commands ----

const start = (id: string): EngineEvent => ({ type: 'background', update: { kind: 'start', id, command: 'run project checks', stoppable: true, turnEnded: false } as BackgroundUpdate });
const ended = (id: string): EngineEvent => ({ type: 'background', update: { kind: 'end', id, state: 'done' } as unknown as BackgroundUpdate });
/** Its first turn is over with two commands running, and both ended. */
const waited = (d: CrewDesk, id: string, h0: Helper | undefined, known = true): void => {
  h0?.says(start('check'));
  h0?.says(start('check-again'));
  h0?.says({ type: 'text', text: 'The check is still running.' });
  h0?.done(known ? 0.02 : undefined, true, '', !known);
  assert.deepEqual([d.atWork(id), h0?.closed, d.replies()], [['Piece 0'], false, []], 'a finished turn is no finished helper while its command runs');
  h0?.says(ended('check'));
  h0?.says(ended('check-again'));
};
const MINUTE = 60 * SECOND;
for (const known of [true, false])
  forBoth(`a helper reports after its command and the turn it brings${known ? '' : ', and an unknown price stays unknown'}`, 1, async (d, id, h0) => {
    waited(d, id, h0, known);
    if (known) assert.equal(d.s.conversations.get(id)?.spentUsd, 0.02, 'what the first turn cost counts before a new one');
    if (h0?.vendor === 'claude') h0.says({ type: 'ownTurn' });
    await d.pass(5 * MINUTE);
    assert.equal(h0?.sent.length, h0?.vendor === 'codex' ? 2 : 1, 'only Codex needs a turn of its own to read the end');
    h0?.says({ type: 'text', text: 'The check passed.' });
    h0?.done(0.03);
    assert.deepEqual([d.atWork(id), h0?.closed, d.replies().length], [[], true, 1]);
    assert.ok(d.replies()[0]?.[1] && d.replies()[0]?.[2].includes('The check passed.'));
    // Claude Code says a running total, Codex the price of each turn.
    const total = h0?.vendor === 'claude' ? 0.03 : 0.05;
    if (known) assert.equal(Math.round((d.s.conversations.get(id)?.spentUsd ?? 0) * 100) / 100, total);
    assert.equal(d.lastOf(id).incomplete === true, !known && h0?.vendor !== 'claude');
  });

forBoth('the commands of a helper are on the list of the conversation until its process is gone', 1, async (d, id, h0) => {
  const list = () => d.s.sessions.commands.list().items.map(({ conversationId, vendor, state }) => [conversationId, vendor, state]);
  const row = (state: string) => [id, h0?.vendor, state];
  h0?.says(start('check'));
  h0?.says(start('server'));
  h0?.says(ended('check'));
  assert.deepEqual(list(), [row('done'), row('running')]);
  await d.pass(SECOND);
  assert.deepEqual((d.told.findLast((e) => e.type === 'background') as unknown as { items: unknown[] }).items.length, 2, 'the screen is told');
  h0?.done();
  assert.deepEqual(list(), [row('running')], 'its turn is over');
  d.s.helpers.stop(id, 'an explicit stop request');
  h0?.says(start('late'));
  assert.deepEqual(list(), [row('running')], 'still there while its process is');
  h0?.says({ type: 'writerExit', confirmed: true });
  assert.deepEqual(list(), []);
});

const timeNotes = (h0: Helper | undefined): number => [...(h0?.sent ?? []), ...(h0?.notes.map(([, text]) => text) ?? [])].filter((text) => text.includes('ends this helper in five minutes')).length;
forBoth('a helper close to its time limit is told once to hand back what it has', 1, async (d, _id, h0) => {
  h0?.says({ type: 'turnStarted' });
  await d.pass(25 * MINUTE - 1);
  assert.equal(timeNotes(h0), 0);
  await d.pass(1);
  assert.equal(timeNotes(h0), 1);
  h0?.says({ type: 'injected', tag: h0.notes[0]?.[0] ?? '' });
  h0?.report('Half of it is done.');
  assert.deepEqual([d.replies()[0]?.[1], d.replies()[0]?.[2]], [true, 'Half of it is done.']);
});
forBoth('a helper whose command outlives its time leaves its lead what it said and why it ended', 1, async (d, id, h0) => {
  h0?.says(start('long check'));
  h0?.says({ type: 'text', text: 'The fix is in; the long check still runs.' });
  h0?.done(0.02);
  await d.pass(25 * MINUTE);
  if (h0?.vendor === 'codex') {
    assert.equal(timeNotes(h0), 1, 'a Codex thread at rest needs a turn to read it');
    h0.says({ type: 'turnStarted' });
    h0.says({ type: 'text', text: 'The fix is in; the long check still runs.' });
    h0.done(0.02);
  }
  await d.pass(5 * MINUTE);
  assert.deepEqual([d.atWork(id), d.replies().length], [[], 1]);
  const said = d.replies()[0]?.[2] ?? '';
  assert.match(said, /The fix is in; the long check still runs\.[^]*30 minutes a helper may work, while a command it started was still running/);
  assert.doesNotMatch(said, /queued notes/);
});

forBoth('a stop while it waits for its command ends it, and nothing wakes it later', 1, async (d, id, h0) => {
  waited(d, id, h0);
  d.s.helpers.stop(id, 'an explicit stop request');
  assert.deepEqual([d.atWork(id), h0?.closed], [[], true]);
  await d.pass(5 * MINUTE);
  assert.equal(h0?.sent.length, 1);
  assert.match(d.replies()[0]?.[2] ?? '', /an explicit stop request/);
});

forBoth('an account that lost its plan meanwhile gets no other turn', 1, async (d, id, h0) => {
  waited(d, id, h0);
  d.around.snaps[h0?.vendor as Vendor] = snap({ billing: 'unknown' });
  await d.pass(5 * MINUTE);
  assert.deepEqual([d.atWork(id), h0?.sent.length], [[], 1]);
  assert.match(d.replies()[0]?.[2] ?? '', /account or quota evidence did not allow the helper to continue/);
});

forBoth('a message to a helper that waits for its command begins or joins its next turn', 1, async (d, id, h0) => {
  waited(d, id, h0);
  await d.call('tell_helper', { id, callId: 'h0', text: 'Keep the original test result.' });
  if (h0?.vendor === 'claude') {
    assert.deepEqual(h0.notes, [], 'kept until its own turn begins');
    h0.says({ type: 'ownTurn' });
    h0.says({ type: 'injected', tag: h0.notes[0]?.[0] ?? '' });
  } else {
    assert.equal(h0?.sent.length, 2, 'a Codex thread at rest needs a turn to read it');
    h0?.says({ type: 'turnStarted' });
  }
  assert.equal(d.tool(id, 'h0')?.told?.[0]?.taken, true);
  h0?.report('The check passed.');
  assert.equal(d.replies().length, 1);
});

// ---- Who stops it ----

test('the person stops one helper and the other goes on', async (t) => {
  const d = await crewDesk(t, { vendor: 'codex', on: 'claude' });
  const { id, team: [h0, h1] } = await d.crew(2);
  const other = d.s.conversations.create({ area: 'project', projectId: 'p', choice: { vendor: 'claude' } }).id;
  h0?.team('ask1', { do: 'ask', text: 'Which field?' });
  assert.equal(await keyOf(d.call('stop_helper', { id: other, callId: 'h0' })), 'error.helperOver', 'only from its own conversation');
  await d.call('stop_helper', { id, callId: 'h0' });
  assert.deepEqual(d.atWork(id), ['Piece 1'], 'one with a question open has nothing left to finish');
  assert.ok(d.s.turns.current(id), "the agent's own turn goes on");
  assert.match(d.tool(id, 'h0')?.output ?? '', /the person stopped this helper/);
  assert.equal(d.tool(id, 'h0')?.interrupted, true, 'the screen says stopped, not failed');
  assert.equal(await keyOf(d.call('stop_helper', { id, callId: 'h0' })), 'error.helperOver');
  assert.equal(await keyOf(d.call('tell_helper', { id, callId: 'h0', text: 'Hi' })), 'error.helperDone');
  assert.equal(await keyOf(d.call('tell_helper', { id, callId: 'h1', text: '  ' })), 'error.helperEmpty');
  assert.equal(await keyOf(d.call('stop_helper', { id: 'gone', callId: 'h0' })), 'error.helperOver', 'nor in a conversation that is gone');
  assert.equal(await keyOf(d.call('tell_helper', { id: 'gone', callId: 'h0', text: 'Hi' })), 'error.helperDone');
  assert.ok(!h1?.commands.some((c) => c.kind === 'interrupt'));
  await d.call('stop_helper', { id, callId: 'h1' });
  assert.ok(h1?.commands.some((c) => c.kind === 'interrupt'));
  assert.deepEqual(d.atWork(id), ['Piece 1'], 'one at work may still report');
});

test('a helper still getting ready keeps what the person wrote, and cannot be stopped yet', async (t) => {
  const d = await crewDesk(t, { vendor: 'codex', on: 'claude' });
  const { id } = await d.crew(0);
  let go = (): void => {};
  d.tools.ready = () => new Promise<void>((done) => void (go = done));
  d.asks(id, 'h0', d.piece(0));
  await until(() => d.tools.asked.length === 1);
  assert.deepEqual(d.atWork(id), ['Piece 0']);
  assert.equal(await keyOf(d.call('stop_helper', { id, callId: 'h0' })), 'error.helperStarting');
  await d.call('tell_helper', { id, callId: 'h0', text: 'Mind the tests.' });
  go();
  await until(() => d.opened.length === 1);
  assert.match(d.opened[0]?.notes[0]?.[1] ?? '', /Mind the tests\./);
});

test('a stricter access ends the helpers that run looser, and a looser one changes nothing', async (t) => {
  const d = await crewDesk(t, { settings: { permissions: 'dontAsk' } as Settings });
  const { id, team: [h0] } = await d.crew(1);
  const change = (permissions: string): Promise<unknown> => d.s.store.settings.change((now) => ({ ...now, permissions }) as Settings);
  await change('dontAsk');
  d.s.helpers.stopLooser('live');
  assert.deepEqual(d.atWork(id), ['Piece 0']);
  await change('ask');
  d.s.helpers.stopLooser('live');
  assert.deepEqual([d.atWork(id), h0?.closed], [[], true]);
  assert.match(d.replies()[0]?.[2] ?? '', /the person reduced the helper's permissions or web access/);
});

test('a helper that outlived the reply ends before a slow disk took the stricter level of the conversations its lead started', async (t) => {
  const d = await crewDesk(t);
  const { id, team: [h0] } = await d.crew(1, { access: ownAccess('acceptEdits') });
  const child = d.s.conversations.create({ area: 'project', projectId: 'p', startedBy: id, access: ownAccess('acceptEdits') }).id;
  d.done(id);
  await settled();
  const { saved } = d.s.conversations;
  let release = (): void => {};
  const held = new Promise<void>((go) => (release = go));
  t.mock.method(d.s.conversations, 'saved', async (one: string) => {
    if (one === child) await held;
    return saved(one);
  });
  const lowered = d.call('set_access', { id, level: 'plan' } as never);
  await settled();
  assert.equal(h0?.closed, true);
  release();
  await lowered;
  assert.equal(d.s.approvals.mode(child), 'plan');
});

test('less web access ends a helper that has more', async (t) => {
  const d = await crewDesk(t);
  const { id } = await d.crew(1);
  d.s.helpers.stopLooser('live');
  assert.deepEqual(d.atWork(id), ['Piece 0']);
  d.s.helpers.stopLooser('off' as never);
  assert.deepEqual(d.atWork(id), []);
});

test('a helper ends as soon as its AI may bill beyond the plan', async (t) => {
  const d = await crewDesk(t);
  const { id, team: [h0] } = await d.crew(1);
  d.s.news.say('quota', { vendor: 'codex' } as never);
  assert.deepEqual(d.atWork(id), ['Piece 0']);
  d.around.snaps.codex = snap({ billing: 'subscription', overageActive: true });
  d.s.news.say('quota', { vendor: 'claude' } as never);
  assert.deepEqual(d.atWork(id), ['Piece 0'], 'the account of another AI says nothing of it');
  d.s.news.say('quota', { vendor: 'codex' } as never);
  assert.equal(h0?.closed, true);
  assert.match(d.replies()[0]?.[2] ?? '', /would be billed beyond its subscription/);
});

test('paid credit of its AI that goes away ends a helper', async (t) => {
  const d = await crewDesk(t, { replaced: { routing: realRouting } });
  for (const vendor of ['claude', 'codex'] as const) d.s.routing.signals(vendor, { billing: 'subscription', creditBalance: 100 });
  const { id, team: [h0] } = await d.crew(1);
  assert.equal(h0?.vendor, 'codex');
  d.s.routing.signals('codex', { creditBalance: 100 });
  assert.deepEqual(d.atWork(id), ['Piece 0'], 'the same credit was not spent');
  d.s.routing.signals('codex', { creditBalance: 90 });
  assert.equal(h0?.closed, true);
  assert.match(d.replies()[0]?.[2] ?? '', /would be billed beyond its subscription/);
});

test('an Antigravity helper ends when its account signs out', async (t) => {
  const d = await crewDesk(t, { on: 'gemini', settings: { permissions: 'dontAsk' } as Settings, replaced: { routing: realRouting } });
  d.s.routing.signals('gemini', { billing: 'subscription', plan: 'pro' });
  const { id } = await d.crew(0);
  const h = await d.hire(id, 'h0', { job: 'read', title: 'Read', brief: 'Find where the limits are.' });
  assert.equal(h.vendor, 'gemini');
  d.s.routing.signals('gemini', { plan: 'pro' });
  assert.equal(h.closed, false, 'its plan stands');
  d.s.routing.signals('gemini', { billing: 'unknown' });
  assert.equal(h.closed, true);
});

test('Faber closing keeps the return of a lead that had ended, and sends nothing', async (t) => {
  const d = await crewDesk(t);
  const { id, team: [h0] } = await d.crew(1);
  d.done(id);
  await settled();
  const before = d.s.conversations.get(id)?.waitingOn;
  assert.match(before?.note ?? '', /Piece 0/);
  await d.engine.stop();
  assert.equal(h0?.closed, true);
  const saved = d.disk.get(id);
  assert.match(saved?.messages.flatMap((m) => m.tools ?? []).find((one) => one.id === 'h0')?.output ?? '', /the engine is shutting down/);
  assert.deepEqual([saved?.waitingOn?.note, saved?.waitingOn?.until], [before?.note, before?.until]);
  assert.deepEqual(saved?.queued ?? [], []);
});

test('Faber closing keeps the long text of a helper, at work or with its report still being written', async (t) => {
  const d = await crewDesk(t);
  const { id, team: [h0, h1] } = await d.crew(2);
  const long = 'What it found so far. '.repeat(500);
  h0?.says({ type: 'text', text: long });
  h1?.report(long);
  assert.equal(d.tool(id, 'h1')?.ok, undefined, 'its file is still being written');
  await d.engine.stop();
  const [first, second] = ['h0', 'h1'].map((call) => d.disk.get(id)?.messages.flatMap((m) => m.tools ?? []).find((one) => one.id === call));
  assert.deepEqual([first?.ok, first?.team?.state, second?.ok, second?.team?.state], [false, 'ended', true, 'ended']);
  assert.match(first?.output ?? '', /^What it found so far[^]*Failure reason: the engine is shutting down/);
  assert.ok((first?.output?.length ?? 0) > 3500, 'as much of it as the call keeps');
  assert.match(second?.output ?? '', /^What it found so far/);
});

test('the helpers and the side question of a deleted conversation end before its copy is judged', async (t) => {
  const seen: unknown[] = [];
  let folder = '';
  const release = async () => {
    seen.push(d.opened.map((one) => one.closed));
    return { stands: () => true, drop: () => {} };
  };
  const d: CrewDesk = await crewDesk(t, { replaced: { copies: () => ({ port: { ready: async () => null, guarded: () => null, folder: () => folder, storage: () => null, release, sweep: () => {} } as never }) } });
  folder = await d.s.projects.folder('p');
  const { id } = await d.crew(1, { copy: { path: 'x', branch: 'faber/x', root: 'r' } });
  await d.call('ask_aside', { id, question: 'What is left?' });
  assert.deepEqual(d.opened.map((one) => one.closed), [false, false]);
  await d.s.conversations.remove(id);
  assert.deepEqual(seen, [[true, true]]);
});

test('publishing that starts to wait for the person ends a helper at once, also one that outlived the reply', async (t) => {
  const d = await crewDesk(t, { settings: { permissions: 'dontAsk' } as Settings });
  const { id, team: [h0] } = await d.crew(1);
  d.done(id);
  await settled();
  assert.deepEqual([h0?.closed, h0?.start.launch.permissions], [false, 'dontAsk']);
  await projectLimits(d.s).setLimits('p', { requirePublishApproval: true });
  assert.equal(h0?.closed, true);
  assert.match(d.tool(id, 'h0')?.output ?? '', /the person enabled publication approval for this project/);
});

// ---- What it may be ----

test('a helper gets its brief and its kind of tools, and none of what only a lead has', async (t) => {
  const d = await crewDesk(t);
  const { id } = await d.crew(0);
  const h = await d.hire(id, 'h0', { ...(d.piece(0) as object), skills: ['frontend-craft'] });
  assert.match(h.sent[0] ?? '', /Change engine\/a\.rs and ui\/b\.ts\./);
  assert.deepEqual([d.tools.asked[0]?.helper, d.tools.asked[0]?.job, d.tools.asked[0]?.skills], ['is', 'build', ['frontend-craft']]);
  const { launch } = h.start;
  assert.deepEqual([launch.helper, launch.browse, launch.conversations, launch.leads, launch.verify, launch.progress, launch.faber, launch.resume], ['is', false, false, false, false, false, false, undefined]);
});

test('reading and advising change no file, whatever the lead may do', async (t) => {
  const d = await crewDesk(t, { settings: { permissions: 'dontAsk' } as Settings });
  const { id } = await d.crew(0);
  assert.equal((await d.hire(id, 'h0', d.piece(0))).start.launch.permissions, 'dontAsk');
  assert.equal((await d.hire(id, 'h1', { job: 'read', title: 'Read', brief: 'Find where the limits are.' })).start.launch.permissions, 'plan');
});

test('the strongest lead still gets a second opinion, from the other maker', async (t) => {
  const advice = async (vendors: Vendor[], economy = false): Promise<string | undefined> => {
    const d = await crewDesk(t);
    if (economy) Object.assign(d.s.plans, { economy: () => true });
    d.around.vendors = vendors;
    const { id } = await d.crew(0);
    const live = d.live.get(id);
    assert.ok(live);
    d.live.set(id, { ...live, vendor: 'claude', model: 'claude-opus-5-6' });
    const { model } = (await d.hire(id, 'h0', { job: 'advise', title: 'Advice', brief: 'Is this approach right?' })).start.launch;
    return PROFILES.find((p) => p.model === model)?.vendor;
  };
  assert.equal(await advice(['claude', 'codex']), 'codex');
  await assert.rejects(advice(['claude']));
  await assert.rejects(advice(['claude', 'codex'], true));
});

test('a helper is never looser than the agent that asked', async (t) => {
  const d = await crewDesk(t, { settings: { permissions: 'dontAsk' } as Settings });
  const { id } = await d.crew(0);
  const live = d.live.get(id);
  assert.ok(live);
  d.live.set(id, { ...live, permissions: 'ask' });
  assert.equal((await d.hire(id, 'h0', d.piece(0))).start.launch.permissions, 'ask');
});

test('the weights an account learned decide between models that can do the piece', async (t) => {
  const picks = async (dear: string): Promise<string | undefined> => {
    const d = await crewDesk(t);
    d.around.vendors = ['claude', 'codex'];
    Object.assign(d.s.routing, { factor: ({ model }: { model: string }) => ({ m: model === dear ? 1000 : 1, w: 1, stepOk: true, read: 0 }) });
    const { id } = await d.crew(0);
    return (await d.hire(id, 'h0', { job: 'read', title: 'Read', brief: 'Find where the limits are.' })).start.launch.model;
  };
  const usual = await picks('');
  assert.ok(usual);
  assert.notEqual(await picks(usual), usual);
});

test('the strength of the lead caps its helper also where its CLI spells the model in another way', async (t) => {
  const picks = async (lead: object): Promise<string | undefined> => {
    const d = await crewDesk(t);
    d.around.vendors = ['claude'];
    // The stronger models cost nothing here: only the strength of the lead keeps the helper off them.
    Object.assign(d.s.routing, { factor: ({ model }: { model: string }) => ({ m: model.includes('opus') ? 0.001 : 1000, w: 1, stepOk: true, read: 0 }) });
    const { id } = await d.crew(0);
    d.live.set(id, { ...(d.live.get(id) as LiveSession), ...lead });
    return (await d.hire(id, 'h0', { ...(d.piece(0) as object), job: 'build', kind: 'code', difficulty: 'easy', scope: 'tight' })).start.launch.model;
  };
  const model = PROFILES.find((p) => p.vendor === 'claude' && p.model.includes('haiku'))?.model;
  assert.ok(model);
  const capped = await picks({ model });
  assert.notEqual(await picks({ model: 'unknown' }), capped, 'the control: a model that is not known caps nothing');
  assert.equal(await picks({ model: `${model}[1m]`, asked: model }), capped);
});

test('the same call id in two conversations is two helpers, each with its own answer', async (t) => {
  const d = await crewDesk(t);
  const [one, two] = [await d.working('project'), await d.working('project')];
  const [first, second] = [await d.hire(one.id, 'h0', d.piece(0)), await d.hire(two.id, 'h0', d.piece(1))];
  assert.deepEqual([d.atWork(one.id), d.atWork(two.id), first.closed], [['Piece 0'], ['Piece 1'], false]);
  // A question gives back the call of its own lead only.
  first.team('q', { do: 'ask', text: 'Which file?' });
  assert.deepEqual(d.replies().map(([call]) => call), ['h0']);
  d.echo(one.id, 'h0', 'a question');
  d.echo(two.id, 'h0', 'no word of the helper');
  assert.deepEqual([d.atWork(one.id), d.atWork(two.id)], [['Piece 0'], ['Piece 1']]);
  second.report('The second is done.');
  await until(() => d.replies().length === 2);
  assert.match(d.replies()[1]?.[2] ?? '', /The second is done/);
  // The end of one is no word of the other.
  d.echo(one.id, 'h0', 'still a question');
  assert.deepEqual([d.tool(one.id, 'h0')?.output, d.tool(one.id, 'h0')?.ok, d.tool(two.id, 'h0')?.ok], [undefined, undefined, true]);
  assert.deepEqual([d.atWork(one.id), first.closed, second.closed], [['Piece 0'], false, true]);
  await d.call('stop_helper', { id: one.id, callId: 'h0' });
  assert.deepEqual([first.closed, d.atWork(one.id)], [true, []]);
});

test('three helpers at a time', async (t) => {
  const d = await crewDesk(t);
  const { id } = await d.crew(3);
  d.asks(id, 'h3', d.piece(3));
  await until(() => d.replies().length > 0);
  assert.match(d.replies()[0]?.[2] ?? '', /three helpers are already working/);
  assert.equal(d.opened.length, 3);
  assert.equal(d.tool(id, 'h3')?.ok, false);
});

test("a refused call takes nobody's place, in the project's limit as in the three of a conversation", async (t) => {
  for (const [limit, calls, opens] of [[1, 2, 1], [2, 3, 2], [undefined, 5, 3]] as const) {
    const d = await crewDesk(t);
    const { id } = await d.crew(0);
    const guard = projectLimits(d.s);
    await guard.setLimits('p', limit === undefined ? {} : { maxConcurrent: limit });
    Object.assign(d.s.projects, { whyRefused(project: string, kind: WorkerKind) {
      const refusal = guard.admit(project, kind);
      return refusal && reasonKey(refusal);
    } });
    // Memory answers at once: a refused call has not left yet when the first one is asked about again.
    Object.assign(d.s.sessions, { room: async () => {} });
    for (let n = 0; n < calls; n += 1) d.asks(id, `h${n}`, d.piece(n));
    await until(() => d.opened.length + d.replies().length === calls);
    assert.equal(d.opened.length, opens, `${calls} calls, limit ${limit}`);
  }
});

test('a call without a brief, or outside a project, starts nobody', async (t) => {
  const d = await crewDesk(t);
  const { id } = await d.crew(0);
  assert.match(await refused(d, id, 'h0', { title: 'Piece' }), /the brief was empty/);
  const chat = (await d.working('chat')).id;
  assert.match(await refused(d, chat), /helpers work only in projects/);
});

const changing = async (t: TestContext, meanwhile: (d: CrewDesk, id: string) => Promise<unknown>, options: CrewOptions = {}): Promise<{ d: CrewDesk; id: string }> => {
  const d = await crewDesk(t, options);
  const { id } = await d.crew(0);
  let once = false;
  d.tools.ready = async () => {
    if (once) return;
    once = true;
    await meanwhile(d, id);
  };
  d.asks(id, 'h0', d.piece(0));
  await until(() => d.opened.length > 0 || d.tool(id, 'h0')?.ok !== undefined);
  return { d, id };
};
const setting = (d: CrewDesk, more: Partial<Settings>): Promise<unknown> => d.s.store.settings.change((now) => ({ ...now, ...more }));

test('a stricter level chosen while a helper gets ready is the one it opens at', async (t) => {
  const { d } = await changing(t, (desk) => setting(desk, { permissions: 'ask' }), { settings: { permissions: 'dontAsk' } as Settings });
  assert.equal(d.opened[0]?.start.launch.permissions, 'ask');
  assert.deepEqual(d.tools.asked.map((a) => a.permissions), ['dontAsk', 'ask'], 'its tools are chosen again for that level');
  assert.equal(d.tools.released, 1);
});

test('what the person took back while a helper gets ready is not handed over', async (t) => {
  // The trust in the project's own settings and servers, or a switch: what stands is another thing.
  const trust = await changing(t, async (desk) => void (desk.tools.standing = 'trust withdrawn'));
  assert.deepEqual([trust.d.opened.length, trust.d.tools.asked.length, trust.d.tools.released], [1, 2, 1]);
  const rule = await changing(t, async (desk) => void (desk.tools.tuning = { projectSettings: false, protected: ['secrets/'] }));
  assert.deepEqual([rule.d.tools.asked.length, rule.d.tools.released], [2, 1]);
  assert.deepEqual([rule.d.opened[0]?.start.launch.tuning.projectSettings, rule.d.opened[0]?.start.launch.tuning.protected], [false, ['secrets/']]);
});

test('a start that never settles is given up, with nothing left in its hands', async (t) => {
  const d = await crewDesk(t);
  const { id } = await d.crew(0);
  d.tools.ready = async () => void (d.tools.standing += '!');
  assert.match(await refused(d, id), /that AI cannot start right now/);
  assert.equal(d.tools.asked.length, 5);
  assert.equal(d.tools.released, 5);
});

test('a project paused while a helper gets ready keeps it from opening', async (t) => {
  const { d, id } = await changing(t, (desk) => desk.s.store.projects.change((all) => all.map((p) => ({ ...p, paused: true }))));
  assert.deepEqual([d.opened.length, d.tools.released], [0, 1]);
  assert.equal(d.tool(id, 'h0')?.ok, false);
});

test('a lead stopped while its helper gets ready has none', async (t) => {
  const { d, id } = await changing(t, async (desk, lead) => desk.s.helpers.stop(lead, 'an explicit stop request'));
  assert.deepEqual([d.opened.length, d.tools.released, d.atWork(id)], [0, 1, []]);
  assert.equal(d.tool(id, 'h0')?.team?.state, 'ended');
});

test('a helper waits for memory, and a Stop meanwhile ends the wait', async (t) => {
  const d = await crewDesk(t);
  const waits: { key: string; conversation: string; enter: () => void }[] = [];
  const room = (key: string, conversation: string, stop: AbortSignal): Promise<void> =>
    new Promise((enter, leave) => {
      waits.push({ key, conversation, enter });
      stop.addEventListener('abort', () => leave(new Error('no longer')));
    });
  const [{ id }, other] = [await d.crew(0), await d.crew(0)];
  Object.assign(d.s.sessions, { room });
  d.asks(id, 'h0', d.piece(0));
  d.asks(id, 'h1', d.piece(1));
  await until(() => waits.length === 2);
  // The same call of another conversation waits beside it: one key would put the first out.
  d.asks(other.id, 'h0', d.piece(0));
  await until(() => waits.length === 3);
  assert.deepEqual([waits.map((w) => w.conversation), new Set(waits.map((w) => w.key)).size], [[id, id, other.id], 3]);
  assert.deepEqual([d.tools.asked.length, d.atWork(id)], [0, ['Piece 0', 'Piece 1']]);
  waits[0]?.enter();
  await until(() => d.opened.length === 1);
  d.s.helpers.stop(id, 'an explicit stop request');
  await until(() => d.tool(id, 'h1')?.ok === false);
  assert.deepEqual([d.opened.length, d.tools.asked.length], [1, 1]);
});

test("the person's hooks reach a helper only while asking, and never where publishing waits for the person", async (t) => {
  const hooks = async (permissions: string, asksFirst: boolean): Promise<boolean | undefined> => {
    const d = await crewDesk(t, { settings: { permissions, userHooks: true } as Settings });
    if (asksFirst) await d.s.store.projects.change((all) => all.map((p) => ({ ...p, limits: { requirePublishApproval: true } }) as never));
    const { id } = await d.crew(0);
    return (await d.hire(id, 'h0', d.piece(0))).start.launch.userHooks;
  };
  assert.equal(await hooks('ask', false), true);
  assert.equal(await hooks('ask', true), false);
  assert.equal(await hooks('dontAsk', false), false);
});

test('Antigravity helps nowhere publishing waits for the person', async (t) => {
  const d = await crewDesk(t, { on: 'gemini', settings: { permissions: 'dontAsk' } as Settings });
  const { id } = await d.crew(0);
  await d.s.store.projects.change((all) => all.map((p) => ({ ...p, limits: { requirePublishApproval: true } }) as never));
  const read = { job: 'read', title: 'Read', brief: 'Find where the limits are.' };
  await refused(d, id, 'h0', read);
  await d.s.store.projects.change((all) => all.map((p) => ({ ...p, limits: {} }) as never));
  const h = await d.hire(id, 'h1', read);
  assert.equal(h.vendor, 'gemini');
  assert.match(h.sent[0] ?? '', /decide/i);
});

test("a helper hears of Faber's own skills and the catalog's ahead of its brief, and one of Codex in its instructions", async (t) => {
  const first = async (on: 'claude' | 'gemini' | 'codex'): Promise<string> => {
    const d = await crewDesk(t, { on, settings: { permissions: 'dontAsk' } as Settings });
    d.tools.delivery = { guideNote: 'GUIDES', skillInstructions: 'CATALOG' };
    const { id } = await d.crew(0);
    return (await d.hire(id, 'h0', { job: 'read', title: 'Read', brief: 'Find the limits.', ai: on })).sent[0] ?? '';
  };
  for (const on of ['claude', 'gemini'] as const) assert.match(await first(on), /^GUIDES\n\nCurrent catalog resources[^]*CATALOG\n\n[^]*Find the limits\./, on);
  assert.doesNotMatch(await first('codex'), /GUIDES|CATALOG/);
});

test('an account with no plan or no quota left helps nobody', async (t) => {
  const d = await crewDesk(t);
  const { id } = await d.crew(0);
  d.around.snaps.codex = snap({ billing: 'usageBilled' as never });
  assert.match(await refused(d, id), /may be billed per use/);
});

/** The conversation runs on a saved model of this PC. */
const onModel = (d: Awaited<ReturnType<typeof crewDesk>>, id: string, briefOnly: boolean): void => {
  Object.assign(d.s.sessions.live(id)!, { model: 'local-a' });
  d.models.push({ id: 'local-a', briefOnly });
};
test('the model on this PC helps nobody, and has one helper at a time', async (t) => {
  const d = await crewDesk(t, { vendor: 'local', on: 'local' });
  const { id } = await d.crew(0, { messages: [newMessage('q1', 'user', 'Fix the parser.', 1)] });
  await refused(d, id, 'h0', { title: 'Piece 0', brief: 'Check it.' });
  const alone = (await d.working('project')).id;
  assert.match(await refused(d, alone), /there are no words from the person/, 'only the wake of the engine');
  d.tools.tuning = { local: { port: 1, context: 2, name: 'm' } };
  onModel(d, id, false);
  d.around.vendors = ['codex'];
  d.around.snaps.codex = snap({ billing: 'subscription' });
  const h = await d.hire(id, 'h1', { title: 'Piece 1', brief: 'Check it.' });
  assert.equal(h.vendor, 'codex');
  assert.equal(h.start.launch.tuning.local, undefined, 'no address of the local model goes to another CLI');
  assert.match(h.sent[0] ?? '', /Fix the parser\./, "the person's own words go with a brief a small model wrote");
  const before = d.replies().length;
  d.asks(id, 'h2', { title: 'Piece 2', brief: 'Check it too.' });
  await until(() => d.replies().length > before);
  assert.match(d.replies().at(-1)?.[2] ?? '', /memory for one/);
  assert.ok(d.opened.every((one) => one.vendor !== 'local'));
});

test('the person may keep their own words out of what a model on this PC hands over, and the other AI is told', async (t) => {
  const d = await crewDesk(t, { vendor: 'local', on: 'local' });
  const { id } = await d.crew(0, { messages: [newMessage('q1', 'user', 'Fix the parser.', 1)] });
  d.around.vendors = ['codex'];
  d.around.snaps.codex = snap({ billing: 'subscription' });
  assert.match(await refused(d, id, 'h0', { title: 'Piece 0', brief: 'Check it.' }), /could not be read/, 'an unknown choice is no yes');
  onModel(d, id, true);
  const h = await d.hire(id, 'h1', { title: 'Piece 1', brief: 'Check it.' });
  assert.match(h.sent[0] ?? '', /Check it\.[^]*messages were not sent/);
  assert.doesNotMatch(h.sent[0] ?? '', /Fix the parser|person_request/);
});
