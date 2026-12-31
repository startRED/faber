// The conversations a project's agent starts, asks, stops, goes on with and waits for, over the real conversations, turns,
// approvals and waits. No process and no CLI: a session here only writes down what it is told.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { Siblings } from '../../../src/contract/ports.ts';
import { siblings } from '../../../src/engine/siblings.ts';
import { plans } from '../../../src/engine/plans.ts';
import { projectLimits } from '../../../src/engine/project_guard.ts';
import { parkedCommand } from './support/siblings.ts';
import { BARREN } from '../../../src/engine/quiet_child.ts';
import { SETTLE } from '../../../src/engine/report_hold.ts';
import { newMessage, ownAccess } from '../../../src/core/model.ts';
import { request } from '../../../src/drivers/sibling.ts';
import { Fail } from '../../../src/shared/failure.ts';
import type { Conversation, Message, PlanStep, ToolUse, WrapUp } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { type Desk, type DeskOptions, openDesk, settled, until } from './support/desk.ts';

const DONE: WrapUp = { recap: 'PR open.', done: true };
const words = (work: Promise<unknown>): Promise<string> => work.then(String, (e: unknown) => (e instanceof Fail ? (e.detail ?? e.key) : String(e)));
const open = async (t: TestContext, options: Partial<DeskOptions> = {}): Promise<Desk> => {
  const desk = await openDesk({ folder: temporaryFolder('siblings'), replaced: { siblings, plans }, ...options });
  t.after(() => {
    // A close tries a full disk again for a while, by a clock only the test moves.
    desk.failing.saves = false;
    return desk.engine.stop();
  });
  return desk;
};
const answered = (id: string, text: string, more: Partial<Message> = {}): Message => ({ ...newMessage(id, 'assistant', text, 2), vendor: 'claude', tools: [], status: 'done', ...more });
/** A conversation of the project at rest, with one reply. */
const resting = (desk: Desk, more: Partial<Conversation> = {}, reply: Message = answered('r1', 'Read it all.')): string =>
  desk.s.conversations.create({ area: 'project', projectId: 'p', choice: { vendor: 'claude' }, title: 'Work', messages: [newMessage('q1', 'user', 'Do it.', 1), reply], ...more }).id;
/** The agent of the running turn calls the conversation tool. */
const calls = async (desk: Desk, id: string, input: unknown): Promise<{ ok: boolean; text: string }> => {
  const before = desk.commands.length;
  desk.says(id, { type: 'conversationCall', id: `call-${before}`, input });
  for (let i = 0; i < 2000; i += 1) {
    const found = desk.commands.slice(before).find(({ command }) => command.kind === 'helperReply')?.command;
    if (found?.kind === 'helperReply') return { ok: found.ok, text: found.text };
    await new Promise((done) => setTimeout(done, 2));
  }
  throw new Error('the call was never answered');
};
const childrenOf = (desk: Desk, lead: string) => [...desk.s.conversations.loaded()].filter((c) => c.startedBy === lead);
/** What reached a conversation as a report, in its queue or as a message. */
const reportsTo = (desk: Desk, lead: string): string[] => {
  const c = desk.s.conversations.get(lead);
  return [...(c?.messages ?? []), ...(c?.queued ?? [])].filter((m) => m.wake?.why === 'wake.childDone').map((m) => m.text);
};
const port = (desk: Desk): Siblings => desk.s.siblings;

// ---- Who asks ----

test('a command that comes from no conversation starts, sends, resumes and waits for nothing', async (t) => {
  const desk = await open(t);
  const other = resting(desk);
  const before = [...desk.s.conversations.loaded()].length;
  for (const by of [undefined, '', '  ']) {
    const who = by === undefined ? {} : { by };
    const all = [
      desk.call('start_conversation', { ...who, title: 'Fix', brief: 'Run tests' } as never),
      desk.call('message_conversation', { ...who, id: other, message: 'Status?' } as never),
      desk.call('resume_conversation', { ...who, id: other } as never),
      desk.call('mark_waiting', { ...who, note: 'waiting for build' } as never),
    ];
    for (const work of all) await assert.rejects(work, (e: unknown) => e instanceof Fail && e.key === 'error.session.agentOnly');
  }
  assert.equal([...desk.s.conversations.loaded()].length, before);
  assert.equal(desk.s.conversations.get(other)?.messages.length, 2);
});

test('a model on this PC sets no other conversation to work', async (t) => {
  const desk = await open(t);
  const by = resting(desk, {}, answered('r1', 'Read.', { vendor: 'local' }));
  const other = resting(desk);
  for (const work of [
    desk.call('start_conversation', { by, title: 'Part', brief: 'Do it' } as never),
    desk.call('message_conversation', { by, id: other, message: 'Do it' }),
  ]) assert.match(await words(work), /use the helper tool/);
});

// ---- Starting ----

