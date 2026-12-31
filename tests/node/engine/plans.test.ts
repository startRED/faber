// The plan with its parts, its status line and its closing box, against real conversations, turns and approvals.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { describe, test } from 'node:test';
import type { CallEvent } from '../../../src/contract/driver.ts';
import { REFUSED } from '../../../src/core/proof.ts';
import { plans } from '../../../src/engine/plans.ts';
import type { AppEvent } from '../../../src/shared/screen.ts';
import type { Conversation, FollowUpTask, Message, Plan, ToolUse, WrapUp } from '../../../src/shared/model.ts';
import { writeFollowUp } from '../../../src/store/project_memory.ts';
import { temporaryFolder } from '../temp.ts';
import { type Desk, type DeskOptions, keyOf, openDesk, settled, until } from './support/desk.ts';
import { quietGoals } from './support/quiet.ts';

const folder = temporaryFolder('plans');
let made = 0;
const desk = async (options: Partial<DeskOptions> = {}) => {
  const d = await openDesk({ folder: join(folder, String((made += 1))), ...options, replaced: { plans, ...options.replaced } });
  Object.assign(d.s.store, { readAdoptedTasks: async () => undefined });
  const port = d.s.plans;
  const ask = (tool: string) => (id: string, input: unknown): Promise<[boolean, string]> =>
    new Promise((answered) => {
      const turn = d.s.turns.current(id) ?? { conversation: id, reply: d.lastOf(id)?.id ?? '', sid: 0 };
      const call = { type: 'progressCall', id: 'call', tool, input } as unknown as CallEvent;
      void d.s.answer(turn, call, (ok, text) => answered([ok, text]));
    });
  return { ...d, port, plan: ask('Plan'), status: ask('Status'), wrapUp: ask('WrapUp') };
};
type Plans = Awaited<ReturnType<typeof desk>>;
const planOf = (d: Pick<Desk, 's'>, id: string): Plan | undefined => d.s.conversations.get(id)?.plan;
const told = (d: Pick<Desk, 'told'>): AppEvent[] => d.told.filter((e) => e.type === 'plan');
/** Sets what the record says, as an earlier step of the conversation would have. */
const set = (d: Pick<Desk, 's'>, id: string, change: (c: Conversation) => void): void => void d.s.conversations.edit(id, 'conversations', (c) => change(c as Conversation));
const message = (id: string, role: Message['role'], text = '', more: Partial<Message> = {}): Message => ({ id, role, text, at: 1, ...more });

const DONE = { outcome: 'done', did: 'Fixed export', result: 'Export works', verified: 'Export test' };
const EDIT = { id: 't', name: 'Edit', input: { file_path: 'src/a.rs', old_string: 'a', new_string: 'b' }, ok: true } as unknown as ToolUse;
const UNPROVEN = { outcome: 'done', did: 'Fixed a.', result: 'a works.', verified: 'Looked at it.', requirements: [{ asked: 'fix a', proof: 'cargo test' }] };

