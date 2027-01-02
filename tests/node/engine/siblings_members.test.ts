// The members of a team as their lead and the others see them: one that waits for its own command is at work, a saved one is
// read and listed without being opened or finished, and a failed start or a batch keeps its rules.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { childState, stateOf } from '../../../src/core/conversation_state.ts';
import { newMessage } from '../../../src/core/model.ts';
import { plans } from '../../../src/engine/plans.ts';
import { SETTLE } from '../../../src/engine/report_hold.ts';
import { siblings } from '../../../src/engine/siblings.ts';
import { runningItem } from '../../../src/engine/turns/running.ts';
import { Fail } from '../../../src/shared/failure.ts';
import type { Conversation, Message } from '../../../src/shared/model.ts';
import { childOnStartOf } from '../../../src/store/row.ts';
import { temporaryFolder } from '../temp.ts';
import { type Desk, type DeskOptions, openDesk, settled, until } from './support/desk.ts';

const words = (work: Promise<unknown>): Promise<string> => work.then(String, (e: unknown) => (e instanceof Fail ? (e.detail ?? e.key) : String(e)));
const open = async (t: TestContext, options: Partial<DeskOptions> = {}): Promise<Desk> => {
  const desk = await openDesk({ folder: temporaryFolder('siblings-members'), replaced: { siblings, plans }, ...options });
  t.after(() => desk.engine.stop());
  return desk;
};
const answered = (id: string, text: string, more: Partial<Message> = {}): Message => ({ ...newMessage(id, 'assistant', text, 2), vendor: 'claude', tools: [], status: 'done', ...more });
const resting = (desk: Desk, more: Partial<Conversation> = {}, reply: Message = answered('r1', 'Read it all.')): string =>
  desk.s.conversations.create({ area: 'project', projectId: 'p', choice: { vendor: 'claude' }, title: 'Work', messages: [newMessage('q1', 'user', 'Do it.', 1), reply], ...more }).id;
const calls = async (desk: Desk, id: string, input: unknown): Promise<{ ok: boolean; text: string }> => {
  const before = desk.commands.length;
  desk.says(id, { type: 'conversationCall', id: `call-${before}`, input });
  await until(() => desk.commands.slice(before).some(({ command }) => command.kind === 'helperReply'));
  const found = desk.commands.slice(before).find(({ command }) => command.kind === 'helperReply')?.command;
  assert.ok(found?.kind === 'helperReply');
  return { ok: found.ok, text: found.text };
};
const card = { requestId: 'approve', tool: 'ExitPlanMode', input: null };
/** A member whose turn ended while a command it started still runs. */
const waitsForRender = async (desk: Desk, more: Partial<Conversation> = {}): Promise<string> => {
  const { id } = await desk.working('project', { title: 'Render', ...more });
  desk.around.work.set(id, { commands: 1, agents: 0, label: 'cargo test render', since: 1, running: [{ command: 'cargo test render', started: desk.clock.now() }] } as never);
  desk.says(id, { type: 'text', text: 'The draft render is still running.' });
  desk.done(id);
  await settled();
  assert.ok(desk.s.waits.waitingCommand(id), 'the reply waits for its command');
  return id;
};

test('a member whose command still runs reads and lists as working, and as waiting for the person once it asks', async (t) => {
  const desk = await open(t);
  const member = await waitsForRender(desk);
  const { id: reader } = await desk.working('project');
  const list = async () => (await calls(desk, reader, { action: 'list' })).text;
  const read = async () => (await calls(desk, reader, { id: member })).text;
  assert.match(await list(), new RegExp(`\\(id ${member}\\) is still working`));
  assert.match(await read(), /is still working[\s\S]*The draft render is still running\./);
  desk.s.conversations.message(member, desk.lastOf(member).id, (m) => void (m.permissions = [card]));
  assert.match(await list(), /is waiting for the person/);
  assert.match(await read(), /is waiting for the person/);
});