test('a started conversation gets the brief, the link and never more access than its lead', async (t) => {
  const desk = await open(t);
  const { id } = await desk.working('project', { access: ownAccess('plan') });
  const said = await calls(desk, id, { title: 'Read the notes', brief: 'List what is missing.' });
  assert.ok(said.ok, said.text);
  const [child] = childrenOf(desk, id);
  assert.ok(child);
  assert.match(said.text, new RegExp(`"childId":"${child.id}"`));
  assert.equal(child.title, 'Read the notes');
  assert.match(child.messages[0]?.text ?? '', /^Another AI agent working in this project[\s\S]*List what is missing\.$/);
  assert.equal(child.messages[0]?.wake, undefined);
  assert.equal(desk.s.approvals.mode(child.id), 'plan', 'the default of the settings is looser');
  // One level only.
  assert.match(await words(desk.call('start_conversation', { by: child.id, title: 'More', brief: 'Do it' } as never)), /only a project's own agent/);
});

test('an agent hands no work to a conversation with more access than its own', async (t) => {
  const desk = await open(t);
  const by = resting(desk, { access: ownAccess('plan') });
  const looser = resting(desk, { access: ownAccess('dontAsk'), startedBy: by });
  assert.match(await words(desk.call('message_conversation', { by, id: looser, message: 'Edit it' })), /has more access than this one/);
  assert.match(await words(desk.call('resume_conversation', { by, id: looser } as never)), /has more access than this one/);
  assert.equal(desk.s.conversations.get(looser)?.messages.length, 2);
  const same = resting(desk, { access: ownAccess('plan'), startedBy: by });
  assert.match(await words(desk.call('message_conversation', { by, id: same, message: 'Edit it' })), /^Sent to "Work"\. It reads it now\./);
});

test('the AI that would run it answers for its quota and billing, and nothing is made when it is refused', async (t) => {
  const desk = await open(t);
  desk.around.vendors = ['claude', 'codex'];
  desk.around.snaps.codex = { ...desk.s.routing.snap('claude'), billing: 'usageBilled' };
  const { id } = await desk.working('project', { choice: { vendor: 'auto' } });
  const no = await calls(desk, id, { title: 'Part', brief: 'Read the notes', ai: 'codex' });
  assert.deepEqual([no.ok, no.text], [false, 'No conversation was started: this AI may be billed per use, so Faber does not start conversations on it by itself.']);
  const model = await calls(desk, id, { title: 'Part', brief: 'Read the notes', model: 'nothing-like-it' });
  assert.match(model.text, /unknown model; the models of the connected AIs are: \S+/);
  assert.match((await calls(desk, id, { title: 'Part', brief: 'Read the notes', ai: 'claude', model: 'nothing-like-it' })).text, /unknown model; valid models are: /);
  assert.match((await calls(desk, id, { title: 'Part', brief: 'Read the notes', effort: 'huge' })).text, /effort must be low, medium or high/);
  assert.equal(childrenOf(desk, id).length, 0);
});

test('three may work at once and five may be open, one that waits for the person counting only as open', async (t) => {
  const desk = await open(t);
  const { id: by } = await desk.working('project');
  const busy = (asking: boolean): void =>
    void resting(desk, { startedBy: by }, answered('r', '', { status: 'streaming', ...(asking ? { permissions: [{ requestId: 'q', tool: 'AskUserQuestion', input: null }] } : {}) }));
  const start = () => words(desk.call('start_conversation', { by, title: 'Part', brief: 'Do it', ai: 'codex' } as never));
  for (let i = 0; i < 3; i += 1) busy(true);
  // Reaching the refusal of an AI nobody connected proves that there was room.
  const why = /not connected/;
  assert.match(await start(), why);
  desk.around.vendors = ['claude', 'codex'];
  busy(false);
  busy(false);
  assert.match(await start(), /^five conversations[\s\S]*faber-wrap-up/);
  busy(false);
  assert.match(await start(), /^three conversations/);
});

test("the person's limit holds for starts and resumes asked together, and a place that came to nothing is free again", async (t) => {
  const desk = await open(t);
  desk.around.vendors = ['claude'];
  const { id: by } = await desk.working('project');
  await projectLimits(desk.s).setLimits('p', { maxConcurrent: 1 });
  const FULL = /limit of simultaneous/;
  // The folder of a project is asked of the disk before a turn stands: slow enough for the other calls to arrive meanwhile.
  const { folder } = desk.s.projects;
  t.mock.method(desk.s.projects, 'folder', async (id: string) => {
    await new Promise((done) => setTimeout(done, 100));
    return folder(id);
  });
  const together = (ask: (i: number) => Promise<unknown>) => Promise.all([0, 1, 2].map((i) => words(ask(i))));
  const atWork = () => childrenOf(desk, by).filter((c) => desk.s.turns.current(c.id));

  const start = (i: number) => desk.call('start_conversation', { by, title: `Part ${i}`, brief: 'Do it', ai: 'claude' } as never);
  desk.failing.saves = true;
  for (const said of await together(start)) assert.match(said, /could not start|limit of simultaneous/);
  desk.failing.saves = false;
  assert.equal(atWork().length, 0);
  const started = await together(start);
  assert.equal(started.filter((said) => FULL.test(said)).length, 2, started.join('\n'));
  assert.equal(atWork().length, 1);
  desk.done(atWork()[0]?.id ?? '');
  await settled();

  const rest = [0, 1, 2].map(() => resting(desk, { startedBy: by }));
  const resume = (i: number) => desk.call('resume_conversation', { by, id: rest[i] } as never);
  desk.failing.saves = true;
  for (const said of await together(resume)) assert.match(said, /could not take the message|limit of simultaneous/);
  desk.failing.saves = false;
  assert.equal(atWork().length, 0);
  const resumed = await together(resume);
  assert.equal(resumed.filter((said) => FULL.test(said)).length, 2, resumed.join('\n'));
  assert.equal(atWork().length, 1);
});

test('a plan step is taken when its conversation starts, and freed when that one cannot start', async (t) => {
  const desk = await open(t);
  const steps: PlanStep[] = [
    { id: 'a', text: 'Model', state: 'pending', files: ['a.ts'] },
    { id: 'b', text: 'Screen', state: 'pending', files: ['a.ts'] },
  ];
  const { id } = await desk.working('project', { plan: { at: 1, steps: structuredClone(steps) } });
  assert.match((await calls(desk, id, { title: 'Model', brief: 'Do it', step: 'z' })).text, /no step of the plan has that id/);
  assert.ok((await calls(desk, id, { title: 'Model', brief: 'Do it', step: 'a' })).ok);
  const [child] = childrenOf(desk, id);
  const step = () => desk.s.conversations.get(id)?.plan?.steps[0];
  assert.deepEqual([step()?.state, step()?.worker?.conversation], ['active', child?.id]);
  assert.match((await calls(desk, id, { title: 'Screen', brief: 'Do it', step: 'b' })).text, /the running step a may change a\.ts too: start this once a is done/);

  // The next one is refused by its AI only when its turn is made.
  desk.done(child?.id ?? '');
  await settled();
  desk.s.conversations.edit(id, 'plans', (c) => void (c.plan = { at: 1, steps: structuredClone(steps) }));
  desk.failing.saves = true;
  const failed = await calls(desk, id, { title: 'Model', brief: 'Do it', step: 'a' });
  desk.failing.saves = false;
  assert.equal(failed.text, 'No conversation was started: the conversation could not start.');
  assert.deepEqual([step()?.state, step()?.worker], ['pending', undefined]);
  assert.equal(childrenOf(desk, id).length, 1, 'one with nothing in it does not stay');
});

test('a project that wants proposals asks the person first, and the approved one starts', async (t) => {
  const desk = await open(t);
  await desk.s.projects.edit('p', (p) => ({ ...p, limits: { proposeBeforeStart: true } }));
  const { id, turn } = await desk.working('project');
  const said = await calls(desk, id, { title: 'Read the notes', brief: 'List them.' });
  assert.match(said.text, /waiting for the person's approval/);
  assert.equal(childrenOf(desk, id).length, 0);
  const [request] = desk.waiting(id);
  await desk.call('answer', { id, turnId: turn.reply, requestId: request, allow: true } as never);
  await settled();
  assert.equal(childrenOf(desk, id).length, 1);
});

// ---- Stopping, going on, waiting ----

test('an agent stops and resumes only what came from it, and what it resumes goes out at once', async (t) => {
  const desk = await open(t);
  const { id: by } = await desk.working('project');
  const { id: child } = await desk.working('project', { startedBy: by, title: 'Part' });
  const { id: peer } = await desk.working('project');
  assert.match((await calls(desk, by, { action: 'stop', id: peer })).text, /was not started by you/);
  assert.equal((await calls(desk, by, { action: 'resume', id: child })).text, 'Nothing was done: the conversation is working.');
  assert.equal((await calls(desk, by, { action: 'stop', id: child })).text, 'Stopped Part; it can be resumed.');
  assert.equal(desk.s.conversations.get(child)?.stopped, true);
  desk.done(child, false);
  await settled();
  assert.ok((await calls(desk, by, { action: 'resume', id: child, message: 'Only the first file.' })).ok);
  await settled();
  assert.equal(desk.s.conversations.get(child)?.messages.at(-2)?.text, 'Only the first file.');
  assert.ok(desk.s.turns.current(child));
});

test('a wait names only what still owes a report', async (t) => {
  const desk = await open(t);
  const { id: by } = await desk.working('project');
  const over = resting(desk, { startedBy: by });
  const { id: works } = await desk.working('project', { startedBy: by });
  desk.s.conversations.append(by, [{ ...newMessage('other', 'user', 'Two reports arrived.', 3), wake: { why: 'wake.childDone', ids: [`report-${over}-r1`] } }]);
  const call = (on: string[]) => words(desk.call('mark_waiting', { by, on } as never));
  assert.match(await call([over]), /already reported/);
  assert.equal(desk.s.conversations.get(by)?.waitingOn, undefined);
  assert.match(await call([over, works]), /^End your turn now; Faber wakes you on a report/);
  assert.deepEqual(desk.s.conversations.get(by)?.waitingOn?.ids, [works]);
  assert.match(await words(desk.call('mark_waiting', { by } as never)), /wait needs child ids or a note/);
});

test("a wait declared after the person's Stop never returns by itself", async (t) => {
  const desk = await open(t);
  const { id: by } = await desk.working('project');
  await desk.call('interrupt', { id: by });
  assert.match(await words(desk.call('mark_waiting', { by, note: 'CI' } as never)), /will not return it by itself/);
  assert.equal(desk.s.conversations.get(by)?.waitingOn?.problem, 'reason.wait.stopped');
});

test('an agent archives a finished conversation of its project, and no other', async (t) => {
  const archived: string[] = [];
  const desk = await open(t);
  Object.assign(desk.s.conversations, { archive: async (id: string) => void archived.push(id) });
  const { id: by } = await desk.working('project');
  const { id: works } = await desk.working('project');
  const archive = (id: string, me = by) => words(port(desk).archive(me, id));
  assert.match(await archive(works), /is working/);
  assert.match(await archive(resting(desk, { projectId: 'other' })), /no conversation with that id is in this project/);
  assert.match(await archive(resting(desk, { pinnedAt: 1 })), /the person pinned/);
  assert.match(await archive(resting(desk, { archivedAt: 1 })), /already archived/);
  const over = resting(desk);
  await assert.rejects(port(desk).archive('', over), { key: 'error.session.agentOnly' });
  assert.deepEqual([await archive(over), archived], ['The conversation was archived.', [over]]);
});

// ---- Reports ----

test('the lead hears once that its worker ended, its wait is over, and the step waits to be joined', async (t) => {
  const desk = await open(t);
  const { id: lead } = await desk.working('project');
  const { id: child } = await desk.working('project', { startedBy: lead, title: 'Update model' });
  desk.s.conversations.edit(lead, 'plans', (c) => void (c.plan = { at: 1, steps: [{ id: 'm', text: 'Update model', state: 'active', worker: { conversation: child, branch: 'faber/model' } }] }));
  desk.s.conversations.edit(lead, 'waits', (c) => void (c.waitingOn = { ids: [child], note: '', since: 1, until: 300_001 }));
  desk.done(child);
  await settled();
  port(desk).report(child);
  await settled();
  const told = reportsTo(desk, lead);
  assert.equal(told.length, 1);
  assert.match(told[0] ?? '', new RegExp(`^The conversation "Update model" \\(id ${child}\\) that you started`));
  const c = desk.s.conversations.get(lead);
  assert.equal(c?.waitingOn, undefined);
  assert.deepEqual(c?.plan?.steps[0]?.worker, { conversation: child, branch: 'faber/model', joining: true });
  assert.equal(c?.plan?.steps[0]?.state, 'active', 'its end never marks the step done');
  assert.equal(desk.s.conversations.get(child)?.pendingParentReport, undefined);
});

test('a report keeps the exact reason of the end, and only the person stops in the name of the person', async (t) => {
  const desk = await open(t);
  const { id: lead } = await desk.working('project');
  const told = async (reply: Partial<Message>, stopped: boolean): Promise<string> => {
    const child = resting(desk, { startedBy: lead, title: 'Ship PR' }, answered('r1', 'Pushed pull request #135.', { wrapUp: DONE, ...reply }));
    if (stopped) desk.s.conversations.edit(child, 'turns', (c) => void (c.stopped = true));
    port(desk).report(child);
    await settled();
    return reportsTo(desk, lead).find((text) => text.includes(child)) ?? '';
  };
  for (const [status, error] of [['error', 'reason.silent.unconfirmed'], ['stopped', 'reason.silent']] as const) {
    const report = await told({ status, error }, false);
    assert.ok(report.includes(`Failure reason: ${error}`) && report.includes('PR open.') && !report.includes('stopped by the person'), report);
  }
  assert.match(await told({ status: 'stopped' }, true), /was stopped by the person/);
  assert.match(await told({ wrapUp: { recap: 'Choose one.', done: false, ask: 'Which?', actions: ['A'] } }, false), /is waiting for the person to answer it\.[\s\S]*answer it with `ask`/);
  const short = { did: 'd', result: 'Half is in. The rest waits.' };
  for (const summary of [{ ...short, couldNotReach: 'the staging key' }, { ...short, notDone: 'the staging key' }]) {
    const text = await told({ wrapUp: { recap: 'Half is in. The rest waits.', done: false, outcome: 'blocked', summary } }, false);
    assert.match(text, /answer it with `ask`[\s\S]*What stopped it: the staging key/, 'the person is not asked, so its lead must know why');
  }
});

test('reports that end close together reach an idle lead as one turn', async (t) => {
  const desk = await open(t);
  const lead = resting(desk);
  const kids = [resting(desk, { startedBy: lead }, answered('k1', 'One.', { wrapUp: DONE })), resting(desk, { startedBy: lead }, answered('k2', 'Two.', { wrapUp: DONE }))];
  const { id: last } = await desk.working('project', { startedBy: lead });
  for (const kid of kids) port(desk).report(kid);
  await settled();
  assert.deepEqual(reportsTo(desk, lead), [], 'they wait for the next one');
  assert.equal(desk.s.conversations.get(kids[0] as string)?.pendingParentReport, true, 'saved as owed meanwhile');
  desk.clock.tick(SETTLE);
  await settled();
  const [told, ...more] = reportsTo(desk, lead);
  assert.equal(more.length, 0);
  assert.match(told ?? '', /^Several conversations you started stopped working\./);
  const wake = desk.s.conversations.get(lead)?.messages.find((m) => m.wake?.why === 'wake.childDone');
  assert.deepEqual([wake?.id, wake?.wake?.ids], [`report-${kids[0]}-k1`, [`report-${kids[1]}-k2`]]);
  for (const kid of kids) assert.equal(desk.s.conversations.get(kid)?.pendingParentReport, undefined);
  assert.ok(desk.s.turns.current(last));
});

test('a conversation whose report waits for the next one stays in memory until it went out', async (t) => {
  const desk = await open(t);
  const lead = resting(desk);
  const { id: last } = await desk.working('project', { startedBy: lead });
  const kid = resting(desk, { startedBy: lead }, answered('k1', 'One.', { wrapUp: DONE }));
  // The look at what nobody uses falls inside the hold.
  desk.clock.tick(5 * 60_000 - 1000);
  await settled();
  port(desk).report(kid);
  await settled();
  assert.deepEqual(reportsTo(desk, lead), []);
  desk.clock.tick(1000);
  await settled();
  assert.ok(desk.s.conversations.get(kid));
  desk.clock.tick(SETTLE);
  await settled();
  assert.equal(reportsTo(desk, lead).length, 1);
  assert.equal(desk.s.conversations.get(kid)?.pendingParentReport, undefined);
  for (let at = 0; at < 4; at += 1) (desk.clock.tick(5 * 60_000), await settled());
  assert.deepEqual([desk.s.conversations.get(kid), desk.s.conversations.get(last) !== undefined], [undefined, true]);
});

test('reports that waited while the lead worked go out as one turn, and a message of the person keeps two apart', async (t) => {
  const desk = await open(t);
  const { id: lead } = await desk.working('project');
  const report = (n: number, ids?: string[]) => ({ id: `report-${n}`, text: `Report ${n}.`, at: n, choice: { vendor: 'claude' as const }, after: true, wake: { why: 'wake.childDone', ...(ids ? { ids } : {}) } });
  const own = { id: 'mine', text: 'And the docs.', at: 4, choice: { vendor: 'claude' as const }, after: true };
  desk.s.conversations.edit(lead, 'turns', (c) => void (c.queued = [report(1), report(2, ['report-2b']), report(3), own, report(5)]));
  const last = () => desk.s.conversations.get(lead)?.messages.findLast((m) => m.role === 'user');
  desk.done(lead);
  await settled();
  assert.equal(last()?.text, 'Several conversations you started stopped working. Read every report below before you act.\n\n---\n\nReport 1.\n\n---\n\nReport 2.\n\n---\n\nReport 3.');
  assert.deepEqual([last()?.id, last()?.wake?.ids], ['report-1', ['report-2', 'report-2b', 'report-3']]);
  assert.deepEqual(desk.s.conversations.get(lead)?.queued?.map((q) => q.id), ['mine', 'report-5']);
  for (const text of ['And the docs.', 'Report 5.']) {
    desk.done(lead);
    await settled();
    assert.equal(last()?.text, text);
  }
});

test('a full queue keeps a report owed, and it goes in once there is room', async (t) => {
  const desk = await open(t);
  const { id: lead } = await desk.working('project');
  const items = Array.from({ length: 10 }, (_, i) => ({ id: `w${i}`, text: 'Later', at: 1, choice: { vendor: 'claude' as const }, held: true }));
  desk.s.conversations.edit(lead, 'turns', (c) => void (c.queued = items));
  const child = resting(desk, { startedBy: lead });
  port(desk).report(child);
  await settled();
  assert.deepEqual([reportsTo(desk, lead).length, desk.s.conversations.get(child)?.pendingParentReport], [0, true]);
  desk.s.conversations.edit(lead, 'turns', (c) => void (c.queued = items.slice(0, 5)));
  desk.s.news.say('queueChanged', { conversation: lead });
  await settled();
  assert.equal(reportsTo(desk, lead).length, 0, 'startup has not finished');
  desk.clock.tick(20_000);
  desk.done(lead);
  await settled();
  assert.deepEqual([reportsTo(desk, lead).length, desk.s.conversations.get(child)?.pendingParentReport], [1, undefined]);
});

test('a report the full disk or a pause refused stays owed: the disk is asked again by itself, a paused lead hears at its next turn', async (t) => {
  const desk = await open(t);
  desk.clock.tick(60_000);
  await settled();
  const { id: lead } = await desk.working('project');
  const owes = (child: string) => [reportsTo(desk, lead).length, desk.s.conversations.get(child)?.pendingParentReport];
  const minute = async () => (desk.clock.tick(60_000), await settled(), await settled());

  const first = resting(desk, { startedBy: lead });
  desk.failing.saves = true;
  port(desk).report(first);
  await settled();
  assert.deepEqual(owes(first), [0, true]);
  await minute();
  assert.deepEqual(owes(first), [0, true]);
  desk.failing.saves = false;
  desk.s.news.say('queueChanged', { conversation: lead });
  await settled();
  assert.deepEqual(owes(first), [0, true], 'queue changes respect the disk retry timer');
  await minute();
  assert.deepEqual(owes(first), [1, undefined], 'while the lead still works');

  // At rest: the report itself is the turn the disk refuses.
  desk.done(lead);
  await settled();
  desk.done(lead);
  await settled();
  const second = resting(desk, { startedBy: lead }, answered('r2', 'More.'));
  desk.failing.saves = true;
  port(desk).report(second);
  await settled();
  await minute();
  assert.equal(desk.s.turns.current(lead), undefined);
  desk.failing.saves = false;
  await minute();
  await minute();
  assert.deepEqual(owes(second), [2, undefined]);
  assert.ok(desk.s.turns.current(lead), 'the lead reads it now');

  const third = resting(desk, { startedBy: lead }, answered('r3', 'Rest.'));
  await projectLimits(desk.s).setPaused('p', true);
  desk.done(lead, false);
  await settled();
  port(desk).report(third);
  await settled();
  assert.deepEqual(owes(third), [2, true]);
  await projectLimits(desk.s).setPaused('p', false);
  await desk.s.turns.send({ conversationId: lead, area: 'project', projectId: 'p', text: 'Go on.', images: [], files: [], choice: { vendor: 'claude' } });
  await settled();
  assert.deepEqual(owes(third), [3, undefined]);
});

test('what a close cut off reports at the next start, and a quiet team leaves its lead to go on alone', async (t) => {
  const saved = (id: string, lead: string | undefined, status: 'done' | 'streaming', more: Partial<Conversation> = {}): [string, Conversation] => [
    id,
    { id, title: id, area: 'project', projectId: 'p', sessions: {}, createdAt: 0, updatedAt: 1, choice: { vendor: 'claude' }, messages: [newMessage('q', 'user', 'Go', 0), answered(`${id}-r`, 'Some work', { status })], ...(lead === undefined ? {} : { startedBy: lead }), ...more },
  ];
  const disk = new Map([
    saved('quiet-lead', undefined, 'done'), saved('quiet', 'quiet-lead', 'done'),
    saved('cut-lead', undefined, 'done'), saved('cut', 'cut-lead', 'streaming'),
    saved('owed-lead', undefined, 'done', { waitingOn: { ids: ['owed'], note: 'Its member', since: 1, until: 9e12 } }), saved('owed', 'owed-lead', 'done', { pendingParentReport: true }),
  ]);
  const desk = await open(t, { disk });
  assert.deepEqual([...port(desk).quietTeams()], [['quiet-lead', ['quiet']]]);
  assert.ok(!desk.wasRead.includes('quiet'), 'a start reads no chat that has nothing to say');
  // The person sees it as Faber opens; what is paid waits for the accounts.
  for (const lead of ['cut-lead', 'owed-lead']) assert.deepEqual([desk.s.conversations.get(lead)?.queued?.length, desk.s.turns.current(lead)], [1, undefined], lead);
  assert.deepEqual([desk.s.conversations.get('owed-lead')?.waitingOn, desk.s.conversations.get('owed')?.pendingParentReport], [undefined, undefined]);
  desk.clock.tick(20_000);
  await until(() => desk.s.turns.current('cut-lead') && desk.s.turns.current('owed-lead'));
  assert.match(reportsTo(desk, 'cut-lead')[0] ?? '', /was cut off when Faber closed/);
  assert.equal(reportsTo(desk, 'owed-lead').length, 1);
  assert.equal(reportsTo(desk, 'quiet-lead').length, 0);
});

test('a report whose start was refused goes out once a CLI is found or an install lets go, and the message of the person stays', async (t) => {
  const desk = await open(t);
  desk.clock.tick(20_000);
  const wake = (id: string) => ({ id, text: 'Done.', at: 1, choice: { vendor: 'claude' as const }, wake: { why: 'wake.childDone' } });
  const { wake: _, ...mine } = wake('mine');
  const [first, second, own] = [[wake('a')], [wake('b')], [mine, wake('c')]].map((queued) => resting(desk, { queued })) as [string, string, string];
  desk.s.conversations.edit(second, 'turns', (c) => void (c.stopped = true));
  desk.s.news.say('held', { on: true });
  await settled();
  assert.equal(desk.s.turns.current(first), undefined);
  desk.s.news.say('held', { on: false });
  await until(() => desk.s.turns.current(first));
  assert.equal(desk.s.turns.current(second), undefined, 'a Stop holds it');
  desk.s.conversations.edit(second, 'turns', (c) => delete c.stopped);
  desk.s.news.say('clis', { vendors: ['claude'] } as never);
  await until(() => desk.s.turns.current(second));
  assert.deepEqual([desk.s.turns.current(own), desk.s.conversations.get(own)?.queued?.length], [undefined, 2]);
});

test('a conversation that works when Faber closes is saved as owing its report', async (t) => {
  const desk = await open(t);
  const { id: lead } = await desk.working('project');
  const { id: child } = await desk.working('project', { startedBy: lead });
  await desk.engine.stop();
  assert.equal(desk.s.conversations.get(child)?.pendingParentReport, true);
  assert.equal(desk.s.conversations.get(lead)?.pendingParentReport, undefined);
});

// ---- Reading ----

test('an agent reads only its own project, and nothing temporary', async (t) => {
  const desk = await open(t);
  const { id } = await desk.working('project');
  const elsewhere = resting(desk, { projectId: 'other' });
  const passing = resting(desk, { temporary: true });
  for (const other of [elsewhere, passing, 'nobody']) {
    for (const input of [{ id: other }, { action: 'read', id: other, from: 1 }, { action: 'steps', id: other, from: 1 }, { action: 'headers', id: other }, { action: 'command_results', id: other }]) {
      const said = await calls(desk, id, input);
      assert.deepEqual([said.ok, said.text], [false, 'Nothing to read: no conversation with that id is in this project.'], JSON.stringify(input));
    }
  }
});

test('numbered reads page long text and leave a closed conversation out of memory', async (t) => {
  const text = 'á'.repeat(9001);
  const disk = new Map<string, Conversation>([['kid', { id: 'kid', title: 'Kid', area: 'project', projectId: 'p', sessions: {}, createdAt: 0, updatedAt: 1, messages: [newMessage('u', 'user', 'Request', 0), answered('a', text)] }]]);
  const desk = await open(t, { disk });
  const { id } = await desk.working('project');
  const page = async (from: number, limit: number, offset: number) => JSON.parse((await calls(desk, id, { action: 'read', id: 'kid', from, limit, ...(offset ? { offset } : {}) })).text);
  const both = await page(1, 2, 0);
  assert.deepEqual([both.count, both.messages[0].text, both.messages[1].nextOffset], [2, 'Request', 2000]);
  let joined = '';
  for (const offset of [0, 4000, 8000]) {
    const [m] = (await page(2, 1, offset)).messages;
    assert.deepEqual([m.id, m.role, m.nextOffset], ['a', 'assistant', offset < 8000 ? offset + 4000 : undefined]);
    joined += m.text;
  }
  assert.equal(joined, text);
  assert.deepEqual((await page(3, 1, 0)).messages, []);
  const newest = async (limit: number) => JSON.parse((await calls(desk, id, { action: 'read', id: 'kid', limit })).text).messages.map((m: { number: number }) => m.number);
  assert.deepEqual([await newest(1), await newest(2), await newest(10)], [[2], [1, 2], [1, 2]], 'without a number, the newest ones');
  assert.equal(JSON.parse((await calls(desk, id, { action: 'steps', id: 'kid', limit: 5 })).text).number, 2);
  const heads = JSON.parse((await calls(desk, id, { action: 'headers', id: 'kid', role: 'assistant' })).text);
  assert.deepEqual([heads.total, heads.matching, heads.headers[0].number], [2, 1, 2]);
  assert.match((await calls(desk, id, { id: 'kid' })).text, /^The conversation "Kid" /);
  assert.match((await calls(desk, id, { action: 'list' })).text, /"Kid" \(id kid\)/);
  assert.equal(desk.s.conversations.get('kid'), undefined);
});

test('a saved conversation that changed while it was read is not answered', async (t) => {
  const disk = new Map<string, Conversation>([['kid', { id: 'kid', title: 'Kid', area: 'project', projectId: 'p', sessions: {}, createdAt: 0, updatedAt: 1, messages: [answered('a', 'Old')] }]]);
  const desk = await open(t, { disk });
  const { id } = await desk.working('project');
  Object.assign(desk.s.store.conversations, { current: async () => false });
  for (const input of [{ id: 'kid' }, { action: 'read', id: 'kid', from: 1 }, { action: 'headers', id: 'kid' }]) {
    assert.equal((await calls(desk, id, input)).text, 'Nothing to read: the saved conversation changed; read it again.');
  }
});

test('the diagnostics of a step are masked, and only for its conversation and the one that started it', async (t) => {
  const desk = await open(t);
  const { id: lead } = await desk.working('project');
  const { id: peer } = await desk.working('project');
  const output = 'Start\nAuthorization:\n  folded-value\n\x1b[31mSyntaxError: Unexpected token\x1b[0m\nPASSWORD=plain-value\nPermission denied';
  const tools = [
    { id: 'failed', name: 'Bash', input: 'internal arguments', ok: false, check: true, output, started: 20, ended: 50 },
    { id: 'refused', name: 'Bash', input: null, ok: false, declined: true, output: 'not run' },
    { id: 'clipped', name: 'Bash', input: null, ok: false, output: `Complete line\n${'unlabeled-fragment'.repeat(300)}`.slice(0, 4000) },
    { id: 'page', name: 'WebFetch', input: { url: 'https://example.test/docs', prompt: 'hidden prompt' }, ok: true, output: 'hidden page body' },
  ] as unknown as ToolUse[];
  const child = resting(desk, { startedBy: lead }, answered('r1', 'It failed.', { status: 'error', error: 'Refused\napi_key=sample-secret', tools }));
  const steps = async (reader: string, more: object) => JSON.parse((await calls(desk, reader, { action: 'steps', id: child, from: 2, ...more })).text);
  const all = await steps(lead, { limit: 1 });
  assert.deepEqual([all.count, all.nextOffset, all.tools[0].durationMs, all.tools[0].diagnosticAvailable, all.tools[0].diagnostic], [4, 1, 30, true, undefined]);
  assert.equal((await steps(lead, { failedOnly: true })).count, 2);
  const [failed] = (await steps(lead, { tool: 'failed' })).tools;
  assert.match(failed.diagnostic, /SyntaxError: Unexpected token[\s\S]*Permission denied$/);
  assert.doesNotMatch(JSON.stringify(failed), /folded-value|plain-value|internal arguments/);
  assert.deepEqual([(await steps(lead, { tool: 'clipped' })).tools[0].diagnostic, (await steps(lead, { tool: 'page' })).tools[0].diagnostic], ['Complete line', 'https://example.test/docs']);
  const [theirs] = (await steps(peer, { tool: 'failed' })).tools;
  assert.deepEqual([theirs.diagnosticAvailable, theirs.diagnostic], [false, undefined]);
  const [message] = JSON.parse((await calls(desk, lead, { action: 'read', id: child, from: 2 })).text).messages;
  assert.deepEqual([message.failedSteps, message.error], [2, 'Refused\n[sensitive diagnostic line hidden]']);
});

test('reading the same answer again in one turn is answered briefly', async (t) => {
  const desk = await open(t);
  const { id } = await desk.working('project');
  const other = resting(desk, {}, answered('r1', 'Checked the copy.', { wrapUp: { recap: 'Pending', done: false } }));
  assert.match((await calls(desk, id, { id: other })).text, /Checked the copy\.\n\nPending/);
  assert.match((await calls(desk, id, { id: other })).text, /nothing new since/);
  desk.s.conversations.message(other, 'r1', (m) => void (m.wrapUp = { recap: 'Checked', done: false }));
  assert.match((await calls(desk, id, { id: other })).text, /Checked the copy\.\n\nChecked/);
});

test('command results are for the conversation that ran them and the one that started it', async (t) => {
  const desk = await open(t);
  const { id: lead } = await desk.working('project');
  const { id: peer } = await desk.working('project');
  const child = resting(desk, { startedBy: lead });
  Object.assign(desk.s.sessions, { commands: parkedCommand(child) });
  const list = JSON.parse((await calls(desk, lead, { action: 'command_results', id: child })).text);
  assert.deepEqual([list.items[0].label, list.items[0].output, list.items[0].state], ['[sensitive diagnostic line hidden]\nbuild', undefined, 'failed']);
  const one = JSON.parse((await calls(desk, lead, { action: 'command_results', id: child, tool: 'run' })).text);
  assert.equal(one.items[0].output, '[sensitive diagnostic line hidden]\nMissing input');
  assert.match((await calls(desk, peer, { action: 'command_results', id: child })).text, /available to their conversation or its direct starter/);
});

// ---- A quiet child ----

test('a stuck conversation tells its lead once, with the address of the step and none of its words', async (t) => {
  const desk = await open(t);
  const lead = resting(desk);
  const { id: child, turn } = await desk.working('project', { startedBy: lead, title: 'Run the tests' });
  desk.says(child, { type: 'tool', id: 'x', name: 'PowerShell', input: { command: "$env:APP_TOKEN = 'fixture-private'; run" } });
  const quiet = () => (desk.s.conversations.get(lead)?.messages ?? []).filter((m) => m.wake?.why === 'wake.childQuiet');
  const stall = async (minutes: number): Promise<void> => {
    desk.s.conversations.message(child, turn.reply, (m) => void (m.stall = { kind: 'quiet', minutes }));
    port(desk).stalled(turn);
    await settled();
  };
  await stall(29);
  assert.equal(quiet().length, 0);
  await stall(30);
  await stall(31);
  const [told, ...more] = quiet();
  assert.equal(more.length, 0);
  assert.match(told?.text ?? '', /has said nothing for 30 minutes/);
  assert.doesNotMatch(told?.text ?? '', /fixture-private|APP_TOKEN/);
  const address = /`conversation\((.*?)\)`/.exec(told?.text ?? '')?.[1] ?? '';
  assert.deepEqual(request(JSON.parse(address)), { type: 'readSteps', id: child, from: 2, limit: 1, offset: 0, tool: null, failedOnly: false });
  assert.ok(desk.s.turns.current(child), 'nothing was stopped');
});

test('an hour with nothing delivered tells the lead, and one changed file is enough to say nothing', async (t) => {
  const desk = await open(t);
  const lead = resting(desk);
  const { id: child, turn } = await desk.working('project', { startedBy: lead });
  const heard = () => (desk.s.conversations.get(lead)?.messages ?? []).filter((m) => m.wake?.why === 'wake.childQuiet').length;
  const look = async (): Promise<number> => {
    port(desk).looked(turn);
    await settled();
    return heard();
  };
  const start = desk.s.conversations.get(child)?.messages.at(-1)?.at ?? 0;
  assert.equal(await look(), 0);
  desk.s.conversations.message(child, turn.reply, (m) => {
    m.at = start - BARREN;
    m.tools = [{ id: 'e', name: 'Edit', input: { file_path: 'a.rs' }, ok: true }];
  });
  assert.equal(await look(), 0);
  desk.s.conversations.message(child, turn.reply, (m) => void (m.tools = []));
  assert.equal(await look(), 1);
});

test('the looks a turn makes at its reply reach the lead: a silent step after half an hour, and an hour with nothing delivered', async (t) => {
  const desk = await open(t);
  const heard = (lead: string) => (desk.s.conversations.get(lead)?.messages ?? []).filter((m) => m.wake?.why === 'wake.childQuiet').map((m) => m.text);
  const minutes = async (many: number, each: () => void = () => {}): Promise<void> => {
    for (let i = 0; i < many; i += 1) {
      desk.clock.tick(60_000);
      each();
      await settled();
    }
  };
  const [first, second] = [resting(desk), resting(desk)];
  const { id: quiet } = await desk.working('project', { startedBy: first });
  desk.says(quiet, { type: 'tool', id: 'x', name: 'Bash', input: { command: 'run' } });
  await minutes(32);
  assert.match(heard(first).join(), /has said nothing for 30 minutes/);
  desk.done(quiet);

  const { id: barren } = await desk.working('project', { startedBy: second });
  await minutes(62, () => desk.says(barren, { type: 'text', text: 'Thinking. ' }));
  assert.match(heard(second).join(), /has worked for 60 minutes without changing a file/);
});

test('the command that archives asks as the agent whenever one is named, also with an empty name', async (t) => {
  const desk = await open(t);
  const { id: by } = await desk.working('project');
  const [over, other, pinned] = [resting(desk), resting(desk, { projectId: 'other' }), resting(desk, { pinnedAt: 1 })];
  const at = (id: string) => desk.s.conversations.get(id)?.archivedAt;
  await desk.call('archive', { id: over, on: true, by });
  assert.ok(at(over));
  await assert.rejects(desk.call('archive', { id: over, on: false, by }), { key: 'error.session.refused' });
  assert.match(await words(desk.call('archive', { id: other, on: true, by })), /no conversation with that id is in this project/);
  await assert.rejects(desk.call('archive', { id: other, on: true, by: '' }), { key: 'error.session.agentOnly' });
  await assert.rejects(desk.call('pin', { id: pinned, on: false, by: '' }), { key: 'error.session.refused' });
  assert.deepEqual([at(other), desk.s.conversations.get(pinned)?.pinnedAt], [undefined, 1]);
  await desk.call('pin', { id: other, on: true, by });
  assert.ok(desk.s.conversations.get(other)?.pinnedAt);
  await desk.call('archive', { id: over, on: false });
  assert.equal(at(over), undefined, 'the person brings it back');
});

test('removing a queued message admits an owed report', async (t) => {
  const d = await open(t);
  d.clock.tick(20_000);
  const queued = Array.from({ length: 10 }, (_, i) => ({ id: `w${i}`, text: 'Later', at: 1, choice: { vendor: 'claude' as const }, held: true }));
  const id = resting(d, { queued });
  d.s.conversations.edit(id, 'turns', (c) => void (c.stopped = true));
  const child = resting(d, { startedBy: id });
  port(d).report(child);
  await settled();
  assert.equal(d.s.conversations.get(child)?.pendingParentReport, true);
  await d.call('remove_queued', { id, turnId: 'w0' });
  await settled();
  assert.equal(reportsTo(d, id).length, 1);
});