describe('the plan the agent sends', () => {
  test('is written down, told to the screen and answered', async () => {
    const d = await desk();
    const { id } = await d.working('project');
    const [ok, said] = await d.plan(id, { steps: [{ text: 'Build', state: 'in_progress' }, { text: 'Test' }] });
    assert.ok(ok, said);
    assert.match(said, /^The person sees the plan: 0 of 2 steps done\./);
    assert.deepEqual(planOf(d, id)?.steps.map((s) => [s.id, s.state]), [['s1', 'active'], ['s2', 'pending']]);
    assert.equal(told(d).length, 1);
    assert.deepEqual(await d.plan(id, { steps: [] }), [true, 'The plan is cleared.']);
    assert.equal(planOf(d, id), undefined);
  });

  test('says when the map or the status trails the work', async () => {
    const d = await desk();
    const { id, turn } = await d.working('project');
    const [, first] = await d.plan(id, { steps: [{ text: 'Build', state: 'in_progress' }], parts: [{ id: 'a', area: 'A', name: 'One', state: 'done', evidence: 'ran' }] });
    assert.match(first, /The map is behind the work/);
    assert.deepEqual(await d.status(id, { text: 'Building' }), [true, 'The person sees it.']);
    assert.equal(d.lastOf(id).now, 'Building');
    d.s.conversations.message(id, turn.reply, (m) => void (m.nowAt = 1));
    const [, second] = await d.plan(id, {
      steps: [{ text: 'Build', state: 'done', evidence: 'ran' }, { text: 'Test', state: 'in_progress' }],
      parts: [{ id: 'b', area: 'A', name: 'Two', state: 'now' }],
    });
    assert.ok(!second.includes('map is behind') && second.includes('status line is over 10 minutes old'), second);
  });

  test('is refused whole when a step names a conversation it did not start, and a part a picture that is not there', async () => {
    const d = await desk();
    const { id } = await d.working('project');
    const other = await d.working('project');
    await d.plan(id, { steps: [{ text: 'Build' }] });
    const before = structuredClone(planOf(d, id));
    const [ok, why] = await d.plan(id, { steps: [{ text: 'Build', conversation: other.id }] });
    assert.equal(ok, false);
    assert.match(why, new RegExp(`No step was changed: ${other.id} is not a conversation you started`));
    const part = { id: 'a', area: 'A', name: 'One', state: 'now', before: 'shot-1' };
    assert.deepEqual(await d.plan(id, { parts: [part] }), [false, 'error.plan.badBefore: use a browse call id with a saved picture in this conversation']);
    assert.deepEqual(planOf(d, id), before);
    const pictures = join(d.dataDir, 'attachments', id);
    mkdirSync(pictures, { recursive: true });
    writeFileSync(join(pictures, 'site-shot-1.jpg'), 'x');
    const [kept, said] = await d.plan(id, { parts: [part] });
    assert.ok(kept, said);
    assert.equal(planOf(d, id)?.parts?.[0]?.before, 'shot-1');
  });

  test('a step is not done while its conversation works, and the plan shows it at work again', async () => {
    const d = await desk();
    const { id } = await d.working('project');
    const child = await d.working('project', { startedBy: id });
    const steps = (state: string) => [{ id: 'a', text: 'Build', state, evidence: 'ran', files: ['src'], conversation: child.id }];
    assert.equal((await d.plan(id, { steps: steps('in_progress') }))[0], true);
    assert.equal(d.port.shown(id)?.steps[0]?.member, 'running');
    assert.deepEqual(await d.plan(id, { steps: steps('done') }), [false, 'error.plan.running: a still has a conversation working or waiting']);
    d.done(child.id);
    const [ok, why] = await d.plan(id, { steps: steps('done') });
    assert.ok(ok, why);
    // It goes back to work: the step is open again in the file too, until the agent confirms it.
    await d.s.turns.sendByItself(child.id, 'More.', { why: 'wake.asked' });
    await settled();
    assert.equal(planOf(d, id)?.steps[0]?.state, 'active');
    assert.equal(d.port.shown(id)?.steps[0]?.state, 'active');
  });

  test('a deleted conversation frees its step', async () => {
    const d = await desk();
    const { id } = await d.working('project', { plan: { at: 1, steps: [{ id: 'a', text: 'Build', state: 'active', files: ['src'], worker: { conversation: 'gone' } }] } });
    const [ok, said] = await d.plan(id, { steps: [{ id: 'b', text: 'Other', files: ['src'] }] });
    assert.ok(ok, said);
    assert.match(said, /can start together now: b\./);
  });

  test('a batch says its mode and its blockers, and only the lead declares one', async () => {
    const d = await desk();
    const { id } = await d.working('project');
    const input = {
      steps: [{ id: 'a', text: 'First', check: 'npm test a', files: ['a'] }, { id: 'b', text: 'Second', check: 'npm test b', files: ['b'] }],
      contract: { batch: { items: { a: {}, b: { requiredTools: ['figma'] } }, integratedCheck: 'npm test' } },
    };
    const [ok, said] = await d.plan(id, input);
    assert.ok(ok, said);
    assert.match(said, /Steps that can start together now: a\. Batch execution: "serial"\. Shared blockers: \[\{"itemIds":\["b"\],"kind":"tool","prerequisite":"figma"\}\]\./);
    Object.assign(d.s.tools, { installed: async () => ['figma'] });
    assert.match((await d.plan(id, input))[1], /Shared blockers: \[\]\./, 'the tool it names is installed');
    const child = await d.working('project', { startedBy: id });
    assert.deepEqual(await d.plan(child.id, input), [false, "Only the project's lead can declare a batch."]);
  });
});