test('what the person says beside a conversation is in no list of another agent, and none can read it (R654)', async (t) => {
  const desk = await open(t);
  const { id: main } = await desk.working('project');
  const { id: side } = await desk.working('project', { title: 'Beside', sideOf: main });
  for (const by of [main, (await desk.working('project')).id]) {
    assert.doesNotMatch((await calls(desk, by, { action: 'list' })).text, /Beside/);
    assert.match((await calls(desk, by, { id: side })).text, /^Nothing to read|outside|not in this project|refus/i);
    assert.doesNotMatch((await calls(desk, by, { id: side })).text, /Beside/);
  }
  assert.match((await calls(desk, side, { action: 'list' })).text, new RegExp(main), 'the one beside may look');
});

test('a lead can neither resume nor archive a member that waits for its command', async (t) => {
  const desk = await open(t);
  const by = resting(desk);
  const member = await waitsForRender(desk, { startedBy: by });
  assert.equal(await words(desk.call('resume_conversation', { by, id: member } as never)), 'the conversation is working');
  assert.equal(await words(desk.s.siblings.archive(by, member)), 'the conversation is working or has a queued turn');
  assert.equal(desk.s.conversations.get(member)?.archivedAt, undefined);
});

test('a member waiting for its command keeps one of the three working places', async (t) => {
  const desk = await open(t);
  const { id: by } = await desk.working('project');
  await waitsForRender(desk, { startedBy: by });
  for (let i = 0; i < 2; i += 1) resting(desk, { startedBy: by }, answered('r', '', { status: 'streaming' }));
  assert.match(await words(desk.call('start_conversation', { by, title: 'Part', brief: 'Do it' } as never)), /^three conversations/);
});

test('the lead’s plan shows a member waiting for its command as running', async (t) => {
  const desk = await open(t);
  const member = await waitsForRender(desk);
  const by = resting(desk, { plan: { at: 1, steps: [{ id: 'render', text: 'Render', state: 'active', conversation: member }] } });
  assert.equal(desk.s.plans.shown(by)?.steps[0]?.member, 'running');
});

test('a routine report stays held while another member still waits for its command', async (t) => {
  const desk = await open(t);
  const lead = resting(desk);
  await waitsForRender(desk, { startedBy: lead });
  const { id: done } = await desk.working('project', { startedBy: lead, title: 'Docs' });
  desk.says(done, { type: 'text', text: 'Finished the docs.' });
  desk.done(done);
  await settled();
  const reports = () => [...(desk.s.conversations.get(lead)?.messages ?? []), ...(desk.s.conversations.get(lead)?.queued ?? [])].filter((m) => m.wake?.why === 'wake.childDone');
  assert.equal(reports().length, 0, 'held for the one still at work');
  assert.equal(desk.s.conversations.get(done)?.pendingParentReport, true, 'and saved as owed');
  desk.clock.tick(SETTLE);
  await settled();
  assert.equal(reports().length, 1);
});

test('a reply that never started tells its lead of the failure once', async (t) => {
  const desk = await open(t);
  const lead = resting(desk, {}, answered('r1', '', { status: 'streaming' }));
  const { id: child } = await desk.working('project', { startedBy: lead });
  const reply = desk.lastOf(child).id;
  desk.s.turns.fail({ conversation: child, reply }, 'error.turnFailed');
  await settled();
  const reports = () => (desk.s.conversations.get(lead)?.queued ?? []).filter((q) => q.wake?.why === 'wake.childDone');
  assert.equal(reports().length, 1);
  assert.match(reports()[0]?.text ?? '', /stopped with an error in its latest turn/);
  desk.s.turns.fail({ conversation: child, reply }, 'error.turnFailed');
  await settled();
  assert.equal(reports().length, 1);
});

test('a member at rest whose history cannot be opened at start still counts in its quiet team', async (t) => {
  const member = (id: string, lead: string, status: 'done' | 'streaming'): Conversation =>
    ({ id, title: 'Worker', area: 'project', projectId: 'p', sessions: {}, createdAt: 0, updatedAt: 1, startedBy: lead, messages: [answered('a', 'Some work', { status })] });
  class Locked extends Map<string, Conversation> {
    override get(id: string): Conversation | undefined {
      if (id === 'quiet') throw new Error('held by another program');
      return super.get(id);
    }
  }
  const quiet = member('quiet', 'quiet-lead', 'done');
  const disk = new Locked([['quiet', quiet], ['cut', member('cut', 'cut-lead', 'streaming')]]);
  const cached = childOnStartOf(quiet);
  const desk = await open(t, {
    disk,
    replaced: {
      plans,
      siblings(s) {
        const read = s.store.archive.childOnStart.bind(s.store.archive);
        s.store.archive.childOnStart = async (id) => (id === quiet.id && cached ? ['quiet-lead', cached] : read(id));
        return siblings(s);
      },
    },
  });
  assert.deepEqual([...desk.s.siblings.quietTeams()], [['quiet-lead', ['quiet']]]);
});