describe('what an action asks of the plan', () => {
  test('a local model gets the action card without a plan contract', async () => {
    for (const vendor of ['local', 'claude'] as const) {
      const d = await desk({ vendor, settings: { permissions: 'ask' } });
      const { id } = await d.working('project');
      await d.asks(id, 'look', 'Bash', { command: 'ls -R src test 2>/dev/null; cat package.json' });
      assert.equal(d.card(id, 'look')?.tool, vendor === 'local' ? 'Bash' : 'AskUserQuestion');
    }
  });
  test('a file outside the folder opens without one, while a sign-in and a change there wait for it', async () => {
    const d = await desk({ settings: { permissions: 'ask' } });
    const { id } = await d.working('project');
    await d.asks(id, 'look', 'Read', { file_path: 'F:/elsewhere/a.png' });
    assert.notEqual(d.card(id, 'look')?.tool, 'AskUserQuestion');
    await d.asks(id, 'key', 'Read', { file_path: 'F:/elsewhere/.env' });
    assert.equal(d.card(id, 'key')?.tool, 'AskUserQuestion');
    await d.asks(id, 'change', 'Write', outside);
    assert.equal(d.card(id, 'change')?.tool, 'AskUserQuestion');
  });
  const outside = { file_path: 'F:/elsewhere/a.ts', content: 'x' };
  const publishes = { command: 'git push' };
  test('raises its size and holds the action until a contract covers it', async () => {
    const d = await desk({ settings: { permissions: 'ask' } });
    const { id } = await d.working('project');
    await d.asks(id, 'r1', 'Write', outside);
    const plan = planOf(d, id);
    assert.equal(plan?.size, 'normal');
    assert.equal(plan?.raisedBecause, 'outside');
    await d.asks(id, 'r2', 'Bash', publishes);
    assert.deepEqual([planOf(d, id)?.size, planOf(d, id)?.raisedBecause], ['risky', 'publish']);
    assert.ok(Object.hasOwn(Object(d.card(id, 'r1')?.input), 'planBoundary'));
    // A plan with no contract changes nothing; one that covers them brings each action's own card.
    await d.plan(id, { steps: [{ text: 'Write' }] });
    await until(() => d.waiting(id).length === 2);
    assert.equal(d.card(id, 'r1')?.tool, 'AskUserQuestion');
    await d.plan(id, { steps: [{ text: 'Write' }], contract: { new_because: 'New.', proof: 'The tests.' } });
    await until(() => d.card(id, 'r1')?.tool === 'Write' && d.card(id, 'r2')?.tool === 'Bash');
    assert.deepEqual(d.answers(), []);
  });

  test('what cannot be read is the stricter answer', async () => {
    const d = await desk();
    const { id } = await d.working('project');
    const ask = { requestId: 'r', tool: 'Bash', input: { command: 'ls' } };
    assert.equal(d.port.holds('nobody', ask), true);
    // The one who asks read more than nothing: a reading of nothing here is not believed.
    assert.equal(d.port.holds(id, { ...ask, tool: 'Read', input: { file_path: 'a.ts' } }), true);
    assert.deepEqual([planOf(d, id)?.size, planOf(d, id)?.raisedBecause], ['risky', 'unknown']);
    const chat = await d.working('chat');
    assert.equal(d.port.holds(chat.id, ask), false);
    d.live.delete(id);
    assert.equal(d.port.holds(id, ask), true);
  });

  test('a contract smaller than the action does not cover it', async () => {
    const d = await desk();
    const { id } = await d.working('project', { plan: { at: 1, steps: [], size: 'normal', contract: { size: 'normal', newBecause: 'New.', proof: 'Tests.' } } });
    assert.equal(d.port.holds(id, { requestId: 'r', tool: 'Bash', input: publishes }), true);
    set(d, id, (c) => void (c.plan = { at: 1, steps: [], size: 'risky', contract: { size: 'risky', newBecause: 'New.', proof: 'Tests.' } }));
    assert.equal(d.port.holds(id, { requestId: 'r', tool: 'Bash', input: publishes }), false);
  });
});

describe('the tries of a part', () => {
  test('count on the part a check started on, and an old check never counts after a reset', async () => {
    const d = await desk();
    const { id } = await d.working('project');
    const parts = () => (planOf(d, id)?.parts ?? []).map((p) => [p.tries ?? 0, p.tries_passed ?? false]);
    const send = async (...list: unknown[]): Promise<void> => {
      const [ok, why] = await d.plan(id, { parts: list });
      assert.ok(ok, why);
    };
    await send({ id: 'a', area: 'Cart', name: 'Total', state: 'now' }, { id: 'b', area: 'Cart', name: 'Shipping', state: 'missing' });
    const started = d.port.partUnderWay(id);
    assert.equal(started?.id, 'a');
    await send({ id: 'a', state: 'done', evidence: 'ran it' }, { id: 'b', state: 'now' });
    d.port.tried(id, started!, true);
    assert.deepEqual(parts(), [[1, false], [0, false]]);
    d.port.tried(id, started!, false);
    assert.deepEqual(parts(), [[1, true], [0, false]]);
    await send({ id: 'a', state: 'redo', why: 'Total wrong' });
    assert.equal(d.port.partUnderWay(id), null, 'two parts under way: none is counted');
    await send({ id: 'b', state: 'missing' });
    const old = d.port.partUnderWay(id);
    await send({ id: 'a', state: 'missing' });
    d.port.tried(id, old!, true);
    await send({ id: 'a', state: 'now' });
    d.port.tried(id, old!, true);
    assert.deepEqual(parts(), [[0, false], [0, false]], 'a check from before the reset counts on nothing');
    d.port.tried(id, d.port.partUnderWay(id)!, true);
    assert.deepEqual(parts(), [[1, false], [0, false]]);
    assert.ok(!JSON.stringify(planOf(d, id)).includes('tries_epoch'), 'only memory knows it');
  });

  test('pictures go to the parts through one door', async () => {
    const d = await desk();
    const { id } = await d.working('project');
    await d.plan(id, { parts: [{ id: 'a', area: 'A', name: 'One', state: 'now' }] });
    d.port.pictures(id, (had, part) => (part === 'a' ? [...had, 'shot'] : [...had]));
    assert.deepEqual(planOf(d, id)?.parts?.[0]?.pictures, ['shot']);
  });
});