test('a locked active member keeps its team awake', async (t) => {
  const child: Conversation = {
    id: 'kid', title: 'Worker', area: 'project', projectId: 'p', sessions: {}, createdAt: 0, updatedAt: 1, startedBy: 'lead', messages: [],
    queued: [{ id: 'q', text: 'Continue', choice: { vendor: 'claude' }, at: 2 }],
  };
  const disk = new Map([[child.id, child]]);
  t.mock.method(disk, 'get', () => { throw new Error('locked'); });
  const desk = await open(t, { disk });
  assert.deepEqual([...desk.s.siblings.quietTeams()], []);
});

test('an unreadable member without a current index keeps its team awake', async (t) => {
  const kid: Conversation = { id: 'kid', title: 'Kid', area: 'project', projectId: 'p', sessions: {}, createdAt: 0, updatedAt: 1, startedBy: 'lead', messages: [answered('a', 'Done')] };
  const disk = new Map([['kid', kid]]);
  t.mock.method(disk, 'get', () => undefined);
  const desk = await open(t, { disk });
  assert.deepEqual([...desk.s.siblings.quietTeams()], []);
});

test('a saved preview uses the wait in the complete record', async (t) => {
  const kid: Conversation = { id: 'kid', title: 'Kid', area: 'project', projectId: 'p', sessions: {}, createdAt: 0, updatedAt: 1, messages: [answered('a', 'Review this')] };
  const desk = await open(t, { disk: new Map([['kid', kid]]) });
  const { id } = await desk.working('project');
  kid.waitingOn = { ids: [], note: 'Review', since: 0, until: 300_000 };
  assert.match((await calls(desk, id, { id: 'kid' })).text, /is waiting for the person/);
});

test('a saved answer survives four later user messages', async (t) => {
  const messages = [answered('a', 'The saved answer'), ...[1, 2, 3, 4].map((i) => newMessage(`u${i}`, 'user', 'More', i + 2))];
  const disk = new Map<string, Conversation>([['kid', { id: 'kid', title: 'Worker', area: 'project', projectId: 'p', sessions: {}, createdAt: 0, updatedAt: 1, messages }]]);
  const desk = await open(t, { disk });
  const { id } = await desk.working('project');
  assert.match((await calls(desk, id, { id: 'kid' })).text, /The saved answer/);
  assert.equal(desk.s.conversations.get('kid'), undefined);
});

test('listing and reading a saved reply that was streaming neither opens nor finishes it, and refuses other projects', async (t) => {
  const saved = (id: string, title: string, more: Partial<Conversation>, reply: Message): [string, Conversation] =>
    [id, { id, title, area: 'project', projectId: 'p', sessions: {}, createdAt: 0, updatedAt: 1, messages: [reply], ...more }];
  const disk = new Map([
    saved('kid', 'Unfinished member', {}, answered('a', 'Still working', { status: 'streaming' })),
    saved('other', 'Elsewhere', { projectId: 'different' }, answered('a', 'Other project words')),
  ]);
  const desk = await open(t, { disk });
  const { id } = await desk.working('project');
  const list = (await calls(desk, id, { action: 'list' })).text;
  assert.match(list, /Unfinished member/);
  assert.doesNotMatch(list, /concluded its task|Elsewhere/);
  const one = await calls(desk, id, { id: 'kid' });
  assert.ok(one.ok && one.text.includes('Still working'), one.text);
  assert.doesNotMatch(one.text, /concluded its task|is still working/);
  const many = await calls(desk, id, { action: 'read', ids: ['other', 'kid', 'kid'] });
  const rows = many.text.split('\n\n---\n\n');
  assert.equal(rows.length, 3, many.text);
  assert.match(rows[0] ?? '', /no conversation with that id is in this project/);
  assert.doesNotMatch(many.text, /Other project words/);
  assert.equal(desk.s.conversations.get('kid'), undefined, 'it stayed on the disk');
  assert.equal(desk.disk.get('kid')?.messages[0]?.status, 'streaming', 'nothing finished it');
});