describe('the closing box', () => {
  /** A project conversation whose reply under way is the answer to `question`. */
  const closing = async (d: Plans, more: Partial<Conversation> = {}) => {
    const { id, turn } = await d.working('project', more);
    const question = message('question-0', 'user', 'Do it');
    set(d, id, (c) => void c.messages.splice(-1, 0, question));
    return { id, turn };
  };
  const tasks = (d: Plans): string[] => (existsSync(join(d.project, '.faber/tasks')) ? readdirSync(join(d.project, '.faber/tasks')) : []);
  const task = async (d: Plans, title: string, more: Partial<FollowUpTask> = {}): Promise<FollowUpTask> => ({ ...(await writeFollowUp(d.project, { title, done: 'Export test passes' })), ...more });
  const boxOf = (d: Plans, id: string): WrapUp | undefined => d.lastOf(id).wrapUp;

  test('is on the reply, saved, and ends the estimate', async () => {
    const d = await desk();
    const { id } = await closing(d, { estimate: { cents: 100, base: 0, economy: true } });
    const [ok, said] = await d.wrapUp(id, DONE);
    assert.ok(ok, said);
    assert.match(said, /^Concluded\. Now write your closing message/);
    assert.match(said, /Results: 0 files, 0\/0 checks passed, .* cost: (at least )?\$0 API value/);
    assert.equal(boxOf(d, id)?.done, true);
    assert.equal(d.disk.get(id)?.messages.at(-1)?.wrapUp?.done, true);
    assert.equal(d.s.conversations.get(id)?.estimate, undefined);
    assert.equal(told(d).length, 1, 'the estimate on the plan is gone from the screen');
  });

  test('a repeated task is written again when the sent one goes', async () => {
    const d = await desk();
    const sent = await task(d, 'Fix export', { sent: true, message: 'question-0' });
    const original = readFileSync(join(d.project, sent.file));
    const { id } = await closing(d, { followUps: [sent] });
    const [ok, why] = await d.wrapUp(id, { ...DONE, follow_ups: [{ title: 'Fix export', done: 'Export test passes' }] });
    assert.ok(ok, why);
    const kept = d.s.conversations.get(id)?.followUps ?? [];
    assert.equal(kept.length, 1);
    assert.ok(!kept[0]?.sent && kept[0]?.revision === sent.revision && kept[0]?.file !== sent.file);
    assert.deepEqual(readFileSync(join(d.project, kept[0]?.file ?? '')), original);
    assert.equal(tasks(d).length, 1);
  });

  for (const [outcome, sent, by] of [['blocked', true, 'question-0'], ['done', true, 'older'], ['done', false, 'question-0']] as const) {
    test(`a task that stays (${outcome}, ${by}, ${sent}) is not written twice`, async () => {
      const d = await desk();
      const had = await task(d, 'Fix export', { sent, message: by });
      const { id } = await closing(d, { followUps: [had] });
      const again = { title: 'Fix export', done: 'Export test passes' };
      const [ok, why] = await d.wrapUp(id, { ...DONE, outcome, follow_ups: [again, again] });
      assert.ok(ok, why);
      assert.deepEqual(d.s.conversations.get(id)?.followUps, [had]);
      assert.equal(tasks(d).length, 1);
    });
  }

  test('a conclusion that cannot be saved keeps every task and leaves no box', async () => {
    const d = await desk();
    const sent = [await task(d, 'Fix export', { sent: true, message: 'question-0' }), await task(d, 'Fix import', { sent: true, message: 'question-0' })];
    const { id } = await closing(d, { followUps: sent, estimate: { cents: 100, base: 0, economy: false } });
    d.failing.saves = true;
    assert.deepEqual(await d.wrapUp(id, DONE), [false, 'error.chat.saveFailed']);
    assert.equal(boxOf(d, id), undefined);
    assert.equal(tasks(d).length, 2);
    assert.equal(d.s.conversations.get(id)?.followUps?.length, 2);
    assert.ok(d.s.conversations.get(id)?.estimate);
    d.failing.saves = false;
    assert.equal((await d.wrapUp(id, DONE))[0], true);
    assert.equal(tasks(d).length, 0);
    assert.equal(boxOf(d, id)?.done, true);
  });

  test('too many tasks refuse the conclusion and touch nothing', async () => {
    const d = await desk();
    const sent = await task(d, 'Fix export', { sent: true, message: 'question-0' });
    const { id } = await closing(d, { followUps: Array.from({ length: 256 }, (_, i) => (i === 0 ? sent : { ...sent, file: `other-${i}.md`, sent: false })) });
    const two = ['First', 'Second'].map((title) => ({ title, done: 'Checked' }));
    assert.deepEqual(await d.wrapUp(id, { ...DONE, follow_ups: two }), [false, 'Dismiss existing follow-ups before adding more.']);
    assert.equal(boxOf(d, id), undefined);
    assert.equal(tasks(d).length, 1);
    assert.deepEqual(await d.wrapUp(id, { ...DONE, follow_ups: [{ title: 'x' }] }), [false, 'Send follow_ups as task objects with title and done.']);
    Object.assign(d.s.store, { readAdoptedTasks: async () => Promise.reject(new Error('unreadable')) });
    set(d, id, (c) => void (c.followUps = []));
    assert.match((await d.wrapUp(id, { ...DONE, follow_ups: two }))[1], /read-only in Faber/);
  });

  test('done without proof is refused three times, then the person is needed', async () => {
    const d = await desk();
    const { id } = await closing(d);
    set(d, id, (c) => void ((c.messages.at(-1) as Message).tools = [EDIT]));
    const box = (): WrapUp => ({ recap: 'a works.', done: true, outcome: 'done', summary: { did: 'Fixed a.', result: 'a works.', verified: 'Looked at it.', requirements: [{ asked: 'fix a', proof: 'cargo test' }] } }) as WrapUp;
    // Left to the person, the conclusion stands, marked as not proven.
    const left = box();
    assert.equal(d.port.whyNotConcluded(id, left), null);
    assert.ok(left.done && left.proof?.labelled && left.proof.confirmed === 0);
    d.around.automatic.add('conclude');
    for (let n = 0; n < 3; n += 1) {
      const why = d.port.whyNotConcluded(id, box());
      assert.ok(why?.startsWith(REFUSED) && why.includes('cargo test'), `${n}: ${why}`);
    }
    const last = box();
    assert.equal(d.port.whyNotConcluded(id, last), null);
    assert.deepEqual([last.done, last.outcome, last.proof?.labelled, last.summary?.requirements?.[0]?.confirmed], [false, 'needsYou', true, false]);
  });

  test('a batch is done only with a combined check after its pieces and edits', async () => {
    const d = await desk();
    const { id } = await closing(d);
    const [ok, why] = await d.plan(id, {
      steps: ['a', 'b'].map((one) => ({ id: one, text: one, state: 'done', evidence: 'Delivered', check: `cargo test piece_${one}` })),
      contract: { batch: { items: { a: {}, b: {} }, integratedCheck: 'cargo test --workspace' } },
    });
    assert.ok(ok, why);
    d.around.automatic.add('conclude');
    const at = planOf(d, id)?.at ?? 0;
    const ran = (command: string, started: number): ToolUse => ({ id: `${command}-${started}`, name: 'Bash', input: { command }, check: true, ok: true, exitCode: 0, started }) as unknown as ToolUse;
    const tools: ToolUse[] = [ran('cargo test --workspace', at - 1), ran('cargo test piece_a', at + 1), ran('cargo test piece_b', at + 2)];
    const close = (): string | null => {
      set(d, id, (c) => void ((c.messages.at(-1) as Message).tools = [...tools]));
      return d.port.whyNotConcluded(id, { recap: '', done: true, outcome: 'done', summary: { did: 'Joined.', result: 'Both work.', verified: 'Ran.', requirements: [{ asked: 'complete the pieces', proof: 'cargo test piece_a' }] } });
    };
    assert.match(close() ?? '', /batch proof is incomplete/);
    tools.push(ran('cargo test --workspace', at + 3));
    assert.equal(close(), null);
    tools.push({ ...EDIT, started: at + 4 }, ran('cargo test piece_a', at + 5), ran('cargo test piece_b', at + 6));
    assert.match(close() ?? '', /batch proof is incomplete/);
    tools.push(ran('cargo test --workspace', at + 7));
    assert.equal(close(), null);
    assert.equal(d.port.whyNotConcluded(id, { recap: '', done: true }), 'A batch needs a done summary with proof for its combined work.');
  });

  test('a refused closing block stays on the reply and is taken once', async () => {
    const d = await desk();
    d.around.automatic.add('conclude');
    const { id, turn } = await closing(d);
    set(d, id, (c) => void ((c.messages.at(-1) as Message).tools = [EDIT]));
    void d.port.conclude(turn, UNPROVEN);
    assert.ok(d.lastOf(id).conclusionError?.startsWith(REFUSED));
    assert.deepEqual(d.port.refusedDone(id), { reply: turn.reply, tools: 1, input: UNPROVEN });
    assert.equal(d.port.refusedDone(id), null);
    // The box is there in the same breath: the end of the turn reads it.
    set(d, id, (c) => void ((c.messages.at(-1) as Message).tools = []));
    const rest = d.port.closed(turn, { ok: true, value: DONE });
    assert.equal(boxOf(d, id)?.done, true);
    assert.equal(d.lastOf(id).conclusionError, undefined);
    await rest;
    await d.port.closed(turn, { ok: false, error: 'Broken block.' });
    assert.equal(d.lastOf(id).conclusionError, 'Broken block.');
  });

  test('a local model is not told of a broken block', async () => {
    const d = await desk({ vendor: 'local' });
    const { id, turn } = await closing(d);
    await d.port.closed(turn, { ok: false, error: 'Broken block.' });
    assert.equal(d.lastOf(id).conclusionError, undefined);
  });
});

describe('the tasks left for later', () => {
  test('are offered when they are ready, sent once, and refused while something runs', async () => {
    const d = await desk();
    const { id } = await d.working('project');
    const left = await writeFollowUp(d.project, { title: 'Fix export', done: 'Export test passes' });
    set(d, id, (c) => void (c.followUps = [left]));
    assert.equal(await keyOf(d.port.followUp(id, left.file, false)), 'error.followUp.changed');
    d.done(id);
    await settled();
    d.port.followUps(id);
    await until(() => d.port.followUps(id).length === 1);
    assert.equal(d.port.followUps(id)[0]?.ready, true);
    d.s.conversations.edit(id, 'sessions', (c) => void (c.compacting = true));
    assert.equal(await keyOf(d.port.followUp(id, left.file, false)), 'error.followUp.changed');
    d.s.conversations.edit(id, 'sessions', (c) => void delete c.compacting);
    assert.deepEqual([d.s.conversations.get(id)?.queued ?? [], d.s.conversations.get(id)?.followUps?.[0]?.sent ?? false], [[], false]);
    assert.equal(await keyOf(d.port.followUp(id, 'other.md', false)), 'error.followUp.changed');
    assert.equal(await keyOf(d.port.followUp(id, left.file, false)), 'ok');
    const asked = d.s.conversations.get(id)?.messages.findLast((m) => m.role === 'user');
    assert.equal(asked?.text, `Fix export\n\n${d.project}${sep}${left.file}`, 'the task is named as Rust names it, with the slashes it is saved with');
    assert.deepEqual(d.s.conversations.get(id)?.followUps, [{ ...left, sent: true, message: asked?.id }]);
  });

  test('one that someone changed is not deleted', async () => {
    const d = await desk();
    const { id } = await d.working('project');
    const left = await writeFollowUp(d.project, { title: 'Fix export', done: 'Export test passes' });
    set(d, id, (c) => void (c.followUps = [left]));
    const file = join(d.project, left.file);
    const written = readFileSync(file);
    writeFileSync(file, 'Mine now.');
    assert.equal(await keyOf(d.port.followUp(id, left.file, true)), 'error.followUp.changed');
    writeFileSync(file, written);
    assert.equal(await keyOf(d.port.followUp(id, left.file, true)), 'ok');
    assert.ok(!existsSync(file));
    assert.deepEqual(d.s.conversations.get(id)?.followUps, []);
  });
});