test('a saved conversation moved to another project while it was being read is not answered', async (t) => {
  const kid: Conversation = { id: 'kid', title: 'Kid', area: 'project', projectId: 'p', sessions: {}, createdAt: 0, updatedAt: 1, messages: [answered('a', 'Private words')] };
  const desk = await open(t, { disk: new Map([['kid', kid]]) });
  const { id } = await desk.working('project');
  const files = desk.s.store.conversations;
  const history = files.projectHistoryRecord.bind(files);
  files.projectHistoryRecord = async (...asked) => {
    const read = await history(...asked);
    if (asked[0] === 'kid') await desk.s.conversations.open('kid').then(() => desk.s.conversations.edit('kid', 'turns', (c) => void ((c as { projectId?: string }).projectId = 'different')));
    return read;
  };
  const said = await calls(desk, id, { id: 'kid' });
  assert.equal(desk.s.conversations.get('kid')?.projectId, 'different');
  assert.ok(!said.ok && /no conversation with that id is in this project/.test(said.text), said.text);
  assert.doesNotMatch(said.text, /Private words/);
});

test('the list of the project’s conversations pages older ones without opening them, newest first', async (t) => {
  const disk = new Map<string, Conversation>();
  const put = (id: string, updatedAt: number, more: Partial<Conversation> = {}) =>
    void disk.set(id, { id, title: `History ${id}`, area: 'project', projectId: 'p', sessions: {}, createdAt: 0, updatedAt, messages: [answered('a', 'Words')], ...more });
  const ids = Array.from({ length: 14 }, (_, n) => `h${String(n).padStart(2, '0')}`);
  ids.forEach((id, n) => put(id, 100 + Math.floor(n / 3)));
  put('foreign', 1000, { projectId: 'other' });
  put('archived', 1000, { archivedAt: 1 });
  const desk = await open(t, { disk });
  resting(desk, { temporary: true, title: 'Passing' });
  const { id: reader } = await desk.working('project');
  const expected = [...ids].sort((a, b) => (disk.get(b)!.updatedAt - disk.get(a)!.updatedAt) || a.localeCompare(b));
  const page = async (input: object) => (await calls(desk, reader, { action: 'list', ...input })).text;
  const shown = (text: string) => [...text.matchAll(/\(id ([\w-]+)\)/g)].map((found) => found[1]);
  const first = await page({});
  assert.deepEqual(shown(first), expected.slice(0, 12));
  assert.match(first, /nextOffset: 12/);
  const second = await page({ offset: 12, limit: 1 });
  assert.deepEqual(shown(second), expected.slice(12, 13));
  assert.match(second, /nextOffset: 13/);
  const last = await page({ offset: 13 });
  assert.deepEqual(shown(last), expected.slice(13));
  assert.doesNotMatch(last, /nextOffset/);
  assert.equal(await page({ offset: 14 }), 'No more project conversations at this offset.');
  assert.deepEqual(ids.filter((one) => desk.s.conversations.get(one)), []);
});

test('an Auto lead that names another AI’s model gets that AI, and hears when it bills per use', async (t) => {
  const desk = await open(t);
  desk.around.vendors = ['claude', 'codex'];
  desk.around.snaps.codex = { ...desk.s.routing.snap('claude'), billing: 'usageBilled' };
  Object.assign(desk.s.routing, { codexModels: () => [{ id: 'gpt-6.1-sol', isDefault: true }] });
  const { id } = await desk.working('project', { choice: { vendor: 'auto' } });
  const asked = { title: 'Part', brief: 'Read the notes', model: 'gpt-6.1-sol' };
  assert.match((await calls(desk, id, asked)).text, /billed per use/);
  desk.s.conversations.edit(id, 'turns', (c) => void (c.choice = { vendor: 'claude' }));
  assert.match((await calls(desk, id, asked)).text, /unknown model/);
  assert.equal([...desk.s.conversations.loaded()].filter((c) => c.startedBy === id).length, 0);
});