describe('what the job costs', () => {
  test('counts on the one that started it too, and turns economy on once', async () => {
    const d = await desk();
    const lead = await d.working('project', { estimate: { cents: 100, base: 0, economy: false } });
    const child = await d.working('project', { startedBy: lead.id });
    d.port.spend(child.id, 1.4);
    d.port.spend(child.id, null);
    d.port.spend(child.id, Number.NaN);
    assert.equal(d.s.conversations.get(lead.id)?.spentUsd, 1.4);
    assert.equal(d.port.economy(child.id), false);
    d.port.spend(lead.id, 0.2);
    assert.equal(d.port.economy(lead.id), true);
    assert.equal(d.port.economy(child.id), true, 'its conversations follow the job');
  });

  test("a goal's fix with no known price counts as the whole day", async () => {
    const spent: number[] = [];
    const d = await desk({ replaced: { goals: () => ({ port: { ...quietGoals, spent: (_project, usd) => void spent.push(usd) } }) } });
    const { id } = await d.working('project', { goalFix: 'p' });
    d.port.spend(id, 0.5);
    d.port.spend(id, null);
    set(d, id, (c) => void ((c.messages.at(-1) as Message).inputTokens = 10));
    d.port.spend(id, null);
    assert.deepEqual(spent, [0.5, 2]);
  });
});