test('the state word of a child, and a stopped or waiting conversation with a queue, follow what is really going on', () => {
  const c = (reply: Partial<Message>, more: Partial<Conversation> = {}): Conversation =>
    ({ id: 'c', title: 'Work', area: 'project', sessions: {}, createdAt: 0, updatedAt: 0, messages: [answered('r', 'Done', reply)], ...more }) as Conversation;
  const queued = [{ id: 'q', text: 'Next', choice: { vendor: 'claude' as const }, at: 0 }];
  assert.equal(stateOf(false, c({}, { queued, stopped: true } as Partial<Conversation>)), 'stopped');
  assert.equal(stateOf(true, c({}, { queued, stopped: true } as Partial<Conversation>)), 'working');
  assert.equal(stateOf(false, c({ status: 'stopped' }, { queued })), 'stopped');
  assert.equal(stateOf(false, c({ status: 'stopped', permissions: [{ requestId: 'q', tool: 'AskUserQuestion', input: null }] }, { queued })), 'waiting');
  assert.equal(childState(c({ status: 'streaming' })), 'working');
  assert.equal(childState(c({ status: 'error' })), 'failed');
  assert.equal(childState(c({ status: 'error' }, { waitingOn: { ids: [], note: 'Waiting for review', since: 0, until: 300_000 } })), 'waiting');
});

test('a finished turn leaves the running list, unless it waits for others', () => {
  const done: Conversation = { id: 'c', title: 'Work', area: 'project', sessions: {}, createdAt: 0, updatedAt: 0, messages: [answered('r', 'Done')] };
  const around = { paused: false, resumesPlan: false, command: null, background: null };
  assert.equal(runningItem(done, around), null);
  const waitingOn = { ids: ['child'], note: 'Waiting for the two lanes to land', since: 7, until: 300_007 };
  const item = runningItem({ ...done, waitingOn }, around);
  assert.deepEqual([item?.state, item?.waitingOn, item?.settled ?? false], ['working', waitingOn, false]);
});

test('the other pieces of a batch wait for the pilot’s verified check, and missing accounts hold theirs', async (t) => {
  const item = (more: object = {}) => ({ repeatedPattern: true, ...more });
  const plan = {
    at: 5,
    steps: ['a', 'b', 'c', 'd', 'e'].map((id, n) => ({ id, text: `Piece ${id}`, state: n === 0 ? 'active' as const : 'pending' as const, files: [`${id}.rs`], check: `cargo test ${id}` })),
    contract: { size: 'risky' as const, proof: 'p', batch: { integratedCheck: 'cargo test --workspace', changedAfter: {}, items: { a: item({ failureCostHigh: true }), b: item(), c: item(), d: { requiredAccounts: ['codex'] }, e: { requiredAccounts: ['codex'] } } } },
  };
  const desk = await open(t);
  const by = resting(desk, { plan: plan as never });
  const start = (step: string) => words(desk.call('start_conversation', { by, title: 'Batch piece', brief: 'Run its check', ai: 'codex', step } as never));
  // Reaching the refusal of an AI nobody connected proves that the batch let it through.
  assert.match(await start('a'), /not connected/);
  assert.match(await start('d'), /missing prerequisites/);
  assert.match(await start('b'), /batch pilot/);
  desk.s.conversations.edit(by, 'plans', (c) => void (c.plan!.steps[0]!.state = 'done'));
  assert.match(await start('b'), /batch pilot/, 'a claim of completion releases nothing');
  desk.s.conversations.append(by, [
    { id: 'u2', role: 'user', text: 'Continua', at: 6 },
    answered('proof', '', { at: 7, tools: [{ id: 'check', name: 'Bash', input: { command: 'cargo test a' }, ok: true, exitCode: 0, check: true, started: 7 } as never] }),
  ]);
  assert.match(await start('b'), /not connected/, 'the pilot passed its check');
  assert.match(await start('e'), /missing prerequisites/);
});
